import { App, Notice, Scope, setIcon } from "obsidian";
import { LockScreenSettings, ProtectedPath } from "./types";
import { verifyPassword } from "./crypto";
import { RecoveryAttemptGuard, RecoveryBypassModal } from "./ui/modals/recovery-modal";
import { BackgroundManager } from "./ui/background-manager";
import { hasValidCredential, isRootPath, resolveEffectiveCredential } from "./utils/paths";
import { applyDirection, isMacPlatform, resolveOwnerDocument, resolveOwnerWindow } from "./utils/dom";
import { isRtlLocale, t } from "./i18n";

type UnlockCallback = (success: boolean) => void;

const DEFAULT_RECOVERY_ATTEMPT_LIMIT = 5;
const MIN_RECOVERY_COOLDOWN_SECONDS = 30;

/** IME composition, dead keys and "Process" keys must reach the input untouched. */
function isTextCompositionEvent(e: KeyboardEvent): boolean {
  return e.isComposing || e.key === "Process" || e.key === "Dead" || e.keyCode === 229;
}

function isEditingShortcut(e: KeyboardEvent, keyLower: string): boolean {
  return (
    (e.ctrlKey || e.metaKey) &&
    !e.altKey &&
    !e.shiftKey &&
    ["a", "c", "v", "x", "z", "y"].includes(keyLower)
  );
}

/** Windows/Linux AltGr characters such as @ \ { [ ] } ~ | € on international layouts. */
function isAltGraphPrintable(e: KeyboardEvent): boolean {
  if (e.metaKey || e.key.length !== 1) return false;
  const altGraph = typeof e.getModifierState === "function" && e.getModifierState("AltGraph");
  // Windows reports AltGr as Ctrl+Alt; exclude plain ASCII letters/digits so real Ctrl+Alt shortcuts stay blocked.
  return altGraph || (e.ctrlKey && e.altKey && !/^[a-z0-9]$/i.test(e.key));
}

/** macOS Option-based characters (e.g. Option+2 = ™). */
function isMacOptionPrintable(e: KeyboardEvent): boolean {
  return e.altKey && !e.ctrlKey && !e.metaKey && e.key.length === 1 && isMacPlatform();
}

export class LockOverlay implements RecoveryAttemptGuard {
  private app: App;
  private settings: LockScreenSettings;
  private readonly doc: Document;
  private readonly win: Window;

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
  private background: BackgroundManager | null = null;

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
  private disposed = false;
  private listenersAttached = false;

  private lockScope: Scope | null = null;
  private scopeActive = false;

  // Recovery code brute-force protection (kept on the overlay so closing/reopening the modal can't reset it).
  private recoveryFailedAttempts = 0;
  private recoveryCooldownUntil = 0;

  constructor(app: App, settings: LockScreenSettings, saveSettings: () => Promise<void>) {
    this.app = app;
    this.settings = settings;
    this.saveSettings = saveSettings;
    this.doc = resolveOwnerDocument();
    this.win = resolveOwnerWindow(this.doc);
    this.createOverlay();
    // Only warm the background eagerly when StoneGate is enabled and locking at startup/lockout;
    // otherwise defer warming to idle time so disabled plugins never fetch/rasterize on startup.
    if (this.settings.enabled) {
      if (this.settings.lockOnStartup || this.isLockedOut()) {
        this.applyBackground();
      } else {
        const winWithIdle = this.win as Window & {
          requestIdleCallback?: (cb: () => void) => number;
        };
        const warmWhenIdle = () => {
          if (!this.disposed && this.settings.enabled) {
            this.applyBackground();
          }
        };
        if (typeof winWithIdle.requestIdleCallback === "function") {
          winWithIdle.requestIdleCallback(warmWhenIdle);
        } else {
          this.win.setTimeout(warmWhenIdle, 1500);
        }
      }
    }
  }

  updateSettings(settings: LockScreenSettings) {
    this.settings = settings;
    applyDirection(this.containerEl, isRtlLocale());
    this.applyBackground();
    this.syncTitleBarClass();
  }

  private applyBackground() {
    this.background?.apply(this.settings.customBackgroundUrl, this.settings.customBackgroundBlurPx);
  }

  private syncTitleBarClass() {
    if (this.isShowing && this.settings.showFullTitleBar) {
      this.doc.body.addClass("sg-full-titlebar");
    } else {
      this.doc.body.removeClass("sg-full-titlebar");
    }
  }

  private isLockedOut(): boolean {
    return Boolean(this.settings.lockoutUntil && Date.now() < this.settings.lockoutUntil);
  }

  private createOverlay() {
    this.containerEl = this.doc.body.createDiv({
      cls: "sg-overlay-container sg-overlay-hidden",
    });
    applyDirection(this.containerEl, isRtlLocale());

    this.bgLayerEl = this.containerEl.createDiv("sg-background-layer");
    this.background = new BackgroundManager(this.app, this.doc, this.win, this.containerEl, this.bgLayerEl);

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
      setIcon(eyeToggle, isPassword ? "eye-off" : "eye");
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

    // NOTE: raw DOM MutationObserver required for tamper protection to guarantee lock overlay remains on top
    this.observer = new MutationObserver((mutations) => {
      if (this.disposed || !this.containerEl) return;
      for (const mutation of mutations) {
        if (mutation.type !== "childList") continue;
        if (Array.from(mutation.removedNodes).includes(this.containerEl)) {
          this.doc.body.appendChild(this.containerEl);
          return;
        }
      }
    });
    this.observer.observe(this.doc.body, { childList: true });
  }

  private getRecoveryInput(): HTMLInputElement | null {
    const recoveryModal = this.doc.querySelector(".sg-recovery-modal-container");
    return recoveryModal?.querySelector("input") ?? null;
  }

  private handleKeydown(e: KeyboardEvent) {
    if (!this.isVisible()) return;

    const key = e.key ?? "";
    const keyLower = key.toLowerCase();

    // Unconditionally block Developer Tools / reload / close shortcuts.
    const isDevToolsShortcut =
      key === "F12" ||
      ((e.ctrlKey || e.metaKey) && e.shiftKey && ["i", "j", "c"].includes(keyLower)) ||
      ((e.ctrlKey || e.metaKey) && e.altKey && ["i", "j", "c"].includes(keyLower)) ||
      ((e.ctrlKey || e.metaKey) && ["r", "w"].includes(keyLower));

    if (isDevToolsShortcut) {
      e.stopPropagation();
      e.preventDefault();
      return;
    }

    const recoveryInput = this.getRecoveryInput();
    const isRecoveryModalOpen = recoveryInput !== null || !!this.doc.querySelector(".sg-recovery-modal-container");
    const activeEl = this.doc.activeElement;
    const isFocusOnOurInput = activeEl === this.inputEl || (recoveryInput !== null && activeEl === recoveryInput);

    // Let IME composition / dead keys reach the input (and never submit on the composition-confirming Enter).
    if (isFocusOnOurInput && isTextCompositionEvent(e)) {
      return;
    }

    const hasModifier = e.ctrlKey || e.metaKey || e.altKey;
    if (hasModifier) {
      if (
        isFocusOnOurInput &&
        (isEditingShortcut(e, keyLower) || isAltGraphPrintable(e) || isMacOptionPrintable(e))
      ) {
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
      } else if (this.inputEl && !this.isLockedOut() && !this.isVerifying) {
        this.inputEl.focus();
      }
      return;
    }

    if (key === "Enter") {
      if (isRecoveryModalOpen) {
        return;
      }
      e.stopPropagation();
      e.preventDefault();
      void this.submit();
      return;
    }

    if (key === "Escape") {
      e.stopPropagation();
      e.preventDefault();
    }
  }

  private handleFocus(e: FocusEvent) {
    if (!this.isVisible()) return;

    const recoveryInput = this.getRecoveryInput();

    if (recoveryInput) {
      if (e.target !== recoveryInput) {
        e.stopPropagation();
        recoveryInput.focus();
      }
    } else if (this.inputEl && e.target !== this.inputEl) {
      if (!this.isLockedOut() && !this.isVerifying) {
        e.stopPropagation();
        this.inputEl.focus();
      }
    }
  }

  private handleWindowFocusReturn() {
    if (!this.isVisible()) return;
    if (this.isLockedOut() || this.isVerifying) return;
    this.win.setTimeout(() => {
      if (!this.disposed && this.isVisible() && !this.isVerifying && this.inputEl) {
        this.inputEl.focus();
      }
    }, 50);
  }

  private setWorkspacePointerEvents(disabled: boolean) {
    const workspace = this.doc.body.querySelector(".workspace") as HTMLElement | null;
    if (workspace) workspace.setCssStyles({ pointerEvents: disabled ? "none" : "" });
  }

  private attachListeners() {
    if (this.listenersAttached) return;
    this.listenersAttached = true;
    this.win.addEventListener("keydown", this.boundHandleKeydown, { capture: true });
    this.doc.addEventListener("focus", this.boundHandleFocus, true);
    this.win.addEventListener("focus", this.boundHandleWindowFocus);
  }

  private detachListeners() {
    this.listenersAttached = false;
    this.win.removeEventListener("keydown", this.boundHandleKeydown, { capture: true });
    this.doc.removeEventListener("focus", this.boundHandleFocus, true);
    this.win.removeEventListener("focus", this.boundHandleWindowFocus);
  }

  public show(path: ProtectedPath, previousFile: string | null, callback: UnlockCallback) {
    if (!this.containerEl || this.disposed) return;

    if (this.hideTimer !== null) {
      this.win.clearTimeout(this.hideTimer);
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

    // Background is applied immediately (memoized; no layoutReady wait).
    this.applyBackground();

    this.containerEl.removeClass("sg-overlay-hidden");
    this.containerEl.removeClass("sg-overlay-fade-out");
    this.containerEl.addClass("sg-overlay-fade-in");
    applyDirection(this.containerEl, isRtlLocale());
    this.doc.body.addClass("sg-locked");
    this.syncTitleBarClass();

    this.setWorkspacePointerEvents(true);
    if (!this.app.workspace.layoutReady) {
      this.app.workspace.onLayoutReady(() => {
        if (!this.disposed && this.isShowing) this.setWorkspacePointerEvents(true);
      });
    }

    this.attachListeners();

    if (!this.lockScope) {
      this.lockScope = new Scope();
    }
    if (!this.scopeActive) {
      this.app.keymap.pushScope(this.lockScope);
      this.scopeActive = true;
    }

    if (this.inputEl) {
      this.inputEl.value = "";
      this.errorEl!.textContent = "";
      this.updateLockoutUI();

      if (this.isLockedOut()) {
        this.startLockoutTimer();
      } else {
        this.win.setTimeout(() => {
          if (!this.disposed && this.isShowing && !this.isVerifying) {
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
      this.win.clearTimeout(this.hideTimer);
    }

    this.containerEl.removeClass("sg-overlay-fade-in");
    this.containerEl.addClass("sg-overlay-fade-out");

    this.hideTimer = this.win.setTimeout(() => {
      this.hideTimer = null;
      if (this.isShowing || this.disposed) return;
      this.finishHide();
    }, 300); // match animation duration
  }

  private finishHide() {
    this.containerEl?.addClass("sg-overlay-hidden");
    this.doc.body.removeClass("sg-locked");
    this.doc.body.removeClass("sg-full-titlebar");
    this.setWorkspacePointerEvents(false);
    if (!this.app.workspace.layoutReady) {
      this.app.workspace.onLayoutReady(() => {
        if (!this.disposed && !this.isShowing) this.setWorkspacePointerEvents(false);
      });
    }
    this.detachListeners();

    if (this.lockScope && this.scopeActive) {
      this.app.keymap.popScope(this.lockScope);
      this.scopeActive = false;
    }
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
    this.recoveryFailedAttempts = 0;
    this.recoveryCooldownUntil = 0;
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

    if (this.isLockedOut()) {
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
        if (!this.isLockedOut() && this.inputEl) {
          this.inputEl.focus();
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // RecoveryAttemptGuard
  // ---------------------------------------------------------------------------

  public getRecoveryAttemptLimit(): number {
    return this.settings.maxFailedAttempts > 0 ? this.settings.maxFailedAttempts : DEFAULT_RECOVERY_ATTEMPT_LIMIT;
  }

  public getRecoveryFailedAttempts(): number {
    return this.recoveryFailedAttempts;
  }

  public getRecoveryCooldownRemainingMs(): number {
    return Math.max(0, this.recoveryCooldownUntil - Date.now());
  }

  public async recordRecoveryFailure(): Promise<void> {
    this.recoveryFailedAttempts++;
    this.settings.totalIntruderAttempts++;

    if (this.recoveryFailedAttempts >= this.getRecoveryAttemptLimit()) {
      const cooldownSeconds = Math.max(
        MIN_RECOVERY_COOLDOWN_SECONDS,
        this.settings.lockoutDurationSeconds || 60
      );
      this.recoveryCooldownUntil = Date.now() + cooldownSeconds * 1000;
      this.recoveryFailedAttempts = 0;
      this.settings.lockoutUntil = Math.max(this.settings.lockoutUntil || 0, this.recoveryCooldownUntil);
      await this.saveSettings();
      if (this.isShowing) {
        this.updateLockoutUI();
        this.startLockoutTimer();
      }
      return;
    }

    await this.saveSettings();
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
    }, this).open();
  }

  private updateLockoutUI() {
    const isLockedOut = this.isLockedOut();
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
      this.win.clearInterval(this.lockoutTimer);
    }

    this.lockoutTimer = this.win.setInterval(() => {
      if (this.disposed) return;
      if (this.isLockedOut()) {
        this.updateLockoutUI();
      } else {
        if (this.lockoutTimer !== null) this.win.clearInterval(this.lockoutTimer);
        this.lockoutTimer = null;
        this.updateLockoutUI();
        if (this.inputEl && this.isShowing && !this.isVerifying) {
          this.inputEl.focus();
        }
      }
    }, 1000);
  }

  public dispose() {
    this.disposed = true;
    this.isShowing = false;
    this.isVerifying = false;
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
    if (this.lockoutTimer !== null) {
      this.win.clearInterval(this.lockoutTimer);
      this.lockoutTimer = null;
    }
    if (this.hideTimer !== null) {
      this.win.clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    this.background?.dispose();
    this.doc.body.removeClass("sg-locked");
    this.doc.body.removeClass("sg-full-titlebar");
    this.setWorkspacePointerEvents(false);
    this.detachListeners();
    if (this.lockScope && this.scopeActive) {
      this.app.keymap.popScope(this.lockScope);
      this.scopeActive = false;
    }
    if (this.containerEl && this.containerEl.parentNode) {
      this.containerEl.parentNode.removeChild(this.containerEl);
    }
  }
}
