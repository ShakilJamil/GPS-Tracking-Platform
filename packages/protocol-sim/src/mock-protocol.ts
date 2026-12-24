import type {
  DecodedDeviceMessage,
  DeviceProtocol,
  DeviceSessionContext,
  DownlinkCommand,
  FrameExtractionResult,
} from "@gps/shared-types";
import {
  isValidCoordinates,
  isValidImei,
  NormalizedAlarmTypeSchema,
  RelayStateSchema,
} from "@gps/shared-types";
import {
  encodeServerAck,
  encodeSimFrame,
  parseSimFrame,
  SIM_HEADER_0,
  SIM_HEADER_1,
  SIM_MAX_FRAME_BYTES,
  SIM_MIN_BODY_LEN,
  SimPacketType,
} from "./codec.js";

export const SIM_PROTOCOL_NAME = "sim-v1";

/**
 * Simulator-only `DeviceProtocol` implementation (`sim-v1`).
 * Never enable in production (`isSimulator = true`).
 */
export class SimDeviceProtocol implements DeviceProtocol {
  readonly name = SIM_PROTOCOL_NAME;
  readonly isSimulator = true;
  readonly defaultPort = 5023;
  readonly maxFrameBytes = SIM_MAX_FRAME_BYTES;

  extractFrames(buffer: Buffer): FrameExtractionResult {
    const frames: Buffer[] = [];
    let offset = 0;
    let droppedBytes = 0;
    let malformedCount = 0;

    while (offset < buffer.length) {
      // Find magic header 0xAA 0x55
      if (buffer[offset] !== SIM_HEADER_0) {
        offset++;
        droppedBytes++;
        continue;
      }
      if (offset + 1 >= buffer.length) {
        break; // Need more bytes to check second header byte
      }
      if (buffer[offset + 1] !== SIM_HEADER_1) {
        offset++;
        droppedBytes++;
        continue;
      }
      if (offset + 4 > buffer.length) {
        break; // Need length header
      }

      const bodyLen = buffer.readUInt16BE(offset + 2);
      const totalLen = 2 + 2 + bodyLen + 2;
      if (bodyLen < SIM_MIN_BODY_LEN || totalLen > this.maxFrameBytes) {
        malformedCount++;
        offset += 2;
        droppedBytes += 2;
        continue;
      }

      if (offset + totalLen > buffer.length) {
        break; // Incomplete frame, wait for next TCP chunk
      }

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
    const parsed = parseSimFrame(frame);
    if (!parsed) return null;

    if (parsed.type === SimPacketType.LOGIN) {
      const json = safeParseJson(parsed.payload);
      if (!json || typeof json.imei !== "string" || !isValidImei(json.imei)) {
        return null;
      }
      const firmware =
        typeof json.firmware === "string" ? json.firmware.slice(0, 64) : undefined;
      return {
        kind: "login",
        imei: json.imei,
        seq: parsed.seq,
        ...(firmware !== undefined ? { firmware } : {}),
        ackFrame: encodeServerAck(parsed.seq, parsed.type, true),
      };
    }

    if (!ctx.authenticated || !ctx.imei) {
      return null;
    }

    switch (parsed.type) {
      case SimPacketType.POSITION: {
        const json = safeParseJson(parsed.payload);
        if (!json) return null;
        if (
          typeof json.lat !== "number" ||
          typeof json.lng !== "number" ||
          !isValidCoordinates(json.lat, json.lng) ||
          typeof json.deviceTime !== "string"
        ) {
          return null;
        }
        const parsedTime = Date.parse(json.deviceTime);
        if (Number.isNaN(parsedTime)) return null;

        const speedKph = typeof json.speedKph === "number" && json.speedKph >= 0 ? json.speedKph : 0;
        const heading =
          typeof json.heading === "number"
            ? ((Math.round(json.heading) % 360) + 360) % 360
            : 0;
        const relayParsed = RelayStateSchema.safeParse(json.relayState);

        return {
          kind: "position",
          position: {
            protocol: this.name,
            imei: ctx.imei,
            deviceTime: new Date(parsedTime).toISOString(),
            lat: json.lat,
            lng: json.lng,
            speedKph,
            heading,
            altitudeM: typeof json.altitudeM === "number" ? json.altitudeM : null,
            satellites: typeof json.satellites === "number" ? Math.round(json.satellites) : null,
            hdop: typeof json.hdop === "number" ? json.hdop : null,
            gpsValid: json.gpsValid !== false,
            ignition: typeof json.ignition === "boolean" ? json.ignition : null,
            externalPowerMv:
              typeof json.externalPowerMv === "number" ? Math.round(json.externalPowerMv) : null,
            batteryPct:
              typeof json.batteryPct === "number" ? Math.round(json.batteryPct) : null,
            isBuffered: json.isBuffered === true,
            relayState: relayParsed.success ? relayParsed.data : null,
            rawAlarmCode: typeof json.rawAlarmCode === "number" ? Math.round(json.rawAlarmCode) : null,
            seq: parsed.seq,
            ext:
              typeof json.ext === "object" && json.ext !== null && !Array.isArray(json.ext)
                ? (json.ext as Record<string, unknown>)
                : {},
          },
          ackFrame: encodeServerAck(parsed.seq, parsed.type, true),
        };
      }

      case SimPacketType.HEARTBEAT: {
        const json = safeParseJson(parsed.payload);
        if (!json) return null;
        const relayParsed = RelayStateSchema.safeParse(json.relayState);
        return {
          kind: "heartbeat",
          heartbeat: {
            protocol: this.name,
            imei: ctx.imei,
            ignition: typeof json.ignition === "boolean" ? json.ignition : null,
            externalPowerMv:
              typeof json.externalPowerMv === "number" ? Math.round(json.externalPowerMv) : null,
            batteryPct:
              typeof json.batteryPct === "number" ? Math.round(json.batteryPct) : null,
            gsmSignal:
              typeof json.gsmSignal === "number" ? Math.round(json.gsmSignal) : null,
            relayState: relayParsed.success ? relayParsed.data : null,
            seq: parsed.seq,
          },
          ackFrame: encodeServerAck(parsed.seq, parsed.type, true),
        };
      }

      case SimPacketType.ALARM: {
        const json = safeParseJson(parsed.payload);
        if (!json || typeof json.deviceTime !== "string") return null;
        const parsedTime = Date.parse(json.deviceTime);
        if (Number.isNaN(parsedTime)) return null;
        const alarmParsed = NormalizedAlarmTypeSchema.safeParse(json.alarmType);
        return {
          kind: "alarm",
          alarm: {
            protocol: this.name,
            imei: ctx.imei,
            deviceTime: new Date(parsedTime).toISOString(),
            alarmType: alarmParsed.success ? alarmParsed.data : "unknown",
            rawAlarmCode: typeof json.rawAlarmCode === "number" ? Math.round(json.rawAlarmCode) : 0,
            lat:
              typeof json.lat === "number" && typeof json.lng === "number" && isValidCoordinates(json.lat, json.lng)
                ? json.lat
                : null,
            lng:
              typeof json.lat === "number" && typeof json.lng === "number" && isValidCoordinates(json.lat, json.lng)
                ? json.lng
                : null,
            speedKph: typeof json.speedKph === "number" ? json.speedKph : null,
            seq: parsed.seq,
          },
          ackFrame: encodeServerAck(parsed.seq, parsed.type, true),
        };
      }

      case SimPacketType.COMMAND_ACK: {
        const json = safeParseJson(parsed.payload);
        if (!json || typeof json.accepted !== "boolean") return null;
        const serial = typeof json.deviceSerial === "number" ? json.deviceSerial : parsed.seq;
        return {
          kind: "command_ack",
          imei: ctx.imei,
          deviceSerial: serial,
          accepted: json.accepted,
          rawAckHex: frame.toString("hex"),
          ...(typeof json.reason === "string" ? { reason: json.reason } : {}),
        };
      }

      default:
        return null;
    }
  }

  encodeCommand(command: DownlinkCommand): Buffer {
    const payload = Buffer.from(
      JSON.stringify({
        commandId: command.commandId,
        type: command.type,
        deviceSerial: command.deviceSerial,
        ...(command.payload !== undefined ? { payload: command.payload } : {}),
      }),
      "utf8",
    );
    return encodeSimFrame(SimPacketType.COMMAND, command.deviceSerial, payload);
  }
}

function safeParseJson(buf: Buffer): Record<string, unknown> | null {
  try {
    const val: unknown = JSON.parse(buf.toString("utf8"));
    if (typeof val === "object" && val !== null && !Array.isArray(val)) {
      return val as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}
