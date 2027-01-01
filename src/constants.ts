import { ProtectedPath, StoneGateSettings } from "./types";

export const CURRENT_SETTINGS_VERSION = 2;

export function createDefaultRootPath(): ProtectedPath {
  return {
    id: "default",
    path: "/",
    label: "Vault",
    timeoutMinutes: 3,
    showHint: false,
    enableGhostMode: false,
    showInUnlockMenu: false,
    lastUnlocked: undefined,
  };
}

export const DEFAULT_SETTINGS: StoneGateSettings = {
  settingsVersion: CURRENT_SETTINGS_VERSION,
  enabled: false,
  passwordHash: undefined,
  passwordSalt: undefined,
  passwordHint: undefined,
  showMasterHint: false,
  protectedPaths: [createDefaultRootPath()],
  lockOnStartup: true,
  lockOnBlur: false,
  blurGracePeriodSeconds: 3,
  intruderAlert: false,
  maxFailedAttempts: 3,
  lockoutDurationSeconds: 60,
  failedAttempts: 0,
  totalIntruderAttempts: 0,
  lockoutUntil: 0,
  recoveryCodeHash: undefined,
  recoveryCodeSalt: undefined,
  showStoneGateTitle: true,
  customTitle: undefined,
  showFullTitleBar: false,
  unlockMenuPasswordHash: undefined,
  unlockMenuPasswordSalt: undefined,
  unlockMenuPasswordHint: undefined,
  keepGhostPathsHiddenOnMasterUnlock: true,
  unlockMenuDirectUnlock: false,
  customBackgroundUrl: "",
  customBackgroundBlurPx: 10,
  language: "auto",
};
