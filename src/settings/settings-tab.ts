import { App, PluginSettingTab, Setting, Notice, ButtonComponent, TFolder, TFile, setIcon } from "obsidian";
import type StoneGatePlugin from "../main";
import { generateSalt, hashPassword, uint8ArrayToBase64, generateRecoveryCode } from "../crypto";
import { PasswordModal, ConfirmPasswordModal } from "../ui/modals/password-modal";
import { AddPathModal, EditPathModal } from "../ui/modals/path-modals";
import { RecoveryCodeDisplayModal } from "../ui/modals/recovery-modal";
import { ImagePathSuggest } from "../ui/suggests/image-suggest";
import { hasCorruptedCredential, hasValidCredential, isRootPath } from "../utils/paths";
import { applyDirection } from "../utils/dom";
import {
  LOCALE_DISPLAY_NAMES,
  getAvailableLocales,
  isRtlLocale,
  t,
} from "../i18n";

interface DestructiveButton extends ButtonComponent {
  setDestructive?: () => this;
}

interface PasswordCredentialControlOptions {
  containerEl: HTMLElement;
  name: string;
  desc: string;
  corruptedDesc: string;
  targetName: string;
  getHash: () => string | undefined;
  getSalt: () => string | undefined;
  setCredential: (hash: string | undefined, salt: string | undefined) => void;
  /** When true, removing a corrupted credential asks for Master Password confirmation instead of its own. */
  confirmCorruptedRemoveWithMaster?: boolean;
  onRemoved?: () => void;
}

function applyDestructiveStyle(btn: ButtonComponent): void {
  const dBtn = btn as DestructiveButton;
  if (typeof dBtn.setDestructive === "function") {
    dBtn.setDestructive();
  } else {
    btn.setWarning();
  }
}

export class StoneGateSettingTab extends PluginSettingTab {
  plugin: StoneGatePlugin;

  constructor(app: App, plugin: StoneGatePlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  hide(): void {
    void this.plugin.flushPendingSave?.();
    this.plugin.lockManager.setSettingsOpen(false);
    this.plugin.lockManager.enforceLockOnActiveFile();
  }

  display(): void {
    this.plugin.lockManager.setSettingsOpen(true);

    const { containerEl } = this;
    containerEl.empty();
    applyDirection(containerEl, isRtlLocale());

    this.renderCoreSection(containerEl);
    this.renderMasterPasswordSection(containerEl);
    this.renderProtectedPathsSection(containerEl);
    this.renderBehaviorSection(containerEl);
    this.renderGhostModeSection(containerEl);
    this.renderSecuritySection(containerEl);
    this.renderAppearanceSection(containerEl);
  }

  private renderPasswordCredentialControls(opts: PasswordCredentialControlOptions): void {
    const hash = opts.getHash();
    const salt = opts.getSalt();
    const hasAny = Boolean(hash || salt);
    const corrupted = hasCorruptedCredential(hash, salt);

    const setting = new Setting(opts.containerEl)
      .setName(opts.name)
      .setDesc(corrupted ? opts.corruptedDesc : opts.desc);

    if (hasAny) {
      setting
        .addButton((btn) =>
          btn.setButtonText(t("common.changePassword")).onClick(() => {
            new PasswordModal(
              this.app,
              this.plugin,
              opts.getHash(),
              opts.getSalt(),
              opts.targetName,
              (success, newHash, newSalt) => {
                void (async () => {
                  if (success && newHash && newSalt) {
                    opts.setCredential(newHash, newSalt);
                    await this.plugin.saveSettings();
                    this.display();
                  }
                })();
              }
            ).open();
          })
        )
        .addButton((btn) => {
          btn.setButtonText(t("common.remove"));
          applyDestructiveStyle(btn);
          btn.onClick(() => {
            const useMasterConfirm = corrupted && opts.confirmCorruptedRemoveWithMaster;
            const confirmHash = useMasterConfirm ? undefined : opts.getHash();
            const confirmSalt = useMasterConfirm ? undefined : opts.getSalt();
            const confirmTarget = useMasterConfirm ? t("targets.masterPassword") : opts.targetName;

            new ConfirmPasswordModal(
              this.app,
              this.plugin,
              confirmHash,
              confirmSalt,
              confirmTarget,
              (success) => {
                void (async () => {
                  if (success) {
                    opts.setCredential(undefined, undefined);
                    opts.onRemoved?.();
                    await this.plugin.saveSettings();
                    this.display();
                  }
                })();
              }
            ).open();
          });
        });
    } else {
      setting.addButton((btn) =>
        btn
          .setButtonText(t("common.setPassword"))
          .setCta()
          .onClick(() => {
            new PasswordModal(
              this.app,
              this.plugin,
              undefined,
              undefined,
              opts.targetName,
              (success, newHash, newSalt) => {
                void (async () => {
                  if (success && newHash && newSalt) {
                    opts.setCredential(newHash, newSalt);
                    await this.plugin.saveSettings();
                    this.display();
                  }
                })();
              }
            ).open();
          })
      );
    }
  }

  private renderCoreSection(containerEl: HTMLElement): void {
    new Setting(containerEl).setName(t("settings.headings.core")).setHeading();

    new Setting(containerEl)
      .setName(t("settings.core.enableName"))
      .setDesc(t("settings.core.enableDesc"))
      .addToggle((toggle) => {
        let isSyncing = false;
        toggle.setValue(this.plugin.settings.enabled).onChange((value) => {
          void (async () => {
            if (isSyncing) return;
            try {
              if (value) {
                const hasMaster = hasValidCredential(
                  this.plugin.settings.passwordHash,
                  this.plugin.settings.passwordSalt
                );
                const masterCorrupted = hasCorruptedCredential(
                  this.plugin.settings.passwordHash,
                  this.plugin.settings.passwordSalt
                );
                if (masterCorrupted) {
                  new Notice(t("notices.masterPasswordCorrupted"), 6000);
                  isSyncing = true;
                  toggle.setValue(false);
                  isSyncing = false;
                  return;
                }
                if (!hasMaster) {
                  // Must set password first
                  isSyncing = true;
                  toggle.setValue(false);
                  isSyncing = false;
                  new PasswordModal(
                    this.app,
                    this.plugin,
                    undefined,
                    undefined,
                    t("targets.masterPassword"),
                    (success, hash, salt) => {
                      void (async () => {
                        try {
                          if (success && hash && salt) {
                            this.plugin.settings.passwordHash = hash;
                            this.plugin.settings.passwordSalt = salt;
                            this.plugin.settings.enabled = true;
                            await this.plugin.saveSettings();
                            this.display();
                          } else {
                            isSyncing = true;
                            toggle.setValue(false);
                            isSyncing = false;
                          }
                        } catch (e) {
                          console.error("Password modal callback error:", e);
                        }
                      })();
                    }
                  ).open();
                } else {
                  this.plugin.settings.enabled = true;
                  await this.plugin.saveSettings();
                }
              } else {
                // Disabling requires confirmation
                isSyncing = true;
                toggle.setValue(true);
                isSyncing = false;
                new ConfirmPasswordModal(
                  this.app,
                  this.plugin,
                  this.plugin.settings.passwordHash,
                  this.plugin.settings.passwordSalt,
                  t("targets.masterPassword"),
                  (success) => {
                    void (async () => {
                      try {
                        if (success) {
                          this.plugin.settings.enabled = false;
                          await this.plugin.saveSettings();
                          this.plugin.lockManager.lockAll();
                          this.display();
                        } else {
                          isSyncing = true;
                          toggle.setValue(true);
                          isSyncing = false;
                        }
                      } catch (e) {
                        console.error("Confirm password modal callback error:", e);
                      }
                    })();
                  }
                ).open();
              }
            } catch (e) {
              console.error("Failed to toggle StoneGate:", e);
              isSyncing = true;
              toggle.setValue(!value);
              isSyncing = false;
            }
          })();
        });
      });
  }

  private renderMasterPasswordSection(containerEl: HTMLElement): void {
    new Setting(containerEl).setName(t("settings.headings.masterPassword")).setHeading();

    this.renderPasswordCredentialControls({
      containerEl,
      name: t("settings.masterPassword.passwordName"),
      desc: t("settings.masterPassword.passwordDesc"),
      corruptedDesc: t("settings.masterPassword.passwordCorruptedDesc"),
      targetName: t("targets.masterPassword"),
      getHash: () => this.plugin.settings.passwordHash,
      getSalt: () => this.plugin.settings.passwordSalt,
      setCredential: (hash, salt) => {
        this.plugin.settings.passwordHash = hash;
        this.plugin.settings.passwordSalt = salt;
      },
      onRemoved: () => {
        this.plugin.settings.enabled = false;
      },
    });

    new Setting(containerEl)
      .setName(t("settings.masterPassword.hintName"))
      .setDesc(t("settings.masterPassword.hintDesc"))
      .addText((text) =>
        text
          .setPlaceholder(t("common.hintPlaceholder"))
          .setValue(this.plugin.settings.passwordHint || "")
          .onChange((value) => {
            this.plugin.settings.passwordHint = value.trim() || undefined;
            this.plugin.scheduleSaveSettings();
          })
      );

    new Setting(containerEl)
      .setName(t("settings.masterPassword.showHintName"))
      .setDesc(t("settings.masterPassword.showHintDesc"))
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.showMasterHint).onChange((value) => {
          this.plugin.settings.showMasterHint = value;
          void this.plugin.saveSettings();
        })
      );
  }

  private renderProtectedPathsSection(containerEl: HTMLElement): void {
    new Setting(containerEl).setName(t("settings.headings.protectedPaths")).setHeading();

    new Setting(containerEl)
      .setName(t("settings.protectedPaths.addName"))
      .setDesc(t("settings.protectedPaths.addDesc"))
      .addButton((btn) =>
        btn
          .setButtonText(t("settings.protectedPaths.addButton"))
          .setCta()
          .onClick(() => {
            new AddPathModal(this.app, this.plugin, () => this.display()).open();
          })
      );

    const pathsContainer = containerEl.createDiv();
    for (const path of this.plugin.settings.protectedPaths) {
      const isRoot = isRootPath(path.path);
      const abstractFile = isRoot ? null : this.app.vault.getAbstractFileByPath(path.path);
      const iconName = isRoot
        ? "home"
        : abstractFile instanceof TFolder
          ? "folder"
          : abstractFile instanceof TFile
            ? "file"
            : "help-circle";

      const setting = new Setting(pathsContainer);
      setting.nameEl.empty();
      const iconSpan = setting.nameEl.createSpan({ cls: "sg-path-type-icon" });
      setIcon(iconSpan, iconName);
      setting.nameEl.createSpan({ text: isRoot ? t("common.vault") : path.path });

      const timeoutLabel =
        path.timeoutMinutes <= 0
          ? t("settings.protectedPaths.neverAutoLock")
          : t("settings.protectedPaths.timeoutMinutes", { minutes: path.timeoutMinutes });
      const localizedLabel = path.label
        ? isRoot && path.label === "Vault"
          ? t("common.vault")
          : path.label
        : undefined;
      const descParts = [
        ...(localizedLabel ? [localizedLabel] : []),
        timeoutLabel,
        ...(path.passwordHash || path.passwordSalt
          ? [t("settings.protectedPaths.hasOwnPasswordBadge")]
          : []),
        ...(path.enableGhostMode ? [t("settings.protectedPaths.ghostModeBadge")] : []),
      ];

      const pathId = path.id;
      setting.setDesc(descParts.join(" | ")).addButton((btn) =>
        btn.setButtonText(t("common.edit")).onClick(() => {
          const livePath = this.plugin.settings.protectedPaths.find((p) => p.id === pathId);
          if (livePath) {
            new EditPathModal(this.app, this.plugin, livePath, () => this.display()).open();
          }
        })
      );

      // Protect the root "/" path from deletion so lockOnStartup and "Lock vault now" always work.
      if (!isRoot) {
        setting.addButton((btn) =>
          btn.setButtonText(t("common.remove")).onClick(async () => {
            this.plugin.settings.protectedPaths = this.plugin.settings.protectedPaths.filter(
              (p) => p.id !== pathId
            );
            await this.plugin.saveSettings();
            this.display();
          })
        );
      }
    }
  }

  private renderBehaviorSection(containerEl: HTMLElement): void {
    new Setting(containerEl).setName(t("settings.headings.behavior")).setHeading();

    new Setting(containerEl)
      .setName(t("settings.behavior.lockOnStartupName"))
      .setDesc(t("settings.behavior.lockOnStartupDesc"))
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.lockOnStartup).onChange((value) => {
          this.plugin.settings.lockOnStartup = value;
          void this.plugin.saveSettings();
        })
      );

    const blurDesc = new DocumentFragment();
    blurDesc.createSpan({ text: t("settings.behavior.lockOnBlurDesc") });
    blurDesc.createEl("br");
    blurDesc.createSpan({ text: t("settings.behavior.lockOnBlurNote") });

    new Setting(containerEl)
      .setName(t("settings.behavior.lockOnBlurName"))
      .setDesc(blurDesc)
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.lockOnBlur).onChange((value) => {
          this.plugin.settings.lockOnBlur = value;
          void this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName(t("settings.behavior.blurGracePeriodName"))
      .setDesc(t("settings.behavior.blurGracePeriodDesc"))
      .addText((text) =>
        text
          .setPlaceholder("3")
          .setValue(String(this.plugin.settings.blurGracePeriodSeconds))
          .onChange((value) => {
            const num = parseInt(value, 10);
            if (!isNaN(num) && num >= 0) {
              this.plugin.settings.blurGracePeriodSeconds = num;
              this.plugin.scheduleSaveSettings();
            }
          })
      );

    new Setting(containerEl)
      .setName(t("settings.behavior.maxFailedAttemptsName"))
      .setDesc(t("settings.behavior.maxFailedAttemptsDesc"))
      .addText((text) =>
        text
          .setPlaceholder("3")
          .setValue(String(this.plugin.settings.maxFailedAttempts))
          .onChange((value) => {
            const num = parseInt(value, 10);
            if (!isNaN(num) && num >= 0) {
              this.plugin.settings.maxFailedAttempts = num;
              this.plugin.scheduleSaveSettings();
            }
          })
      );

    new Setting(containerEl).setName(t("settings.behavior.lockoutDurationName")).addText((text) =>
      text
        .setPlaceholder("60")
        .setValue(String(this.plugin.settings.lockoutDurationSeconds))
        .onChange((value) => {
          const num = parseInt(value, 10);
          if (!isNaN(num) && num >= 0) {
            this.plugin.settings.lockoutDurationSeconds = num;
            this.plugin.scheduleSaveSettings();
          }
        })
    );

    new Setting(containerEl)
      .setName(t("settings.behavior.intruderAlertName"))
      .setDesc(t("settings.behavior.intruderAlertDesc"))
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.intruderAlert).onChange((value) => {
          this.plugin.settings.intruderAlert = value;
          void this.plugin.saveSettings();
        })
      );
  }

  private renderGhostModeSection(containerEl: HTMLElement): void {
    new Setting(containerEl).setName(t("settings.headings.ghostModeAndCommands")).setHeading();

    new Setting(containerEl)
      .setName(t("settings.ghostMode.keepHiddenName"))
      .setDesc(t("settings.ghostMode.keepHiddenDesc"))
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.keepGhostPathsHiddenOnMasterUnlock)
          .onChange((value) => {
            this.plugin.settings.keepGhostPathsHiddenOnMasterUnlock = value;
            void this.plugin.saveSettings();
          })
      );

    this.renderPasswordCredentialControls({
      containerEl,
      name: t("settings.ghostMode.unlockMenuPasswordName"),
      desc: t("settings.ghostMode.unlockMenuPasswordDesc"),
      corruptedDesc: t("settings.ghostMode.unlockMenuPasswordCorruptedDesc"),
      targetName: t("targets.unlockMenuPassword"),
      getHash: () => this.plugin.settings.unlockMenuPasswordHash,
      getSalt: () => this.plugin.settings.unlockMenuPasswordSalt,
      setCredential: (hash, salt) => {
        this.plugin.settings.unlockMenuPasswordHash = hash;
        this.plugin.settings.unlockMenuPasswordSalt = salt;
      },
      confirmCorruptedRemoveWithMaster: true,
    });

    const hasMenuPwd = hasValidCredential(
      this.plugin.settings.unlockMenuPasswordHash,
      this.plugin.settings.unlockMenuPasswordSalt
    );

    const directUnlockDesc = new DocumentFragment();
    directUnlockDesc.createSpan({ text: t("settings.ghostMode.directUnlockDesc") });
    directUnlockDesc.createEl("br");
    directUnlockDesc.createSpan({ text: t("settings.ghostMode.directUnlockNote") });
    if (!hasMenuPwd) {
      directUnlockDesc.createEl("br");
      directUnlockDesc.createSpan({ text: t("settings.ghostMode.directUnlockInactive") });
    }

    new Setting(containerEl)
      .setName(t("settings.ghostMode.directUnlockName"))
      .setDesc(directUnlockDesc)
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.unlockMenuDirectUnlock).onChange((value) => {
          this.plugin.settings.unlockMenuDirectUnlock = value;
          void this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName(t("settings.ghostMode.unlockMenuHintName"))
      .setDesc(t("settings.ghostMode.unlockMenuHintDesc"))
      .addText((text) =>
        text
          .setPlaceholder(t("common.hintPlaceholder"))
          .setValue(this.plugin.settings.unlockMenuPasswordHint || "")
          .onChange((value) => {
            this.plugin.settings.unlockMenuPasswordHint = value.trim() || undefined;
            this.plugin.scheduleSaveSettings();
          })
      );
  }

  private renderSecuritySection(containerEl: HTMLElement): void {
    new Setting(containerEl).setName(t("settings.headings.security")).setHeading();

    const recoverySetting = new Setting(containerEl)
      .setName(t("settings.security.recoveryCodeName"))
      .setDesc(t("settings.security.recoveryCodeDesc"));

    if (
      hasValidCredential(
        this.plugin.settings.recoveryCodeHash,
        this.plugin.settings.recoveryCodeSalt
      )
    ) {
      recoverySetting
        .setDesc(t("settings.security.recoveryCodeConfiguredDesc"))
        .addButton((btn) => {
          btn.setButtonText(t("settings.security.removeRecoveryCodeButton"));
          applyDestructiveStyle(btn);
          btn.onClick(() => {
            new ConfirmPasswordModal(
              this.app,
              this.plugin,
              undefined,
              undefined,
              t("targets.masterPassword"),
              (success) => {
                void (async () => {
                  if (success) {
                    this.plugin.settings.recoveryCodeHash = undefined;
                    this.plugin.settings.recoveryCodeSalt = undefined;
                    await this.plugin.saveSettings();
                    this.display();
                    new Notice(t("notices.recoveryCodeRemoved"));
                  }
                })();
              }
            ).open();
          });
        });
    } else {
      recoverySetting.addButton((btn) =>
        btn
          .setButtonText(t("settings.security.generateRecoveryCodeButton"))
          .setCta()
          .onClick(() => {
            new ConfirmPasswordModal(
              this.app,
              this.plugin,
              undefined,
              undefined,
              t("targets.masterPassword"),
              (success) => {
                void (async () => {
                  if (success) {
                    const code = generateRecoveryCode();
                    const saltBytes = generateSalt();
                    const hash = await hashPassword(code.toUpperCase(), saltBytes);
                    this.plugin.settings.recoveryCodeHash = hash;
                    this.plugin.settings.recoveryCodeSalt = uint8ArrayToBase64(saltBytes);
                    await this.plugin.saveSettings();
                    this.display();
                    new RecoveryCodeDisplayModal(this.app, code).open();
                  }
                })();
              }
            ).open();
          })
      );
    }
  }

  private renderAppearanceSection(containerEl: HTMLElement): void {
    new Setting(containerEl).setName(t("settings.headings.appearance")).setHeading();

    new Setting(containerEl)
      .setName(t("settings.appearance.languageName"))
      .setDesc(t("settings.appearance.languageDesc"))
      .addDropdown((dropdown) => {
        dropdown.addOption("auto", t("settings.appearance.languageAuto"));
        for (const code of getAvailableLocales()) {
          dropdown.addOption(code, LOCALE_DISPLAY_NAMES[code] ?? code.toUpperCase());
        }
        const current = this.plugin.settings.language || "auto";
        dropdown.setValue(
          current === "auto" || getAvailableLocales().includes(current) ? current : "auto"
        );
        dropdown.onChange((value) => {
          void (async () => {
            this.plugin.settings.language = value;
            await this.plugin.saveSettings();
            this.display();
          })();
        });
      });

    new Setting(containerEl)
      .setName(t("settings.appearance.showTitleName"))
      .setDesc(t("settings.appearance.showTitleDesc"))
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.showStoneGateTitle).onChange((value) => {
          this.plugin.settings.showStoneGateTitle = value;
          void this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName(t("settings.appearance.customTitleName"))
      .setDesc(t("settings.appearance.customTitleDesc"))
      .addText((text) =>
        text
          .setPlaceholder("StoneGate")
          .setValue(this.plugin.settings.customTitle || "")
          .onChange((value) => {
            this.plugin.settings.customTitle = value.trim() || undefined;
            this.plugin.scheduleSaveSettings();
          })
      );

    new Setting(containerEl)
      .setName(t("settings.appearance.showFullTitleBarName"))
      .setDesc(t("settings.appearance.showFullTitleBarDesc"))
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.showFullTitleBar).onChange((value) => {
          this.plugin.settings.showFullTitleBar = value;
          void this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName(t("settings.appearance.customBackgroundName"))
      .setDesc(t("settings.appearance.customBackgroundDesc"))
      .addText((text) => {
        text
          .setPlaceholder("https://example.com/image.jpg")
          .setValue(this.plugin.settings.customBackgroundUrl || "")
          .onChange((value) => {
            this.plugin.settings.customBackgroundUrl = value.trim();
            this.plugin.scheduleSaveSettings();
          });
        new ImagePathSuggest(this.app, text.inputEl);
      });

    new Setting(containerEl)
      .setName(t("settings.appearance.backgroundBlurName"))
      .setDesc(t("settings.appearance.backgroundBlurDesc"))
      .addSlider((slider) =>
        slider
          .setLimits(2, 10, 1)
          .setValue(this.plugin.settings.customBackgroundBlurPx ?? 10)
          .setDynamicTooltip()
          .onChange((value) => {
            this.plugin.settings.customBackgroundBlurPx = value;
            this.plugin.scheduleSaveSettings();
          })
      );
  }
}
