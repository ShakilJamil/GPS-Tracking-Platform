import crypto from "node:crypto";
import { hash, verify } from "@node-rs/argon2";

const ARGON2_OPTS = {
  memoryCost: 19_456, // OWASP minimum recommendation (19 MiB)
  timeCost: 2,
  parallelism: 1,
};

export async function hashSecret(plain: string): Promise<string> {
  return hash(plain, ARGON2_OPTS);
}

export async function verifySecret(storedHash: string, plain: string): Promise<boolean> {
  try {
    return await verify(storedHash, plain);
  } catch {
    return false;
  }
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

export function newUuid(): string {
  return crypto.randomUUID();
}
