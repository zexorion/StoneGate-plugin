import { App, Modal, setIcon } from "obsidian";
import type StoneGatePlugin from "../../main";
import { verifyPassword, generateSalt, hashPassword, uint8ArrayToBase64 } from "../../crypto";
import {
  hasCorruptedCredential,
  hasValidCredential,
  normalizeNonEmptyString,
  validatePasswordInput,
} from "../../utils/paths";
import { applyDirection } from "../../utils/dom";
import { isRtlLocale, t } from "../../i18n";

export function createInputWithEye(container: HTMLElement, placeholder: string): HTMLInputElement {
  const wrapper = container.createDiv("sg-modal-input-container sg-has-eye");
  const input = wrapper.createEl("input", { type: "password", attr: { placeholder } });
  
  const eyeBtn = wrapper.createEl("button", { cls: "sg-eye-toggle" });
  setIcon(eyeBtn, "eye");
  eyeBtn.addEventListener("click", () => {
    const isPassword = input.type === "password";
    input.type = isPassword ? "text" : "password";
    if (isPassword) {
      setIcon(eyeBtn, "eye-off");
    } else {
      setIcon(eyeBtn, "eye");
    }
  });
  return input;
}

export class PasswordModal extends Modal {
  plugin: StoneGatePlugin;
  onSubmit: (success: boolean, hash?: string, salt?: string) => void;
  targetHash?: string;
  targetSalt?: string;
  targetName: string;

  private settled = false;
  private isSubmitting = false;
  private isClosed = false;

  constructor(
    app: App,
    plugin: StoneGatePlugin,
    targetHash: string | undefined,
    targetSalt: string | undefined,
    targetName: string,
    onSubmit: (success: boolean, hash?: string, salt?: string) => void
  ) {
    super(app);
    this.plugin = plugin;
    this.targetHash = normalizeNonEmptyString(targetHash);
    this.targetSalt = normalizeNonEmptyString(targetSalt);
    this.targetName = targetName;
    this.onSubmit = onSubmit;
  }

  onOpen() {
    this.settled = false;
    this.isSubmitting = false;
    this.isClosed = false;

    const { contentEl } = this;
    contentEl.empty();
    applyDirection(contentEl, isRtlLocale());

    const hasExisting = Boolean(this.targetHash || this.targetSalt);
    contentEl.createEl("h2", {
      text: hasExisting
        ? t("modals.password.changeTitle", { target: this.targetName })
        : t("modals.password.setTitle", { target: this.targetName }),
    });

    let currentInput: HTMLInputElement | undefined;
    if (hasExisting) {
      currentInput = createInputWithEye(contentEl, t("modals.password.currentPasswordPlaceholder"));
    }

    const newPasswordInput = createInputWithEye(contentEl, t("modals.password.newPasswordPlaceholder"));
    const confirmPasswordInput = createInputWithEye(contentEl, t("modals.password.confirmPasswordPlaceholder"));
    const errorEl = contentEl.createDiv("sg-error");

    const submitBtn = contentEl.createEl("button", { text: t("common.save"), cls: "mod-cta sg-modal-submit-btn" });

    const submit = async () => {
      if (this.isSubmitting || this.settled || this.isClosed) return;
      errorEl.textContent = "";
      if (currentInput) {
        currentInput.setCssStyles({ borderColor: "" });
      }

      if (hasExisting) {
        if (hasCorruptedCredential(this.targetHash, this.targetSalt)) {
          errorEl.textContent = t("modals.password.corruptedError");
          return;
        }
      }

      const p1 = newPasswordInput.value;
      const p2 = confirmPasswordInput.value;

      const validationError = validatePasswordInput(p1);
      if (validationError) {
        errorEl.textContent = validationError;
        return;
      }

      if (p1.normalize("NFC") !== p2.normalize("NFC")) {
        errorEl.textContent = t("modals.password.mismatchError");
        return;
      }

      this.isSubmitting = true;
      submitBtn.disabled = true;

      try {
        if (currentInput && hasValidCredential(this.targetHash, this.targetSalt)) {
          let isMatch = false;
          try {
            isMatch = await verifyPassword(currentInput.value, this.targetHash!, this.targetSalt!);
          } catch (err) {
            console.error("StoneGate: password verification failed", err);
            if (!this.isClosed && !this.settled) {
              errorEl.textContent = t("modals.password.corruptedError");
            }
            return;
          }
          if (this.isClosed || this.settled) return;
          if (!isMatch) {
            errorEl.textContent = t("modals.password.currentIncorrectError");
            currentInput.value = "";
            currentInput.setCssStyles({ borderColor: "#e05555" });
            return;
          }
        }

        const salt = generateSalt();
        const hash = await hashPassword(p1, salt);
        if (this.isClosed || this.settled) return;

        this.settled = true;
        this.onSubmit(true, hash, uint8ArrayToBase64(salt));
        this.close();
      } finally {
        this.isSubmitting = false;
        if (!this.settled && !this.isClosed) {
          submitBtn.disabled = false;
        }
      }
    };

    submitBtn.addEventListener("click", () => { void submit(); });
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Enter") {
        e.preventDefault();
        void submit();
      }
    };
    newPasswordInput.addEventListener("keydown", handleKey);
    confirmPasswordInput.addEventListener("keydown", handleKey);
    if (currentInput) currentInput.addEventListener("keydown", handleKey);
    
    window.setTimeout(() => {
      if (this.isClosed) return;
      if (currentInput) currentInput.focus();
      else newPasswordInput.focus();
    }, 50);
  }

  onClose() {
    this.isClosed = true;
    this.contentEl.empty();
    if (!this.settled) {
      this.settled = true;
      this.onSubmit(false);
    }
  }
}

export class ConfirmPasswordModal extends Modal {
  plugin: StoneGatePlugin;
  onSubmit: (success: boolean) => void;
  targetHash?: string;
  targetSalt?: string;
  targetName: string;
  hint?: string;

  private settled = false;
  private isSubmitting = false;
  private isClosed = false;

  constructor(
    app: App,
    plugin: StoneGatePlugin,
    targetHash: string | undefined,
    targetSalt: string | undefined,
    targetName: string,
    onSubmit: (success: boolean) => void,
    hint?: string
  ) {
    super(app);
    this.plugin = plugin;
    this.targetHash = normalizeNonEmptyString(targetHash);
    this.targetSalt = normalizeNonEmptyString(targetSalt);
    this.targetName = targetName;
    this.onSubmit = onSubmit;
    this.hint = hint;
  }

  onOpen() {
    this.settled = false;
    this.isSubmitting = false;
    this.isClosed = false;

    const { contentEl } = this;
    contentEl.empty();
    applyDirection(contentEl, isRtlLocale());
    contentEl.createEl("h2", { text: t("modals.confirmPassword.title", { target: this.targetName }) });
    contentEl.createEl("p", { text: t("modals.confirmPassword.description") });

    const input = createInputWithEye(contentEl, t("modals.confirmPassword.passwordPlaceholder"));

    if (this.hint) {
      const hintEl = contentEl.createDiv("sg-hint");
      hintEl.textContent = this.hint;
    }

    const errorEl = contentEl.createDiv("sg-error");

    const submitBtn = contentEl.createEl("button", { text: t("common.confirm"), cls: "mod-cta sg-modal-submit-btn" });

    const submit = async () => {
      if (this.isSubmitting || this.settled || this.isClosed) return;
      errorEl.textContent = "";
      input.setCssStyles({ borderColor: "" });

      // Strictly resolve either the explicit target credential or Master credential (never mix hash & salt).
      const hasExplicitTarget = Boolean(this.targetHash || this.targetSalt);
      const effectiveHash = hasExplicitTarget ? this.targetHash : normalizeNonEmptyString(this.plugin.settings.passwordHash);
      const effectiveSalt = hasExplicitTarget ? this.targetSalt : normalizeNonEmptyString(this.plugin.settings.passwordSalt);

      if (hasCorruptedCredential(effectiveHash, effectiveSalt)) {
        errorEl.textContent = t("modals.password.corruptedError");
        return;
      }

      if (!effectiveHash && !effectiveSalt) {
        this.settled = true;
        this.onSubmit(true);
        this.close();
        return;
      }

      this.isSubmitting = true;
      submitBtn.disabled = true;

      try {
        let isMatch = false;
        try {
          isMatch = await verifyPassword(input.value, effectiveHash!, effectiveSalt!);
        } catch (err) {
          console.error("StoneGate: confirm password verification failed", err);
          if (!this.isClosed && !this.settled) {
            errorEl.textContent = t("modals.password.corruptedError");
          }
          return;
        }
        if (this.isClosed || this.settled) return;

        if (isMatch) {
          this.settled = true;
          this.onSubmit(true);
          this.close();
        } else {
          errorEl.textContent = t("modals.confirmPassword.incorrectError");
          input.value = "";
          input.setCssStyles({ borderColor: "#e05555" });
        }
      } finally {
        this.isSubmitting = false;
        if (!this.settled && !this.isClosed) {
          submitBtn.disabled = false;
        }
      }
    };

    submitBtn.addEventListener("click", () => { void submit(); });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        void submit();
      }
    });
    window.setTimeout(() => {
      if (!this.isClosed) {
        input.focus();
      }
    }, 50);
  }

  onClose() {
    this.isClosed = true;
    this.contentEl.empty();
    if (!this.settled) {
      this.settled = true;
      this.onSubmit(false);
    }
  }
}
