import { App, TFile } from "obsidian";
import { escapeCssUrl, normalizeProtectedPath } from "../utils/paths";

const DARK_TINT = "rgba(0, 0, 0, 0.65)";
/** Upper bound for the pre-blurred bitmap; a >=2px blur carries no detail beyond this. */
const MAX_CANVAS_DIMENSION = 2560;
const JPEG_QUALITY = 0.9;
const RESIZE_DEBOUNCE_MS = 250;
const RESIZE_RERENDER_THRESHOLD = 0.2;

export const CUSTOM_BG_CLASS = "sg-has-custom-bg";

export function clampBlurPx(value: number | undefined): number {
  return Math.min(10, Math.max(2, value ?? 10));
}

interface ResolvedBackground {
  url: string;
  /** True when resolved heuristically before the workspace layout was ready and must be re-checked later. */
  provisional: boolean;
}

interface RasterGeometry {
  cw: number;
  ch: number;
  blurCanvas: number;
}

interface CanvasRenderState {
  naturalWidth: number;
  naturalHeight: number;
  blurCss: number;
  geometry: RasterGeometry;
}

type ImageConstructor = new () => HTMLImageElement;

interface WindowWithCanvas {
  Image?: ImageConstructor;
  CanvasRenderingContext2D?: { prototype: object };
  URL?: {
    createObjectURL: (obj: Blob) => string;
    revokeObjectURL: (url: string) => void;
  };
}

/**
 * Owns everything related to the lock screen background image:
 * resolution (including before `layoutReady`), preloading/decoding, offscreen pre-blurring,
 * memoization, stale-load protection and Blob URL lifecycle.
 */
export class BackgroundManager {
  private readonly app: App;
  private readonly doc: Document;
  private readonly win: Window;
  private readonly container: HTMLElement;
  private readonly layer: HTMLElement;

  private generation = 0;
  private appliedKey = "";
  private pendingKey: string | null = null;
  private activeBlobUrl: string | null = null;
  private readonly pendingBlobUrls = new Set<string>();

  private lastRaw = "";
  private lastBlur = 10;
  private layoutRetryScheduled = false;
  private disposed = false;

  private canvasRender: CanvasRenderState | null = null;
  private resizeTimer: number | null = null;
  private resizeListening = false;
  private readonly boundResize = () => this.handleResize();

  constructor(app: App, doc: Document, win: Window, container: HTMLElement, layer: HTMLElement) {
    this.app = app;
    this.doc = doc;
    this.win = win;
    this.container = container;
    this.layer = layer;
  }

  /** Applies the background. Idempotent: repeated calls with unchanged inputs do no DOM or network work. */
  public apply(rawUrl: string | undefined, blurPx: number | undefined): void {
    if (this.disposed) return;

    const raw = (rawUrl ?? "").trim();
    const blur = clampBlurPx(blurPx);
    this.lastRaw = raw;
    this.lastBlur = blur;

    if (!raw) {
      if (this.appliedKey || this.pendingKey !== null) {
        this.clear();
      }
      return;
    }

    let resolved: ResolvedBackground;
    try {
      resolved = this.resolve(raw);
    } catch (e) {
      console.warn("StoneGate: background url resolution failed:", e);
      resolved = { url: "", provisional: !this.isLayoutReady() };
    }

    if (resolved.provisional) {
      this.scheduleLayoutRetry();
    }

    if (!resolved.url) {
      this.clear();
      return;
    }

    const key = `${resolved.url}\u0000${blur}`;
    if (key === (this.pendingKey ?? this.appliedKey)) {
      return;
    }

    this.load(resolved.url, blur, key);
  }

  public dispose(): void {
    this.disposed = true;
    this.generation++;
    this.pendingKey = null;
    this.setResizeListening(false);
    this.revokeActiveBlob();
    for (const url of this.pendingBlobUrls) {
      this.revoke(url);
    }
    this.pendingBlobUrls.clear();
    this.container.removeClass(CUSTOM_BG_CLASS);
  }

  // ---------------------------------------------------------------------------
  // Resolution
  // ---------------------------------------------------------------------------

  private isLayoutReady(): boolean {
    return Boolean(this.app.workspace?.layoutReady);
  }

  private resolve(raw: string): ResolvedBackground {
    const layoutReady = this.isLayoutReady();

    if (/^(https?:\/\/|data:|app:\/\/|blob:)/i.test(raw)) {
      return { url: raw, provisional: false };
    }

    if (/^obsidian:\/\//i.test(raw)) {
      const target = this.parseObsidianUri(raw);
      if (target) {
        const file = this.findVaultFile(target);
        if (file) return { url: this.app.vault.getResourcePath(file), provisional: false };
        if (!layoutReady) {
          const fast = this.adapterResourcePath(target);
          if (fast) return { url: fast, provisional: true };
        }
      }
      return { url: raw, provisional: !layoutReady };
    }

    const file = this.findVaultFile(raw);
    if (file) {
      return { url: this.app.vault.getResourcePath(file), provisional: false };
    }

    const isWindowsAbsolute = /^[a-zA-Z]:[\\/]/.test(raw) || raw.startsWith("\\\\");
    const isPosixAbsolute = raw.startsWith("/");
    if (isWindowsAbsolute || isPosixAbsolute) {
      const normalized = raw.replace(/\\/g, "/");
      return {
        url: normalized.startsWith("/") ? `app://local${normalized}` : `app://local/${normalized}`,
        provisional: false,
      };
    }

    // Vault-relative path that is not indexed yet: resolve straight through the adapter so preloading
    // starts immediately instead of waiting for the workspace layout.
    if (!layoutReady) {
      const fast = this.adapterResourcePath(raw);
      if (fast) return { url: fast, provisional: true };
    }

    return { url: raw, provisional: !layoutReady };
  }

  private parseObsidianUri(raw: string): string | null {
    try {
      const parsed = new URL(raw);
      const filePath = parsed.searchParams.get("file") || parsed.searchParams.get("path");
      return filePath ? decodeURIComponent(filePath) : null;
    } catch {
      return null;
    }
  }

  private findVaultFile(path: string): TFile | null {
    try {
      const file =
        this.app.metadataCache?.getFirstLinkpathDest?.(path, "") ||
        this.app.vault?.getAbstractFileByPath?.(path);
      return file instanceof TFile ? file : null;
    } catch {
      return null;
    }
  }

  private adapterResourcePath(path: string): string | null {
    try {
      const adapter = this.app.vault?.adapter;
      if (!adapter || typeof adapter.getResourcePath !== "function") return null;
      const normalized = normalizeProtectedPath(path);
      if (normalized === "/") return null;
      return adapter.getResourcePath(normalized) || null;
    } catch {
      return null;
    }
  }

  private scheduleLayoutRetry(): void {
    if (this.layoutRetryScheduled) return;
    const workspace = this.app.workspace;
    if (!workspace || typeof workspace.onLayoutReady !== "function") return;
    this.layoutRetryScheduled = true;
    workspace.onLayoutReady(() => {
      this.layoutRetryScheduled = false;
      if (this.disposed) return;
      // Re-resolve with the indexed vault; memoization makes this a no-op when the URL did not change.
      this.apply(this.lastRaw, this.lastBlur);
    });
  }

  // ---------------------------------------------------------------------------
  // Loading & rendering
  // ---------------------------------------------------------------------------

  private isCurrent(gen: number): boolean {
    return !this.disposed && gen === this.generation;
  }

  private getImageConstructor(): ImageConstructor | undefined {
    return (this.win as unknown as WindowWithCanvas).Image;
  }

  private load(url: string, blur: number, key: string): void {
    const gen = ++this.generation;
    this.pendingKey = key;

    if (!this.getImageConstructor()) {
      // Non-DOM runtime: apply CSS directly (the engine loads it lazily).
      this.commitCss(url, blur, key, gen);
      return;
    }

    void this.loadAsync(url, blur, key, gen).catch((e) => {
      console.warn("StoneGate: background load failed:", e);
      if (this.isCurrent(gen)) this.commitCss(url, blur, key, gen);
    });
  }

  private async loadAsync(url: string, blur: number, key: string, gen: number): Promise<void> {
    const isHttp = /^https?:\/\//i.test(url);
    const canRasterize = this.canRasterize(url);
    let img: HTMLImageElement | null = null;
    let tryRasterize = canRasterize;

    // Request CORS so pixels can be read back from the canvas. Local data/blob URLs never need it.
    if (canRasterize && !/^(data:|blob:)/i.test(url)) {
      img = await this.loadImage(url, true);
      if (!this.isCurrent(gen)) return;
      // If an HTTP(S) image failed CORS, retrying without crossOrigin yields a tainted image;
      // skip wasted canvas work and fall back straight to CSS after loading.
      if (!img && isHttp) {
        tryRasterize = false;
      }
    }

    if (!img) {
      // Server without CORS headers (or CSS-only path): retry as a plain image.
      img = await this.loadImage(url, false);
      if (!this.isCurrent(gen)) return;
    }

    if (!img) {
      this.commitFailure(key, gen);
      return;
    }

    if (tryRasterize) {
      try {
        const rendered = await this.rasterize(img, blur, gen);
        if (rendered) {
          await this.commitCanvas(rendered.blobUrl, rendered.state, key, gen);
          return;
        }
      } catch {
        // Tainted canvas (SecurityError) or encoder failure -> CSS fallback below.
      }
      if (!this.isCurrent(gen)) return;
    }

    this.commitCss(url, blur, key, gen);
  }

  private canRasterize(url: string): boolean {
    if (this.isAnimatedOrVector(url)) return false;
    const ctx = (this.win as unknown as WindowWithCanvas).CanvasRenderingContext2D;
    if (typeof ctx === "undefined" || !ctx.prototype || !("filter" in ctx.prototype)) return false;
    return true;
  }

  private isAnimatedOrVector(url: string): boolean {
    if (/^data:image\/(gif|svg\+xml)/i.test(url)) return true;
    if (/^data:/i.test(url)) return false;
    const pathOnly = url.split(/[?#]/)[0].toLowerCase();
    return pathOnly.endsWith(".gif") || pathOnly.endsWith(".svg");
  }

  private loadImage(url: string, cors: boolean): Promise<HTMLImageElement | null> {
    const ImageCtor = this.getImageConstructor();
    if (!ImageCtor) return Promise.resolve(null);

    return new Promise((resolve) => {
      const img = new ImageCtor();
      if (cors) img.crossOrigin = "anonymous";
      img.decoding = "async";
      img.onload = () => {
        const decoded = typeof img.decode === "function" ? img.decode().catch(() => undefined) : Promise.resolve();
        void decoded.then(() => resolve(img));
      };
      img.onerror = () => resolve(null);
      img.src = url;
    });
  }

  private computeGeometry(naturalWidth: number, naturalHeight: number, blurCss: number): RasterGeometry {
    const vw = Math.max(1, this.win.innerWidth || 1920);
    const vh = Math.max(1, this.win.innerHeight || 1080);
    // Downscale to the size `background-size: cover` would actually display (never upscale).
    const coverScale = Math.max(vw / naturalWidth, vh / naturalHeight);
    const scale = Math.min(1, coverScale, MAX_CANVAS_DIMENSION / Math.max(naturalWidth, naturalHeight));
    const cw = Math.max(1, Math.round(naturalWidth * scale));
    const ch = Math.max(1, Math.round(naturalHeight * scale));
    // Keep the on-screen blur strength identical to the CSS `blur(Npx)` the user picked.
    const displayScale = Math.max(vw / cw, vh / ch);
    return { cw, ch, blurCanvas: blurCss / displayScale };
  }

  private createCanvas(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
    const canvas = createEl("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2d context unavailable");
    return { canvas, ctx };
  }

  private releaseCanvas(canvas: HTMLCanvasElement): void {
    canvas.width = 0;
    canvas.height = 0;
  }

  private async rasterize(
    img: HTMLImageElement,
    blurCss: number,
    gen: number
  ): Promise<{ blobUrl: string; state: CanvasRenderState } | null> {
    const naturalWidth = img.naturalWidth;
    const naturalHeight = img.naturalHeight;
    if (!naturalWidth || !naturalHeight) return null;

    const geometry = this.computeGeometry(naturalWidth, naturalHeight, blurCss);
    const { cw, ch, blurCanvas } = geometry;

    const base = this.createCanvas(cw, ch);
    base.ctx.imageSmoothingEnabled = true;
    base.ctx.imageSmoothingQuality = "high";
    base.ctx.drawImage(img, 0, 0, cw, ch);

    // Edge-clamped padding so the blur samples repeated border pixels instead of transparency
    // (prevents dark/transparent vignettes at the edges without needing a scale(1.1) zoom).
    const pad = Math.ceil(blurCanvas * 3) + 2;
    const padded = this.createCanvas(cw + pad * 2, ch + pad * 2);
    const p = padded.ctx;
    const src = base.canvas;
    p.drawImage(src, pad, pad);
    p.drawImage(src, 0, 0, 1, ch, 0, pad, pad, ch); // left
    p.drawImage(src, cw - 1, 0, 1, ch, cw + pad, pad, pad, ch); // right
    p.drawImage(src, 0, 0, cw, 1, pad, 0, cw, pad); // top
    p.drawImage(src, 0, ch - 1, cw, 1, pad, ch + pad, cw, pad); // bottom
    p.drawImage(src, 0, 0, 1, 1, 0, 0, pad, pad); // top-left
    p.drawImage(src, cw - 1, 0, 1, 1, cw + pad, 0, pad, pad); // top-right
    p.drawImage(src, 0, ch - 1, 1, 1, 0, ch + pad, pad, pad); // bottom-left
    p.drawImage(src, cw - 1, ch - 1, 1, 1, cw + pad, ch + pad, pad, pad); // bottom-right
    this.releaseCanvas(base.canvas);

    const out = this.createCanvas(cw, ch);
    out.ctx.filter = `blur(${blurCanvas}px)`;
    out.ctx.drawImage(padded.canvas, -pad, -pad);
    out.ctx.filter = "none";
    out.ctx.fillStyle = DARK_TINT;
    out.ctx.fillRect(0, 0, cw, ch);
    this.releaseCanvas(padded.canvas);

    const blob = await new Promise<Blob | null>((resolve, reject) => {
      try {
        out.canvas.toBlob((b) => resolve(b), "image/jpeg", JPEG_QUALITY);
      } catch (e) {
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    }).finally(() => this.releaseCanvas(out.canvas));

    if (!blob) return null;
    const urlApi = (this.win as unknown as WindowWithCanvas).URL ?? URL;
    const blobUrl = urlApi.createObjectURL(blob);
    if (!this.isCurrent(gen)) {
      this.revoke(blobUrl);
      return null;
    }
    this.pendingBlobUrls.add(blobUrl);
    return {
      blobUrl,
      state: { naturalWidth, naturalHeight, blurCss, geometry },
    };
  }

  private async commitCanvas(blobUrl: string, state: CanvasRenderState, key: string, gen: number): Promise<void> {
    // Decode the new bitmap before swapping so the switch is paint-ready (no blank frame).
    const preload = await this.loadImage(blobUrl, false);
    if (!this.isCurrent(gen) || !preload) {
      this.pendingBlobUrls.delete(blobUrl);
      this.revoke(blobUrl);
      if (this.isCurrent(gen)) {
        throw new Error("pre-blurred bitmap failed to decode");
      }
      return;
    }

    this.layer.setCssStyles({
      backgroundImage: `url('${escapeCssUrl(blobUrl)}')`,
      backgroundSize: "cover",
      backgroundPosition: "center",
      filter: "",
      transform: "",
      webkitTransform: "",
    });

    this.pendingBlobUrls.delete(blobUrl);
    const previous = this.activeBlobUrl;
    this.activeBlobUrl = blobUrl;
    if (previous && previous !== blobUrl) this.revoke(previous);

    this.container.addClass(CUSTOM_BG_CLASS);
    this.appliedKey = key;
    this.pendingKey = null;
    this.canvasRender = state;
    this.setResizeListening(true);
  }

  private commitCss(url: string, blur: number, key: string, gen: number): void {
    if (!this.isCurrent(gen)) return;
    const safeUrl = escapeCssUrl(url);
    this.layer.setCssStyles({
      backgroundImage: `linear-gradient(${DARK_TINT}, ${DARK_TINT}), url('${safeUrl}')`,
      backgroundSize: "cover",
      backgroundPosition: "center",
      filter: `blur(${blur}px)`,
      transform: "scale(1.1)",
      webkitTransform: "scale(1.1)",
    });
    this.revokeActiveBlob();
    this.container.addClass(CUSTOM_BG_CLASS);
    this.appliedKey = key;
    this.pendingKey = null;
    this.canvasRender = null;
    this.setResizeListening(false);
  }

  private commitFailure(key: string, gen: number): void {
    if (!this.isCurrent(gen)) return;
    this.resetLayer();
    this.revokeActiveBlob();
    this.container.removeClass(CUSTOM_BG_CLASS);
    // Remember the failed key so repeated show() calls don't refetch a broken URL.
    this.appliedKey = key;
    this.pendingKey = null;
    this.canvasRender = null;
    this.setResizeListening(false);
  }

  private clear(): void {
    this.generation++;
    this.pendingKey = null;
    this.appliedKey = "";
    this.canvasRender = null;
    this.resetLayer();
    this.revokeActiveBlob();
    this.container.removeClass(CUSTOM_BG_CLASS);
    this.setResizeListening(false);
  }

  private resetLayer(): void {
    this.layer.setCssStyles({
      backgroundImage: "",
      backgroundSize: "",
      backgroundPosition: "",
      filter: "",
      transform: "",
      webkitTransform: "",
    });
  }

  // ---------------------------------------------------------------------------
  // Resize handling & Blob URL lifecycle
  // ---------------------------------------------------------------------------

  private setResizeListening(listen: boolean): void {
    if (listen === this.resizeListening) return;
    this.resizeListening = listen;
    if (listen) {
      this.win.addEventListener("resize", this.boundResize, { passive: true });
    } else {
      this.win.removeEventListener("resize", this.boundResize);
      if (this.resizeTimer !== null) {
        this.win.clearTimeout(this.resizeTimer);
        this.resizeTimer = null;
      }
    }
  }

  private handleResize(): void {
    if (this.resizeTimer !== null) this.win.clearTimeout(this.resizeTimer);
    this.resizeTimer = this.win.setTimeout(() => {
      this.resizeTimer = null;
      const state = this.canvasRender;
      if (!state || this.disposed) return;
      const next = this.computeGeometry(state.naturalWidth, state.naturalHeight, state.blurCss);
      const prev = state.geometry;
      const blurDelta = Math.abs(next.blurCanvas - prev.blurCanvas) / Math.max(prev.blurCanvas, 0.001);
      const grew = next.cw > prev.cw * (1 + RESIZE_RERENDER_THRESHOLD);
      if (blurDelta > RESIZE_RERENDER_THRESHOLD || grew) {
        // Force a re-render; the current bitmap stays visible until the new one is ready.
        this.appliedKey = "";
        this.pendingKey = null;
        this.apply(this.lastRaw, this.lastBlur);
      }
    }, RESIZE_DEBOUNCE_MS);
  }

  private revokeActiveBlob(): void {
    if (this.activeBlobUrl) {
      this.revoke(this.activeBlobUrl);
      this.activeBlobUrl = null;
    }
  }

  private revoke(url: string): void {
    try {
      const urlApi = (this.win as unknown as WindowWithCanvas).URL ?? URL;
      urlApi.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }
}
