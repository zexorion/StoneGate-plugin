import { describe, expect, it, vi } from "vitest";
import { App, TFile } from "obsidian";
import { BackgroundManager, CUSTOM_BG_CLASS } from "../src/ui/background-manager";

class MockEl {
  classes = new Set<string>();
  style: Record<string, string> = {};
  addClass(...cls: string[]) {
    cls.forEach((c) => this.classes.add(c));
  }
  removeClass(...cls: string[]) {
    cls.forEach((c) => this.classes.delete(c));
  }
  hasClass(cls: string) {
    return this.classes.has(cls);
  }
  setCssStyles(styles: Record<string, string>) {
    Object.assign(this.style, styles);
  }
}

interface PendingImage {
  src: string;
  crossOrigin: string;
  naturalWidth: number;
  naturalHeight: number;
  decoding: string;
  onload: (() => void) | null;
  onerror: (() => void) | null;
  decode: () => Promise<void>;
  succeed: (w?: number, h?: number) => void;
  fail: () => void;
}

function createHarness(options: { layoutReady?: boolean; withCanvas?: boolean } = {}) {
  let layoutReady = options.layoutReady ?? true;
  const layoutCallbacks: Array<() => void> = [];
  const vaultFiles = new Map<string, TFile>();
  const images: PendingImage[] = [];
  let blobSeq = 0;
  const createdBlobs: string[] = [];
  const revokedBlobs: string[] = [];

  class FakeImage {
    src = "";
    crossOrigin = "";
    naturalWidth = 1920;
    naturalHeight = 1080;
    decoding = "";
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    decode = vi.fn(async () => {});

    constructor() {
      const self = this as unknown as PendingImage;
      self.succeed = (w = 1920, h = 1080) => {
        this.naturalWidth = w;
        this.naturalHeight = h;
        this.onload?.();
      };
      self.fail = () => {
        this.onerror?.();
      };
      images.push(self);
    }
  }

  class FakeCtx {
    private _filter = "none";
    fillStyle = "";
    imageSmoothingEnabled = true;
    imageSmoothingQuality = "high";
    drawImage = vi.fn();
    fillRect = vi.fn();
    get filter() {
      return this._filter;
    }
    set filter(v: string) {
      this._filter = v;
    }
  }

  const fakeWin = {
    innerWidth: 1920,
    innerHeight: 1080,
    Image: FakeImage,
    CanvasRenderingContext2D: options.withCanvas === false ? undefined : FakeCtx,
    URL: {
      createObjectURL: vi.fn(() => {
        const url = `blob:mock-${++blobSeq}`;
        createdBlobs.push(url);
        return url;
      }),
      revokeObjectURL: vi.fn((url: string) => {
        revokedBlobs.push(url);
      }),
    },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  } as unknown as Window;

  const fakeDoc = {
    createElement: (tag: string) => new MockEl(),
  } as unknown as Document;

  (globalThis as unknown as Record<string, unknown>).createEl = (tag: string) => {
    if (tag === "canvas") {
      const ctx = new FakeCtx();
      return {
        width: 0,
        height: 0,
        getContext: () => ctx,
        toBlob: (cb: (b: Blob | null) => void) => cb(new Blob(["jpeg"], { type: "image/jpeg" })),
      };
    }
    return new MockEl();
  };

  const app = {
    workspace: {
      get layoutReady() {
        return layoutReady;
      },
      onLayoutReady: (cb: () => void) => {
        layoutCallbacks.push(cb);
      },
    },
    metadataCache: {
      getFirstLinkpathDest: (p: string) => vaultFiles.get(p) ?? null,
    },
    vault: {
      getAbstractFileByPath: (p: string) => vaultFiles.get(p) ?? null,
      getResourcePath: (f: TFile) => `app://vault/${f.path}`,
      adapter: {
        getResourcePath: vi.fn((p: string) => `app://vault/${p}`),
      },
    },
  } as unknown as App;

  const container = new MockEl();
  const layer = new MockEl();
  const manager = new BackgroundManager(
    app,
    fakeDoc,
    fakeWin,
    container as unknown as HTMLElement,
    layer as unknown as HTMLElement
  );

  return {
    app,
    manager,
    container,
    layer,
    images,
    createdBlobs,
    revokedBlobs,
    addVaultFile: (p: string) => {
      const f = new TFile(p);
      vaultFiles.set(p, f);
      return f;
    },
    triggerLayoutReady: () => {
      layoutReady = true;
      const cbs = layoutCallbacks.splice(0, layoutCallbacks.length);
      for (const cb of cbs) cb();
    },
  };
}

describe("BackgroundManager", () => {
  it("resolves vault-relative paths immediately before layoutReady and avoids duplicate reload on reconciliation", async () => {
    const h = createHarness({ layoutReady: false, withCanvas: false });
    h.manager.apply("Wallpapers/bg.png", 6);

    // Preload started immediately at t=0 without waiting for layoutReady
    expect(h.images).toHaveLength(1);
    expect(h.images[0].src).toBe("app://vault/Wallpapers/bg.png");
    expect(h.container.hasClass(CUSTOM_BG_CLASS)).toBe(false);

    h.images[0].succeed();
    await vi.waitFor(() => {
      expect(h.container.hasClass(CUSTOM_BG_CLASS)).toBe(true);
    });
    expect(h.layer.style.backgroundImage).toContain("app://vault/Wallpapers/bg.png");

    // Once workspace finishes loading and resolves the exact same resource path, memoization skips reload
    h.addVaultFile("Wallpapers/bg.png");
    h.triggerLayoutReady();
    expect(h.images).toHaveLength(1);

    // Repeated apply() with unchanged settings is also a no-op
    h.manager.apply("Wallpapers/bg.png", 6);
    expect(h.images).toHaveLength(1);
    h.manager.dispose();
  });

  it("retries non-CORS https images without crossOrigin and falls back cleanly to CSS blur", async () => {
    const h = createHarness({ layoutReady: true, withCanvas: true });
    h.manager.apply("https://example.com/no-cors.jpg", 8);

    // First attempt requests CORS so canvas pre-blur is possible
    expect(h.images).toHaveLength(1);
    expect(h.images[0].crossOrigin).toBe("anonymous");

    // Server does not send CORS headers -> onerror triggers retry without crossOrigin
    h.images[0].fail();
    await vi.waitFor(() => {
      expect(h.images).toHaveLength(2);
    });
    expect(h.images[1].crossOrigin).toBe("");
    expect(h.images[1].src).toBe("https://example.com/no-cors.jpg");

    h.images[1].succeed();
    await vi.waitFor(() => {
      expect(h.container.hasClass(CUSTOM_BG_CLASS)).toBe(true);
    });
    expect(h.layer.style.filter).toBe("blur(8px)");
    expect(h.layer.style.transform).toBe("scale(1.1)");
    expect(h.createdBlobs).toHaveLength(0);
    h.manager.dispose();
  });

  it("bypasses canvas rasterization for animated GIF URLs and data:image/gif", async () => {
    const h = createHarness({ layoutReady: true, withCanvas: true });
    h.manager.apply("https://example.com/anim.gif?v=1", 4);

    expect(h.images).toHaveLength(1);
    expect(h.images[0].crossOrigin).toBe("");
    h.images[0].succeed();
    await vi.waitFor(() => {
      expect(h.container.hasClass(CUSTOM_BG_CLASS)).toBe(true);
    });
    expect(h.layer.style.filter).toBe("blur(4px)");
    expect(h.createdBlobs).toHaveLength(0);

    h.manager.apply("data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", 5);
    expect(h.images).toHaveLength(2);
    h.images[1].succeed();
    await vi.waitFor(() => {
      expect(h.layer.style.filter).toBe("blur(5px)");
    });
    expect(h.createdBlobs).toHaveLength(0);
    h.manager.dispose();
  });

  it("guards against out-of-order async completions and revokes old blob URLs only after replacement", async () => {
    const h = createHarness({ layoutReady: true, withCanvas: true });

    // Load first image via canvas path -> creates blob:mock-1
    h.manager.apply("app://vault/one.jpg", 6);
    expect(h.images).toHaveLength(1);
    h.images[0].succeed();
    await vi.waitFor(() => {
      expect(h.images).toHaveLength(2); // preload of blob:mock-1
    });
    expect(h.images[1].src).toBe("blob:mock-1");
    h.images[1].succeed();
    await vi.waitFor(() => {
      expect(h.layer.style.backgroundImage).toContain("blob:mock-1");
    });
    expect(h.layer.style.filter).toBe("");
    expect(h.revokedBlobs).toHaveLength(0);

    // Start second load (two.jpg), then immediately supersede with third load (three.jpg)
    h.manager.apply("app://vault/two.jpg", 6);
    const imgTwo = h.images[2];
    h.manager.apply("app://vault/three.jpg", 6);
    const imgThree = h.images[3];

    // While three.jpg is still loading, blob:mock-1 must NOT have been revoked yet (no blank flash)
    expect(h.revokedBlobs).toHaveLength(0);

    // Stale two.jpg completes after three.jpg started -> must be ignored completely
    imgTwo.succeed();
    await new Promise((r) => setTimeout(r, 20));
    expect(h.layer.style.backgroundImage).toContain("blob:mock-1");

    // Current three.jpg completes -> produces blob:mock-2 -> revokes blob:mock-1 only after commit
    imgThree.succeed();
    await vi.waitFor(() => {
      expect(h.images.some((im) => im.src === "blob:mock-2")).toBe(true);
    });
    const preloadThree = h.images.find((im) => im.src === "blob:mock-2")!;
    preloadThree.succeed();
    await vi.waitFor(() => {
      expect(h.layer.style.backgroundImage).toContain("blob:mock-2");
    });
    expect(h.revokedBlobs).toContain("blob:mock-1");
    expect(h.revokedBlobs).not.toContain("blob:mock-2");

    // Dispose revokes the active blob and clears class
    h.manager.dispose();
    expect(h.revokedBlobs).toContain("blob:mock-2");
    expect(h.container.hasClass(CUSTOM_BG_CLASS)).toBe(false);
  });

  it("removes sg-has-custom-bg when an image fails to load or background is cleared", async () => {
    const h = createHarness({ layoutReady: true, withCanvas: false });
    h.manager.apply("https://example.com/broken.jpg", 6);
    h.images[0].fail();

    await vi.waitFor(() => {
      expect(h.layer.style.backgroundImage).toBe("");
    });
    expect(h.container.hasClass(CUSTOM_BG_CLASS)).toBe(false);
    h.manager.dispose();
  });
});
