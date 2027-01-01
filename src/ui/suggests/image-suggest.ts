import { App, AbstractInputSuggest } from "obsidian";

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "svg", "webp"]);
const MAX_SUGGESTIONS = 25;

interface CachedImageEntry {
  path: string;
  lowerPath: string;
}

export class ImagePathSuggest extends AbstractInputSuggest<string> {
  private inputEl: HTMLInputElement;
  private cachedEntries: CachedImageEntry[] | null = null;

  constructor(app: App, inputEl: HTMLInputElement) {
    super(app, inputEl);
    this.inputEl = inputEl;
    // Refresh the snapshot when the field gains focus so newly added vault images appear immediately,
    // while typing within a session avoids rescanning the entire vault on every keystroke.
    this.inputEl.addEventListener("focus", () => {
      this.cachedEntries = null;
    });
  }

  private getEntries(): CachedImageEntry[] {
    if (this.cachedEntries) return this.cachedEntries;
    const files = this.app.vault.getFiles();
    const entries: CachedImageEntry[] = [];
    for (const file of files) {
      if (IMAGE_EXTENSIONS.has(file.extension.toLowerCase())) {
        entries.push({ path: file.path, lowerPath: file.path.toLowerCase() });
      }
    }
    this.cachedEntries = entries;
    return entries;
  }

  protected getSuggestions(query: string): string[] {
    const entries = this.getEntries();
    const lowerQuery = query.toLowerCase().trim();

    if (!lowerQuery) {
      return entries.slice(0, MAX_SUGGESTIONS).map((e) => e.path);
    }

    const prefixMatches: string[] = [];
    const substringMatches: string[] = [];

    for (const entry of entries) {
      if (entry.lowerPath.startsWith(lowerQuery)) {
        prefixMatches.push(entry.path);
        if (prefixMatches.length >= MAX_SUGGESTIONS) break;
      } else if (substringMatches.length < MAX_SUGGESTIONS && entry.lowerPath.includes(lowerQuery)) {
        substringMatches.push(entry.path);
      }
    }

    if (prefixMatches.length >= MAX_SUGGESTIONS) {
      return prefixMatches.slice(0, MAX_SUGGESTIONS);
    }
    return prefixMatches.concat(substringMatches.slice(0, MAX_SUGGESTIONS - prefixMatches.length));
  }

  renderSuggestion(value: string, el: HTMLElement): void {
    el.setText(value);
  }

  selectSuggestion(value: string, _evt: MouseEvent | KeyboardEvent): void {
    this.setValue(value);
    this.inputEl.dispatchEvent(new Event("input"));
    this.close();
  }
}
