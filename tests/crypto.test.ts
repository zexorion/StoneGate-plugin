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
});
