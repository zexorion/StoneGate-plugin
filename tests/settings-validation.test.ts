import { describe, expect, it } from "vitest";
import { CURRENT_SETTINGS_VERSION } from "../src/constants";
import { validateAndNormalizeSettings } from "../src/settings/settings-validation";

describe("validateAndNormalizeSettings", () => {
  it("returns safe defaults when input is null or malformed", () => {
    const s = validateAndNormalizeSettings(null);
    expect(s.settingsVersion).toBe(CURRENT_SETTINGS_VERSION);
    expect(s.enabled).toBe(false);
    expect(s.keepGhostPathsHiddenOnMasterUnlock).toBe(true);
    expect(s.unlockMenuDirectUnlock).toBe(false);
    expect(s.showFullTitleBar).toBe(false);
    expect(s.language).toBe("auto");
    expect(s.protectedPaths).toHaveLength(1);
    expect(s.protectedPaths[0].path).toBe("/");
  });

  it("normalizes language setting values", () => {
    expect(validateAndNormalizeSettings({ language: " AR " }).language).toBe("ar");
    expect(validateAndNormalizeSettings({ language: "" }).language).toBe("auto");
  });

  it("restores a root '/' path if deleted from data.json", () => {
    const s = validateAndNormalizeSettings({
      enabled: true,
      protectedPaths: [
        { id: "p1", path: "Secret/", timeoutMinutes: 5, showHint: false },
      ],
    });
    expect(s.protectedPaths.map((p) => p.path)).toEqual(["/", "Secret"]);
  });

  it("normalizes trailing slashes, deduplicates paths, and disables Ghost Mode on root", () => {
    const s = validateAndNormalizeSettings({
      protectedPaths: [
        { id: "default", path: "///", timeoutMinutes: 0, showHint: false, enableGhostMode: true },
        { id: "p1", path: "Secret/", timeoutMinutes: 0, showHint: false, enableGhostMode: true },
        { id: "p2", path: "/Secret", timeoutMinutes: 10, showHint: false },
      ],
    });

    expect(s.protectedPaths).toHaveLength(2);
    expect(s.protectedPaths[0].path).toBe("/");
    expect(s.protectedPaths[0].enableGhostMode).toBe(false);
    expect(s.protectedPaths[0].timeoutMinutes).toBe(0);

    expect(s.protectedPaths[1].path).toBe("Secret");
    expect(s.protectedPaths[1].timeoutMinutes).toBe(0);
    expect(s.protectedPaths[1].enableGhostMode).toBe(true);
    expect(s.protectedPaths[1].showInUnlockMenu).toBe(true);
  });

  it("clamps numeric settings and rejects invalid values", () => {
    const s = validateAndNormalizeSettings({
      blurGracePeriodSeconds: -5,
      maxFailedAttempts: -1,
      lockoutDurationSeconds: Number.NaN,
      customBackgroundBlurPx: 99,
      protectedPaths: [
        { id: "default", path: "/", timeoutMinutes: -3, showHint: false },
      ],
    });

    expect(s.blurGracePeriodSeconds).toBe(3);
    expect(s.maxFailedAttempts).toBe(3);
    expect(s.lockoutDurationSeconds).toBe(60);
    expect(s.customBackgroundBlurPx).toBe(10);
    expect(s.protectedPaths[0].timeoutMinutes).toBe(3);
  });

  it("preserves corrupted half-credentials so runtime fails closed instead of unlocking", () => {
    const s = validateAndNormalizeSettings({
      enabled: true,
      passwordHash: "only-hash-no-salt",
      unlockMenuPasswordSalt: "only-salt-no-hash",
    });

    expect(s.passwordHash).toBe("only-hash-no-salt");
    expect(s.passwordSalt).toBeUndefined();
    expect(s.unlockMenuPasswordHash).toBeUndefined();
    expect(s.unlockMenuPasswordSalt).toBe("only-salt-no-hash");
  });
});
