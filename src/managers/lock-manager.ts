import { App, TAbstractFile } from "obsidian";
import { StoneGateSettings, ProtectedPath } from "../types";
import { createDefaultRootPath } from "../constants";
import { LockOverlay } from "../overlay";
import { IdleManager } from "./idle-manager";
import { GhostManager } from "./ghost-manager";
import {
  isRootPath,
  normalizeProtectedPath,
  resolveEffectiveCredential,
} from "../utils/paths";

type StateChangeCallback = (locked: boolean) => void;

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

  private onStateChangeCallbacks: StateChangeCallback[] = [];

  constructor(app: App, settings: StoneGateSettings, overlay: LockOverlay) {
    this.app = app;
    this.settings = settings;
    this.overlay = overlay;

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
      }
    });

    this.ghostManager = new GhostManager(settings, (path: string) => this.isLocked(path));
  }

  public getRootPath(): ProtectedPath {
    const existing = this.settings.protectedPaths.find((p) => isRootPath(p.path));
    return existing || createDefaultRootPath();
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
    const unlockedPath = this.settings.protectedPaths.find(p => p.id === pathId);

    // Only cascade when this path relies on the shared Master Password (no custom password fields).
    const unlockedHasCustomCredential = Boolean(unlockedPath?.passwordHash || unlockedPath?.passwordSalt);
    if (!unlockedPath || unlockedHasCustomCredential) {
      return;
    }

    if (this.settings.keepGhostPathsHiddenOnMasterUnlock) {
      // Unlocking a Ghost Mode path should not automatically reveal other Ghost Mode paths,
      // and unlocking a regular path should NEVER automatically reveal Ghost Mode paths.
      if (unlockedPath.enableGhostMode) {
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
  }

  public unlockPathDirect(pathId: string) {
    this.idleManager.recordActivity();
    this.unlock(pathId);
  }

  updateSettings(settings: StoneGateSettings) {
    this.settings = settings;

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
    let match: ProtectedPath | null = null;
    let longestPathLength = -1;

    for (const p of this.settings.protectedPaths) {
      const normalizedProtected = normalizeProtectedPath(p.path);
      if (normalizedProtected === "/") {
        if (longestPathLength < 0) {
          match = p;
          longestPathLength = 0;
        }
      } else if (
        normalizedFile === normalizedProtected ||
        normalizedFile.startsWith(normalizedProtected + "/")
      ) {
        if (normalizedProtected.length > longestPathLength) {
          match = p;
          longestPathLength = normalizedProtected.length;
        }
      }
    }
    return match;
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
    const pathObj = this.settings.protectedPaths.find(p => p.id === pathId);
    if (pathObj) {
      pathObj.lastUnlocked = now;
    }
    this.notifyStateChange(false);
    this.ghostManager.updateStyles();
  }

  public lock(pathId: string) {
    this.unlockedPaths.delete(pathId);
    this.notifyStateChange(true);
    this.ghostManager.updateStyles();
  }

  public lockAll() {
    this.unlockedPaths.clear();
    this.notifyStateChange(true);
    this.ghostManager.updateStyles();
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
