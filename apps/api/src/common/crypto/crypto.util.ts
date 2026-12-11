import * as argon2 from 'argon2';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

const API_KEY_PREFIX = 'sh_live_';
const API_KEY_DISPLAY_PREFIX_LENGTH = 12;

export async function hashPassword(plain: string): Promise<string> {
  return argon2.hash(plain, {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 1,
  });
}

export async function verifyPassword(
  hash: string,
  plain: string,
): Promise<boolean> {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function generateSecureToken(byteLength = 32): string {
  return randomBytes(byteLength).toString('hex');
}

export interface GeneratedApiKey {
  plainTextKey: string;
  keyPrefix: string;
  keyHash: string;
}

export function generateApiKey(): GeneratedApiKey {
  const secretPart = randomBytes(24).toString('hex');
  const plainTextKey = `${API_KEY_PREFIX}${secretPart}`;
  return {
    plainTextKey,
    keyPrefix: plainTextKey.slice(0, API_KEY_DISPLAY_PREFIX_LENGTH),
    keyHash: sha256Hex(plainTextKey),
  };
}

export function safeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function resolveEncryptionKey(hexKey: string): Buffer {
  const buf = Buffer.from(hexKey.trim(), 'hex');
  if (buf.length !== 32) {
    throw new Error(
      'WEBHOOK_ENCRYPTION_KEY must be a 64-character hex string (32 bytes)',
    );
  }
  return buf;
}

export function encryptAesGcm(plainText: string, hexKey: string): string {
  const key = resolveEncryptionKey(hexKey);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plainText, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptAesGcm(payload: string, hexKey: string): string {
  const key = resolveEncryptionKey(hexKey);
  const parts = payload.split(':');
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted secret format');
  }
  const [ivHex, tagHex, dataHex] = parts;
  const decipher = createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(ivHex, 'hex'),
  );
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}
