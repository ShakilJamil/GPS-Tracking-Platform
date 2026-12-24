/**
 * Replay raw hex packet lines against a registered `DeviceProtocol` implementation.
 * Useful when validating real vendor packet captures before connecting live hardware.
 *
 * Usage:
 *   node scripts/replay-hex.mjs --protocol sim-v1 --hex "aa55..."
 */
import { Gt06nProtocol } from "../packages/protocol-gt06n/dist/index.js";
import { SimDeviceProtocol } from "../packages/protocol-sim/dist/index.js";
import { ProtocolRegistry } from "../packages/shared-types/dist/index.js";

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const protocolName = arg("protocol") ?? "gt06n";
const hexInput = arg("hex");
if (!hexInput) {
  console.error('Usage: node scripts/replay-hex.mjs --protocol gt06n|sim-v1 --hex "<hexbytes>"');
  process.exit(1);
}

const registry = new ProtocolRegistry();
registry.register(new Gt06nProtocol());
registry.register(new SimDeviceProtocol());
const protocol = registry.require(protocolName);

const cleaned = hexInput.replace(/[^0-9a-fA-F]/g, "");
if (cleaned.length % 2 !== 0) {
  console.error("Hex string must have even length");
  process.exit(1);
}

const buf = Buffer.from(cleaned, "hex");
const { frames, remainder, droppedBytes, malformedCount } = protocol.extractFrames(buf);
console.log({ protocol: protocol.name, frames: frames.length, remainderBytes: remainder.length, droppedBytes, malformedCount });

let ctx = { imei: null, protocol: protocol.name, authenticated: false };
for (const [idx, frame] of frames.entries()) {
  const decoded = protocol.decodeFrame(frame, ctx);
  console.log(`Frame #${idx + 1} (${frame.length}B):`, decoded);
  if (decoded?.kind === "login") {
    ctx = { imei: decoded.imei, protocol: protocol.name, authenticated: true };
  }
}
