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

  it("encodes only the subarray slice when uint8ArrayToBase64 receives a view with non-zero byteOffset", () => {
    const backing = new Uint8Array([0, 1, 2, 65, 66, 67, 68, 9, 10]); // "ABCD" at offset 3..7
    const slice = backing.subarray(3, 7);
    expect(slice.byteOffset).toBe(3);
    expect(slice.byteLength).toBe(4);
    expect(uint8ArrayToBase64(slice)).toBe(window.btoa("ABCD"));
  });
});
