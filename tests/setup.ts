// Provide browser-like globals (window, activeDocument) for Node unit tests.
const g = globalThis as Record<string, unknown>;

if (typeof g.window === "undefined") {
  g.window = globalThis;
}

const win = g.window as Record<string, unknown>;
if (typeof win.addEventListener !== "function") {
  win.addEventListener = () => {};
}
if (typeof win.removeEventListener !== "function") {
  win.removeEventListener = () => {};
}

if (typeof g.activeDocument === "undefined") {
  g.activeDocument = {
    body: {
      addClass: () => {},
      removeClass: () => {},
      appendChild: () => {},
      querySelector: () => null,
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    querySelectorAll: () => [],
    querySelector: () => null,
    createElement: () => ({}),
  };
}

if (typeof g.MutationObserver === "undefined") {
  g.MutationObserver = class {
    observe() {}
    disconnect() {}
  };
}
