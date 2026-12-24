import { describe, expect, it } from "vitest";
import {
  encodeSimFrame,
  makeTestImei,
  SimDeviceProtocol,
  SimPacketType,
} from "./index.js";

describe("SimDeviceProtocol (sim-v1)", () => {
  const protocol = new SimDeviceProtocol();
  const imei = makeTestImei("86000000000001");

  it("is explicitly flagged as simulator-only", () => {
    expect(protocol.isSimulator).toBe(true);
  });

  it("handles garbage prefix, split chunks, and coalesced frames", () => {
    const f1 = encodeSimFrame(
      SimPacketType.LOGIN,
      1,
      Buffer.from(JSON.stringify({ imei, firmware: "1.0" })),
    );
    const f2 = encodeSimFrame(
      SimPacketType.HEARTBEAT,
      2,
      Buffer.from(JSON.stringify({ ignition: true, batteryPct: 90 })),
    );
    const combined = Buffer.concat([Buffer.from([0x00, 0xff, 0xaa, 0x01]), f1, f2]);

    let remainder: Buffer = Buffer.alloc(0);
    const extracted: Buffer[] = [];
    let droppedBytes = 0;

    // Feed 1 byte at a time to verify strict TCP fragmentation safety
    for (let i = 0; i < combined.length; i++) {
      remainder = Buffer.concat([remainder, combined.subarray(i, i + 1)]);
      const res = protocol.extractFrames(remainder);
      extracted.push(...res.frames);
      remainder = Buffer.from(res.remainder);
      droppedBytes += res.droppedBytes;
    }

    expect(extracted).toHaveLength(2);
    expect(remainder.length).toBe(0);
    expect(droppedBytes).toBe(4);
  });

  it("rejects corrupted CRC frames", () => {
    const frame = encodeSimFrame(
      SimPacketType.LOGIN,
      1,
      Buffer.from(JSON.stringify({ imei })),
    );
    frame[frame.length - 1] = (frame[frame.length - 1] ?? 0) ^ 0xff;
    expect(
      protocol.decodeFrame(frame, { imei: null, protocol: "sim-v1", authenticated: false }),
    ).toBeNull();
  });

  it("rejects non-login packets on unauthenticated session", () => {
    const pos = encodeSimFrame(
      SimPacketType.POSITION,
      2,
      Buffer.from(
        JSON.stringify({
          lat: 23.81,
          lng: 90.41,
          deviceTime: "2026-12-24T10:00:00.000Z",
          speedKph: 10,
        }),
      ),
    );
    expect(
      protocol.decodeFrame(pos, { imei: null, protocol: "sim-v1", authenticated: false }),
    ).toBeNull();
  });

  it("rejects oversized bodyLen headers during framing", () => {
    const bad = Buffer.from([0xaa, 0x55, 0xff, 0xff, 0x01, 0x00, 0x01]);
    const res = protocol.extractFrames(bad);
    expect(res.frames).toHaveLength(0);
    expect(res.malformedCount).toBe(1);
  });

  it("encodes downlink command and decodes command ACK", () => {
    const encoded = protocol.encodeCommand({
      commandId: "11111111-1111-4111-8111-111111111111",
      imei,
      type: "engine_cutoff",
      deviceSerial: 42,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    expect(encoded.length).toBeGreaterThan(10);

    const ackFrame = encodeSimFrame(
      SimPacketType.COMMAND_ACK,
      42,
      Buffer.from(JSON.stringify({ deviceSerial: 42, accepted: true })),
    );
    const decoded = protocol.decodeFrame(ackFrame, {
      imei,
      protocol: "sim-v1",
      authenticated: true,
    });
    expect(decoded).toMatchObject({
      kind: "command_ack",
      imei,
      deviceSerial: 42,
      accepted: true,
    });
  });
});
