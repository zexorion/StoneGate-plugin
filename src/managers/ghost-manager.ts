import { App, EventRef } from "obsidian";
import { StoneGateSettings } from "../types";
import { isRootPath, normalizeProtectedPath } from "../utils/paths";
import { resolveOwnerDocument, resolveOwnerWindow, schedulePrePaint } from "../utils/dom";

const TITLE_SELECTOR = ".nav-folder-title[data-path], .nav-file-title[data-path]";
const NAV_CONTAINER_SELECTOR = ".nav-files-container";
const GHOST_ATTR = "data-sg-ghost";

/**
 * Hides locked Ghost Mode paths in the File Explorer.
 *
 * Performance model:
 * - Zero observers while StoneGate is disabled, no Ghost paths exist, or every Ghost path is unlocked.
 * - Otherwise observes only the File Explorer `.nav-files-container` elements (not the whole document),
 *   tags newly added tree nodes synchronously inside the observer callback (before paint → no flash),
 *   and coalesces the full reconciliation into one pass per animation frame.
 */
export class GhostManager {
  private settings: StoneGateSettings;
  private isLocked: (path: string) => boolean;
  private readonly app?: App;
  private readonly doc: Document;
  private readonly win: Window;

  private lockedGhostPaths = new Set<string>();
  private navObserver: MutationObserver | null = null;
  private observedContainers: Element[] = [];
  private bodyObserver: MutationObserver | null = null;
  private layoutRef: EventRef | null = null;
  private reconcileScheduled = false;
  private containerCheckScheduled = false;
  private disposed = false;

  constructor(settings: StoneGateSettings, isLocked: (path: string) => boolean, app?: App) {
    this.settings = settings;
    this.isLocked = isLocked;
    this.app = app;
    this.doc = resolveOwnerDocument();
    this.win = resolveOwnerWindow(this.doc);

    this.registerLayoutListener();
    this.updateStyles();
  }

  public updateSettings(settings: StoneGateSettings) {
    this.settings = settings;
    this.updateStyles();
  }

  /** True while at least one DOM observer is active (exposed for diagnostics/tests). */
  public isObserving(): boolean {
    return this.navObserver !== null || this.bodyObserver !== null;
  }

  public updateStyles() {
    if (this.disposed) return;
    this.lockedGhostPaths = this.computeLockedGhostPaths();

    if (this.lockedGhostPaths.size === 0) {
      this.disconnectObservers();
      this.clearGhostModeAttributes();
      return;
    }

    this.ensureObserving();
    this.reconcile();
  }

  private computeLockedGhostPaths(): Set<string> {
    const locked = new Set<string>();
    if (!this.settings.enabled) return locked;
    for (const path of this.settings.protectedPaths) {
      if (!path.enableGhostMode) continue;
      const normalized = normalizeProtectedPath(path.path);
      if (isRootPath(normalized)) continue;
      if (this.isLocked(normalized)) {
        locked.add(normalized);
      }
    }
    return locked;
  }

  private registerLayoutListener() {
    const workspace = this.app?.workspace;
    if (!workspace || typeof workspace.on !== "function") return;
    this.layoutRef = workspace.on("layout-change", () => {
      if (this.disposed || this.lockedGhostPaths.size === 0) return;
      this.ensureObserving();
      this.scheduleReconcile();
    });
    if (typeof workspace.onLayoutReady === "function") {
      workspace.onLayoutReady(() => {
        if (this.disposed || this.lockedGhostPaths.size === 0) return;
        this.ensureObserving();
        this.scheduleReconcile();
      });
    }
  }

  private ensureObserving() {
    const containers = Array.from(this.doc.querySelectorAll(NAV_CONTAINER_SELECTOR));

    if (containers.length === 0) {
      // File Explorer not mounted yet: watch cheaply for it to appear.
      this.disconnectNavObserver();
      if (!this.bodyObserver && this.doc.body) {
        this.bodyObserver = new MutationObserver(() => this.scheduleContainerCheck());
        this.bodyObserver.observe(this.doc.body, { childList: true, subtree: true });
      }
      return;
    }

    if (this.bodyObserver) {
      this.bodyObserver.disconnect();
      this.bodyObserver = null;
    }

    const unchanged =
      this.navObserver !== null &&
      containers.length === this.observedContainers.length &&
      containers.every((c, i) => c === this.observedContainers[i]);
    if (unchanged) return;

    this.disconnectNavObserver();
    // NOTE: raw DOM MutationObserver required because Obsidian does not provide an API to hide specific file/folder tree items
    this.navObserver = new MutationObserver((mutations) => this.handleNavMutations(mutations));
    for (const container of containers) {
      this.navObserver.observe(container, { childList: true, subtree: true });
    }
    this.observedContainers = containers;
  }

  private scheduleContainerCheck() {
    if (this.containerCheckScheduled) return;
    this.containerCheckScheduled = true;
    schedulePrePaint(this.win, () => {
      this.containerCheckScheduled = false;
      if (this.disposed || this.lockedGhostPaths.size === 0) return;
      if (this.doc.querySelector(NAV_CONTAINER_SELECTOR)) {
        this.ensureObserving();
        this.reconcile();
      }
    });
  }

  private handleNavMutations(mutations: MutationRecord[]) {
    if (this.disposed || this.lockedGhostPaths.size === 0) return;
    // Tag freshly inserted rows synchronously so hidden folders never paint, even for one frame.
    for (const mutation of mutations) {
      mutation.addedNodes.forEach((node) => {
        if (node.nodeType === 1) this.tagSubtree(node as Element);
      });
    }
    this.scheduleReconcile();
  }

  private tagSubtree(root: Element) {
    if (typeof root.matches === "function" && root.matches(TITLE_SELECTOR)) {
      this.applyToTitle(root);
    }
    if (typeof root.querySelectorAll === "function") {
      root.querySelectorAll(TITLE_SELECTOR).forEach((titleEl) => this.applyToTitle(titleEl));
    }
  }

  private scheduleReconcile() {
    if (this.reconcileScheduled) return;
    this.reconcileScheduled = true;
    schedulePrePaint(this.win, () => {
      this.reconcileScheduled = false;
      if (this.disposed || this.lockedGhostPaths.size === 0) return;
      this.reconcile();
    });
  }

  private applyToTitle(titleEl: Element) {
    const rawPath = titleEl.getAttribute("data-path");
    const parentEl = titleEl.parentElement;
    if (!parentEl || !rawPath) return;

    if (this.lockedGhostPaths.has(normalizeProtectedPath(rawPath))) {
      if (parentEl.getAttribute(GHOST_ATTR) !== "true") {
        parentEl.setAttribute(GHOST_ATTR, "true");
      }
    } else if (parentEl.hasAttribute(GHOST_ATTR)) {
      parentEl.removeAttribute(GHOST_ATTR);
    }
  }

  private reconcile() {
    const roots: ParentNode[] = this.observedContainers.length > 0 ? this.observedContainers : [this.doc];
    for (const root of roots) {
      root.querySelectorAll(TITLE_SELECTOR).forEach((titleEl) => this.applyToTitle(titleEl));
    }
  }

  private clearGhostModeAttributes() {
    this.doc.querySelectorAll(`[${GHOST_ATTR}]`).forEach((el) => el.removeAttribute(GHOST_ATTR));
  }

  private disconnectNavObserver() {
    if (this.navObserver) {
      this.navObserver.disconnect();
      this.navObserver = null;
    }
    this.observedContainers = [];
  }

  private disconnectObservers() {
    this.disconnectNavObserver();
    if (this.bodyObserver) {
      this.bodyObserver.disconnect();
      this.bodyObserver = null;
    }
  }

  public dispose() {
    this.disposed = true;
    this.disconnectObservers();
    if (this.layoutRef && this.app?.workspace && typeof this.app.workspace.offref === "function") {
      this.app.workspace.offref(this.layoutRef);
    }
    this.layoutRef = null;
    this.clearGhostModeAttributes();
  }
}
