import { describe, expect, it } from "vitest";
import {
  escapeCssUrl,
  hasCorruptedCredential,
  hasValidCredential,
  isRootPath,
  isValidBase64,
  normalizeProtectedPath,
  resolveEffectiveCredential,
  validatePasswordInput,
} from "../src/utils/paths";

const VALID_HASH = "bWFzdGVyLWhhc2g=";
const VALID_SALT = "bWFzdGVyLXNhbHQ=";
const PATH_HASH = "cGF0aC1oYXNo";
const PATH_SALT = "cGF0aC1zYWx0";

describe("normalizeProtectedPath", () => {
  it("normalizes root variants to '/'", () => {
    expect(normalizeProtectedPath("")).toBe("/");
    expect(normalizeProtectedPath("/")).toBe("/");
    expect(normalizeProtectedPath("///")).toBe("/");
    expect(normalizeProtectedPath("  /  ")).toBe("/");
  });

  it("strips leading/trailing slashes and collapses repeated slashes", () => {
    expect(normalizeProtectedPath("Secret/")).toBe("Secret");
    expect(normalizeProtectedPath("/Secret/")).toBe("Secret");
    expect(normalizeProtectedPath("/Secret//Sub///note.md/")).toBe("Secret/Sub/note.md");
  });

  it("converts Windows backslashes to forward slashes", () => {
    expect(normalizeProtectedPath("Secret\\Sub\\note.md")).toBe("Secret/Sub/note.md");
    expect(normalizeProtectedPath("\\Secret\\")).toBe("Secret");
  });

  it("detects root paths consistently", () => {
    expect(isRootPath("/")).toBe(true);
    expect(isRootPath("")).toBe(true);
    expect(isRootPath("Secret")).toBe(false);
  });
});

describe("credential helpers (fail-closed)", () => {
  it("validates Base64 format strictly", () => {
    expect(isValidBase64(VALID_HASH)).toBe(true);
    expect(isValidBase64("not-base64!!!")).toBe(false);
    expect(isValidBase64("abc")).toBe(false);
    expect(isValidBase64("")).toBe(false);
  });

  it("validates complete Base64 pairs and detects corrupted half-pairs or malformed Base64", () => {
    expect(hasValidCredential(VALID_HASH, VALID_SALT)).toBe(true);
    expect(hasCorruptedCredential(VALID_HASH, VALID_SALT)).toBe(false);

    expect(hasValidCredential(VALID_HASH, undefined)).toBe(false);
    expect(hasCorruptedCredential(VALID_HASH, undefined)).toBe(true);

    expect(hasValidCredential(undefined, VALID_SALT)).toBe(false);
    expect(hasCorruptedCredential(undefined, VALID_SALT)).toBe(true);

    expect(hasValidCredential("not-valid-base64!!!", VALID_SALT)).toBe(false);
    expect(hasCorruptedCredential("not-valid-base64!!!", VALID_SALT)).toBe(true);

    expect(hasValidCredential(undefined, undefined)).toBe(false);
    expect(hasCorruptedCredential(undefined, undefined)).toBe(false);
  });

  it("never mixes a path passwordHash with master passwordSalt", () => {
    const res = resolveEffectiveCredential(
      { passwordHash: PATH_HASH, passwordSalt: undefined },
      { passwordHash: VALID_HASH, passwordSalt: VALID_SALT }
    );
    expect(res).toEqual({ status: "corrupted", source: "path" });
  });

  it("marks invalid Base64 credential pairs as corrupted", () => {
    const res = resolveEffectiveCredential(
      { passwordHash: "%%%bad%%%", passwordSalt: "%%%bad%%%" },
      { passwordHash: VALID_HASH, passwordSalt: VALID_SALT }
    );
    expect(res).toEqual({ status: "corrupted", source: "path" });
  });

  it("resolves valid path credential over master credential", () => {
    const res = resolveEffectiveCredential(
      { passwordHash: PATH_HASH, passwordSalt: PATH_SALT },
      { passwordHash: VALID_HASH, passwordSalt: VALID_SALT }
    );
    expect(res).toEqual({
      status: "valid",
      source: "path",
      hash: PATH_HASH,
      salt: PATH_SALT,
    });
  });

  it("falls back to master credential only when path has no custom credential fields", () => {
    const validMaster = resolveEffectiveCredential(
      { passwordHash: undefined, passwordSalt: undefined },
      { passwordHash: VALID_HASH, passwordSalt: VALID_SALT }
    );
    expect(validMaster).toEqual({
      status: "valid",
      source: "master",
      hash: VALID_HASH,
      salt: VALID_SALT,
    });

    const corruptedMaster = resolveEffectiveCredential(
      { passwordHash: undefined, passwordSalt: undefined },
      { passwordHash: VALID_HASH, passwordSalt: undefined }
    );
    expect(corruptedMaster).toEqual({ status: "corrupted", source: "master" });
  });

  it("returns none when neither path nor master has credentials", () => {
    expect(resolveEffectiveCredential(null, {})).toEqual({ status: "none" });
  });
});

describe("escapeCssUrl", () => {
  it("escapes single quotes, parens, backslashes, and strips newlines", () => {
    expect(escapeCssUrl("app://local/John's (bg).jpg")).toBe(
      "app://local/John\\'s \\(bg\\).jpg"
    );
    expect(escapeCssUrl("https://example.com/a\nb.png")).toBe(
      "https://example.com/ab.png"
    );
  });
});

describe("validatePasswordInput", () => {
  it("accepts valid printable ASCII and UTF-8 passwords (Arabic, accents, CJK, emoji)", () => {
    expect(validatePasswordInput("pass")).toBeNull();
    expect(validatePasswordInput("P@ss w0rd! #123")).toBeNull();
    expect(validatePasswordInput("كلمةمرور")).toBeNull();
    expect(validatePasswordInput("Über-Mot-éè!")).toBeNull();
    expect(validatePasswordInput("パスワード123")).toBeNull();
    expect(validatePasswordInput("🔐🔑🛡️✨")).toBeNull();
  });

  it("rejects short, overly long, and control-character passwords", () => {
    expect(validatePasswordInput("abc")).not.toBeNull();
    // 2 surrogate-pair emoji have UTF-16 length 4, but only 2 characters -> must be rejected as too short
    expect(validatePasswordInput("🔐🔐")).not.toBeNull();
    // Decomposed NFD "e\u0301ab" is visually 3 characters ("éab") -> rejected after NFC normalization
    expect(validatePasswordInput("e\u0301ab")).not.toBeNull();
    expect(validatePasswordInput("a".repeat(257))).not.toBeNull();
    expect(validatePasswordInput("ab\x00cd")).not.toBeNull();
    expect(validatePasswordInput("ab\ncd")).not.toBeNull();
    expect(validatePasswordInput("ab\tcd")).not.toBeNull();
    expect(validatePasswordInput("ab\x7fcd")).not.toBeNull();
    expect(validatePasswordInput("ab\u0085cd")).not.toBeNull();
  });
});
