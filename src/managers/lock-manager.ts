import { App, TAbstractFile } from "obsidian";
import { StoneGateSettings, ProtectedPath } from "../types";
import { createDefaultRootPath } from "../constants";
import { LockOverlay } from "../overlay";
import { IdleManager } from "./idle-manager";
import { GhostManager } from "./ghost-manager";
import {
  hasValidCredential,
  isRootPath,
  normalizeProtectedPath,
  resolveEffectiveCredential,
} from "../utils/paths";

type StateChangeCallback = (locked: boolean) => void;

interface IndexedPath {
  normalized: string;
  prefix: string;
  entry: ProtectedPath;
}

function isVaultRelativePath(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (/^(https?:\/\/|data:|app:\/\/|blob:|obsidian:\/\/)/i.test(trimmed)) return false;
  if (/^[a-zA-Z]:[\\/]/.test(trimmed) || trimmed.startsWith("\\\\") || trimmed.startsWith("/")) {
    return false;
  }
  return true;
}

function rewritePath(normalized: string, oldNorm: string, newNorm: string): string | null {
  if (normalized === oldNorm) return newNorm;
  if (normalized.startsWith(oldNorm + "/")) {
    return newNorm + normalized.slice(oldNorm.length);
  }
  return null;
}

export class LockManager {
  private app: App;
  private settings: StoneGateSettings;
  private overlay: LockOverlay;

  private idleManager: IdleManager;
  private ghostManager: GhostManager;

  // pathId -> timestamp when last unlocked
  private unlockedPaths: Map<string, number> = new Map();
  private previousFile: string | null = null;
  private isSettingsOpen = false;

  // Pre-indexed protected paths built on updateSettings() for O(n) zero-regex matching.
  private rootIndexed: ProtectedPath | null = null;
  private nonRootIndexed: IndexedPath[] = [];

  private onStateChangeCallbacks: StateChangeCallback[] = [];

  constructor(app: App, settings: StoneGateSettings, overlay: LockOverlay) {
    this.app = app;
    this.settings = settings;
    this.overlay = overlay;

    this.rebuildPathIndex();

    this.idleManager = new IdleManager(app, settings, {
      onIdleLock: () => {
        this.checkTimeouts();
      },
      onBlurLock: (currentFilePath: string | null) => {
        this.lockAll();

        if (currentFilePath) {
          this.triggerLock(currentFilePath);
        } else {
          const defaultPath = this.getRootPath();
          if (this.hasCredentialForPath(defaultPath)) {
            if (!this.overlay.isVisible()) {
              this.overlay.show(defaultPath, this.previousFile, (success) => {
                if (success) {
                  this.handleUnlockSuccess(defaultPath.id);
                }
              });
            }
          }
        }
      },
    });

    this.ghostManager = new GhostManager(settings, (path: string) => this.isLocked(path), app);
    this.rescheduleIdleTimer();
  }

  private rebuildPathIndex() {
    let root: ProtectedPath | null = null;
    const nonRoot: IndexedPath[] = [];

    for (const p of this.settings.protectedPaths) {
      const normalized = normalizeProtectedPath(p.path);
      if (normalized === "/") {
        if (!root) root = p;
      } else {
        nonRoot.push({
          normalized,
          prefix: normalized + "/",
          entry: p,
        });
      }
    }

    // Sort longest paths first (stable for ties) so the first match is always the most specific.
    nonRoot.sort((a, b) => b.normalized.length - a.normalized.length);

    this.rootIndexed = root;
    this.nonRootIndexed = nonRoot;
  }

  /**
   * Schedules a single timer for the earliest expiring unlocked path, or cancels timers completely
   * when no unlocked path has a positive idle timeout (zero background wakeups).
   */
  public rescheduleIdleTimer(now: number = Date.now()) {
    if (!this.settings.enabled || this.unlockedPaths.size === 0) {
      this.idleManager.scheduleNextCheck(null);
      return;
    }

    const lastActivity = this.idleManager.getLastActivityTime();
    let earliestRemainingMs = Infinity;

    for (const path of this.settings.protectedPaths) {
      if (path.timeoutMinutes <= 0) continue;
      if (!this.unlockedPaths.has(path.id)) continue;

      const timeoutMs = path.timeoutMinutes * 60_000;
      const remainingMs = timeoutMs - (now - lastActivity);
      if (remainingMs < earliestRemainingMs) {
        earliestRemainingMs = remainingMs;
      }
    }

    if (!Number.isFinite(earliestRemainingMs)) {
      this.idleManager.scheduleNextCheck(null);
    } else {
      this.idleManager.scheduleNextCheck(Math.max(0, earliestRemainingMs));
    }
  }

  public hasScheduledIdleTimer(): boolean {
    return this.idleManager.hasScheduledCheck();
  }

  public getRootPath(): ProtectedPath {
    return this.rootIndexed || this.settings.protectedPaths.find((p) => isRootPath(p.path)) || createDefaultRootPath();
  }

  public hasCredentialForPath(path: ProtectedPath): boolean {
    return resolveEffectiveCredential(path, this.settings).status !== "none";
  }

  public setSettingsOpen(open: boolean) {
    this.isSettingsOpen = open;
  }

  public handleUnlockSuccess(pathId: string) {
    this.idleManager.recordActivity();
    this.unlock(pathId);
    const unlockedPath = this.settings.protectedPaths.find((p) => p.id === pathId);

    // Only cascade when this path relies on the shared Master Password (no custom password fields).
    const unlockedHasCustomCredential = Boolean(unlockedPath?.passwordHash || unlockedPath?.passwordSalt);
    if (!unlockedPath || unlockedHasCustomCredential) {
      this.rescheduleIdleTimer();
      return;
    }

    if (this.settings.keepGhostPathsHiddenOnMasterUnlock) {
      // Unlocking a Ghost Mode path should not automatically reveal other Ghost Mode paths,
      // and unlocking a regular path should NEVER automatically reveal Ghost Mode paths.
      if (unlockedPath.enableGhostMode) {
        this.rescheduleIdleTimer();
        return;
      }
      for (const p of this.settings.protectedPaths) {
        const hasCustom = Boolean(p.passwordHash || p.passwordSalt);
        if (p.id !== pathId && !hasCustom && !p.enableGhostMode) {
          this.unlock(p.id);
        }
      }
    } else {
      // Legacy behavior: unlock every path sharing the Master Password.
      for (const p of this.settings.protectedPaths) {
        const hasCustom = Boolean(p.passwordHash || p.passwordSalt);
        if (p.id !== pathId && !hasCustom) {
          this.unlock(p.id);
        }
      }
    }
    this.rescheduleIdleTimer();
  }

  public unlockPathDirect(pathId: string) {
    this.idleManager.recordActivity();
    this.unlock(pathId);
    this.rescheduleIdleTimer();
  }

  updateSettings(settings: StoneGateSettings) {
    this.settings = settings;
    this.rebuildPathIndex();

    // Prune unlocked path IDs for paths that were removed.
    const validIds = new Set(settings.protectedPaths.map((p) => p.id));
    for (const id of Array.from(this.unlockedPaths.keys())) {
      if (!validIds.has(id)) {
        this.unlockedPaths.delete(id);
      }
    }

    this.idleManager.updateSettings(settings);
    this.ghostManager.updateSettings(settings);
    this.checkTimeouts();

    if (!this.isSettingsOpen) {
      this.enforceLockOnActiveFile();
    }
  }

  /**
   * Synchronizes protected paths, previousFile, and vault-relative customBackgroundUrl when a file or folder
   * is renamed/moved inside Obsidian. Idempotent across multi-event folder renames; fail-closed on path collisions.
   * Returns true if settings were modified and should be persisted.
   */
  public handlePathRename(oldPath: string, newPath: string): boolean {
    const oldNorm = normalizeProtectedPath(oldPath);
    const newNorm = normalizeProtectedPath(newPath);
    if (isRootPath(oldNorm) || isRootPath(newNorm) || oldNorm === newNorm) {
      return false;
    }

    // Update previousFile even if no protected path changed.
    if (this.previousFile) {
      const rewrittenPrev = rewritePath(normalizeProtectedPath(this.previousFile), oldNorm, newNorm);
      if (rewrittenPrev) {
        this.previousFile = rewrittenPrev;
      }
    }

    let settingsChanged = false;

    // Update vault-relative customBackgroundUrl if the wallpaper file (or its parent folder) was renamed.
    if (this.settings.customBackgroundUrl && isVaultRelativePath(this.settings.customBackgroundUrl)) {
      const bgNorm = normalizeProtectedPath(this.settings.customBackgroundUrl);
      const rewrittenBg = rewritePath(bgNorm, oldNorm, newNorm);
      if (rewrittenBg && rewrittenBg !== bgNorm) {
        this.settings.customBackgroundUrl = rewrittenBg;
        settingsChanged = true;
      }
    }

    // Map existing paths by normalized path for collision detection.
    const byNormPath = new Map<string, ProtectedPath>();
    for (const entry of this.settings.protectedPaths) {
      byNormPath.set(normalizeProtectedPath(entry.path), entry);
    }

    const removedIds = new Set<string>();
    const collisionLockIds = new Set<string>();

    for (const entry of this.settings.protectedPaths) {
      const entryNorm = normalizeProtectedPath(entry.path);
      if (isRootPath(entryNorm)) continue;

      const updated = rewritePath(entryNorm, oldNorm, newNorm);
      if (!updated || updated === entryNorm) continue;

      settingsChanged = true;
      const existingTarget = byNormPath.get(updated);

      if (existingTarget && existingTarget !== entry) {
        // Fail-closed merge: keep stricter Ghost Mode and preserve a valid custom credential without failing open.
        existingTarget.enableGhostMode = Boolean(existingTarget.enableGhostMode || entry.enableGhostMode);
        existingTarget.showInUnlockMenu = existingTarget.enableGhostMode
          ? true
          : Boolean(existingTarget.showInUnlockMenu || entry.showInUnlockMenu);

        const targetHasValidCustom = hasValidCredential(existingTarget.passwordHash, existingTarget.passwordSalt);
        const movedHasAnyCustom = Boolean(entry.passwordHash || entry.passwordSalt);
        if (!targetHasValidCustom && movedHasAnyCustom) {
          existingTarget.passwordHash = entry.passwordHash;
          existingTarget.passwordSalt = entry.passwordSalt;
          if (!existingTarget.passwordHint && entry.passwordHint) {
            existingTarget.passwordHint = entry.passwordHint;
            existingTarget.showHint = entry.showHint;
          }
        }

        if (!existingTarget.label && entry.label) {
          existingTarget.label = entry.label;
        }

        // Preserve the stricter (shorter positive) idle timeout on collision.
        if (entry.timeoutMinutes > 0) {
          existingTarget.timeoutMinutes =
            existingTarget.timeoutMinutes > 0
              ? Math.min(existingTarget.timeoutMinutes, entry.timeoutMinutes)
              : entry.timeoutMinutes;
        }

        removedIds.add(entry.id);
        collisionLockIds.add(entry.id);
        collisionLockIds.add(existingTarget.id);
      } else {
        byNormPath.delete(entryNorm);
        entry.path = updated;
        byNormPath.set(updated, entry);
      }
    }

    if (removedIds.size > 0) {
      this.settings.protectedPaths = this.settings.protectedPaths.filter((p) => !removedIds.has(p.id));
    }

    for (const id of collisionLockIds) {
      this.unlockedPaths.delete(id);
    }

    if (settingsChanged) {
      this.rebuildPathIndex();
      this.ghostManager.updateStyles();
      this.rescheduleIdleTimer();
    }

    return settingsChanged;
  }

  public enforceLockOnActiveFile() {
    if (!this.settings.enabled || this.overlay.isVisible()) return;
    const currentFile = this.app.workspace.getActiveFile();
    if (currentFile && this.isLocked(currentFile.path)) {
      this.triggerLock(currentFile.path);
    }
  }

  public checkTimeouts(now: number = Date.now()) {
    const lastActivity = this.idleManager.getLastActivityTime();
    let lockOccurred = false;

    for (const path of this.settings.protectedPaths) {
      // timeoutMinutes <= 0 disables automatic idle timeout for this path.
      if (path.timeoutMinutes <= 0) continue;

      const idleTimeMinutes = (now - lastActivity) / 1000 / 60;

      if (idleTimeMinutes >= path.timeoutMinutes) {
        if (this.unlockedPaths.has(path.id)) {
          this.unlockedPaths.delete(path.id);
          lockOccurred = true;
        }
      }
    }

    if (lockOccurred) {
      this.notifyStateChange(true);
      this.ghostManager.updateStyles();
    }

    this.rescheduleIdleTimer(now);

    const currentFile = this.app.workspace.getActiveFile();
    if (currentFile && this.isLocked(currentFile.path)) {
      const matchingPath = this.getMatchingPath(currentFile.path);
      if (matchingPath && matchingPath.timeoutMinutes > 0) {
        const idleTimeMinutes = (now - lastActivity) / 1000 / 60;
        if (idleTimeMinutes >= matchingPath.timeoutMinutes) {
          if (!this.overlay.isVisible()) {
            this.triggerLock(currentFile.path);
          }
        }
      }
    }
  }

  public getMatchingPath(filePath: string): ProtectedPath | null {
    const normalizedFile = normalizeProtectedPath(filePath);

    for (const item of this.nonRootIndexed) {
      if (normalizedFile === item.normalized || normalizedFile.startsWith(item.prefix)) {
        return item.entry;
      }
    }

    return this.rootIndexed;
  }

  public getPreviousFile(): string | null {
    return this.previousFile;
  }

  public setPreviousFile(filePath: string | null) {
    this.previousFile = filePath;
  }

  public isLocked(filePath: string): boolean {
    if (!this.settings.enabled) return false;

    const matchingPath = this.getMatchingPath(filePath);
    if (!matchingPath) return false;

    if (!this.hasCredentialForPath(matchingPath)) return false;

    return !this.unlockedPaths.has(matchingPath.id);
  }

  public triggerLock(filePath: string) {
    if (!this.settings.enabled) return;

    const matchingPath = this.getMatchingPath(filePath);
    if (!matchingPath) return;

    if (!this.hasCredentialForPath(matchingPath)) return;

    if (this.overlay.isVisible()) return;

    this.overlay.show(matchingPath, this.previousFile, (success: boolean) => {
      if (success) {
        this.handleUnlockSuccess(matchingPath.id);
      }
    });
  }

  public unlock(pathId: string) {
    const now = Date.now();
    this.unlockedPaths.set(pathId, now);
    const pathObj = this.settings.protectedPaths.find((p) => p.id === pathId);
    if (pathObj) {
      pathObj.lastUnlocked = now;
    }
    this.notifyStateChange(false);
    this.ghostManager.updateStyles();
    this.rescheduleIdleTimer(now);
  }

  public lock(pathId: string) {
    this.unlockedPaths.delete(pathId);
    this.notifyStateChange(true);
    this.ghostManager.updateStyles();
    this.rescheduleIdleTimer();
  }

  public lockAll() {
    this.unlockedPaths.clear();
    this.notifyStateChange(true);
    this.ghostManager.updateStyles();
    this.rescheduleIdleTimer();
  }

  public onLockStateChange(callback: StateChangeCallback) {
    this.onStateChangeCallbacks.push(callback);
  }

  private notifyStateChange(locked: boolean) {
    for (const cb of this.onStateChangeCallbacks) {
      cb(locked);
    }
  }

  public handleFileOpen(file: TAbstractFile | null) {
    if (!file) return;
    // Navigating between files counts as user activity
    this.idleManager.recordActivity();
    if (this.isLocked(file.path)) {
      this.triggerLock(file.path);
    }
  }

  public updateGhostModeStyles() {
    this.ghostManager.updateStyles();
  }

  public dispose() {
    this.idleManager.dispose();
    this.ghostManager.dispose();
  }
}
