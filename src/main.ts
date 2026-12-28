import { Notice, Plugin } from "obsidian";
import { StoneGateSettings } from "./types";
import { LockManager } from "./managers/lock-manager";
import { LockOverlay } from "./overlay";
import { StoneGateSettingTab } from "./settings/settings-tab";
import { validateAndNormalizeSettings } from "./settings/settings-validation";
import { ConfirmPasswordModal } from "./ui/modals/password-modal";
import { UnlockPathModal } from "./ui/modals/unlock-path-modal";
import { hasCorruptedCredential, hasValidCredential } from "./utils/paths";

export default class StoneGatePlugin extends Plugin {
  settings!: StoneGateSettings;
  lockManager!: LockManager;
  overlay!: LockOverlay;
  private currentFilePath: string | null = null;

  async onload() {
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

    this.addSettingTab(new StoneGateSettingTab(this.app, this));

    this.addCommand({
      id: "lock-vault",
      name: "Lock vault now",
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
      name: "Lock current folder",
      callback: () => {
        const file = this.app.workspace.getActiveFile();
        if (file && this.settings.enabled) {
          const matchingPath = this.lockManager.getMatchingPath(file.path);
          if (matchingPath && this.lockManager.hasCredentialForPath(matchingPath)) {
            this.lockManager.lock(matchingPath.id);
            this.lockManager.triggerLock(file.path);
          }
        }
      },
    });

    this.addCommand({
      id: "unlock-path",
      name: "Unlock hidden/locked path",
      callback: () => {
        if (!this.settings.enabled) return;

        if (
          hasCorruptedCredential(
            this.settings.unlockMenuPasswordHash,
            this.settings.unlockMenuPasswordSalt
          )
        ) {
          new Notice(
            "Unlock Menu password data is corrupted. Please reset it in StoneGate settings.",
            6000
          );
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
            "Unlock Menu",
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

  onunload() {
    this.overlay.dispose();
    this.lockManager.dispose();
  }

  async loadSettings() {
    this.settings = validateAndNormalizeSettings(await this.loadData());
  }

  async saveSettings() {
    Object.assign(this.settings, validateAndNormalizeSettings(this.settings));
    await this.saveData(this.settings);
    this.overlay.updateSettings(this.settings);
    this.lockManager.updateSettings(this.settings);
  }
}
