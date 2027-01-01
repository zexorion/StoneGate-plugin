import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { App } from "obsidian";
import { generateSalt, hashPassword, uint8ArrayToBase64 } from "../src/crypto";
import { LockOverlay } from "../src/overlay";
import { validateAndNormalizeSettings } from "../src/settings/settings-validation";
import { ConfirmPasswordModal, PasswordModal } from "../src/ui/modals/password-modal";
import { RecoveryBypassModal } from "../src/ui/modals/recovery-modal";
import type StoneGatePlugin from "../src/main";

// Minimal fake DOM element supporting Obsidian's helper methods used by modals & overlay.
class FakeEl {
  tag: string;
  textContent = "";
  value = "";
  type = "";
  disabled = false;
  children: FakeEl[] = [];
  parentNode: FakeEl | null = null;
  style: Record<string, string> = {};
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
  createDiv(cls?: string) {
    return this.createEl("div", { cls });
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
});
