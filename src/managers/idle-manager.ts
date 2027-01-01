import { App } from "obsidian";
import { StoneGateSettings } from "../types";
import { resolveOwnerDocument, resolveOwnerWindow } from "../utils/dom";

export interface IdleManagerCallbacks {
  /** Invoked when the scheduled idle deadline fires or the app wakes up / regains focus. */
  onIdleLock: () => void;
  onBlurLock: (currentFilePath: string | null) => void;
}

/** setTimeout stores delays as a signed 32-bit integer (~24.8 days). */
const MAX_TIMER_DELAY_MS = 2_147_483_647;
const MIN_TIMER_DELAY_MS = 500;

const ACTIVITY_EVENTS = ["mousemove", "keydown", "mousedown", "touchstart"] as const;

/**
 * Tracks user activity and window focus. Activity only updates a timestamp (zero timer churn);
 * LockManager schedules a single timer for the exact next idle deadline (zero wakeups when nothing can expire).
 */
export class IdleManager {
  private app: App;
  private settings: StoneGateSettings;
  private callbacks: IdleManagerCallbacks;
  private readonly doc: Document;
  private readonly win: Window;

  private idleTimerId: number | null = null;
  private blurTimerId: number | null = null;
  private lastActivityTime = Date.now();
  private disposed = false;

  private boundActivityHandler = () => {
    this.lastActivityTime = Date.now();
  };
  private boundBlurHandler = this.handleWindowBlur.bind(this);
  private boundFocusHandler = this.handleWindowFocus.bind(this);
  private boundVisibilityHandler = this.handleVisibilityChange.bind(this);

  constructor(app: App, settings: StoneGateSettings, callbacks: IdleManagerCallbacks) {
    this.app = app;
    this.settings = settings;
    this.callbacks = callbacks;
    this.doc = resolveOwnerDocument();
    this.win = resolveOwnerWindow(this.doc);

    this.setupListeners();
  }

  public updateSettings(settings: StoneGateSettings) {
    this.settings = settings;
  }

  public recordActivity() {
    this.lastActivityTime = Date.now();
  }

  public getLastActivityTime(): number {
    return this.lastActivityTime;
  }

  public hasScheduledCheck(): boolean {
    return this.idleTimerId !== null;
  }

  /** Schedules the next idle check `delayMs` from now, or cancels it when `null`. */
  public scheduleNextCheck(delayMs: number | null) {
    if (this.idleTimerId !== null) {
      this.win.clearTimeout(this.idleTimerId);
      this.idleTimerId = null;
    }
    if (delayMs === null || this.disposed || !Number.isFinite(delayMs)) return;

    const delay = Math.min(MAX_TIMER_DELAY_MS, Math.max(MIN_TIMER_DELAY_MS, Math.ceil(delayMs)));
    this.idleTimerId = this.win.setTimeout(() => {
      this.idleTimerId = null;
      if (!this.disposed) this.callbacks.onIdleLock();
    }, delay);
  }

  private setupListeners() {
    // NOTE: raw DOM event listeners required because Obsidian provides no system-wide idle detection API
    for (const type of ACTIVITY_EVENTS) {
      this.doc.addEventListener(type, this.boundActivityHandler, { passive: true });
    }
    this.doc.addEventListener("visibilitychange", this.boundVisibilityHandler);
    this.win.addEventListener("blur", this.boundBlurHandler);
    this.win.addEventListener("focus", this.boundFocusHandler);
  }

  private handleWindowBlur() {
    if (!this.settings.enabled || !this.settings.lockOnBlur) return;

    if (this.blurTimerId !== null) {
      this.win.clearTimeout(this.blurTimerId);
      this.blurTimerId = null;
    }

    const gracePeriod = this.settings.blurGracePeriodSeconds ?? 3;
    if (gracePeriod <= 0) {
      this.executeBlurLock();
    } else {
      this.blurTimerId = this.win.setTimeout(() => {
        this.blurTimerId = null;
        this.executeBlurLock();
      }, gracePeriod * 1000);
    }
  }

  private handleWindowFocus() {
    if (this.blurTimerId !== null) {
      this.win.clearTimeout(this.blurTimerId);
      this.blurTimerId = null;
    }
    // Timers can fire late after OS sleep; check idle deadlines immediately on return.
    if (!this.disposed) this.callbacks.onIdleLock();
  }

  private handleVisibilityChange() {
    if (!this.disposed && this.doc.visibilityState === "visible") {
      this.callbacks.onIdleLock();
    }
  }

  private executeBlurLock() {
    if (this.disposed) return;
    const currentFile = this.app.workspace.getActiveFile();
    this.callbacks.onBlurLock(currentFile ? currentFile.path : null);
  }

  public dispose() {
    this.disposed = true;
    for (const type of ACTIVITY_EVENTS) {
      this.doc.removeEventListener(type, this.boundActivityHandler);
    }
    this.doc.removeEventListener("visibilitychange", this.boundVisibilityHandler);
    this.win.removeEventListener("blur", this.boundBlurHandler);
    this.win.removeEventListener("focus", this.boundFocusHandler);

    if (this.idleTimerId !== null) {
      this.win.clearTimeout(this.idleTimerId);
      this.idleTimerId = null;
    }
    if (this.blurTimerId !== null) {
      this.win.clearTimeout(this.blurTimerId);
      this.blurTimerId = null;
    }
  }
}
