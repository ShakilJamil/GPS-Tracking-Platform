import type {
  DecodedDeviceMessage,
  DeviceProtocol,
  DeviceSessionContext,
  DownlinkCommand,
  FrameExtractionResult,
  NormalizedAlarmType,
  RelayState,
} from "@gps/shared-types";
import { isValidCoordinates, isValidImei } from "@gps/shared-types";
import {
  decodeBcdImei,
  encodeGt06ServerAck,
  encodeGt06ShortFrame,
  GT06_LONG_HEADER_0,
  GT06_LONG_HEADER_1,
  GT06_SHORT_HEADER_0,
  GT06_SHORT_HEADER_1,
  Gt06ProtocolNumber,
  parseGt06Frame,
} from "./codec.js";

export const GT06N_PROTOCOL_NAME = "gt06n";

export interface Gt06nProtocolOptions {
  /**
   * Online GPRS command text for engine cut-off.
   * Standard Concox GT06N uses `DYD,000000#`; some clones use `RELAY,1#`.
   * Confirm exact command string on your test device before live use.
   */
  cutoffCommand?: string;
  /** Standard Concox GT06N uses `HFYD,000000#`; some clones use `RELAY,0#`. */
  restoreCommand?: string;
  /** Language bytes appended to `0x80` command packet (default `[0x00, 0x02]` = English). */
  languageCode?: number;
}

const ALARM_CODE_MAP: Record<number, NormalizedAlarmType> = {
  0x01: "sos",
  0x02: "power_cut",
  0x03: "vibration",
  0x04: "geofence_enter",
  0x05: "geofence_exit",
  0x06: "overspeed",
  0x09: "tow",
  0x0e: "low_battery",
  0x19: "low_battery",
};

const VOLTAGE_PCT_MAP = [0, 10, 20, 40, 65, 85, 100];
const GSM_PCT_MAP = [0, 25, 50, 75, 100];

/**
 * Concox / Jimi IoT GT06N binary `DeviceProtocol` implementation (`gt06n`).
 *
 * NOTE: Verify clone firmware quirks (command syntax `DYD#` vs `RELAY,1#`,
 * `0x12` vs `0x22` location packets, and `0x15` response text) against raw
 * captures from your actual test device before enabling engine cut-off in prod.
 */
export class Gt06nProtocol implements DeviceProtocol {
  readonly name = GT06N_PROTOCOL_NAME;
  readonly isSimulator = false;
  readonly defaultPort = 5023;
  readonly maxFrameBytes = 1024;

  private readonly cutoffCmd: string;
  private readonly restoreCmd: string;
  private readonly languageCode: number;

  constructor(opts: Gt06nProtocolOptions = {}) {
    this.cutoffCmd = opts.cutoffCommand ?? "DYD,000000#";
    this.restoreCmd = opts.restoreCommand ?? "HFYD,000000#";
    this.languageCode = opts.languageCode ?? 0x0002;
  }

  extractFrames(buffer: Buffer): FrameExtractionResult {
    const frames: Buffer[] = [];
    let offset = 0;
    let droppedBytes = 0;
    let malformedCount = 0;

    while (offset < buffer.length) {
      const b0 = buffer[offset];
      if (b0 !== GT06_SHORT_HEADER_0 && b0 !== GT06_LONG_HEADER_0) {
        offset++;
        droppedBytes++;
        continue;
      }
      if (offset + 1 >= buffer.length) break;

      const b1 = buffer[offset + 1];
      const isShort = b0 === GT06_SHORT_HEADER_0 && b1 === GT06_SHORT_HEADER_1;
      const isLong = b0 === GT06_LONG_HEADER_0 && b1 === GT06_LONG_HEADER_1;
      if (!isShort && !isLong) {
        offset++;
        droppedBytes++;
        continue;
      }

      const lenBytes = isShort ? 1 : 2;
      if (offset + 2 + lenBytes > buffer.length) break;

      const declaredLen = isShort
        ? (buffer[offset + 2] ?? 0)
        : buffer.readUInt16BE(offset + 2);
      const totalLen = 2 + lenBytes + declaredLen + 2;

      if (declaredLen < 5 || totalLen > this.maxFrameBytes) {
        malformedCount++;
        offset += 2;
        droppedBytes += 2;
        continue;
      }

      if (offset + totalLen > buffer.length) break;

      frames.push(buffer.subarray(offset, offset + totalLen));
      offset += totalLen;
    }

    return {
      frames,
      remainder: buffer.subarray(offset),
      droppedBytes,
      malformedCount,
    };
  }

  decodeFrame(
    frame: Buffer,
    ctx: DeviceSessionContext,
  ): DecodedDeviceMessage | null {
    const parsed = parseGt06Frame(frame);
    if (!parsed) return null;

    if (parsed.protocolNumber === Gt06ProtocolNumber.LOGIN) {
      const imei = decodeBcdImei(parsed.content.subarray(0, 8));
      if (!imei || !isValidImei(imei)) return null;
      return {
        kind: "login",
        imei,
        seq: parsed.serial,
        ackFrame: encodeGt06ServerAck(Gt06ProtocolNumber.LOGIN, parsed.serial),
      };
    }

    if (!ctx.authenticated || !ctx.imei) {
      return null;
    }

    switch (parsed.protocolNumber) {
      case Gt06ProtocolNumber.LOCATION:
      case Gt06ProtocolNumber.LOCATION_EXT:
        return this.decodeLocation(parsed.content, parsed.serial, parsed.protocolNumber, ctx.imei);

      case Gt06ProtocolNumber.HEARTBEAT:
        return this.decodeHeartbeat(parsed.content, parsed.serial, ctx.imei);

      case Gt06ProtocolNumber.ALARM:
      case Gt06ProtocolNumber.ALARM_EXT:
        return this.decodeAlarm(parsed.content, parsed.serial, parsed.protocolNumber, ctx.imei);

      case Gt06ProtocolNumber.COMMAND_RESPONSE:
        return this.decodeCommandResponse(parsed.content, frame, ctx.imei);

      default:
        return null;
    }
  }

  encodeCommand(command: DownlinkCommand): Buffer | null {
    let ascii: string;
    if (command.type === "engine_cutoff") {
      ascii = this.cutoffCmd;
    } else if (command.type === "engine_restore") {
      ascii = this.restoreCmd;
    } else if (command.type === "custom" && command.payload) {
      ascii = command.payload;
    } else {
      return null;
    }

    const cmdBytes = Buffer.from(ascii, "ascii");
    // GT06 0x80 content: [cmdLength:u8 (4 + ascii.len)][serverFlag:u32be][ascii][language:u16be]
    const content = Buffer.allocUnsafe(1 + 4 + cmdBytes.length + 2);
    content[0] = 4 + cmdBytes.length;
    content.writeUInt32BE(command.deviceSerial >>> 0, 1);
    cmdBytes.copy(content, 5);
    content.writeUInt16BE(this.languageCode, 5 + cmdBytes.length);

    return encodeGt06ShortFrame(
      Gt06ProtocolNumber.ONLINE_COMMAND,
      command.deviceSerial,
      content,
    );
  }

  private decodeLocation(
    content: Buffer,
    serial: number,
    proto: number,
    imei: string,
  ): DecodedDeviceMessage | null {
    const gps = parseGpsBlock(content, 0);
    if (!gps) return null;

    // Extended 0x22 packet carries ACC byte after LBS (offset 26) and upload mode (offset 27).
    let ignition: boolean | null = null;
    let isBuffered = false;
    if (proto === Gt06ProtocolNumber.LOCATION_EXT && content.length >= 28) {
      ignition = content[26] === 0x01;
      isBuffered = content[27] === 0x01;
    }

    return {
      kind: "position",
      position: {
        protocol: this.name,
        imei,
        deviceTime: gps.deviceTime,
        lat: gps.lat,
        lng: gps.lng,
        speedKph: gps.speedKph,
        heading: gps.heading,
        altitudeM: null,
        satellites: gps.satellites,
        hdop: null,
        gpsValid: gps.gpsValid,
        ignition,
        externalPowerMv: null,
        batteryPct: null,
        isBuffered,
        relayState: null,
        rawAlarmCode: null,
        seq: serial,
        ext: {
          lbs: gps.lbs,
          protocolHex: `0x${proto.toString(16)}`,
        },
      },
      // GT06N does not strictly require ACK for 0x12/0x22, though some clones expect none.
    };
  }

  private decodeHeartbeat(
    content: Buffer,
    serial: number,
    imei: string,
  ): DecodedDeviceMessage | null {
    if (content.length < 3) return null;
    const termInfo = content[0] ?? 0;
    const voltageLevel = content[1] ?? 0;
    const gsmLevel = content[2] ?? 0;

    // Terminal Information byte bitmask (GT06N spec):
    // bit 7 = oil/fuel cut-off status (1 = cut, 0 = connected)
    // bit 1 = ACC (1 = ignition on, 0 = off)
    const relayState: RelayState = (termInfo & 0x80) !== 0 ? "cut" : "on";
    const ignition = (termInfo & 0x02) !== 0;
    const batteryPct = VOLTAGE_PCT_MAP[Math.min(voltageLevel, 6)] ?? null;
    const gsmSignal = GSM_PCT_MAP[Math.min(gsmLevel, 4)] ?? null;

    return {
      kind: "heartbeat",
      heartbeat: {
        protocol: this.name,
        imei,
        ignition,
        externalPowerMv: null,
        batteryPct,
        gsmSignal,
        relayState,
        seq: serial,
      },
      ackFrame: encodeGt06ServerAck(Gt06ProtocolNumber.HEARTBEAT, serial),
    };
  }

  private decodeAlarm(
    content: Buffer,
    serial: number,
    proto: number,
    imei: string,
  ): DecodedDeviceMessage | null {
    const gps = parseGpsBlock(content, 0);
    if (!gps) return null;

    // Alarm content after GPS+LBS differs slightly across 0x16/0x26 firmware:
    // standard 0x16: GPS(18) + lbsLen(1) + MCC(2) + MNC(1) + LAC(2) + CellID(3) = 27
    // then terminalInfo(1), voltage(1), gsm(1), alarmCode(1), language(1)
    let rawAlarmCode = 0;
    const lbsOffset = 18;
    const lbsLen = content[lbsOffset] ?? 8;
    const termOffset = lbsOffset + 1 + lbsLen;
    if (content.length >= termOffset + 4) {
      rawAlarmCode = content[termOffset + 3] ?? 0;
    }
    const alarmType = ALARM_CODE_MAP[rawAlarmCode] ?? "unknown";

    return {
      kind: "alarm",
      alarm: {
        protocol: this.name,
        imei,
        deviceTime: gps.deviceTime,
        alarmType,
        rawAlarmCode,
        lat: gps.lat,
        lng: gps.lng,
        speedKph: gps.speedKph,
        seq: serial,
      },
      ackFrame: encodeGt06ServerAck(proto, serial),
    };
  }

  private decodeCommandResponse(
    content: Buffer,
    rawFrame: Buffer,
    imei: string,
  ): DecodedDeviceMessage | null {
    if (content.length < 5) return null;
    const len = content[0] ?? 0;
    if (len < 4 || content.length < 1 + len) return null;

    const serverFlag = content.readUInt32BE(1);
    const textBytes = content.subarray(5, 1 + len);
    const text = textBytes.toString("ascii").trim();
    const lower = text.toLowerCase();

    // Conservative ACK matching: ONLY explicit success keywords mark `accepted = true`.
    const hasFailure =
      lower.includes("fail") ||
      lower.includes("error") ||
      lower.includes("invalid") ||
      lower.includes("not support") ||
      lower.includes("speed") ||
      lower.includes("exceed");
    const hasSuccess =
      lower.includes("success") ||
      lower.includes("already in the state") ||
      /\bok\b/.test(lower);
    const accepted = !hasFailure && hasSuccess;

    return {
      kind: "command_ack",
      imei,
      deviceSerial: serverFlag & 0xffff,
      accepted,
      rawAckHex: rawFrame.toString("hex"),
      reason: text,
    };
  }
}

function parseGpsBlock(content: Buffer, offset: number) {
  if (content.length < offset + 18) return null;
  const year = 2000 + (content[offset] ?? 0);
  const month = content[offset + 1] ?? 1;
  const day = content[offset + 2] ?? 1;
  const hour = content[offset + 3] ?? 0;
  const minute = content[offset + 4] ?? 0;
  const second = content[offset + 5] ?? 0;

  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return null;
  }
  const deviceTime = new Date(Date.UTC(year, month - 1, day, hour, minute, second)).toISOString();

  const satByte = content[offset + 6] ?? 0;
  const satellites = satByte & 0x0f;

  const rawLat = content.readUInt32BE(offset + 7);
  const rawLng = content.readUInt32BE(offset + 11);
  const speedKph = content[offset + 15] ?? 0;
  const courseStatus = content.readUInt16BE(offset + 16);

  // Course & Status bits (GT06N spec):
  // bits 0..9 = heading (0..359)
  // bit 10 = 1 North / 0 South
  // bit 11 = 0 East / 1 West
  // bit 12 = 1 GPS positioned (valid) / 0 not positioned
  const heading = courseStatus & 0x03ff;
  const isNorth = (courseStatus & 0x0400) !== 0;
  const isWest = (courseStatus & 0x0800) !== 0;
  const gpsValid = (courseStatus & 0x1000) !== 0;

  const lat = (rawLat / 1_800_000) * (isNorth ? 1 : -1);
  const lng = (rawLng / 1_800_000) * (isWest ? -1 : 1);
  if (!isValidCoordinates(lat, lng)) return null;

  let lbs: Record<string, number> | null = null;
  if (content.length >= offset + 26) {
    lbs = {
      mcc: content.readUInt16BE(offset + 18),
      mnc: content[offset + 20] ?? 0,
      lac: content.readUInt16BE(offset + 21),
      cellId: content.readUIntBE(offset + 23, 3),
    };
  }

  return {
    deviceTime,
    lat,
    lng,
    speedKph,
    heading: heading % 360,
    satellites,
    gpsValid,
    lbs,
  };
}
