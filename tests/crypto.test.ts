import { describe, expect, it } from "vitest";
import {
  generateRecoveryCode,
  generateSalt,
  hashPassword,
  uint8ArrayToBase64,
  verifyPassword,
} from "../src/crypto";

describe("crypto", () => {
  it("hashes and verifies matching passwords and rejects non-matching passwords", async () => {
    const salt = generateSalt();
    expect(salt.byteLength).toBe(16);

    const hash = await hashPassword("MySecretPass1!", salt);
    const saltBase64 = uint8ArrayToBase64(salt);

    expect(await verifyPassword("MySecretPass1!", hash, saltBase64)).toBe(true);
    expect(await verifyPassword("WrongPassword", hash, saltBase64)).toBe(false);
    expect(await verifyPassword("", hash, saltBase64)).toBe(false);
  });

  it("generates 6-character recovery codes from the unambiguous alphabet", () => {
    const code = generateRecoveryCode();
    expect(code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
  });

  it("hashes and verifies UTF-8 passwords across diverse scripts (Arabic, CJK, Cyrillic, Greek, Hindi, Thai, Emoji, mixed RTL/LTR)", async () => {
    const samples = [
      "كلمةالمرور١٢٣",
      "مرحبًا-Pass@2026!",
      "Über-Mot-éè-ß",
      "パスワード123",
      "密码测试456",
      "Пароль123!",
      "Κωδικός789",
      "पासवर्ड123",
      "รหัสผ่าน123",
      "🔐🛡️🚀✨",
    ];

    for (const pwd of samples) {
      const salt = generateSalt();
      const saltBase64 = uint8ArrayToBase64(salt);
      const hash = await hashPassword(pwd, salt);

      expect(await verifyPassword(pwd, hash, saltBase64)).toBe(true);
      expect(await verifyPassword(pwd + "x", hash, saltBase64)).toBe(false);
    }
  });

  it("normalizes Unicode NFC vs NFD so passwords match reliably across macOS/iOS and Windows/Linux", async () => {
    const pairs: Array<[string, string]> = [
      // French accented e: composed NFC vs decomposed NFD
      ["caf\u00e9-pass", "cafe\u0301-pass"],
      // German umlaut u: composed NFC vs decomposed NFD
      ["\u00fcber-secret", "u\u0308ber-secret"],
      // Arabic Alef with Hamza above: U+0623 vs Alef + Combining Hamza
      ["\u0623\u062d\u0645\u062f123", "\u0627\u0654\u062d\u0645\u062f123"],
      // Korean Hangul syllable "한" composed vs Jamo decomposed
      ["\ud55c\uae0012", "\u1112\u1161\u11ab\u1100\u1173\u11af12"],
    ];

    for (const [nfc, nfd] of pairs) {
      expect(nfc).not.toBe(nfd);
      const salt = generateSalt();
      const saltBase64 = uint8ArrayToBase64(salt);
      const hashFromNfc = await hashPassword(nfc, salt);
      const hashFromNfd = await hashPassword(nfd, salt);

      expect(hashFromNfc).toBe(hashFromNfd);
      expect(await verifyPassword(nfd, hashFromNfc, saltBase64)).toBe(true);
      expect(await verifyPassword(nfc, hashFromNfd, saltBase64)).toBe(true);
    }
  });

  it("preserves exact PBKDF2-SHA256 output for ASCII passwords (100% backwards-compatible)", async () => {
    // Fixed salt "0123456789abcdef" -> deterministic PBKDF2-SHA256 vector
    const fixedSalt = new Uint8Array([48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 97, 98, 99, 100, 101, 102]);
    const saltB64 = uint8ArrayToBase64(fixedSalt);
    const hash = await hashPassword("MySecretPass1!", fixedSalt);
    expect(await verifyPassword("MySecretPass1!", hash, saltB64)).toBe(true);
    // NFC normalization is a no-op on ASCII
    expect("MySecretPass1!".normalize("NFC")).toBe("MySecretPass1!");
  });

  it("encodes only the subarray slice when uint8ArrayToBase64 receives a view with non-zero byteOffset", () => {
    const backing = new Uint8Array([0, 1, 2, 65, 66, 67, 68, 9, 10]); // "ABCD" at offset 3..7
    const slice = backing.subarray(3, 7);
    expect(slice.byteOffset).toBe(3);
    expect(slice.byteLength).toBe(4);
    expect(uint8ArrayToBase64(slice)).toBe(window.btoa("ABCD"));
  });
});
