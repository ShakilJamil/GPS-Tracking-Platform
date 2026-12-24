/**
 * Concox / Jimi IoT GT06N binary framing & CRC-ITU (CRC-16/X.25) utilities.
 *
 * Frame layout:
 *   Short:    [0x78 0x78][len:u8][proto:u8][content][serial:u16be][crc:u16be][0x0D 0x0A]
 *   Extended: [0x79 0x79][len:u16be][proto:u8][content][serial:u16be][crc:u16be][0x0D 0x0A]
 *
 * CRC-ITU spans from `len` byte(s) through the end of `serial`.
 */

export const GT06_SHORT_HEADER_0 = 0x78;
export const GT06_SHORT_HEADER_1 = 0x78;
export const GT06_LONG_HEADER_0 = 0x79;
export const GT06_LONG_HEADER_1 = 0x79;
export const GT06_STOP_0 = 0x0d;
export const GT06_STOP_1 = 0x0a;

export const Gt06ProtocolNumber = {
  LOGIN: 0x01,
  LOCATION: 0x12,
  HEARTBEAT: 0x13,
  COMMAND_RESPONSE: 0x15,
  ALARM: 0x16,
  LOCATION_EXT: 0x22,
  ALARM_EXT: 0x26,
  ONLINE_COMMAND: 0x80,
} as const;

/**
 * CRC-16/X.25 (CRC-ITU): reflected polynomial 0x8408, init 0xFFFF, xorOut 0xFFFF.
 */
export function crc16Itu(data: Buffer): number {
  let crc = 0xffff;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i] ?? 0;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x0001) !== 0) {
        crc = (crc >>> 1) ^ 0x8408;
      } else {
        crc >>>= 1;
      }
    }
  }
  return (~crc) & 0xffff;
}

export function encodeGt06ShortFrame(
  protocolNumber: number,
  serial: number,
  content: Buffer = Buffer.alloc(0),
): Buffer {
  // len counts: protocol (1) + content (N) + serial (2) + crc (2)
  const len = 1 + content.length + 2 + 2;
  if (len > 255) {
    throw new Error(`GT06 short frame length overflow: ${len}`);
  }
  const buf = Buffer.allocUnsafe(2 + 1 + len + 2);
  buf[0] = GT06_SHORT_HEADER_0;
  buf[1] = GT06_SHORT_HEADER_1;
  buf[2] = len;
  buf[3] = protocolNumber;
  content.copy(buf, 4);
  const serialOffset = 4 + content.length;
  buf.writeUInt16BE(serial & 0xffff, serialOffset);
  const crc = crc16Itu(buf.subarray(2, serialOffset + 2));
  buf.writeUInt16BE(crc, serialOffset + 2);
  buf[serialOffset + 4] = GT06_STOP_0;
  buf[serialOffset + 5] = GT06_STOP_1;
  return buf;
}

export function encodeGt06ServerAck(protocolNumber: number, serial: number): Buffer {
  return encodeGt06ShortFrame(protocolNumber, serial);
}

export function decodeBcdImei(bytes: Buffer): string | null {
  if (bytes.length !== 8) return null;
  let digits = "";
  for (let i = 0; i < 8; i++) {
    const b = bytes[i] ?? 0;
    const hi = (b >>> 4) & 0x0f;
    const lo = b & 0x0f;
    if (hi > 9 || lo > 9) return null;
    digits += `${hi}${lo}`;
  }
  // GT06 encodes 15-digit IMEI right-aligned in 16 BCD nibbles with leading '0'.
  return digits.startsWith("0") ? digits.slice(1) : digits.slice(0, 15);
}

export function encodeBcdImei(imei15: string): Buffer {
  if (!/^\d{15}$/.test(imei15)) {
    throw new Error(`Expected 15-digit IMEI, got: ${imei15}`);
  }
  const padded = `0${imei15}`;
  const out = Buffer.allocUnsafe(8);
  for (let i = 0; i < 8; i++) {
    const hi = Number(padded[i * 2]);
    const lo = Number(padded[i * 2 + 1]);
    out[i] = (hi << 4) | lo;
  }
  return out;
}

export interface ParsedGt06Frame {
  isExtended: boolean;
  protocolNumber: number;
  content: Buffer;
  serial: number;
}

export function parseGt06Frame(frame: Buffer): ParsedGt06Frame | null {
  if (frame.length < 10) return null;
  const h0 = frame[0];
  const h1 = frame[1];
  const isShort = h0 === GT06_SHORT_HEADER_0 && h1 === GT06_SHORT_HEADER_1;
  const isExtended = h0 === GT06_LONG_HEADER_0 && h1 === GT06_LONG_HEADER_1;
  if (!isShort && !isExtended) return null;

  if (frame[frame.length - 2] !== GT06_STOP_0 || frame[frame.length - 1] !== GT06_STOP_1) {
    return null;
  }

  const lenBytes = isShort ? 1 : 2;
  const declaredLen = isShort ? (frame[2] ?? 0) : frame.readUInt16BE(2);
  if (declaredLen < 5) return null; // proto(1) + serial(2) + crc(2)
  const expectedTotal = 2 + lenBytes + declaredLen + 2;
  if (frame.length !== expectedTotal) return null;

  const crcOffset = frame.length - 4;
  const receivedCrc = frame.readUInt16BE(crcOffset);
  const computedCrc = crc16Itu(frame.subarray(2, crcOffset));
  if (receivedCrc !== computedCrc) return null;

  const protoOffset = 2 + lenBytes;
  const serialOffset = crcOffset - 2;

  return {
    isExtended,
    protocolNumber: frame[protoOffset] ?? 0,
    content: frame.subarray(protoOffset + 1, serialOffset),
    serial: frame.readUInt16BE(serialOffset),
  };
}
