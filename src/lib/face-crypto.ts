/**
 * Encrypts a person's face numbers before they reach the database (AES-256-GCM). The key is derived
 * from BETTER_AUTH_SECRET, so a copy of the database alone does not give the faces away. If that secret
 * is ever changed, the faces can no longer be read and everyone registers again.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { FACE_NUMBERS } from "./face-match.ts";

const VERSION = 1;

function key(): Buffer {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error("BETTER_AUTH_SECRET is not set.");
  return Buffer.from(hkdfSync("sha256", secret, "exclusive-solutions-erp", "face-templates-v1", 32));
}

/** `userId` is bound into the result, so one person's row cannot be copied onto another's. */
export function sealFaces(faces: readonly ArrayLike<number>[], userId: string): Uint8Array<ArrayBuffer> {
  const plain = Buffer.from(Float32Array.from(faces.flatMap((face) => Array.from(face))).buffer);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(userId));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return new Uint8Array(Buffer.concat([Buffer.from([VERSION]), iv, cipher.getAuthTag(), body]));
}

/** The faces, or null when they cannot be read (the secret changed, or the row was tampered with). */
export function openFaces(sealed: Uint8Array, userId: string): Float32Array[] | null {
  const bytes = Buffer.from(sealed);
  if (bytes.length < 29 || bytes[0] !== VERSION) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key(), bytes.subarray(1, 13));
    decipher.setAAD(Buffer.from(userId));
    decipher.setAuthTag(bytes.subarray(13, 29));
    const plain = new Uint8Array(Buffer.concat([decipher.update(bytes.subarray(29)), decipher.final()]));
    const numbers = new Float32Array(plain.buffer);
    return Array.from({ length: numbers.length / FACE_NUMBERS }, (_, i) => numbers.slice(i * FACE_NUMBERS, (i + 1) * FACE_NUMBERS));
  } catch {
    return null;
  }
}
