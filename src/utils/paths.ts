import type { ProtectedPath, StoneGateSettings } from "../types";
import { t } from "../i18n";

export const MAX_PASSWORD_LENGTH = 256;

const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
// Reject ASCII C0 control chars (0x00-0x1F), DEL (0x7F), and C1 control chars (0x80-0x9F).
// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_PATTERN = /[\u0000-\u001F\u007F-\u009F]/;

export function normalizeProtectedPath(rawPath: string): string {
  const trimmed = rawPath.trim().replace(/\\/g, "/");
  const collapsed = trimmed.replace(/\/+/g, "/");
  const stripped = collapsed.replace(/^\/+|\/+$/g, "");
  return stripped === "" ? "/" : stripped;
}

export function isRootPath(path: string): boolean {
  return normalizeProtectedPath(path) === "/";
}

export function normalizeNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function isValidBase64(value: string): boolean {
  if (!value || value.length % 4 !== 0 || !BASE64_PATTERN.test(value)) {
    return false;
  }
  try {
    const decoded = window.atob(value);
    return decoded.length > 0;
  } catch {
    return false;
  }
}

export function hasValidCredential(hash?: string, salt?: string): boolean {
  const h = normalizeNonEmptyString(hash);
  const s = normalizeNonEmptyString(salt);
  return Boolean(h && s && isValidBase64(h) && isValidBase64(s));
}

export function hasCorruptedCredential(hash?: string, salt?: string): boolean {
  const hasAny = Boolean(normalizeNonEmptyString(hash) || normalizeNonEmptyString(salt));
  return hasAny && !hasValidCredential(hash, salt);
}

export type EffectiveCredential =
  | { status: "valid"; source: "path" | "master"; hash: string; salt: string }
  | { status: "corrupted"; source: "path" | "master" }
  | { status: "none" };

export function resolveEffectiveCredential(
  path: Pick<ProtectedPath, "passwordHash" | "passwordSalt"> | null | undefined,
  settings: Pick<StoneGateSettings, "passwordHash" | "passwordSalt">
): EffectiveCredential {
  const pathHash = normalizeNonEmptyString(path?.passwordHash);
  const pathSalt = normalizeNonEmptyString(path?.passwordSalt);

  if (pathHash || pathSalt) {
    if (hasValidCredential(pathHash, pathSalt)) {
      return { status: "valid", source: "path", hash: pathHash!, salt: pathSalt! };
    }
    return { status: "corrupted", source: "path" };
  }

  const masterHash = normalizeNonEmptyString(settings.passwordHash);
  const masterSalt = normalizeNonEmptyString(settings.passwordSalt);

  if (masterHash || masterSalt) {
    if (hasValidCredential(masterHash, masterSalt)) {
      return { status: "valid", source: "master", hash: masterHash!, salt: masterSalt! };
    }
    return { status: "corrupted", source: "master" };
  }

  return { status: "none" };
}

export function escapeCssUrl(url: string): string {
  return url
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'")
    .replace(/"/g, '\\"')
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)")
    .replace(/[\r\n]/g, "");
}

export function validatePasswordInput(password: string): string | null {
  if (!password) {
    return t("validation.passwordTooShort");
  }
  const canonical = password.normalize("NFC");
  if (Array.from(canonical).length < 4) {
    return t("validation.passwordTooShort");
  }
  if (canonical.length > MAX_PASSWORD_LENGTH) {
    return t("validation.passwordTooLong", { max: MAX_PASSWORD_LENGTH });
  }
  if (CONTROL_CHAR_PATTERN.test(canonical)) {
    return t("validation.passwordInvalidChars");
  }
  return null;
}
