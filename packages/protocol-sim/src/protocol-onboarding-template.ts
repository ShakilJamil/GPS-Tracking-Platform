import type {
  DecodedDeviceMessage,
  DeviceProtocol,
  DeviceSessionContext,
  DownlinkCommand,
  FrameExtractionResult,
} from "@gps/shared-types";

/**
 * TEMPLATE ONLY — DO NOT REGISTER IN PRODUCTION.
 *
 * Copy this file once you supply:
 *   1. Exact device model & firmware version
 *   2. Vendor protocol specification (framing, endianness, BCD/hex, checksum)
 *   3. Raw hex packet captures for: login, live position, buffered position,
 *      heartbeat, alarm, downlink command (cut-off & restore), command ACK/NACK
 *
 * Never invent vendor byte offsets or command strings.
 */
export class VendorProtocolTemplate implements DeviceProtocol {
  readonly name = "vendor-unimplemented";
  readonly isSimulator = false;
  readonly defaultPort = 5023;
  readonly maxFrameBytes = 1024;

  extractFrames(_buffer: Buffer): FrameExtractionResult {
    throw new Error(
      "Vendor protocol framing not implemented yet. Provide protocol doc + raw hex captures first.",
    );
  }

  decodeFrame(
    _frame: Buffer,
    _ctx: DeviceSessionContext,
  ): DecodedDeviceMessage | null {
    throw new Error(
      "Vendor protocol decoder not implemented yet. Provide protocol doc + raw hex captures first.",
    );
  }

  encodeCommand(_command: DownlinkCommand): Buffer | null {
    throw new Error(
      "Vendor command encoder not implemented yet. Provide cut-off/restore command spec + ACK hex first.",
    );
  }
}
