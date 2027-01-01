// Minimal mock of the "obsidian" package for unit testing pure plugin logic in Node.

export class TAbstractFile {
  path: string;
  name: string;
  constructor(path: string) {
    this.path = path;
    const parts = path.split("/");
    this.name = parts[parts.length - 1] || path;
  }
}

export class TFile extends TAbstractFile {
  extension: string;
  constructor(path: string) {
    super(path);
    const dotIdx = this.name.lastIndexOf(".");
    this.extension = dotIdx >= 0 ? this.name.slice(dotIdx + 1) : "";
  }
}

export class TFolder extends TAbstractFile {}

export class Notice {
  static messages: string[] = [];
  message: string;
  constructor(message: string) {
    this.message = message;
    Notice.messages.push(message);
  }
}

export class Scope {}

export const Platform = {
  isDesktop: true,
  isMobile: false,
  isDesktopApp: true,
  isMobileApp: false,
  isIosApp: false,
  isAndroidApp: false,
  isPhone: false,
  isTablet: false,
  isMacOS: false,
  isWin: false,
  isLinux: true,
  isSafari: false,
};

export function setIcon(_el: HTMLElement, _iconId: string): void {}

export function debounce<T extends (...args: unknown[]) => unknown>(
  cb: T,
  _timeout?: number,
  _resetTimer?: boolean
): T {
  return cb;
}

export function normalizePath(p: string): string {
  const replaced = p.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/+|\/+$/g, "");
  return replaced === "" ? "/" : replaced;
}

export class Modal {
  app: unknown;
  contentEl: unknown;
  containerEl: unknown;
  constructor(app: unknown) {
    this.app = app;
  }
  open(): void {
    this.onOpen();
  }
  close(): void {
    this.onClose();
  }
  onOpen(): void {}
  onClose(): void {}
}

export class FuzzySuggestModal<T> extends Modal {
  setPlaceholder(_placeholder: string): void {}
  getItems(): T[] {
    return [];
  }
  getItemText(_item: T): string {
    return "";
  }
  onChooseItem(_item: T, _evt: MouseEvent | KeyboardEvent): void {}
}

export class PluginSettingTab {
  app: unknown;
  plugin: unknown;
  containerEl: unknown;
  constructor(app: unknown, plugin: unknown) {
    this.app = app;
    this.plugin = plugin;
  }
  display(): void {}
  hide(): void {}
}

export class Plugin {
  app: unknown;
}

export class AbstractInputSuggest<T> {
  app: unknown;
  constructor(app: unknown, _inputEl: HTMLInputElement) {
    this.app = app;
  }
  setValue(_value: string): void {}
  close(): void {}
}
