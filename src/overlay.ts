import { App, Notice, Scope, TFile, setIcon } from "obsidian";
import { LockScreenSettings, ProtectedPath } from "./types";
import { verifyPassword } from "./crypto";
import { RecoveryBypassModal } from "./ui/modals/recovery-modal";
import {
  escapeCssUrl,
  hasValidCredential,
  isRootPath,
  resolveEffectiveCredential,
} from "./utils/paths";
import { t } from "./i18n";

type UnlockCallback = (success: boolean) => void;

export class LockOverlay {
  private app: App;
  private settings: LockScreenSettings;
  private containerEl: HTMLElement | null = null;
  private bgLayerEl: HTMLElement | null = null;
  private inputEl: HTMLInputElement | null = null;
  private submitBtnEl: HTMLButtonElement | null = null;
  private errorEl: HTMLElement | null = null;
  private counterEl: HTMLElement | null = null;
  private lockoutEl: HTMLElement | null = null;
  private recoveryBypassEl: HTMLElement | null = null;
  private recoveryLinkEl: HTMLElement | null = null;
  private appNameEl: HTMLElement | null = null;
  private titleEl: HTMLElement | null = null;
  private hintEl: HTMLElement | null = null;

  private currentCallback: UnlockCallback | null = null;
  private currentPath: ProtectedPath | null = null;
  private previousFile: string | null = null;
  private lockoutTimer: number | null = null;
  private hideTimer: number | null = null;
  private saveSettings: () => Promise<void>;

  private boundHandleKeydown = this.handleKeydown.bind(this);
  private boundHandleFocus = this.handleFocus.bind(this);
  private boundHandleWindowFocus = this.handleWindowFocusReturn.bind(this);
  private observer: MutationObserver | null = null;
  private isRecoveryPromptOpen = false;
  private isShowing = false;
  private isVerifying = false;

  private lockScope: Scope | null = null;
  private scopeActive = false;

  private handleWindowFocusReturn() {
    if (!this.isVisible()) return;
    const isLockedOut = this.settings.lockoutUntil && Date.now() < this.settings.lockoutUntil;
    if (isLockedOut || this.isVerifying) return;
    window.setTimeout(() => {
      if (this.isVisible() && !this.isVerifying && this.inputEl) {
        this.inputEl.focus();
      }
    }, 50);
  }

  constructor(app: App, settings: LockScreenSettings, saveSettings: () => Promise<void>) {
    this.app = app;
    this.settings = settings;
    this.saveSettings = saveSettings;
    this.createOverlay();
  }

  updateSettings(settings: LockScreenSettings) {
    this.settings = settings;
    this.applyBackgroundStyles();
    this.syncTitleBarClass();
  }

  private syncTitleBarClass() {
    if (this.isShowing && this.settings.showFullTitleBar) {
      activeDocument.body.addClass("sg-full-titlebar");
    } else {
      activeDocument.body.removeClass("sg-full-titlebar");
    }
  }

  private resolveBackgroundUrl(url: string): string {
    if (!url) return "";
    url = url.trim();

    if (/^(https?:\/\/|data:|app:\/\/)/i.test(url)) {
      return url;
    }

    if (url.startsWith("obsidian://")) {
      try {
        const parsed = new URL(url);
        const filePath = parsed.searchParams.get("file") || parsed.searchParams.get("path");
        if (filePath) {
          const file = this.app.metadataCache.getFirstLinkpathDest(decodeURIComponent(filePath), "") || 
                       this.app.vault.getAbstractFileByPath(decodeURIComponent(filePath));
          if (file && file instanceof TFile) {
            return this.app.vault.getResourcePath(file);
          }
        }
      } catch {
        // ignore
      }
    }

    const file = this.app.metadataCache.getFirstLinkpathDest(url, "") || 
                 this.app.vault.getAbstractFileByPath(url);
    if (file && file instanceof TFile) {
      return this.app.vault.getResourcePath(file);
    }

    const isWindowsAbsolute = /^[a-zA-Z]:[\\/]/i.test(url) || url.startsWith("\\\\");
    const isPosixAbsolute = url.startsWith("/");

    if (isWindowsAbsolute || isPosixAbsolute) {
      const normalizedPath = url.replace(/\\/g, "/");
      if (normalizedPath.startsWith("/")) {
        return `app://local${normalizedPath}`;
      } else {
        return `app://local/${normalizedPath}`;
      }
    }

    return url;
  }

  private applyBackgroundStyles() {
    if (!this.containerEl || !this.bgLayerEl) return;
    
    const bgUrlSetting = this.settings.customBackgroundUrl;
    if (!bgUrlSetting) {
      this.bgLayerEl.setCssStyles({
        backgroundImage: "",
        backgroundSize: "",
        backgroundPosition: "",
        filter: "",
        transform: "",
        webkitTransform: ""
      });
      return;
    }

    let resolvedUrl = "";
    try {
      resolvedUrl = this.resolveBackgroundUrl(bgUrlSetting);
    } catch (e) {
      console.warn("StoneGate: Background url resolution threw error:", e);
    }

    if (resolvedUrl) {
      const blurPx = Math.min(10, Math.max(2, this.settings.customBackgroundBlurPx ?? 10));
      const safeUrl = escapeCssUrl(resolvedUrl);
      this.bgLayerEl.setCssStyles({
        backgroundImage: `linear-gradient(rgba(0, 0, 0, 0.65), rgba(0, 0, 0, 0.65)), url('${safeUrl}')`,
        backgroundSize: "cover",
        backgroundPosition: "center",
        filter: `blur(${blurPx}px)`,
        transform: "scale(1.1)",
        webkitTransform: "scale(1.1)"
      });
    } else {
      this.bgLayerEl.setCssStyles({
        backgroundImage: "",
        backgroundSize: "",
        backgroundPosition: "",
        filter: "",
        transform: "",
        webkitTransform: ""
      });
    }
  }

  private createOverlay() {
    this.containerEl = activeDocument.createElement("div");
    this.containerEl.addClass("sg-overlay-container", "sg-overlay-hidden");

    this.bgLayerEl = this.containerEl.createDiv("sg-background-layer");

    const card = this.containerEl.createDiv("sg-overlay-card");
    this.appNameEl = card.createEl("div", { text: "StoneGate", cls: "sg-app-name" });
    this.titleEl = card.createEl("h2", { cls: "sg-title" });

    const inputWrapper = card.createDiv("sg-input-wrapper");
    this.inputEl = inputWrapper.createEl("input", {
      type: "password",
      cls: "sg-input",
      attr: { placeholder: t("overlay.passwordPlaceholder") }
    });

    const eyeToggle = inputWrapper.createEl("button", { cls: "sg-eye-toggle" });
    setIcon(eyeToggle, "eye");
    eyeToggle.addEventListener("click", () => {
      if (!this.inputEl) return;
      const isPassword = this.inputEl.type === "password";
      this.inputEl.type = isPassword ? "text" : "password";
      if (isPassword) {
        setIcon(eyeToggle, "eye-off");
      } else {
        setIcon(eyeToggle, "eye");
      }
    });

    this.hintEl = card.createDiv("sg-hint");

    this.submitBtnEl = card.createEl("button", {
      text: t("overlay.unlockButton"),
      cls: "mod-cta sg-submit-btn"
    });

    this.errorEl = card.createDiv("sg-error");
    this.counterEl = card.createDiv("sg-counter");
    this.lockoutEl = card.createDiv("sg-lockout");

    // Recovery bypass link — always in DOM, toggled via display style
    this.recoveryBypassEl = card.createDiv("sg-recovery-bypass");
    this.recoveryBypassEl.hide();
    this.recoveryLinkEl = this.recoveryBypassEl.createEl("a", {
      text: t("overlay.useRecoveryCode"),
      cls: "sg-recovery-link"
    });
    this.recoveryLinkEl.addEventListener("click", (e) => {
      e.preventDefault();
      this.openRecoveryBypassModal();
    });

    this.submitBtnEl.addEventListener("click", () => { void this.submit(); });

    // Stop all keydown bubble events from leaving the overlay container to Obsidian
    this.containerEl.addEventListener("keydown", (e) => {
      e.stopPropagation();
    });

    activeDocument.body.appendChild(this.containerEl);

    // NOTE: raw DOM MutationObserver required for tamper protection to guarantee lock overlay remains on top
    this.observer = new MutationObserver((mutations) => {
      mutations.forEach((mutation) => {
        if (mutation.type === "childList") {
          const removedNodes = Array.from(mutation.removedNodes);
          if (this.containerEl && removedNodes.includes(this.containerEl)) {
            activeDocument.body.appendChild(this.containerEl);
          }
        }
      });
    });
    this.observer.observe(activeDocument.body, { childList: true });
  }

  private handleKeydown(e: KeyboardEvent) {
    if (!this.isVisible()) return;
    
    // Unconditionally block Developer Tools shortcuts (Ctrl+Shift+I, Ctrl+Shift+J, Ctrl+Shift+C, F12, Cmd+Alt+I)
    const keyLower = e.key.toLowerCase();
    const isDevToolsShortcut = 
      e.key === "F12" ||
      ((e.ctrlKey || e.metaKey) && e.shiftKey && ["i", "j", "c"].includes(keyLower)) ||
      ((e.ctrlKey || e.metaKey) && e.altKey && ["i", "j", "c"].includes(keyLower)) ||
      ((e.ctrlKey || e.metaKey) && ["r", "w"].includes(keyLower));

    if (isDevToolsShortcut) {
      e.stopPropagation();
      e.preventDefault();
      return;
    }

    const isRecoveryModalOpen = !!activeDocument.querySelector(".sg-recovery-modal-container");
    const recoveryModal = activeDocument.querySelector(".sg-recovery-modal-container");
    const recoveryInput = recoveryModal?.querySelector("input") as HTMLInputElement;

    const activeEl = activeDocument.activeElement;
    const isFocusOnOurInput = (activeEl === this.inputEl) || (recoveryInput && activeEl === recoveryInput);

    const hasModifier = e.ctrlKey || e.metaKey || e.altKey;
    
    if (hasModifier) {
      // Allow standard editing shortcuts inside the input field:
      // Ctrl/Cmd + A, C, V, X, Z, Y (only when shift is NOT pressed)
      const isEditingShortcut = !e.shiftKey && ["a", "c", "v", "x", "z", "y"].includes(keyLower);
      
      if (isFocusOnOurInput && isEditingShortcut) {
        return;
      }
      
      e.stopPropagation();
      e.preventDefault();
      return;
    }

    if (!isFocusOnOurInput) {
      e.stopPropagation();
      e.preventDefault();
      
      if (isRecoveryModalOpen && recoveryInput) {
        recoveryInput.focus();
      } else if (this.inputEl) {
        const isLockedOut = this.settings.lockoutUntil && Date.now() < this.settings.lockoutUntil;
        if (!isLockedOut && !this.isVerifying) {
          this.inputEl.focus();
        }
      }
      return;
    }

    if (e.key === "Enter") {
      if (isRecoveryModalOpen) {
        return;
      }
      e.stopPropagation();
      e.preventDefault();
      void this.submit();
      return;
    }

    if (e.key === "Escape") {
      e.stopPropagation();
      e.preventDefault();
      return;
    }
  }

  private handleFocus(e: FocusEvent) {
    if (!this.isVisible()) return;

    const isRecoveryModalOpen = !!activeDocument.querySelector(".sg-recovery-modal-container");
    const recoveryModal = activeDocument.querySelector(".sg-recovery-modal-container");
    const recoveryInput = recoveryModal?.querySelector("input") as HTMLInputElement;

    if (isRecoveryModalOpen && recoveryInput) {
      if (e.target !== recoveryInput) {
        e.stopPropagation();
        recoveryInput.focus();
      }
    } else if (this.inputEl && e.target !== this.inputEl) {
      const isLockedOut = this.settings.lockoutUntil && Date.now() < this.settings.lockoutUntil;
      if (!isLockedOut && !this.isVerifying) {
        e.stopPropagation();
        this.inputEl.focus();
      }
    }
  }

  public show(path: ProtectedPath, previousFile: string | null, callback: UnlockCallback) {
    if (!this.containerEl) return;

    if (this.hideTimer !== null) {
      window.clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }

    this.isShowing = true;
    this.isVerifying = false;
    this.currentPath = path;
    this.previousFile = previousFile;
    this.currentCallback = callback;
    
    if (this.settings.showStoneGateTitle) {
      this.appNameEl!.show();
      this.appNameEl!.textContent = this.settings.customTitle || "StoneGate";
    } else {
      this.appNameEl!.hide();
    }
    
    const isRoot = isRootPath(path.path);
    const displayLabel = path.label && !(isRoot && path.label === "Vault")
      ? path.label
      : isRoot
        ? t("common.vault")
        : path.path;
    this.titleEl!.textContent = displayLabel;

    if (this.submitBtnEl) {
      this.submitBtnEl.textContent = t("overlay.unlockButton");
    }
    if (this.recoveryLinkEl) {
      this.recoveryLinkEl.textContent = t("overlay.useRecoveryCode");
    }
    if (this.inputEl) {
      this.inputEl.placeholder = t("overlay.passwordPlaceholder");
    }
    
    let hintText = "";
    const usesOwnPassword = Boolean(path.passwordHash || path.passwordSalt);
    if (path.showHint && path.passwordHint) {
      hintText = path.passwordHint;
    } else if (!usesOwnPassword && this.settings.showMasterHint && this.settings.passwordHint) {
      hintText = this.settings.passwordHint;
    }
    this.hintEl!.textContent = hintText;

    this.containerEl.removeClass("sg-overlay-hidden");
    this.containerEl.removeClass("sg-overlay-fade-out");
    this.containerEl.addClass("sg-overlay-fade-in");
    activeDocument.body.addClass("sg-locked");
    this.syncTitleBarClass();
    
    // Disable workspace pointer events
    const disableWorkspacePointerEvents = () => {
      if (!this.isShowing) return;
      const workspace = activeDocument.body.querySelector(".workspace") as HTMLElement;
      if (workspace) workspace.setCssStyles({ pointerEvents: "none" });
    };
    disableWorkspacePointerEvents();
    if (!this.app.workspace.layoutReady) {
      this.app.workspace.onLayoutReady(() => disableWorkspacePointerEvents());
    }

    // Block keyboard events
    window.addEventListener("keydown", this.boundHandleKeydown, { capture: true });
    activeDocument.addEventListener("focus", this.boundHandleFocus, true);
    window.addEventListener("focus", this.boundHandleWindowFocus);

    if (!this.lockScope) {
      this.lockScope = new Scope();
    }
    if (!this.scopeActive) {
      this.app.keymap.pushScope(this.lockScope);
      this.scopeActive = true;
    }

    // Hook into Obsidian layout lifecycle
    if (this.app.workspace.layoutReady) {
      this.applyBackgroundStyles();
    } else {
      this.app.workspace.onLayoutReady(() => {
        this.applyBackgroundStyles();
      });
    }

    if (this.inputEl) {
      this.inputEl.value = "";
      this.errorEl!.textContent = "";
      this.updateLockoutUI();
      
      if (this.settings.lockoutUntil && Date.now() < this.settings.lockoutUntil) {
        this.startLockoutTimer();
      } else {
        window.setTimeout(() => {
          if (this.isShowing && !this.isVerifying) {
            this.inputEl?.focus();
          }
        }, 50);
      }
    }
  }

  public isVisible(): boolean {
    return this.isShowing;
  }

  public hide() {
    if (!this.containerEl) return;

    // Immediately mark not showing so triggerLock() is never blocked during the 300ms fade-out.
    this.isShowing = false;
    this.isVerifying = false;

    if (this.hideTimer !== null) {
      window.clearTimeout(this.hideTimer);
    }

    this.containerEl.removeClass("sg-overlay-fade-in");
    this.containerEl.addClass("sg-overlay-fade-out");

    this.hideTimer = window.setTimeout(() => {
      this.hideTimer = null;
      if (this.isShowing) return;
      if (this.containerEl) {
        this.containerEl.addClass("sg-overlay-hidden");
      }
      activeDocument.body.removeClass("sg-locked");
      activeDocument.body.removeClass("sg-full-titlebar");
      const restoreWorkspacePointerEvents = () => {
        if (this.isShowing) return;
        const workspace = activeDocument.body.querySelector(".workspace") as HTMLElement;
        if (workspace) workspace.setCssStyles({ pointerEvents: "" });
      };
      restoreWorkspacePointerEvents();
      if (!this.app.workspace.layoutReady) {
        this.app.workspace.onLayoutReady(() => restoreWorkspacePointerEvents());
      }
      window.removeEventListener("keydown", this.boundHandleKeydown, { capture: true });
      activeDocument.removeEventListener("focus", this.boundHandleFocus, true);
      window.removeEventListener("focus", this.boundHandleWindowFocus);

      if (this.lockScope && this.scopeActive) {
        this.app.keymap.popScope(this.lockScope);
        this.scopeActive = false;
      }
    }, 300); // match animation duration
  }

  private async handleSuccessfulUnlock() {
    if (this.settings.intruderAlert && this.settings.totalIntruderAttempts > 0) {
      new Notice(
        t("notices.intruderAlert", { count: this.settings.totalIntruderAttempts }),
        10000
      );
    }
    this.settings.failedAttempts = 0;
    this.settings.totalIntruderAttempts = 0;
    this.settings.lockoutUntil = 0;
    await this.saveSettings();
    this.updateLockoutUI();
    const callback = this.currentCallback;
    this.currentCallback = null;
    this.hide();
    if (callback) callback(true);
  }

  private async submit() {
    if (this.isVerifying || !this.isShowing) return;
    if (!this.inputEl) return;

    const credential = resolveEffectiveCredential(this.currentPath, this.settings);

    if (credential.status === "none") {
      const callback = this.currentCallback;
      this.currentCallback = null;
      this.hide();
      if (callback) callback(true);
      return;
    }

    if (this.settings.lockoutUntil && Date.now() < this.settings.lockoutUntil) {
      return;
    }

    this.isVerifying = true;
    this.inputEl.disabled = true;
    if (this.submitBtnEl) this.submitBtnEl.disabled = true;

    const guess = this.inputEl.value;
    this.inputEl.value = "";

    try {
      let isMatch = false;
      let verificationFailed = false;

      if (credential.status === "valid") {
        try {
          isMatch = await verifyPassword(guess, credential.hash, credential.salt);
        } catch (err) {
          console.error("StoneGate: password verification failed due to invalid credential data", err);
          verificationFailed = true;
        }
      }

      if (!isMatch && hasValidCredential(this.settings.recoveryCodeHash, this.settings.recoveryCodeSalt)) {
        const upperGuess = guess.trim().toUpperCase();
        if (upperGuess.length > 0) {
          try {
            isMatch = await verifyPassword(upperGuess, this.settings.recoveryCodeHash!, this.settings.recoveryCodeSalt!);
            if (isMatch) {
              new Notice(t("notices.unlockedWithRecoveryCode"), 5000);
            }
          } catch (err) {
            console.error("StoneGate: recovery code verification failed", err);
          }
        }
      }

      if (!this.isShowing) return;

      if (isMatch) {
        await this.handleSuccessfulUnlock();
        return;
      }

      // Fail-closed when credential data is corrupted (only valid recovery code could unlock above).
      if (credential.status === "corrupted" || verificationFailed) {
        this.errorEl!.textContent = t("overlay.corruptedPasswordError");
        return;
      }

      this.settings.failedAttempts++;
      this.settings.totalIntruderAttempts++;
      this.errorEl!.textContent = t("overlay.incorrectPassword");
      
      this.inputEl.classList.remove("sg-shake");
      void this.inputEl.offsetWidth; // trigger reflow
      this.inputEl.classList.add("sg-shake");

      if (this.settings.maxFailedAttempts > 0 && this.settings.failedAttempts >= this.settings.maxFailedAttempts) {
        this.settings.lockoutUntil = Date.now() + this.settings.lockoutDurationSeconds * 1000;
        this.settings.failedAttempts = 0;
        await this.saveSettings();
        this.updateLockoutUI();
        this.startLockoutTimer();
      } else {
        await this.saveSettings();
        this.updateLockoutUI();
      }
    } finally {
      this.isVerifying = false;
      if (this.isShowing) {
        this.updateLockoutUI();
        const isLockedOut = this.settings.lockoutUntil && Date.now() < this.settings.lockoutUntil;
        if (!isLockedOut && this.inputEl) {
          this.inputEl.focus();
        }
      }
    }
  }

  private openRecoveryBypassModal() {
    if (this.isRecoveryPromptOpen) return;
    if (!hasValidCredential(this.settings.recoveryCodeHash, this.settings.recoveryCodeSalt)) {
      new Notice(t("notices.noRecoveryCodeConfigured"), 6000);
      return;
    }
    this.isRecoveryPromptOpen = true;
    new RecoveryBypassModal(this.app, this.settings, (verified: boolean) => {
      void (async () => {
        if (verified && this.isShowing) {
          new Notice(t("notices.lockoutBypassedWithRecoveryCode"), 5000);
          await this.handleSuccessfulUnlock();
        }
      })();
    }, () => {
      this.isRecoveryPromptOpen = false;
    }).open();
  }

  private updateLockoutUI() {
    const isLockedOut = this.settings.lockoutUntil && Date.now() < this.settings.lockoutUntil;
    const hasRecovery = hasValidCredential(this.settings.recoveryCodeHash, this.settings.recoveryCodeSalt);
    const isCorrupted = resolveEffectiveCredential(this.currentPath, this.settings).status === "corrupted";

    if (isLockedOut) {
      this.inputEl!.disabled = true;
      this.submitBtnEl!.disabled = true;
      this.errorEl!.textContent = "";
      this.counterEl!.textContent = "";
      
      const secondsLeft = Math.ceil((this.settings.lockoutUntil - Date.now()) / 1000);
      this.lockoutEl!.textContent = t("overlay.lockedOutForSeconds", { seconds: secondsLeft });

      if (hasRecovery) {
        this.recoveryBypassEl!.show();
      }
    } else {
      if (this.settings.lockoutUntil !== 0) {
        this.settings.lockoutUntil = 0;
        void this.saveSettings().catch(err => console.error("StoneGate: failed to save lockout settings", err));
      }
      this.inputEl!.disabled = this.isVerifying;
      this.submitBtnEl!.disabled = this.isVerifying;
      this.lockoutEl!.textContent = "";

      if (isCorrupted && hasRecovery) {
        this.recoveryBypassEl!.show();
      } else {
        this.recoveryBypassEl!.hide();
      }
      
      if (this.settings.maxFailedAttempts > 0 && this.settings.failedAttempts > 0) {
        this.counterEl!.textContent = t("overlay.attemptsCounter", {
          attempts: this.settings.failedAttempts,
          max: this.settings.maxFailedAttempts,
        });
      } else {
        this.counterEl!.textContent = "";
      }
    }
  }

  private startLockoutTimer() {
    if (this.lockoutTimer !== null) {
      window.clearInterval(this.lockoutTimer);
    }
    
    this.lockoutTimer = window.setInterval(() => {
      if (this.settings.lockoutUntil && Date.now() < this.settings.lockoutUntil) {
        this.updateLockoutUI();
      } else {
        window.clearInterval(this.lockoutTimer!);
        this.lockoutTimer = null;
        this.updateLockoutUI();
        if (this.inputEl && this.isShowing && !this.isVerifying) {
          this.inputEl.focus();
        }
      }
    }, 1000);
  }

  public dispose() {
    this.isShowing = false;
    this.isVerifying = false;
    if (this.observer) {
      this.observer.disconnect();
    }
    if (this.lockoutTimer !== null) {
      window.clearInterval(this.lockoutTimer);
      this.lockoutTimer = null;
    }
    if (this.hideTimer !== null) {
      window.clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    activeDocument.body.removeClass("sg-locked");
    activeDocument.body.removeClass("sg-full-titlebar");
    const workspace = activeDocument.body.querySelector(".workspace") as HTMLElement;
    if (workspace) workspace.setCssStyles({ pointerEvents: "" });
    window.removeEventListener("keydown", this.boundHandleKeydown, { capture: true });
    window.removeEventListener("focus", this.boundHandleWindowFocus);
    activeDocument.removeEventListener("focus", this.boundHandleFocus, true);
    if (this.lockScope && this.scopeActive) {
      this.app.keymap.popScope(this.lockScope);
      this.scopeActive = false;
    }
    if (this.containerEl && this.containerEl.parentNode) {
      this.containerEl.parentNode.removeChild(this.containerEl);
    }
  }
}
