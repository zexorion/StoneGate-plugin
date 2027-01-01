/**
 * Resolves the Document/Window pair that owns plugin UI at construction time.
 * Capturing them once (instead of reading the dynamic `activeDocument` global on every call)
 * guarantees listeners, body classes and observers are always added to and removed from the same document.
 */
export function resolveOwnerDocument(): Document {
  if (typeof activeDocument !== "undefined" && activeDocument) {
    return activeDocument;
  }
  return document;
}

export function resolveOwnerWindow(doc: Document): Window {
  return doc.defaultView ?? window;
}

export function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  const platform = navigator.platform || navigator.userAgent || "";
  return /Mac|iPhone|iPad|iPod/i.test(platform);
}

/** Schedules `cb` before the next paint, falling back to a microtask outside browsers (unit tests). */
export function schedulePrePaint(win: Window, cb: () => void): void {
  if (typeof win.requestAnimationFrame === "function") {
    win.requestAnimationFrame(() => cb());
  } else {
    void Promise.resolve().then(cb);
  }
}
