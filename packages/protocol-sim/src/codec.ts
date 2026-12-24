/**
 * SIMULATOR-ONLY binary framing (`sim-v1`).
 *
 * WARNING: This is NOT a real hardware vendor protocol. Replace or add real
 * `DeviceProtocol` implementations once vendor documentation and packet
 * captures are supplied.
 *
 * Wire format:
 *   [0xAA][0x55][bodyLen:u16be][type:u8][seq:u16be][payload][crc16:u16be]
 *   - bodyLen = 1 (type) + 2 (seq) + payload.length
 *   - crc16   = CRC-16/CCITT-FALSE over [bodyLen..payload] (bytes 2 .. 4+bodyLen-1)
 */

export const SIM_HEADER_0 = 0xaa;
export const SIM_HEADER_1 = 0x55;
export const SIM_MIN_BODY_LEN = 3; // type (1) + seq (2)
export const SIM_MAX_FRAME_BYTES = 4096;

export const SimPacketType = {
  LOGIN: 0x01,
  POSITION: 0x02,
  HEARTBEAT: 0x03,
  ALARM: 0x04,
  COMMAND_ACK: 0x05,
  SERVER_ACK: 0x81,
  COMMAND: 0x82,
} as const;

export type SimPacketTypeValue =
  (typeof SimPacketType)[keyof typeof SimPacketType];

export function crc16Ccitt(data: Buffer): number {
  let crc = 0xffff;
  for (let i = 0; i < data.length; i++) {
    crc ^= (data[i] ?? 0) << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc;
}

export function encodeSimFrame(
  type: SimPacketTypeValue,
  seq: number,
  payload: Buffer,
): Buffer {
  const bodyLen = SIM_MIN_BODY_LEN + payload.length;
  const totalLen = 2 + 2 + bodyLen + 2;
  if (totalLen > SIM_MAX_FRAME_BYTES) {
    throw new Error(`sim-v1 frame exceeds max size: ${totalLen}`);
  }
  const buf = Buffer.allocUnsafe(totalLen);
  buf[0] = SIM_HEADER_0;
  buf[1] = SIM_HEADER_1;
  buf.writeUInt16BE(bodyLen, 2);
  buf[4] = type;
  buf.writeUInt16BE(seq & 0xffff, 5);
  payload.copy(buf, 7);
  const crc = crc16Ccitt(buf.subarray(2, 4 + bodyLen));
  buf.writeUInt16BE(crc, 4 + bodyLen);
  return buf;
}

export interface ParsedSimFrame {
  type: number;
  seq: number;
  payload: Buffer;
}

export function parseSimFrame(frame: Buffer): ParsedSimFrame | null {
  if (frame.length < 2 + 2 + SIM_MIN_BODY_LEN + 2) return null;
  if (frame[0] !== SIM_HEADER_0 || frame[1] !== SIM_HEADER_1) return null;
  const bodyLen = frame.readUInt16BE(2);
  if (bodyLen < SIM_MIN_BODY_LEN) return null;
  const expectedTotal = 2 + 2 + bodyLen + 2;
  if (frame.length !== expectedTotal) return null;

  const receivedCrc = frame.readUInt16BE(4 + bodyLen);
  const computedCrc = crc16Ccitt(frame.subarray(2, 4 + bodyLen));
  if (receivedCrc !== computedCrc) return null;

  return {
    type: frame[4] ?? 0,
    seq: frame.readUInt16BE(5),
    payload: frame.subarray(7, 4 + bodyLen),
  };
}

export function encodeServerAck(seq: number, ackedType: number, ok: boolean): Buffer {
  const payload = Buffer.from([ackedType, ok ? 1 : 0]);
  return encodeSimFrame(SimPacketType.SERVER_ACK, seq, payload);
}

/** Generate a valid Luhn 15-digit IMEI for simulator testing. */
export function makeTestImei(prefix14: string): string {
  if (!/^\d{14}$/.test(prefix14)) {
    throw new Error(`prefix14 must be 14 digits, got: ${prefix14}`);
  }
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    let digit = Number(prefix14[i]);
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  const check = (10 - (sum % 10)) % 10;
  return `${prefix14}${check}`;
}
