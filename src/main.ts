import { Notice, Plugin, TAbstractFile } from "obsidian";
import { StoneGateSettings } from "./types";
import { LockManager } from "./managers/lock-manager";
import { LockOverlay } from "./overlay";
import { StoneGateSettingTab } from "./settings/settings-tab";
import { validateAndNormalizeSettings } from "./settings/settings-validation";
import { ConfirmPasswordModal } from "./ui/modals/password-modal";
import { UnlockPathModal } from "./ui/modals/unlock-path-modal";
import {
  hasCorruptedCredential,
  hasValidCredential,
  isRootPath,
  normalizeProtectedPath,
} from "./utils/paths";
import { resolveOwnerDocument, resolveOwnerWindow } from "./utils/dom";
import { setLocaleOverride, t } from "./i18n";

const DEFAULT_SAVE_DEBOUNCE_MS = 300;

export default class StoneGatePlugin extends Plugin {
  settings!: StoneGateSettings;
  lockManager!: LockManager;
  overlay!: LockOverlay;
  private currentFilePath: string | null = null;

  private saveQueue: Promise<void> = Promise.resolve();
  private pendingSaveTimer: number | null = null;
  private pendingSaveDirty = false;
  private ownerDoc: Document | null = null;
  private ownerWin: Window | null = null;
  private readonly boundVisibilityFlush = () => {
    if (this.ownerDoc?.visibilityState === "hidden" && this.pendingSaveDirty) {
      void this.flushPendingSave();
    }
  };

  async onload() {
    this.ownerDoc = resolveOwnerDocument();
    this.ownerWin = resolveOwnerWindow(this.ownerDoc);
    this.ownerDoc.addEventListener("visibilitychange", this.boundVisibilityFlush);

    await this.loadSettings();

    // Initialize overlay first
    this.overlay = new LockOverlay(this.app, this.settings, async () => {
      await this.saveSettings();
    });
    this.lockManager = new LockManager(this.app, this.settings, this.overlay);

    const runStartupLockChecks = () => {
      const isLockedOut = this.settings.lockoutUntil && Date.now() < this.settings.lockoutUntil;
      if (isLockedOut) {
        const defaultPath = this.lockManager.getRootPath();
        this.lockManager.lockAll();
        this.overlay.show(defaultPath, null, (success) => {
          if (success) {
            this.lockManager.handleUnlockSuccess(defaultPath.id);
          }
        });
      } else if (this.settings.enabled && this.settings.lockOnStartup) {
        const defaultPath = this.lockManager.getRootPath();
        if (this.lockManager.hasCredentialForPath(defaultPath)) {
          this.overlay.show(defaultPath, null, (success) => {
            if (success) {
              this.lockManager.handleUnlockSuccess(defaultPath.id);
            }
          });
        }
      }
    };

    runStartupLockChecks();

    // Watch for file open events
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        const file = this.app.workspace.getActiveFile();
        const newPath = file ? file.path : null;

        if (this.currentFilePath !== newPath) {
          this.lockManager.setPreviousFile(this.currentFilePath);
        }

        this.lockManager.handleFileOpen(file);
        this.currentFilePath = newPath;
      })
    );

    // Keep protected paths, Ghost Mode, and vault-relative backgrounds synced on rename/move
    this.registerEvent(
      this.app.vault.on("rename", (file: TAbstractFile, oldPath: string) => {
        this.handleVaultRename(oldPath, file.path);
      })
    );

    this.addSettingTab(new StoneGateSettingTab(this.app, this));

    this.addCommand({
      id: "lock-vault",
      name: t("commands.lockVault"),
      callback: () => {
        if (this.settings.enabled) {
          const defaultPath = this.lockManager.getRootPath();
          if (this.lockManager.hasCredentialForPath(defaultPath)) {
            this.lockManager.lockAll();
            this.overlay.show(defaultPath, this.lockManager.getPreviousFile(), (success) => {
              if (success) {
                this.lockManager.handleUnlockSuccess(defaultPath.id);
              }
            });
          }
        }
      },
    });

    this.addCommand({
      id: "lock-folder",
      name: t("commands.lockCurrentFolder"),
      callback: () => {
        this.executeLockCurrentFolderCommand();
      },
    });

    this.addCommand({
      id: "unlock-path",
      name: t("commands.unlockPath"),
      callback: () => {
        if (!this.settings.enabled) return;

        if (
          hasCorruptedCredential(
            this.settings.unlockMenuPasswordHash,
            this.settings.unlockMenuPasswordSalt
          )
        ) {
          new Notice(t("notices.unlockMenuPasswordCorrupted"), 6000);
          return;
        }

        const openUnlockMenu = (authenticatedViaMenuPassword: boolean) => {
          new UnlockPathModal(this.app, this, authenticatedViaMenuPassword).open();
        };

        if (
          hasValidCredential(
            this.settings.unlockMenuPasswordHash,
            this.settings.unlockMenuPasswordSalt
          )
        ) {
          new ConfirmPasswordModal(
            this.app,
            this,
            this.settings.unlockMenuPasswordHash,
            this.settings.unlockMenuPasswordSalt,
            t("targets.unlockMenu"),
            (success) => {
              if (success) {
                openUnlockMenu(true);
              }
            },
            this.settings.unlockMenuPasswordHint
          ).open();
        } else {
          openUnlockMenu(false);
        }
      },
    });
  }

  public executeLockCurrentFolderCommand(): void {
    const file = this.app.workspace.getActiveFile();
    if (!file || !this.settings.enabled) return;

    const matchingPath = this.lockManager.getMatchingPath(file.path);
    if (!matchingPath || !this.lockManager.hasCredentialForPath(matchingPath)) return;

    // Locking the vault root must also re-lock and re-hide any unlocked Ghost Mode sub-paths.
    if (isRootPath(matchingPath.path)) {
      this.lockManager.lockAll();
    } else {
      this.lockManager.lock(matchingPath.id);
    }
    this.lockManager.triggerLock(file.path);
  }

  public handleVaultRename(oldPath: string, newPath: string): void {
    const oldNorm = normalizeProtectedPath(oldPath);
    const newNorm = normalizeProtectedPath(newPath);

    if (this.currentFilePath) {
      const currentNorm = normalizeProtectedPath(this.currentFilePath);
      if (currentNorm === oldNorm) {
        this.currentFilePath = newPath;
      } else if (currentNorm.startsWith(oldNorm + "/")) {
        this.currentFilePath = newNorm + currentNorm.slice(oldNorm.length);
      }
    }

    const changed = this.lockManager.handlePathRename(oldPath, newPath);
    if (changed) {
      void this.saveSettings();
    }
  }

  onunload() {
    if (this.ownerDoc) {
      this.ownerDoc.removeEventListener("visibilitychange", this.boundVisibilityFlush);
    }
    void this.flushPendingSave();
    setLocaleOverride(null);
    this.overlay?.dispose();
    this.lockManager?.dispose();
  }

  private syncLocaleFromSettings() {
    const lang = this.settings.language;
    setLocaleOverride(!lang || lang === "auto" ? null : lang);
  }

  async loadSettings() {
    this.settings = validateAndNormalizeSettings(await this.loadData());
    this.syncLocaleFromSettings();
  }

  private cancelPendingSaveTimer() {
    if (this.pendingSaveTimer !== null) {
      const win = this.ownerWin ?? window;
      win.clearTimeout(this.pendingSaveTimer);
      this.pendingSaveTimer = null;
    }
  }

  private applyNormalizedSettingsAndNotify() {
    Object.assign(this.settings, validateAndNormalizeSettings(this.settings));
    this.syncLocaleFromSettings();
    this.overlay?.updateSettings(this.settings);
    this.lockManager?.updateSettings(this.settings);
  }

  private enqueueDiskSave(): Promise<void> {
    const next = this.saveQueue.catch(() => {}).then(async () => {
      await this.saveData(this.settings);
    });
    this.saveQueue = next;
    return next;
  }

  /**
   * Immediately normalizes, updates runtime components, and persists settings in strict serial order.
   * Always cancels any pending debounced save so security-critical writes never race or get overwritten.
   */
  async saveSettings(): Promise<void> {
    this.cancelPendingSaveTimer();
    this.pendingSaveDirty = false;
    this.applyNormalizedSettingsAndNotify();
    await this.enqueueDiskSave();
  }

  /**
   * Debounces disk persistence and heavy manager/overlay refreshes for continuous UI controls
   * (text inputs, sliders). Security-critical settings should call `saveSettings()` directly.
   */
  scheduleSaveSettings(delayMs: number = DEFAULT_SAVE_DEBOUNCE_MS): void {
    this.pendingSaveDirty = true;
    this.cancelPendingSaveTimer();
    const win = this.ownerWin ?? window;
    this.pendingSaveTimer = win.setTimeout(() => {
      this.pendingSaveTimer = null;
      if (!this.pendingSaveDirty) return;
      void this.saveSettings().catch((err) => {
        console.error("StoneGate: scheduled settings save failed", err);
      });
    }, Math.max(0, delayMs));
  }

  /** Flushes any pending debounced save immediately (used on Settings hide, tab hide, and plugin unload). */
  async flushPendingSave(): Promise<void> {
    if (this.pendingSaveDirty || this.pendingSaveTimer !== null) {
      await this.saveSettings();
      return;
    }
    await this.saveQueue.catch(() => {});
  }
}
