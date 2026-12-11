import { describe, expect, it } from "vitest";
import {
  decryptAesGcm,
  encryptAesGcm,
  generateApiKey,
  hashPassword,
  safeEqualHex,
  sha256Hex,
  verifyPassword,
} from "./crypto.util";

const TEST_HEX_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

describe("crypto.util", () => {
  it("hashes and verifies passwords with Argon2id", async () => {
    const hash = await hashPassword("super-secret-pass");
    expect(hash).toContain("$argon2id$");
    expect(await verifyPassword(hash, "super-secret-pass")).toBe(true);
    expect(await verifyPassword(hash, "wrong-password")).toBe(false);
    expect(await verifyPassword("not-a-valid-hash", "anything")).toBe(false);
  });

  it("generates unique sh_live_ API keys with matching SHA-256 hash and 12-char prefix", () => {
    const first = generateApiKey();
    const second = generateApiKey();

    expect(first.plainTextKey.startsWith("sh_live_")).toBe(true);
    expect(first.keyPrefix).toBe(first.plainTextKey.slice(0, 12));
    expect(first.keyHash).toBe(sha256Hex(first.plainTextKey));
    expect(first.plainTextKey).not.toBe(second.plainTextKey);
  });

  it("encrypts and decrypts secrets with AES-256-GCM and rejects tampering", () => {
    const cipherText = encryptAesGcm("whsec_test_secret_123", TEST_HEX_KEY);
    expect(cipherText).not.toContain("whsec_test_secret_123");
    expect(decryptAesGcm(cipherText, TEST_HEX_KEY)).toBe(
      "whsec_test_secret_123",
    );

    const tampered = `${cipherText.slice(0, -2)}ff`;
    expect(() => decryptAesGcm(tampered, TEST_HEX_KEY)).toThrow();
    expect(() => encryptAesGcm("secret", "too-short")).toThrow();
  });

  it("compares hex strings in constant time", () => {
    expect(safeEqualHex("abcdef", "abcdef")).toBe(true);
    expect(safeEqualHex("abcdef", "abcdeg")).toBe(false);
    expect(safeEqualHex("abc", "abcd")).toBe(false);
  });
});
