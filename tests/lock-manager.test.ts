import { describe, expect, it, vi, afterEach } from "vitest";
import { App, Notice, TFile } from "obsidian";
import { GhostManager } from "../src/managers/ghost-manager";
import { LockManager } from "../src/managers/lock-manager";
import { LockOverlay } from "../src/overlay";
import { StoneGateSettingTab } from "../src/settings/settings-tab";
import { validateAndNormalizeSettings } from "../src/settings/settings-validation";
import { ProtectedPath, StoneGateSettings } from "../src/types";
import { UnlockPathModal } from "../src/ui/modals/unlock-path-modal";
import StoneGatePlugin from "../src/main";

const VALID_MASTER_HASH = "bWFzdGVyLWhhc2g=";
const VALID_MASTER_SALT = "bWFzdGVyLXNhbHQ=";
const VALID_CUSTOM_HASH = "Y3VzdG9tLWhhc2g=";
const VALID_CUSTOM_SALT = "Y3VzdG9tLXNhbHQ=";
const VALID_MENU_HASH = "bWVudS1oYXNo";
const VALID_MENU_SALT = "bWVudS1zYWx0";

function createTestHarness(overrides: Partial<StoneGateSettings> = {}, activeFilePath: string | null = null) {
  let currentActiveFile = activeFilePath ? new TFile(activeFilePath) : null;

  const app = {
    workspace: {
      getActiveFile: () => currentActiveFile,
    },
  } as unknown as App;

  let overlayVisible = false;
  const showCalls: ProtectedPath[] = [];
  const overlay = {
    isVisible: () => overlayVisible,
    show: vi.fn((path: ProtectedPath, _prev: string | null, _cb: (ok: boolean) => void) => {
      overlayVisible = true;
      showCalls.push(path);
    }),
    hide: vi.fn(() => {
      overlayVisible = false;
    }),
    updateSettings: vi.fn(),
    dispose: vi.fn(),
  } as unknown as LockOverlay;

  const settings = validateAndNormalizeSettings({
    enabled: true,
    passwordHash: VALID_MASTER_HASH,
    passwordSalt: VALID_MASTER_SALT,
    ...overrides,
  });

  const lockManager = new LockManager(app, settings, overlay);

  return {
    app,
    overlay,
    settings,
    lockManager,
    showCalls,
    setActiveFile: (p: string | null) => {
      currentActiveFile = p ? new TFile(p) : null;
    },
    setOverlayVisible: (v: boolean) => {
      overlayVisible = v;
    },
  };
}

describe("LockManager core behavior & Issue #1", () => {
  const disposables: LockManager[] = [];

  afterEach(() => {
    while (disposables.length > 0) {
      disposables.pop()?.dispose();
    }
    Notice.messages.length = 0;
  });

  it("matches normalized paths even when stored with trailing slashes", () => {
    const h = createTestHarness({
      protectedPaths: [
        { id: "default", path: "/", label: "Vault", timeoutMinutes: 3, showHint: false },
        { id: "p1", path: "Secret/", label: "Secret", timeoutMinutes: 3, showHint: false },
        { id: "p2", path: "Secret/Deep/", label: "Deep", timeoutMinutes: 3, showHint: false },
      ],
    });
    disposables.push(h.lockManager);

    expect(h.lockManager.getMatchingPath("Secret/note.md")?.id).toBe("p1");
    expect(h.lockManager.getMatchingPath("Secret/Deep/file.md")?.id).toBe("p2");
    expect(h.lockManager.getMatchingPath("Other/note.md")?.id).toBe("default");
  });

  it("treats timeoutMinutes = 0 as never auto-lock on idle", () => {
    const h = createTestHarness({
      protectedPaths: [
        { id: "default", path: "/", timeoutMinutes: 0, showHint: false },
        { id: "timed", path: "Timed", timeoutMinutes: 2, showHint: false },
      ],
    });
    disposables.push(h.lockManager);

    h.lockManager.unlock("default");
    h.lockManager.unlock("timed");

    // Advance time by 10 hours
    const tenHoursLater = Date.now() + 10 * 60 * 60 * 1000;
    h.lockManager.checkTimeouts(tenHoursLater);

    expect(h.lockManager.isLocked("Public/note.md")).toBe(false);
    expect(h.lockManager.isLocked("Timed/note.md")).toBe(true);
  });

  it("fails closed when a path or master credential is corrupted (missing salt)", () => {
    const h = createTestHarness({
      passwordHash: VALID_MASTER_HASH,
      passwordSalt: undefined,
      protectedPaths: [
        { id: "default", path: "/", timeoutMinutes: 3, showHint: false },
      ],
    });
    disposables.push(h.lockManager);

    expect(h.lockManager.isLocked("note.md")).toBe(true);
    h.lockManager.triggerLock("note.md");
    expect(h.showCalls).toHaveLength(1);
  });

  it("getRootPath always selects root '/' even if a non-root path carried id 'default'", () => {
    const h = createTestHarness({
      protectedPaths: [
        { id: "default", path: "NotRoot", timeoutMinutes: 3, showHint: false },
      ],
    });
    disposables.push(h.lockManager);

    const root = h.lockManager.getRootPath();
    expect(root.path).toBe("/");
  });

  it("StoneGateSettingTab.hide() triggers enforceLockOnActiveFile()", () => {
    const h = createTestHarness(
      {
        enabled: true,
        protectedPaths: [
          { id: "default", path: "/", timeoutMinutes: 3, showHint: false },
        ],
      },
      "Notes/private.md"
    );
    disposables.push(h.lockManager);

    const fakePlugin = {
      settings: h.settings,
      lockManager: h.lockManager,
    } as unknown as StoneGatePlugin;

    const tab = new StoneGateSettingTab(h.app, fakePlugin);
    h.lockManager.setSettingsOpen(true);
    expect(h.showCalls).toHaveLength(0);

    tab.hide();
    expect(h.showCalls).toHaveLength(1);
  });

  it("GhostManager sets and clears data-sg-ghost attributes on DOM folder elements", () => {
    const g = globalThis as Record<string, unknown>;
    const prevDoc = g.activeDocument;

    const attrs = new Map<string, string>();
    const parentEl = {
      getAttribute: (k: string) => attrs.get(k) ?? null,
      setAttribute: (k: string, v: string) => attrs.set(k, v),
      hasAttribute: (k: string) => attrs.has(k),
      removeAttribute: (k: string) => attrs.delete(k),
    };
    const titleEl = {
      getAttribute: (k: string) => (k === "data-path" ? "Secret/" : null),
      parentElement: parentEl,
    };

    g.activeDocument = {
      body: {},
      querySelectorAll: (sel: string) => {
        if (sel === ".nav-folder-title[data-path], .nav-file-title[data-path]") {
          return [titleEl];
        }
        if (sel === "[data-sg-ghost]") {
          return attrs.has("data-sg-ghost") ? [parentEl] : [];
        }
        return [];
      },
    };

    try {
      let locked = true;
      const settings = validateAndNormalizeSettings({
        enabled: true,
        protectedPaths: [
          { id: "default", path: "/", timeoutMinutes: 3, showHint: false },
          { id: "g1", path: "Secret/", timeoutMinutes: 3, showHint: false, enableGhostMode: true },
        ],
      });

      const gm = new GhostManager(settings, () => locked);
      expect(attrs.get("data-sg-ghost")).toBe("true");

      locked = false;
      gm.updateStyles();
      expect(attrs.has("data-sg-ghost")).toBe(false);

      gm.dispose();
    } finally {
      g.activeDocument = prevDoc;
    }
  });

  it("enforces lock on active file when settings close, without locking mid-settings", () => {
    const h = createTestHarness(
      {
        enabled: false,
        protectedPaths: [
          { id: "default", path: "/", timeoutMinutes: 3, showHint: false },
        ],
      },
      "Notes/private.md"
    );
    disposables.push(h.lockManager);

    h.lockManager.setSettingsOpen(true);
    h.settings.enabled = true;
    h.lockManager.updateSettings(h.settings);
    // Should not interrupt while Settings tab is open
    expect(h.showCalls).toHaveLength(0);

    // Leaving settings locks the active protected file immediately
    h.lockManager.setSettingsOpen(false);
    h.lockManager.enforceLockOnActiveFile();
    expect(h.showCalls).toHaveLength(1);
  });

  it("Issue #1: keeps Ghost Mode paths hidden when unlocking a regular master-password path", () => {
    const h = createTestHarness({
      keepGhostPathsHiddenOnMasterUnlock: true,
      protectedPaths: [
        { id: "default", path: "/", timeoutMinutes: 3, showHint: false },
        { id: "regular", path: "Work", timeoutMinutes: 3, showHint: false },
        { id: "ghost1", path: "GhostA", timeoutMinutes: 3, showHint: false, enableGhostMode: true },
        { id: "ghost2", path: "GhostB", timeoutMinutes: 3, showHint: false, enableGhostMode: true },
        {
          id: "custom",
          path: "Custom",
          timeoutMinutes: 3,
          showHint: false,
          passwordHash: VALID_CUSTOM_HASH,
          passwordSalt: VALID_CUSTOM_SALT,
        },
      ],
    });
    disposables.push(h.lockManager);

    // Unlocking vault/regular path unlocks other regular master paths, NOT ghost or custom paths
    h.lockManager.handleUnlockSuccess("default");
    expect(h.lockManager.isLocked("any.md")).toBe(false);
    expect(h.lockManager.isLocked("Work/doc.md")).toBe(false);
    expect(h.lockManager.isLocked("GhostA/secret.md")).toBe(true);
    expect(h.lockManager.isLocked("GhostB/secret.md")).toBe(true);
    expect(h.lockManager.isLocked("Custom/file.md")).toBe(true);

    // Unlocking GhostA only unlocks GhostA, not GhostB
    h.lockManager.handleUnlockSuccess("ghost1");
    expect(h.lockManager.isLocked("GhostA/secret.md")).toBe(false);
    expect(h.lockManager.isLocked("GhostB/secret.md")).toBe(true);
  });

  it("Issue #1: supports legacy cascade when keepGhostPathsHiddenOnMasterUnlock is false", () => {
    const h = createTestHarness({
      keepGhostPathsHiddenOnMasterUnlock: false,
      protectedPaths: [
        { id: "default", path: "/", timeoutMinutes: 3, showHint: false },
        { id: "ghost1", path: "GhostA", timeoutMinutes: 3, showHint: false, enableGhostMode: true },
      ],
    });
    disposables.push(h.lockManager);

    h.lockManager.handleUnlockSuccess("default");
    expect(h.lockManager.isLocked("GhostA/secret.md")).toBe(false);
  });

  it("Issue #1: UnlockPathModal direct unlock only bypasses second prompt when menu password was verified and path has no custom password", () => {
    const h = createTestHarness({
      keepGhostPathsHiddenOnMasterUnlock: true,
      unlockMenuDirectUnlock: true,
      unlockMenuPasswordHash: VALID_MENU_HASH,
      unlockMenuPasswordSalt: VALID_MENU_SALT,
      protectedPaths: [
        { id: "default", path: "/", timeoutMinutes: 3, showHint: false },
        { id: "ghostShared", path: "GhostShared", timeoutMinutes: 3, showHint: false, enableGhostMode: true },
        { id: "ghostOther", path: "GhostOther", timeoutMinutes: 3, showHint: false, enableGhostMode: true },
        {
          id: "ghostCustom",
          path: "GhostCustom",
          timeoutMinutes: 3,
          showHint: false,
          enableGhostMode: true,
          passwordHash: VALID_CUSTOM_HASH,
          passwordSalt: VALID_CUSTOM_SALT,
        },
        {
          id: "ghostCorrupt",
          path: "GhostCorrupt",
          timeoutMinutes: 3,
          showHint: false,
          enableGhostMode: true,
          passwordHash: VALID_CUSTOM_HASH,
        },
      ],
    });
    disposables.push(h.lockManager);

    const fakePlugin = {
      settings: h.settings,
      lockManager: h.lockManager,
    } as unknown as StoneGatePlugin;

    const fakeEvt = {} as MouseEvent;

    // 1. Authenticated via menu password -> shared ghost path unlocks directly without overlay
    const authedModal = new UnlockPathModal(h.app, fakePlugin, true);
    authedModal.onChooseItem(h.settings.protectedPaths[1], fakeEvt);
    expect(h.showCalls).toHaveLength(0);
    expect(h.lockManager.isLocked("GhostShared/a.md")).toBe(false);
    // Does not leak/cascade to other Ghost paths
    expect(h.lockManager.isLocked("GhostOther/b.md")).toBe(true);

    // 2. Custom-password ghost path STILL requires its own password overlay
    authedModal.onChooseItem(h.settings.protectedPaths[3], fakeEvt);
    expect(h.showCalls).toHaveLength(1);
    expect(h.showCalls[0].id).toBe("ghostCustom");
    h.setOverlayVisible(false);

    // 3. Corrupted custom-password ghost path STILL triggers overlay (fail-closed)
    authedModal.onChooseItem(h.settings.protectedPaths[4], fakeEvt);
    expect(h.showCalls).toHaveLength(2);
    expect(h.showCalls[1].id).toBe("ghostCorrupt");
    h.setOverlayVisible(false);

    // 4. Unauthenticated menu (no Unlock Menu password) NEVER skips password
    const unauthedModal = new UnlockPathModal(h.app, fakePlugin, false);
    unauthedModal.onChooseItem(h.settings.protectedPaths[2], fakeEvt);
    expect(h.showCalls).toHaveLength(3);
    expect(h.showCalls[2].id).toBe("ghostOther");
    h.setOverlayVisible(false);

    // 5. With unlockMenuDirectUnlock disabled (default), even authenticated menu triggers overlay
    h.settings.unlockMenuDirectUnlock = false;
    h.lockManager.lock("ghostShared");
    const defaultModal = new UnlockPathModal(h.app, fakePlugin, true);
    defaultModal.onChooseItem(h.settings.protectedPaths[1], fakeEvt);
    expect(h.showCalls).toHaveLength(4);
    expect(h.showCalls[3].id).toBe("ghostShared");
  });

  it("GhostManager disconnects observers when no Ghost paths are locked and tags addedNodes synchronously", () => {
    const g = globalThis as Record<string, unknown>;
    const prevDoc = g.activeDocument;
    const prevMO = g.MutationObserver;

    const observedTargets: unknown[] = [];
    let activeCallback: ((mutations: MutationRecord[]) => void) | null = null;

    g.MutationObserver = class {
      constructor(cb: (mutations: MutationRecord[]) => void) {
        activeCallback = cb;
      }
      observe(target: unknown) {
        observedTargets.push(target);
      }
      disconnect() {}
    };

    const makeNode = (dataPath: string) => {
      const attrs = new Map<string, string>();
      const parent = {
        getAttribute: (k: string) => attrs.get(k) ?? null,
        setAttribute: (k: string, v: string) => attrs.set(k, v),
        hasAttribute: (k: string) => attrs.has(k),
        removeAttribute: (k: string) => attrs.delete(k),
      };
      const title = {
        nodeType: 1,
        matches: () => true,
        querySelectorAll: () => [],
        getAttribute: (k: string) => (k === "data-path" ? dataPath : null),
        parentElement: parent,
      };
      return { attrs, parent, title };
    };

    const n1 = makeNode("GhostA");
    const nav1 = { querySelectorAll: () => [n1.title] };
    const nav2 = { querySelectorAll: () => [] };

    g.activeDocument = {
      body: {},
      querySelector: (sel: string) => (sel === ".nav-files-container" ? nav1 : null),
      querySelectorAll: (sel: string) => {
        if (sel === ".nav-files-container") return [nav1, nav2];
        if (sel === "[data-sg-ghost]") return n1.attrs.has("data-sg-ghost") ? [n1.parent] : [];
        return [];
      },
    };

    try {
      let locked = true;
      const settings = validateAndNormalizeSettings({
        enabled: true,
        protectedPaths: [
          { id: "default", path: "/", timeoutMinutes: 3, showHint: false },
          { id: "g1", path: "GhostA", timeoutMinutes: 3, showHint: false, enableGhostMode: true },
        ],
      });

      const gm = new GhostManager(settings, () => locked);
      // Observes both .nav-files-container elements, NOT document.body
      expect(gm.isObserving()).toBe(true);
      expect(observedTargets).toEqual([nav1, nav2]);
      expect(n1.attrs.get("data-sg-ghost")).toBe("true");

      // Synchronously tags a freshly inserted DOM node before rAF runs
      const dynamicNode = makeNode("GhostA");
      activeCallback?.([{ addedNodes: [dynamicNode.title] } as unknown as MutationRecord]);
      expect(dynamicNode.attrs.get("data-sg-ghost")).toBe("true");

      // Unlocking all Ghost paths disconnects observer completely (zero overhead while unlocked)
      locked = false;
      gm.updateStyles();
      expect(gm.isObserving()).toBe(false);
      expect(n1.attrs.has("data-sg-ghost")).toBe(false);

      gm.dispose();
    } finally {
      g.activeDocument = prevDoc;
      g.MutationObserver = prevMO;
    }
  });

  it("IdleManager + LockManager schedule exact lazy deadlines and zero timers when nothing can expire", () => {
    vi.useFakeTimers();
    try {
      const h = createTestHarness({
        protectedPaths: [
          { id: "default", path: "/", timeoutMinutes: 0, showHint: false },
          { id: "short", path: "Short", timeoutMinutes: 0.5, showHint: false }, // 30s
        ],
      });
      disposables.push(h.lockManager);

      // All locked -> zero scheduled idle timers
      expect(h.lockManager.hasScheduledIdleTimer()).toBe(false);

      // Unlocking a timeoutMinutes=0 path still schedules zero timers
      h.lockManager.unlock("default");
      expect(h.lockManager.hasScheduledIdleTimer()).toBe(false);

      // Unlocking a 0.5-minute (30s) path schedules one exact deadline
      h.lockManager.unlock("short");
      expect(h.lockManager.hasScheduledIdleTimer()).toBe(true);
      expect(h.lockManager.isLocked("Short/a.md")).toBe(false);

      // Advance 29s -> still unlocked
      vi.advanceTimersByTime(29_000);
      expect(h.lockManager.isLocked("Short/a.md")).toBe(false);

      // Advance remaining 1.5s -> locks accurately at 30s and clears timer
      vi.advanceTimersByTime(1_500);
      expect(h.lockManager.isLocked("Short/a.md")).toBe(true);
      expect(h.lockManager.hasScheduledIdleTimer()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("handlePathRename updates exact/nested paths idempotently, merges collisions fail-closed, and syncs background URL", () => {
    const h = createTestHarness({
      customBackgroundUrl: "Secret/wall.png",
      protectedPaths: [
        { id: "default", path: "/", timeoutMinutes: 3, showHint: false },
        { id: "p1", path: "Secret", label: "Secret", timeoutMinutes: 3, showHint: false, enableGhostMode: true },
        { id: "p2", path: "Secret/Sub", timeoutMinutes: 3, showHint: false },
        {
          id: "target",
          path: "Existing",
          timeoutMinutes: 5,
          showHint: false,
          passwordHash: VALID_CUSTOM_HASH,
          passwordSalt: VALID_CUSTOM_SALT,
        },
      ],
    });
    disposables.push(h.lockManager);
    h.lockManager.setPreviousFile("Secret/note.md");

    // 1. Folder rename updates exact match, nested descendant, previousFile, and vault-relative background
    expect(h.lockManager.handlePathRename("Secret", "Private")).toBe(true);
    expect(h.settings.protectedPaths.map((p) => p.path)).toContain("Private");
    expect(h.settings.protectedPaths.map((p) => p.path)).toContain("Private/Sub");
    expect(h.settings.protectedPaths.map((p) => p.path)).not.toContain("Secret");
    expect(h.lockManager.getPreviousFile()).toBe("Private/note.md");
    expect(h.settings.customBackgroundUrl).toBe("Private/wall.png");

    // 2. Duplicate child rename event emitted by Obsidian is a clean idempotent no-op
    expect(h.lockManager.handlePathRename("Secret/Sub", "Private/Sub")).toBe(false);

    // 3. Collision: renaming Private -> Existing merges fail-closed without dropping custom credential or Ghost Mode
    h.lockManager.unlock("p1");
    h.lockManager.unlock("target");
    expect(h.lockManager.handlePathRename("Private", "Existing")).toBe(true);

    const merged = h.settings.protectedPaths.find((p) => p.path === "Existing")!;
    expect(merged).toBeDefined();
    expect(h.settings.protectedPaths.filter((p) => p.path === "Existing")).toHaveLength(1);
    expect(merged.enableGhostMode).toBe(true);
    expect(merged.passwordHash).toBe(VALID_CUSTOM_HASH);
    // Must be fail-closed (re-locked) after collision merge
    expect(h.lockManager.isLocked("Existing/file.md")).toBe(true);
  });

  it("lock-folder on root path calls lockAll() so Ghost Mode sub-paths are also re-hidden", () => {
    const h = createTestHarness(
      {
        protectedPaths: [
          { id: "default", path: "/", timeoutMinutes: 3, showHint: false },
          { id: "ghost1", path: "GhostA", timeoutMinutes: 3, showHint: false, enableGhostMode: true },
        ],
      },
      "Public/readme.md"
    );
    disposables.push(h.lockManager);

    h.lockManager.unlock("default");
    h.lockManager.unlock("ghost1");
    expect(h.lockManager.isLocked("GhostA/secret.md")).toBe(false);

    const plugin = Object.create(StoneGatePlugin.prototype) as StoneGatePlugin;
    plugin.app = h.app;
    plugin.settings = h.settings;
    plugin.lockManager = h.lockManager;

    plugin.executeLockCurrentFolderCommand();

    expect(h.lockManager.isLocked("Public/readme.md")).toBe(true);
    expect(h.lockManager.isLocked("GhostA/secret.md")).toBe(true);
    expect(h.showCalls).toHaveLength(1);
  });

  it("StoneGatePlugin save queue serializes writes, recovers after rejection, and immediate save cancels pending debounce", async () => {
    vi.useFakeTimers();
    try {
      const h = createTestHarness();
      disposables.push(h.lockManager);

      const writes: string[] = [];
      let failFirst = true;

      const plugin = Object.create(StoneGatePlugin.prototype) as StoneGatePlugin;
      // Initialize private fields for the prototype instance
      Object.assign(plugin as unknown as Record<string, unknown>, {
        app: h.app,
        settings: h.settings,
        lockManager: h.lockManager,
        overlay: h.overlay,
        saveQueue: Promise.resolve(),
        pendingSaveTimer: null,
        pendingSaveDirty: false,
        ownerDoc: null,
        ownerWin: window,
      });

      plugin.saveData = vi.fn(async (data: StoneGateSettings) => {
        if (failFirst) {
          failFirst = false;
          throw new Error("disk full");
        }
        writes.push(data.customTitle ?? "");
      });

      // 1. Rejection on save #1 does not permanently wedge save #2
      h.settings.customTitle = "First";
      await expect(plugin.saveSettings()).rejects.toThrow("disk full");

      h.settings.customTitle = "Recovered";
      await expect(plugin.saveSettings()).resolves.toBeUndefined();
      expect(writes).toEqual(["Recovered"]);

      // 2. Scheduled debounced save is cancelled when immediate saveSettings() runs
      h.settings.customTitle = "Debounced";
      plugin.scheduleSaveSettings(300);
      h.settings.customTitle = "Immediate";
      await plugin.saveSettings();
      vi.advanceTimersByTime(500);
      expect(writes).toEqual(["Recovered", "Immediate"]);

      // 3. flushPendingSave() immediately persists a dirty scheduled save
      h.settings.customTitle = "Flushed";
      plugin.scheduleSaveSettings(300);
      await plugin.flushPendingSave();
      expect(writes).toEqual(["Recovered", "Immediate", "Flushed"]);
    } finally {
      vi.useRealTimers();
    }
  });
});
