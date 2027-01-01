import { App, Modal, Notice } from "obsidian";
import { LockScreenSettings } from "../../types";
import { verifyPassword } from "../../crypto";
import { hasValidCredential } from "../../utils/paths";
import { applyDirection } from "../../utils/dom";
import { isRtlLocale, t } from "../../i18n";

export class RecoveryCodeDisplayModal extends Modal {
  private code: string;

  constructor(app: App, code: string) {
    super(app);
    this.code = code;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    applyDirection(contentEl, isRtlLocale());
    
    contentEl.createEl("h2", { text: t("modals.recoveryDisplay.title"), cls: "sg-modal-title" });
    
    const desc = contentEl.createEl("p", {
      text: t("modals.recoveryDisplay.description"),
      cls: "sg-modal-desc"
    });
    desc.addClass("sg-display-desc");

    const warningBox = contentEl.createDiv("sg-warning-box sg-display-warning-box");
    
    warningBox.createEl("strong", { text: t("modals.recoveryDisplay.warningTitle"), cls: "sg-display-warning-title" });

    warningBox.createEl("span", {
      text: t("modals.recoveryDisplay.warningText"),
      cls: "sg-display-warning-text"
    });

    const codeContainer = contentEl.createDiv("sg-recovery-code-container sg-display-code-container");

    codeContainer.createEl("div", { text: this.code, cls: "sg-display-code-el" });

    const buttonRow = contentEl.createDiv("sg-button-row sg-display-button-row");

    const copyBtn = buttonRow.createEl("button", { text: t("modals.recoveryDisplay.copyButton"), cls: "mod-cta" });
    copyBtn.addEventListener("click", () => {
      void (async () => {
        try {
          await navigator.clipboard.writeText(this.code);
          new Notice(t("notices.recoveryCodeCopied"));
          copyBtn.setText(t("modals.recoveryDisplay.copiedButton"));
          window.setTimeout(() => copyBtn.setText(t("modals.recoveryDisplay.copyButton")), 2000);
        } catch (err) {
          console.error("StoneGate: failed to copy recovery code to clipboard", err);
          new Notice(t("notices.recoveryCodeCopyFailed"));
        }
      })();
    });

    const closeBtn = buttonRow.createEl("button", { text: t("modals.recoveryDisplay.doneButton") });
    closeBtn.addEventListener("click", () => {
      this.close();
    });
  }

  onClose() {
    this.contentEl.empty();
  }
}

/**
 * Brute-force protection for recovery code attempts. Implemented by LockOverlay so the counter
 * survives closing/reopening the bypass modal.
 */
export interface RecoveryAttemptGuard {
  getRecoveryAttemptLimit(): number;
  getRecoveryFailedAttempts(): number;
  getRecoveryCooldownRemainingMs(): number;
  recordRecoveryFailure(): Promise<void>;
}

export class RecoveryBypassModal extends Modal {
  private settings: LockScreenSettings;
  private onResult: (verified: boolean) => void;
  private onCloseCallback?: () => void;
  private guard?: RecoveryAttemptGuard;

  private isClosed = false;
  private isSubmitting = false;
  private settled = false;

  constructor(
    app: App,
    settings: LockScreenSettings,
    onResult: (verified: boolean) => void,
    onCloseCallback?: () => void,
    guard?: RecoveryAttemptGuard
  ) {
    super(app);
    this.settings = settings;
    this.onResult = onResult;
    this.onCloseCallback = onCloseCallback;
    this.guard = guard;
  }

  private getCooldownMessage(): string | null {
    const remainingMs = this.guard?.getRecoveryCooldownRemainingMs() ?? 0;
    if (remainingMs <= 0) return null;
    return t("overlay.lockedOutForSeconds", { seconds: Math.ceil(remainingMs / 1000) });
  }

  onOpen() {
    this.isClosed = false;
    this.isSubmitting = false;
    this.settled = false;

    this.containerEl.addClass("sg-recovery-modal-container");
    this.containerEl.addEventListener("keydown", (e) => {
      e.stopPropagation();
    });

    const { contentEl } = this;
    contentEl.empty();
    applyDirection(contentEl, isRtlLocale());

    contentEl.createEl("h2", { text: t("modals.recoveryBypass.title") });

    contentEl.createEl("p", {
      text: t("modals.recoveryBypass.description"),
      cls: "sg-recovery-desc"
    });

    const inputWrapper = contentEl.createDiv("sg-recovery-input-wrapper");

    const input = inputWrapper.createEl("input", {
      type: "text",
      cls: "sg-recovery-input",
      attr: {
        placeholder: "XXXXXX",
        maxlength: "6",
        autocomplete: "off",
        spellcheck: "false"
      }
    });

    input.addEventListener("input", () => {
      const pos = input.selectionStart ?? input.value.length;
      input.value = input.value.toUpperCase();
      input.setSelectionRange(pos, pos);
    });

    const errorEl = contentEl.createDiv("sg-recovery-error");
    const initialCooldown = this.getCooldownMessage();
    if (initialCooldown) {
      errorEl.textContent = initialCooldown;
    }

    const btnRow = contentEl.createDiv("sg-recovery-btn-row");

    const cancelBtn = btnRow.createEl("button", { text: t("common.cancel") });
    const unlockBtn = btnRow.createEl("button", { text: t("modals.recoveryBypass.submitButton"), cls: "mod-cta" });

    const attempt = async () => {
      if (this.isSubmitting || this.settled || this.isClosed) return;
      errorEl.textContent = "";

      if (!hasValidCredential(this.settings.recoveryCodeHash, this.settings.recoveryCodeSalt)) {
        errorEl.textContent = t("modals.recoveryBypass.missingOrCorruptedError");
        return;
      }

      const cooldownMessage = this.getCooldownMessage();
      if (cooldownMessage) {
        errorEl.textContent = cooldownMessage;
        input.value = "";
        return;
      }

      const code = input.value.trim().toUpperCase();
      if (!code) {
        errorEl.textContent = t("modals.recoveryBypass.emptyCodeError");
        return;
      }

      this.isSubmitting = true;
      unlockBtn.disabled = true;
      unlockBtn.textContent = t("modals.recoveryBypass.verifyingButton");

      try {
        let isMatch = false;
        try {
          isMatch = await verifyPassword(
            code,
            this.settings.recoveryCodeHash!,
            this.settings.recoveryCodeSalt!
          );
        } catch (err) {
          console.error("StoneGate: recovery code verification failed", err);
          if (!this.isClosed && !this.settled) {
            errorEl.textContent = t("modals.recoveryBypass.corruptedVerifyError");
          }
          return;
        }

        if (this.isClosed || this.settled) return;

        if (isMatch) {
          this.settled = true;
          this.close();
          this.onResult(true);
        } else {
          input.value = "";
          new Notice(t("notices.invalidRecoveryCode"), 4000);
          if (this.guard) {
            await this.guard.recordRecoveryFailure();
            if (this.isClosed || this.settled) return;
            const lockedMessage = this.getCooldownMessage();
            if (lockedMessage) {
              errorEl.textContent = lockedMessage;
            } else {
              const counter = t("overlay.attemptsCounter", {
                attempts: this.guard.getRecoveryFailedAttempts(),
                max: this.guard.getRecoveryAttemptLimit(),
              });
              errorEl.textContent = `${t("modals.recoveryBypass.invalidCodeError")} (${counter})`;
            }
          } else {
            errorEl.textContent = t("modals.recoveryBypass.invalidCodeError");
          }
        }
      } finally {
        this.isSubmitting = false;
        if (!this.settled && !this.isClosed) {
          unlockBtn.disabled = false;
          unlockBtn.textContent = t("modals.recoveryBypass.submitButton");
        }
      }
    };

    unlockBtn.addEventListener("click", () => { void attempt(); });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        void attempt();
      }
    });

    cancelBtn.addEventListener("click", () => {
      this.close();
    });

    window.setTimeout(() => {
      if (!this.isClosed) {
        input.focus();
      }
    }, 80);
  }

  onClose() {
    this.isClosed = true;
    this.contentEl.empty();
    if (this.onCloseCallback) {
      this.onCloseCallback();
    }
  }
}
