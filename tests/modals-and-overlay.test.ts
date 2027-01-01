import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { App } from "obsidian";
import { generateSalt, hashPassword, uint8ArrayToBase64 } from "../src/crypto";
import { LockOverlay } from "../src/overlay";
import { validateAndNormalizeSettings } from "../src/settings/settings-validation";
import { ConfirmPasswordModal, PasswordModal } from "../src/ui/modals/password-modal";
import { EditPathModal } from "../src/ui/modals/path-modals";
import { RecoveryBypassModal } from "../src/ui/modals/recovery-modal";
import { setLocaleOverride } from "../src/i18n";
import type StoneGatePlugin from "../src/main";

// Minimal fake DOM element supporting Obsidian's helper methods used by modals & overlay.
class FakeEl {
  tag: string;
  textContent = "";
  value = "";
  type = "";
  checked = false;
  disabled = false;
  children: FakeEl[] = [];
  parentNode: FakeEl | null = null;
  style: Record<string, string> = {};
  attrs: Record<string, string> = {};
  classes = new Set<string>();
  listeners: Record<string, Array<(e: unknown) => void>> = {};
  offsetWidth = 0;

  constructor(tag: string) {
    this.tag = tag;
  }

  classList = {
    remove: (...cls: string[]) => cls.forEach((c) => this.classes.delete(c)),
    add: (...cls: string[]) => cls.forEach((c) => this.classes.add(c)),
  };

  addClass(...cls: string[]) {
    cls.forEach((c) => this.classes.add(c));
  }
  removeClass(...cls: string[]) {
    cls.forEach((c) => this.classes.delete(c));
  }
  hasClass(cls: string) {
    return this.classes.has(cls);
  }
  empty() {
    this.children = [];
    this.textContent = "";
  }
  hide() {
    this.style.display = "none";
  }
  show() {
    this.style.display = "";
  }
  setCssStyles(styles: Record<string, string>) {
    Object.assign(this.style, styles);
  }
  setAttribute(name: string, value: string) {
    this.attrs[name] = value;
  }
  getAttribute(name: string) {
    return this.attrs[name] ?? null;
  }
  setText(t: string) {
    this.textContent = t;
  }
  focus() {}
  appendChild(child: FakeEl) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  removeChild(child: FakeEl) {
    this.children = this.children.filter((c) => c !== child);
    child.parentNode = null;
  }
  createEl(tag: string, opts?: { text?: string; type?: string; cls?: string }) {
    const el = new FakeEl(tag);
    if (opts?.text) el.textContent = opts.text;
    if (opts?.type) el.type = opts.type;
    if (opts?.cls) opts.cls.split(" ").filter(Boolean).forEach((c) => el.addClass(c));
    this.appendChild(el);
    return el;
  }
  createDiv(cls?: string | { cls?: string }) {
    const clsStr = typeof cls === "string" ? cls : cls?.cls;
    return this.createEl("div", { cls: clsStr });
  }
  createSpan(opts?: { text?: string; cls?: string }) {
    return this.createEl("span", opts);
  }
  click() {
    if (this.type === "checkbox" && !this.disabled) {
      this.checked = !this.checked;
      this.dispatch("change");
    }
    this.dispatch("click");
  }
  addEventListener(event: string, cb: (e: unknown) => void) {
    (this.listeners[event] ||= []).push(cb);
  }
  dispatch(event: string, payload: unknown = {}) {
    for (const cb of this.listeners[event] || []) {
      cb(payload);
    }
  }
  querySelector(selector: string): FakeEl | null {
    const cls = selector.startsWith(".") ? selector.slice(1) : null;
    for (const child of this.children) {
      if ((cls && child.hasClass(cls)) || child.tag === selector) return child;
      const nested = child.querySelector(selector);
      if (nested) return nested;
    }
    return null;
  }
  findAll(tag: string): FakeEl[] {
    const out: FakeEl[] = [];
    for (const child of this.children) {
      if (child.tag === tag) out.push(child);
      out.push(...child.findAll(tag));
    }
    return out;
  }
}

describe("Modal double-callback fixes & LockOverlay race/fail-closed fixes", () => {
  const g = globalThis as Record<string, unknown>;
  let prevActiveDoc: unknown;
  let body: FakeEl;

  beforeEach(() => {
    prevActiveDoc = g.activeDocument;
    body = new FakeEl("body");
    g.activeDocument = {
      body,
      activeElement: null,
      createElement: (tag: string) => new FakeEl(tag),
      addEventListener: () => {},
      removeEventListener: () => {},
      querySelector: () => null,
      querySelectorAll: () => [],
    };
  });

  afterEach(() => {
    g.activeDocument = prevActiveDoc;
  });

  it("PasswordModal fires onSubmit exactly once on success (no spurious false from onClose)", async () => {
    const calls: Array<boolean> = [];
    const modal = new PasswordModal(
      {} as App,
      {} as StoneGatePlugin,
      undefined,
      undefined,
      "Master Password",
      (ok) => calls.push(ok)
    );
    modal.contentEl = new FakeEl("div") as unknown as HTMLElement;
    modal.open();

    const content = modal.contentEl as unknown as FakeEl;
    const inputs = content.findAll("input");
    const buttons = content.findAll("button");
    const saveBtn = buttons[buttons.length - 1];

    inputs[0].value = "ValidPass1";
    inputs[1].value = "ValidPass1";
    saveBtn.dispatch("click");

    await vi.waitFor(() => {
      expect(calls.length).toBeGreaterThan(0);
    });
    expect(calls).toEqual([true]);
  });

  it("ConfirmPasswordModal does NOT fire onSubmit(true) if closed before verification finishes", async () => {
    const salt = generateSalt();
    const hash = await hashPassword("Secret123", salt);
    const saltB64 = uint8ArrayToBase64(salt);

    const calls: boolean[] = [];
    const modal = new ConfirmPasswordModal(
      {} as App,
      { settings: {} } as StoneGatePlugin,
      hash,
      saltB64,
      "Master Password",
      (ok) => calls.push(ok)
    );
    modal.contentEl = new FakeEl("div") as unknown as HTMLElement;
    modal.open();

    const content = modal.contentEl as unknown as FakeEl;
    const input = content.findAll("input")[0];
    const buttons = content.findAll("button");
    const confirmBtn = buttons[buttons.length - 1];

    input.value = "Secret123";
    confirmBtn.dispatch("click");
    // Immediately close modal while PBKDF2 verification is still in flight
    modal.close();

    // Wait long enough for PBKDF2 to finish
    await new Promise((r) => setTimeout(r, 150));
    expect(calls).toEqual([false]);
  });

  it("LockOverlay isVisible() turns false immediately on hide() during 300ms fade-out", () => {
    const app = {
      workspace: { layoutReady: true, onLayoutReady: () => {} },
      keymap: { pushScope: () => {}, popScope: () => {} },
    } as unknown as App;
    const settings = validateAndNormalizeSettings({
      enabled: true,
      passwordHash: "h",
      passwordSalt: "s",
    });

    const overlay = new LockOverlay(app, settings, async () => {});
    overlay.show(settings.protectedPaths[0], null, () => {});
    expect(overlay.isVisible()).toBe(true);

    overlay.hide();
    expect(overlay.isVisible()).toBe(false);
    overlay.dispose();
  });

  it("LockOverlay toggles sg-full-titlebar body class only when showFullTitleBar is enabled", () => {
    const app = {
      workspace: { layoutReady: true, onLayoutReady: () => {} },
      keymap: { pushScope: () => {}, popScope: () => {} },
    } as unknown as App;
    const settings = validateAndNormalizeSettings({
      enabled: true,
      passwordHash: "bWFzdGVyLWhhc2g=",
      passwordSalt: "bWFzdGVyLXNhbHQ=",
      showFullTitleBar: false,
    });

    const overlay = new LockOverlay(app, settings, async () => {});
    overlay.show(settings.protectedPaths[0], null, () => {});
    expect(body.hasClass("sg-locked")).toBe(true);
    expect(body.hasClass("sg-full-titlebar")).toBe(false);

    settings.showFullTitleBar = true;
    overlay.updateSettings(settings);
    expect(body.hasClass("sg-full-titlebar")).toBe(true);

    overlay.dispose();
    expect(body.hasClass("sg-locked")).toBe(false);
    expect(body.hasClass("sg-full-titlebar")).toBe(false);
  });

  it("LockOverlay fails closed when credential is corrupted (missing salt or invalid Base64) AND keeps recovery link visible", async () => {
    const recSalt = generateSalt();
    const recHash = await hashPassword("AB12CD", recSalt);

    const app = {
      workspace: { layoutReady: true, onLayoutReady: () => {} },
      keymap: { pushScope: () => {}, popScope: () => {} },
    } as unknown as App;
    const settings = validateAndNormalizeSettings({
      enabled: true,
      passwordHash: "%%%invalid-base64%%%",
      passwordSalt: "%%%invalid-base64%%%",
      recoveryCodeHash: recHash,
      recoveryCodeSalt: uint8ArrayToBase64(recSalt),
    });

    const overlay = new LockOverlay(app, settings, async () => {});
    const onUnlock = vi.fn();
    overlay.show(settings.protectedPaths[0], null, onUnlock);

    const container = body.children[0];
    const input = container.findAll("input")[0];
    const submitBtn = container.querySelector(".sg-submit-btn")!;
    const errorEl = container.querySelector(".sg-error")!;
    const recoveryBypassEl = container.querySelector(".sg-recovery-bypass")!;

    // Recovery link should already be visible on show() when credential is corrupted
    expect(recoveryBypassEl.style.display).not.toBe("none");

    input.value = "anything";
    submitBtn.dispatch("click");

    await vi.waitFor(() => {
      expect(errorEl.textContent).toContain("corrupted");
    });

    // Must STILL stay visible after finally -> updateLockoutUI()
    expect(recoveryBypassEl.style.display).not.toBe("none");
    expect(onUnlock).not.toHaveBeenCalled();
    expect(overlay.isVisible()).toBe(true);
    overlay.dispose();
  });

  it("PasswordModal and ConfirmPasswordModal fail closed on corrupted credentials", async () => {
    const pwdCalls: boolean[] = [];
    const pwdModal = new PasswordModal(
      {} as App,
      {} as StoneGatePlugin,
      "%%%invalid-base64%%%",
      undefined,
      "Master Password",
      (ok) => pwdCalls.push(ok)
    );
    pwdModal.contentEl = new FakeEl("div") as unknown as HTMLElement;
    pwdModal.open();

    const pwdContent = pwdModal.contentEl as unknown as FakeEl;
    const pwdInputs = pwdContent.findAll("input");
    const pwdSaveBtn = pwdContent.findAll("button").slice(-1)[0];
    const pwdError = pwdContent.querySelector(".sg-error")!;

    pwdInputs[0].value = "oldpass";
    pwdInputs[1].value = "NewPass123";
    pwdInputs[2].value = "NewPass123";
    pwdSaveBtn.dispatch("click");

    await vi.waitFor(() => {
      expect(pwdError.textContent).toContain("corrupted");
    });
    expect(pwdCalls).toEqual([]);

    const confirmCalls: boolean[] = [];
    const confirmModal = new ConfirmPasswordModal(
      {} as App,
      { settings: {} } as StoneGatePlugin,
      "%%%invalid-base64%%%",
      "%%%invalid-base64%%%",
      "Master Password",
      (ok) => confirmCalls.push(ok)
    );
    confirmModal.contentEl = new FakeEl("div") as unknown as HTMLElement;
    confirmModal.open();

    const confirmContent = confirmModal.contentEl as unknown as FakeEl;
    const confirmInput = confirmContent.findAll("input")[0];
    const confirmBtn = confirmContent.findAll("button").slice(-1)[0];
    const confirmError = confirmContent.querySelector(".sg-error")!;

    confirmInput.value = "anything";
    confirmBtn.dispatch("click");

    await vi.waitFor(() => {
      expect(confirmError.textContent).toContain("corrupted");
    });
    expect(confirmCalls).toEqual([]);
  });

  it("LockOverlay.submit ignores concurrent double-click/Enter while verifying", async () => {
    const salt = generateSalt();
    const hash = await hashPassword("GoodPass!", salt);
    const saltB64 = uint8ArrayToBase64(salt);

    const app = {
      workspace: { layoutReady: true, onLayoutReady: () => {} },
      keymap: { pushScope: () => {}, popScope: () => {} },
    } as unknown as App;
    const settings = validateAndNormalizeSettings({
      enabled: true,
      passwordHash: hash,
      passwordSalt: saltB64,
    });

    const overlay = new LockOverlay(app, settings, async () => {});
    const onUnlock = vi.fn();
    overlay.show(settings.protectedPaths[0], null, onUnlock);

    const container = body.children[0];
    const input = container.findAll("input")[0];
    const submitBtn = container.querySelector(".sg-submit-btn")!;

    input.value = "GoodPass!";
    // Trigger two rapid submits back-to-back
    submitBtn.dispatch("click");
    submitBtn.dispatch("click");

    await vi.waitFor(() => {
      expect(onUnlock).toHaveBeenCalledTimes(1);
    });

    expect(settings.failedAttempts).toBe(0);
    expect(settings.totalIntruderAttempts).toBe(0);
    overlay.dispose();
  });

  it("LockOverlay allows valid Recovery Code to rescue a corrupted Master Password", async () => {
    const recSalt = generateSalt();
    const recHash = await hashPassword("AB12CD", recSalt);

    const app = {
      workspace: { layoutReady: true, onLayoutReady: () => {} },
      keymap: { pushScope: () => {}, popScope: () => {} },
    } as unknown as App;
    const settings = validateAndNormalizeSettings({
      enabled: true,
      passwordHash: "corrupted-hash-without-salt",
      passwordSalt: undefined,
      recoveryCodeHash: recHash,
      recoveryCodeSalt: uint8ArrayToBase64(recSalt),
    });

    const overlay = new LockOverlay(app, settings, async () => {});
    const onUnlock = vi.fn();
    overlay.show(settings.protectedPaths[0], null, onUnlock);

    const container = body.children[0];
    const input = container.findAll("input")[0];
    const submitBtn = container.querySelector(".sg-submit-btn")!;

    input.value = "ab12cd";
    submitBtn.dispatch("click");

    await vi.waitFor(() => {
      expect(onUnlock).toHaveBeenCalledTimes(1);
    });
    overlay.dispose();
  });

  it("RecoveryBypassModal does NOT fire onResult(true) if closed mid-verification", async () => {
    const recSalt = generateSalt();
    const recHash = await hashPassword("ZX98CV", recSalt);

    const settings = validateAndNormalizeSettings({
      enabled: true,
      recoveryCodeHash: recHash,
      recoveryCodeSalt: uint8ArrayToBase64(recSalt),
    });

    const results: boolean[] = [];
    const modal = new RecoveryBypassModal({} as App, settings, (ok) => results.push(ok));
    modal.containerEl = new FakeEl("div") as unknown as HTMLElement;
    modal.contentEl = new FakeEl("div") as unknown as HTMLElement;
    modal.open();

    const content = modal.contentEl as unknown as FakeEl;
    const input = content.findAll("input")[0];
    const buttons = content.findAll("button");
    const unlockBtn = buttons[buttons.length - 1];

    input.value = "ZX98CV";
    unlockBtn.dispatch("click");
    modal.close();

    await new Promise((r) => setTimeout(r, 150));
    expect(results).toEqual([]);
  });

  it("LockOverlay allows AltGr, IME composition/dead keys, and macOS Option characters while blocking DevTools shortcuts", () => {
    const winListeners: Record<string, Array<(e: unknown) => void>> = {};
    const docListeners: Record<string, Array<(e: unknown) => void>> = {};
    const fakeWin = {
      addEventListener: (ev: string, cb: (e: unknown) => void) => {
        (winListeners[ev] ||= []).push(cb);
      },
      removeEventListener: (ev: string, cb: (e: unknown) => void) => {
        winListeners[ev] = (winListeners[ev] || []).filter((fn) => fn !== cb);
      },
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
    };
    const localDoc = {
      body,
      activeElement: null as FakeEl | null,
      defaultView: fakeWin,
      createElement: (tag: string) => new FakeEl(tag),
      addEventListener: (ev: string, cb: (e: unknown) => void) => {
        (docListeners[ev] ||= []).push(cb);
      },
      removeEventListener: (ev: string, cb: (e: unknown) => void) => {
        docListeners[ev] = (docListeners[ev] || []).filter((fn) => fn !== cb);
      },
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    g.activeDocument = localDoc;

    const app = {
      workspace: { layoutReady: true, onLayoutReady: () => {} },
      keymap: { pushScope: () => {}, popScope: () => {} },
    } as unknown as App;
    const settings = validateAndNormalizeSettings({
      enabled: true,
      passwordHash: "bWFzdGVyLWhhc2g=",
      passwordSalt: "bWFzdGVyLXNhbHQ=",
    });

    const overlay = new LockOverlay(app, settings, async () => {});
    overlay.show(settings.protectedPaths[0], null, () => {});
    const input = body.children[0].findAll("input")[0];
    localDoc.activeElement = input;

    const fireKey = (eventInit: Record<string, unknown>) => {
      const ev = {
        key: "",
        keyCode: 0,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        isComposing: false,
        getModifierState: () => false,
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        ...eventInit,
      };
      for (const fn of winListeners["keydown"] || []) fn(ev);
      return ev;
    };

    // 1. AltGraph printable character (@) -> allowed
    const altGrEv = fireKey({
      key: "@",
      ctrlKey: true,
      altKey: true,
      getModifierState: (m: string) => m === "AltGraph",
    });
    expect(altGrEv.preventDefault).not.toHaveBeenCalled();

    // 2. Windows Ctrl+Alt printable symbol ({) without AltGraph state -> allowed
    const winAltGrEv = fireKey({ key: "{", ctrlKey: true, altKey: true });
    expect(winAltGrEv.preventDefault).not.toHaveBeenCalled();

    // 3. IME composition Enter -> allowed and does NOT submit / preventDefault
    const imeEnter = fireKey({ key: "Enter", isComposing: true });
    expect(imeEnter.preventDefault).not.toHaveBeenCalled();

    // 4. Dead / Process key -> allowed
    const deadKey = fireKey({ key: "Dead" });
    expect(deadKey.preventDefault).not.toHaveBeenCalled();
    const processKey = fireKey({ key: "Process", keyCode: 229 });
    expect(processKey.preventDefault).not.toHaveBeenCalled();

    // 5. DevTools shortcuts remain blocked
    const devToolsI = fireKey({ key: "I", ctrlKey: true, altKey: true });
    expect(devToolsI.preventDefault).toHaveBeenCalled();
    const f12 = fireKey({ key: "F12" });
    expect(f12.preventDefault).toHaveBeenCalled();
    const ctrlAltLetter = fireKey({ key: "a", ctrlKey: true, altKey: true });
    expect(ctrlAltLetter.preventDefault).toHaveBeenCalled();

    // 6. Changing global activeDocument before dispose() still cleans up original doc/win
    g.activeDocument = {
      body: new FakeEl("body"),
      createElement: (tag: string) => new FakeEl(tag),
      addEventListener: () => {},
      removeEventListener: () => {},
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    overlay.dispose();
    expect(body.hasClass("sg-locked")).toBe(false);
    expect(winListeners["keydown"]).toHaveLength(0);
    expect(docListeners["focus"]).toHaveLength(0);
  });

  it("RecoveryBypassModal tracks intruder attempts and enforces cooldown across modal close/reopen", async () => {
    const recSalt = generateSalt();
    const recHash = await hashPassword("AB12CD", recSalt);

    const app = {
      workspace: { layoutReady: true, onLayoutReady: () => {} },
      keymap: { pushScope: () => {}, popScope: () => {} },
    } as unknown as App;
    const saveSettings = vi.fn(async () => {});
    const settings = validateAndNormalizeSettings({
      enabled: true,
      passwordHash: "bWFzdGVyLWhhc2g=",
      passwordSalt: "bWFzdGVyLXNhbHQ=",
      maxFailedAttempts: 2,
      lockoutDurationSeconds: 45,
      recoveryCodeHash: recHash,
      recoveryCodeSalt: uint8ArrayToBase64(recSalt),
    });

    const overlay = new LockOverlay(app, settings, saveSettings);
    overlay.show(settings.protectedPaths[0], null, () => {});

    const openBypass = () => {
      const modal = new RecoveryBypassModal(app, settings, () => {}, undefined, overlay);
      modal.containerEl = new FakeEl("div") as unknown as HTMLElement;
      modal.contentEl = new FakeEl("div") as unknown as HTMLElement;
      modal.open();
      const content = modal.contentEl as unknown as FakeEl;
      return {
        modal,
        input: content.findAll("input")[0],
        submitBtn: content.findAll("button").slice(-1)[0],
        errorEl: content.querySelector(".sg-recovery-error")!,
      };
    };

    // Attempt 1 (wrong) -> increments intruder count
    const m1 = openBypass();
    m1.input.value = "WRONG1";
    m1.submitBtn.dispatch("click");
    await vi.waitFor(() => {
      expect(settings.totalIntruderAttempts).toBe(1);
    });
    expect(saveSettings).toHaveBeenCalledTimes(1);

    // Attempt 2 (wrong) -> hits limit (2) and triggers recovery cooldown
    m1.input.value = "WRONG2";
    m1.submitBtn.dispatch("click");
    await vi.waitFor(() => {
      expect(settings.totalIntruderAttempts).toBe(2);
    });
    expect(overlay.getRecoveryCooldownRemainingMs()).toBeGreaterThan(0);
    m1.modal.close();

    // Reopening a fresh modal still enforces the cooldown (cannot bypass by closing/reopening)
    const m2 = openBypass();
    expect(m2.errorEl.textContent).toContain("Locked out");
    m2.input.value = "AB12CD";
    m2.submitBtn.dispatch("click");
    await new Promise((r) => setTimeout(r, 50));
    expect(overlay.isVisible()).toBe(true);
    m2.modal.close();
    overlay.dispose();
  });

  it("EditPathModal re-fetches live ProtectedPath after password change so unsaved edits persist on Save", async () => {
    const app = {
      vault: {
        getAbstractFileByPath: () => null,
      },
    } as unknown as App;

    const settings = validateAndNormalizeSettings({
      enabled: true,
      passwordHash: "bWFzdGVyLWhhc2g=",
      passwordSalt: "bWFzdGVyLXNhbHQ=",
      protectedPaths: [
        { id: "default", path: "/", label: "Vault", timeoutMinutes: 3, showHint: false },
        { id: "p-secret", path: "Secret", label: "OldLabel", timeoutMinutes: 3, showHint: false },
      ],
    });

    const plugin = {
      settings,
      lockManager: { updateGhostModeStyles: vi.fn() },
      // Emulate real StoneGatePlugin.saveSettings() replacing protectedPaths objects with fresh validated clones!
      saveSettings: vi.fn(async () => {
        Object.assign(settings, validateAndNormalizeSettings(settings));
      }),
    } as unknown as StoneGatePlugin;

    const initialPathRef = settings.protectedPaths[1];
    const onSubmit = vi.fn();
    const modal = new EditPathModal(app, plugin, initialPathRef, onSubmit);
    modal.contentEl = new FakeEl("div") as unknown as HTMLElement;
    modal.open();

    const content = modal.contentEl as unknown as FakeEl;
    const inputs = content.findAll("input");
    const labelInput = inputs[0];
    const timeoutInput = inputs[1];
    const ghostToggle = inputs[2];
    const hintInput = inputs[4];
    const showHintToggle = inputs[5];

    // User edits unsaved fields first
    labelInput.value = "NewLabel";
    timeoutInput.value = "7";
    ghostToggle.click();
    hintInput.value = "My new hint";
    showHintToggle.click();

    // Simulate a credential save replacing settings.protectedPaths with brand-new object instances
    settings.protectedPaths[1].passwordHash = "bmV3LWhhc2g=";
    settings.protectedPaths[1].passwordSalt = "bmV3LXNhbHQ=";
    await plugin.saveSettings();
    // Prove initialPathRef is now detached (stale reference)
    expect(settings.protectedPaths[1]).not.toBe(initialPathRef);

    // User clicks Save inside the still-open EditPathModal
    const saveBtn = content.findAll("button").find((b) => b.textContent === "Save")!;
    saveBtn.dispatch("click");

    await vi.waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(true);
    });

    // Live entry in settings.protectedPaths MUST contain BOTH the new password AND all form edits
    const saved = settings.protectedPaths.find((p) => p.id === "p-secret")!;
    expect(saved.passwordHash).toBe("bmV3LWhhc2g=");
    expect(saved.label).toBe("NewLabel");
    expect(saved.timeoutMinutes).toBe(7);
    expect(saved.enableGhostMode).toBe(true);
    expect(saved.showInUnlockMenu).toBe(true);
    expect(saved.passwordHint).toBe("My new hint");
    expect(saved.showHint).toBe(true);
  });

  it("LockOverlay applies RTL direction and Arabic labels when Arabic locale is active", () => {
    const app = {
      workspace: { layoutReady: true, onLayoutReady: () => {} },
      keymap: { pushScope: () => {}, popScope: () => {} },
    } as unknown as App;
    const settings = validateAndNormalizeSettings({
      enabled: true,
      passwordHash: "bWFzdGVyLWhhc2g=",
      passwordSalt: "bWFzdGVyLXNhbHQ=",
    });

    try {
      setLocaleOverride("ar");
      const overlay = new LockOverlay(app, settings, async () => {});
      overlay.show(settings.protectedPaths[0], null, () => {});

      const container = body.children[0];
      expect(container.getAttribute("dir")).toBe("rtl");
      expect(container.querySelector(".sg-title")?.textContent).toBe("الخزنة");
      expect(container.querySelector(".sg-submit-btn")?.textContent).toBe("فتح");

      setLocaleOverride("en");
      overlay.updateSettings(settings);
      expect(container.getAttribute("dir")).toBe("ltr");
      overlay.dispose();
    } finally {
      setLocaleOverride(null);
    }
  });

  it("sets, confirms, and unlocks a UTF-8 password (Arabic + NFD/NFC cross-OS) end-to-end across PasswordModal, ConfirmPasswordModal, and LockOverlay", async () => {
    const app = {
      workspace: { layoutReady: true, onLayoutReady: () => {} },
      keymap: { pushScope: () => {}, popScope: () => {} },
    } as unknown as App;

    // 1. Set Arabic + accented NFC password via PasswordModal
    let savedHash: string | undefined;
    let savedSalt: string | undefined;
    const setModal = new PasswordModal(
      app,
      {} as StoneGatePlugin,
      undefined,
      undefined,
      "Master Password",
      (ok, hash, salt) => {
        if (ok) {
          savedHash = hash;
          savedSalt = salt;
        }
      }
    );
    setModal.contentEl = new FakeEl("div") as unknown as HTMLElement;
    setModal.open();
    const setContent = setModal.contentEl as unknown as FakeEl;
    const setInputs = setContent.findAll("input");
    const setSaveBtn = setContent.findAll("button").slice(-1)[0];

    const nfcPassword = "\u0643\u0644\u0645\u0629-\u0623\u0645\u0627\u0646-caf\u00e9";
    const nfdEquivalent = "\u0643\u0644\u0645\u0629-\u0627\u0654\u0645\u0627\u0646-cafe\u0301";
    expect(nfcPassword).not.toBe(nfdEquivalent);

    setInputs[0].value = nfcPassword;
    setInputs[1].value = nfcPassword;
    setSaveBtn.dispatch("click");

    await vi.waitFor(() => {
      expect(savedHash).toBeTruthy();
      expect(savedSalt).toBeTruthy();
    });

    // 2. Confirm password via ConfirmPasswordModal using the NFD-encoded equivalent (macOS/iOS input)
    let confirmed = false;
    const confirmModal = new ConfirmPasswordModal(
      app,
      { settings: {} } as StoneGatePlugin,
      savedHash,
      savedSalt,
      "Master Password",
      (ok) => {
        confirmed = ok;
      }
    );
    confirmModal.contentEl = new FakeEl("div") as unknown as HTMLElement;
    confirmModal.open();
    const confirmContent = confirmModal.contentEl as unknown as FakeEl;
    confirmContent.findAll("input")[0].value = nfdEquivalent;
    confirmContent.findAll("button").slice(-1)[0].dispatch("click");

    await vi.waitFor(() => {
      expect(confirmed).toBe(true);
    });

    // 3. Unlock LockOverlay using the Arabic/UTF-8 password
    const settings = validateAndNormalizeSettings({
      enabled: true,
      passwordHash: savedHash,
      passwordSalt: savedSalt,
    });
    const overlay = new LockOverlay(app, settings, async () => {});
    const onUnlock = vi.fn();
    overlay.show(settings.protectedPaths[0], null, onUnlock);

    const container = body.children[0];
    const overlayInput = container.findAll("input")[0];
    const submitBtn = container.querySelector(".sg-submit-btn")!;

    overlayInput.value = nfdEquivalent;
    submitBtn.dispatch("click");

    await vi.waitFor(() => {
      expect(onUnlock).toHaveBeenCalledWith(true);
    });
    expect(overlay.isVisible()).toBe(false);
    overlay.dispose();
  });
});
