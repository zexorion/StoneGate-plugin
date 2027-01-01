import { CURRENT_SETTINGS_VERSION, DEFAULT_SETTINGS, createDefaultRootPath } from "../constants";
import { ProtectedPath, StoneGateSettings } from "../types";
import { isRootPath, normalizeNonEmptyString, normalizeProtectedPath } from "../utils/paths";

function toBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function toNonNegativeNumber(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return value;
  }
  return fallback;
}

function toNonNegativeInteger(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.floor(value);
  }
  return fallback;
}

function toClampedNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.min(max, Math.max(min, value));
  }
  return fallback;
}

function sanitizeProtectedPath(raw: unknown, index: number): ProtectedPath | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.path !== "string") {
    return null;
  }

  const normalizedPath = normalizeProtectedPath(obj.path);
  const root = isRootPath(normalizedPath);

  const rawId = normalizeNonEmptyString(obj.id);
  const id = root
    ? (rawId || "default")
    : (rawId && rawId !== "default" ? rawId : `path-${index}`);
  const enableGhostMode = root ? false : toBoolean(obj.enableGhostMode, false);
  const showInUnlockMenu = enableGhostMode ? true : toBoolean(obj.showInUnlockMenu, false);

  return {
    id,
    path: normalizedPath,
    label: normalizeNonEmptyString(obj.label),
    timeoutMinutes: toNonNegativeNumber(obj.timeoutMinutes, 3),
    lastUnlocked: typeof obj.lastUnlocked === "number" && Number.isFinite(obj.lastUnlocked) ? obj.lastUnlocked : undefined,
    // Preserve half-present hash/salt pairs intentionally so runtime fails closed instead of silently unlocking.
    passwordHash: normalizeNonEmptyString(obj.passwordHash),
    passwordSalt: normalizeNonEmptyString(obj.passwordSalt),
    passwordHint: normalizeNonEmptyString(obj.passwordHint),
    showHint: toBoolean(obj.showHint, false),
    enableGhostMode,
    showInUnlockMenu,
  };
}

export function validateAndNormalizeSettings(raw: unknown): StoneGateSettings {
  const source: Record<string, unknown> =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};

  const seenPaths = new Set<string>();
  const sanitizedPaths: ProtectedPath[] = [];

  if (Array.isArray(source.protectedPaths)) {
    source.protectedPaths.forEach((entry, index) => {
      const sanitized = sanitizeProtectedPath(entry, index);
      if (!sanitized) return;
      if (seenPaths.has(sanitized.path)) return;
      seenPaths.add(sanitized.path);
      sanitizedPaths.push(sanitized);
    });
  }

  // Always guarantee a root "/" path so lockOnStartup and "Lock vault now" cannot silently fail.
  if (!seenPaths.has("/")) {
    sanitizedPaths.unshift(createDefaultRootPath());
  }

  return {
    settingsVersion: CURRENT_SETTINGS_VERSION,
    enabled: toBoolean(source.enabled, DEFAULT_SETTINGS.enabled),
    // Preserve half-present credentials so runtime detects corruption and fails closed.
    passwordHash: normalizeNonEmptyString(source.passwordHash),
    passwordSalt: normalizeNonEmptyString(source.passwordSalt),
    passwordHint: normalizeNonEmptyString(source.passwordHint),
    showMasterHint: toBoolean(source.showMasterHint, DEFAULT_SETTINGS.showMasterHint),
    protectedPaths: sanitizedPaths,
    lockOnStartup: toBoolean(source.lockOnStartup, DEFAULT_SETTINGS.lockOnStartup),
    lockOnBlur: toBoolean(source.lockOnBlur, DEFAULT_SETTINGS.lockOnBlur),
    blurGracePeriodSeconds: toNonNegativeNumber(source.blurGracePeriodSeconds, DEFAULT_SETTINGS.blurGracePeriodSeconds),
    intruderAlert: toBoolean(source.intruderAlert, DEFAULT_SETTINGS.intruderAlert),
    maxFailedAttempts: toNonNegativeInteger(source.maxFailedAttempts, DEFAULT_SETTINGS.maxFailedAttempts),
    lockoutDurationSeconds: toNonNegativeNumber(source.lockoutDurationSeconds, DEFAULT_SETTINGS.lockoutDurationSeconds),
    failedAttempts: toNonNegativeInteger(source.failedAttempts, DEFAULT_SETTINGS.failedAttempts),
    totalIntruderAttempts: toNonNegativeInteger(source.totalIntruderAttempts, DEFAULT_SETTINGS.totalIntruderAttempts),
    lockoutUntil: toNonNegativeNumber(source.lockoutUntil, DEFAULT_SETTINGS.lockoutUntil),
    recoveryCodeHash: normalizeNonEmptyString(source.recoveryCodeHash),
    recoveryCodeSalt: normalizeNonEmptyString(source.recoveryCodeSalt),
    showStoneGateTitle: toBoolean(source.showStoneGateTitle, DEFAULT_SETTINGS.showStoneGateTitle),
    customTitle: normalizeNonEmptyString(source.customTitle),
    showFullTitleBar: toBoolean(source.showFullTitleBar, DEFAULT_SETTINGS.showFullTitleBar),
    unlockMenuPasswordHash: normalizeNonEmptyString(source.unlockMenuPasswordHash),
    unlockMenuPasswordSalt: normalizeNonEmptyString(source.unlockMenuPasswordSalt),
    unlockMenuPasswordHint: normalizeNonEmptyString(source.unlockMenuPasswordHint),
    keepGhostPathsHiddenOnMasterUnlock: toBoolean(
      source.keepGhostPathsHiddenOnMasterUnlock,
      DEFAULT_SETTINGS.keepGhostPathsHiddenOnMasterUnlock
    ),
    unlockMenuDirectUnlock: toBoolean(
      source.unlockMenuDirectUnlock,
      DEFAULT_SETTINGS.unlockMenuDirectUnlock
    ),
    customBackgroundUrl: typeof source.customBackgroundUrl === "string" ? source.customBackgroundUrl.trim() : "",
    customBackgroundBlurPx: toClampedNumber(
      source.customBackgroundBlurPx,
      2,
      10,
      DEFAULT_SETTINGS.customBackgroundBlurPx
    ),
    language: normalizeNonEmptyString(source.language)?.toLowerCase() ?? DEFAULT_SETTINGS.language,
  };
}
