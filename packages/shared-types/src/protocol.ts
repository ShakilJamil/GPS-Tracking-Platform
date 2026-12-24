import type {
  TelemetryAlarm,
  TelemetryHeartbeat,
  TelemetryPosition,
} from "./telemetry.js";
import type { DownlinkCommand } from "./command.js";

/**
 * Decoded protocol-level events emitted by a `DeviceProtocol` implementation.
 * Real hardware protocols (e.g., GT06/Concox, Teltonika, JT/T 808) MUST be
 * implemented against the vendor spec and raw packet captures — never guessed.
 */
export type DecodedDeviceMessage =
  | {
      kind: "login";
      imei: string;
      seq: number | null;
      firmware?: string;
      ackFrame?: Buffer;
    }
  | {
      kind: "position";
      position: Omit<TelemetryPosition, "kind" | "receivedAt">;
      ackFrame?: Buffer;
    }
  | {
      kind: "positions_batch";
      positions: Array<Omit<TelemetryPosition, "kind" | "receivedAt">>;
      ackFrame?: Buffer;
    }
  | {
      kind: "heartbeat";
      heartbeat: Omit<TelemetryHeartbeat, "kind" | "receivedAt">;
      ackFrame?: Buffer;
    }
  | {
      kind: "alarm";
      alarm: Omit<TelemetryAlarm, "kind" | "receivedAt">;
      ackFrame?: Buffer;
    }
  | {
      kind: "command_ack";
      imei: string | null;
      deviceSerial: number | null;
      accepted: boolean;
      rawAckHex: string;
      reason?: string;
    };

export interface FrameExtractionResult {
  frames: Buffer[];
  /** Remaining incomplete bytes to keep for the next socket read. */
  remainder: Buffer;
  /** Number of invalid/garbage bytes discarded while resynchronizing. */
  droppedBytes: number;
  /** True if a frame exceeded protocol bounds or failed framing validation. */
  malformedCount: number;
}

export interface DeviceSessionContext {
  imei: string | null;
  protocol: string;
  authenticated: boolean;
}

export interface DeviceProtocol {
  /** Unique protocol identifier, e.g. "sim-v1", "gt06", "teltonika-codec8e". */
  readonly name: string;
  /** True only for non-production simulator protocols; blocked unless explicitly enabled. */
  readonly isSimulator: boolean;
  /** Default TCP port hint for documentation/ops. */
  readonly defaultPort: number;
  /** Maximum valid frame byte length; gateway drops frames exceeding this. */
  readonly maxFrameBytes: number;

  /**
   * Extract complete raw frames from an arbitrary TCP byte buffer.
   * Must be pure and resilient to split packets, coalesced packets, and garbage bytes.
   */
  extractFrames(buffer: Buffer): FrameExtractionResult;

  /**
   * Decode a single extracted frame. Throws or returns null on invalid CRC / malformed payload.
   * Must validate checksum before trusting any field.
   */
  decodeFrame(
    frame: Buffer,
    ctx: DeviceSessionContext,
  ): DecodedDeviceMessage | null;

  /**
   * Encode a normalized server-to-device command (e.g., engine cut-off / restore).
   * Return null if this protocol does not support the requested command type.
   */
  encodeCommand(command: DownlinkCommand): Buffer | null;
}

export class ProtocolRegistry {
  private readonly protocols = new Map<string, DeviceProtocol>();

  register(protocol: DeviceProtocol): void {
    if (this.protocols.has(protocol.name)) {
      throw new Error(`Protocol already registered: ${protocol.name}`);
    }
    this.protocols.set(protocol.name, protocol);
  }

  get(name: string): DeviceProtocol | undefined {
    return this.protocols.get(name);
  }

  require(name: string): DeviceProtocol {
    const protocol = this.protocols.get(name);
    if (!protocol) {
      throw new Error(`Unknown protocol: ${name}`);
    }
    return protocol;
  }

  list(): DeviceProtocol[] {
    return Array.from(this.protocols.values());
  }
}
