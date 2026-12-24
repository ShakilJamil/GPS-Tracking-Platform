import { describe, expect, it } from "vitest";
import {
  crc16Itu,
  decodeBcdImei,
  encodeBcdImei,
  encodeGt06ServerAck,
  encodeGt06ShortFrame,
  Gt06nProtocol,
  Gt06ProtocolNumber,
} from "./index.js";

describe("Gt06nProtocol (Concox GT06N)", () => {
  const protocol = new Gt06nProtocol();
  const imei = "860000000000009"; // valid Luhn

  it("matches official Concox GT06N login and ACK CRC-ITU test vectors", () => {
    const loginPacket = Buffer.from(
      "78780d01012345678901234500018cdd0d0a",
      "hex",
    );
    expect(crc16Itu(loginPacket.subarray(2, loginPacket.length - 4))).toBe(0x8cdd);

    const expectedAck = Buffer.from("787805010001d9dc0d0a", "hex");
    expect(encodeGt06ServerAck(Gt06ProtocolNumber.LOGIN, 1).equals(expectedAck)).toBe(true);
    expect(decodeBcdImei(Buffer.from("0123456789012345", "hex"))).toBe("123456789012345");
  });

  it("decodes valid login packet and emits exact 10-byte server ACK", () => {
    const frame = encodeGt06ShortFrame(Gt06ProtocolNumber.LOGIN, 7, encodeBcdImei(imei));
    const decoded = protocol.decodeFrame(frame, {
      imei: null,
      protocol: "gt06n",
      authenticated: false,
    });
    expect(decoded?.kind).toBe("login");
    if (decoded?.kind === "login") {
      expect(decoded.imei).toBe(imei);
      expect(decoded.seq).toBe(7);
      expect(decoded.ackFrame?.equals(encodeGt06ServerAck(0x01, 7))).toBe(true);
    }
  });

  it("decodes 0x12 GPS location packet accurately for Dhaka coordinates", () => {
    const content = Buffer.alloc(26);
    // 2026-12-24 10:15:30 UTC
    content[0] = 26;
    content[1] = 12;
    content[2] = 24;
    content[3] = 10;
    content[4] = 15;
    content[5] = 30;
    content[6] = 0xc9; // 9 satellites
    // 23.8103° N, 90.4125° E
    content.writeUInt32BE(Math.round(23.8103 * 1_800_000), 7);
    content.writeUInt32BE(Math.round(90.4125 * 1_800_000), 11);
    content[15] = 42; // km/h
    // bit 12 (valid=1) | bit 10 (North=1) | bit 11 (East=0) | heading=90
    content.writeUInt16BE(0x1000 | 0x0400 | 90, 16);
    // LBS MCC=470 (Bangladesh) MNC=01 LAC=100 Cell=12345
    content.writeUInt16BE(470, 18);
    content[20] = 1;
    content.writeUInt16BE(100, 21);
    content.writeUIntBE(12345, 23, 3);

    const frame = encodeGt06ShortFrame(Gt06ProtocolNumber.LOCATION, 12, content);
    const decoded = protocol.decodeFrame(frame, {
      imei,
      protocol: "gt06n",
      authenticated: true,
    });
    expect(decoded?.kind).toBe("position");
    if (decoded?.kind === "position") {
      expect(decoded.position.lat).toBeCloseTo(23.8103, 4);
      expect(decoded.position.lng).toBeCloseTo(90.4125, 4);
      expect(decoded.position.speedKph).toBe(42);
      expect(decoded.position.heading).toBe(90);
      expect(decoded.position.satellites).toBe(9);
      expect(decoded.position.gpsValid).toBe(true);
      expect(decoded.position.deviceTime).toBe("2026-12-24T10:15:30.000Z");
    }
  });

  it("decodes 0x13 heartbeat (ACC, relay cut bit, voltage, GSM) and returns ACK", () => {
    // bit 7 = relay cut (1), bit 1 = ACC on (1) -> 0x82
    const frame = encodeGt06ShortFrame(
      Gt06ProtocolNumber.HEARTBEAT,
      15,
      Buffer.from([0x82, 0x05, 0x04, 0x00, 0x02]),
    );
    const decoded = protocol.decodeFrame(frame, {
      imei,
      protocol: "gt06n",
      authenticated: true,
    });
    expect(decoded?.kind).toBe("heartbeat");
    if (decoded?.kind === "heartbeat") {
      expect(decoded.heartbeat.relayState).toBe("cut");
      expect(decoded.heartbeat.ignition).toBe(true);
      expect(decoded.heartbeat.batteryPct).toBe(85);
      expect(decoded.heartbeat.gsmSignal).toBe(100);
      expect(decoded.ackFrame?.equals(encodeGt06ServerAck(0x13, 15))).toBe(true);
    }
  });

  it("decodes 0x16 SOS & Power-Cut alarm packets and returns ACK", () => {
    const content = Buffer.alloc(32);
    content[0] = 26;
    content[1] = 12;
    content[2] = 24;
    content[3] = 11;
    content[4] = 0;
    content[5] = 0;
    content[6] = 0xc8;
    content.writeUInt32BE(Math.round(23.78 * 1_800_000), 7);
    content.writeUInt32BE(Math.round(90.40 * 1_800_000), 11);
    content[15] = 0;
    content.writeUInt16BE(0x1400, 16);
    content[18] = 8; // lbsLen
    content[27 + 3] = 0x01; // SOS

    const frame = encodeGt06ShortFrame(Gt06ProtocolNumber.ALARM, 21, content);
    const decoded = protocol.decodeFrame(frame, {
      imei,
      protocol: "gt06n",
      authenticated: true,
    });
    expect(decoded?.kind).toBe("alarm");
    if (decoded?.kind === "alarm") {
      expect(decoded.alarm.alarmType).toBe("sos");
      expect(decoded.ackFrame?.equals(encodeGt06ServerAck(0x16, 21))).toBe(true);
    }
  });

  it("encodes 0x80 engine cut-off/restore commands and decodes 0x15 ACK/NACK conservatively", () => {
    const cmdFrame = protocol.encodeCommand({
      commandId: "11111111-1111-4111-8111-111111111111",
      imei,
      type: "engine_cutoff",
      deviceSerial: 55,
      expiresAt: "2026-12-24T12:00:00.000Z",
    });
    expect(cmdFrame).not.toBeNull();
    expect(cmdFrame!.toString("ascii")).toContain("DYD,000000#");

    // Success response
    const okAscii = Buffer.from("DYD=Success!", "ascii");
    const okContent = Buffer.alloc(1 + 4 + okAscii.length);
    okContent[0] = 4 + okAscii.length;
    okContent.writeUInt32BE(55, 1);
    okAscii.copy(okContent, 5);
    const okResp = encodeGt06ShortFrame(Gt06ProtocolNumber.COMMAND_RESPONSE, 56, okContent);
    expect(
      protocol.decodeFrame(okResp, { imei, protocol: "gt06n", authenticated: true }),
    ).toMatchObject({
      kind: "command_ack",
      deviceSerial: 55,
      accepted: true,
      reason: "DYD=Success!",
    });

    // Failure response (speed > 20 km/h safety rejection by device)
    const failAscii = Buffer.from("RELAY, FAIL! speed exceed", "ascii");
    const failContent = Buffer.alloc(1 + 4 + failAscii.length);
    failContent[0] = 4 + failAscii.length;
    failContent.writeUInt32BE(55, 1);
    failAscii.copy(failContent, 5);
    const failResp = encodeGt06ShortFrame(Gt06ProtocolNumber.COMMAND_RESPONSE, 57, failContent);
    expect(
      protocol.decodeFrame(failResp, { imei, protocol: "gt06n", authenticated: true }),
    ).toMatchObject({
      kind: "command_ack",
      deviceSerial: 55,
      accepted: false,
    });
  });

  it("handles split TCP reads, coalesced frames, and garbage prefix bytes", () => {
    const f1 = encodeGt06ShortFrame(Gt06ProtocolNumber.LOGIN, 1, encodeBcdImei(imei));
    const f2 = encodeGt06ShortFrame(Gt06ProtocolNumber.HEARTBEAT, 2, Buffer.from([0x02, 0x04, 0x03, 0, 2]));
    const stream = Buffer.concat([Buffer.from([0x00, 0xff, 0x78, 0x01]), f1, f2]);

    let rem: Buffer = Buffer.alloc(0);
    const out: Buffer[] = [];
    for (let i = 0; i < stream.length; i++) {
      rem = Buffer.concat([rem, stream.subarray(i, i + 1)]);
      const res = protocol.extractFrames(rem);
      out.push(...res.frames);
      rem = Buffer.from(res.remainder);
    }
    expect(out).toHaveLength(2);
    expect(rem.length).toBe(0);
  });
});
