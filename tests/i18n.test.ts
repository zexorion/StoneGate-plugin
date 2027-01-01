import { describe, expect, it, afterEach } from "vitest";
import {
  LOCALES,
  detectObsidianLocale,
  getActiveLocale,
  getAvailableLocales,
  interpolate,
  isRtlLocale,
  resolveLocale,
  setLocaleOverride,
  t,
  translate,
  type TranslationDictionary,
  type TranslationKey,
} from "../src/i18n";
import { en } from "../src/i18n/locales/en";
import { ar } from "../src/i18n/locales/ar";
import { validatePasswordInput } from "../src/utils/paths";

describe("i18n core", () => {
  const g = globalThis as Record<string, unknown>;
  const win = g.window as Record<string, unknown>;
  let prevLocalStorage: unknown;
  let prevMoment: unknown;

  afterEach(() => {
    setLocaleOverride(null);
    delete LOCALES["test-lang"];
    if (prevLocalStorage !== undefined) {
      win.localStorage = prevLocalStorage;
      prevLocalStorage = undefined;
    }
    if (prevMoment !== undefined) {
      win.moment = prevMoment;
      prevMoment = undefined;
    }
  });

  it("ships complete non-empty English catalog as source of truth", () => {
    const keys = Object.keys(en) as TranslationKey[];
    expect(keys.length).toBeGreaterThan(80);
    for (const key of keys) {
      expect(typeof en[key]).toBe("string");
      expect(en[key].trim().length).toBeGreaterThan(0);
    }
    expect(getAvailableLocales()).toContain("en");
  });

  it("resolves exact, normalized, base-language, and fallback locales", () => {
    const customLocales: Record<string, TranslationDictionary> = {
      en,
      ar: { "overlay.unlockButton": "فتح" },
      "zh-tw": { "overlay.unlockButton": "解鎖" },
      pt: { "overlay.unlockButton": "Desbloquear" },
    };

    expect(resolveLocale("en", customLocales)).toBe("en");
    expect(resolveLocale("ar", customLocales)).toBe("ar");
    expect(resolveLocale("ar-EG", customLocales)).toBe("ar");
    expect(resolveLocale("ar_SA", customLocales)).toBe("ar");
    expect(resolveLocale("zh_TW", customLocales)).toBe("zh-tw");
    expect(resolveLocale("ZH-TW", customLocales)).toBe("zh-tw");
    expect(resolveLocale("pt-BR", customLocales)).toBe("pt");
    expect(resolveLocale("ja", customLocales)).toBe("en");
    expect(resolveLocale("", customLocales)).toBe("en");
    expect(resolveLocale(null, customLocales)).toBe("en");
  });

  it("interpolates placeholders and preserves missing tokens", () => {
    expect(interpolate("Locked out for {{seconds}} seconds", { seconds: 45 })).toBe(
      "Locked out for 45 seconds"
    );
    expect(interpolate("{{attempts}} / {{max}} attempts", { attempts: 2, max: 3 })).toBe(
      "2 / 3 attempts"
    );
    expect(interpolate("Hello {{name}}", {})).toBe("Hello {{name}}");
    expect(interpolate("No tokens", { unused: 1 })).toBe("No tokens");
  });

  it("translates keys in partial locales and falls back to English for missing or empty keys", () => {
    const customLocales: Record<string, TranslationDictionary> = {
      en,
      de: {
        "overlay.unlockButton": "Entsperren",
        "overlay.lockedOutForSeconds": "Gesperrt für {{seconds}} Sekunden",
        "overlay.incorrectPassword": "",
      },
    };

    expect(translate("overlay.unlockButton", undefined, "de", customLocales)).toBe("Entsperren");
    expect(
      translate("overlay.lockedOutForSeconds", { seconds: 12 }, "de-AT", customLocales)
    ).toBe("Gesperrt für 12 Sekunden");
    // Empty string falls back to English
    expect(translate("overlay.incorrectPassword", undefined, "de", customLocales)).toBe(
      en["overlay.incorrectPassword"]
    );
    // Missing key falls back to English
    expect(translate("common.save", undefined, "de", customLocales)).toBe(en["common.save"]);
  });

  it("detects Obsidian locale via localStorage and moment fallback when getLanguage is unavailable", () => {
    prevLocalStorage = win.localStorage;
    prevMoment = win.moment;

    win.localStorage = {
      getItem: (key: string) => (key === "language" ? "sv" : null),
    };
    expect(detectObsidianLocale()).toBe("sv");

    win.localStorage = {
      getItem: () => null,
    };
    win.moment = {
      locale: () => "fr",
    };
    expect(detectObsidianLocale()).toBe("fr");

    win.moment = undefined;
    expect(detectObsidianLocale()).toBe("en");
  });

  it("applies active locale override to runtime helpers like t() and validatePasswordInput()", () => {
    LOCALES["test-lang"] = {
      "overlay.unlockButton": "OPEN_NOW",
      "validation.passwordTooShort": "TOO_SHORT_CUSTOM",
    };
    setLocaleOverride("test-lang");

    expect(getActiveLocale()).toBe("test-lang");
    expect(t("overlay.unlockButton")).toBe("OPEN_NOW");
    expect(validatePasswordInput("12")).toBe("TOO_SHORT_CUSTOM");
    // Untranslated key still falls back to English
    expect(t("common.cancel")).toBe("Cancel");
  });

  it("ships complete Arabic (ar) catalog with 100% key and placeholder parity against en", () => {
    expect(getAvailableLocales()).toContain("ar");

    const enKeys = Object.keys(en).sort() as TranslationKey[];
    const arKeys = Object.keys(ar).sort() as TranslationKey[];
    expect(arKeys).toEqual(enKeys);

    const extractPlaceholders = (s: string) =>
      Array.from(s.matchAll(/\{\{(\w+)\}\}/g), (m) => m[1]).sort();

    for (const key of enKeys) {
      expect(typeof ar[key]).toBe("string");
      expect(ar[key].trim().length).toBeGreaterThan(0);
      expect(extractPlaceholders(ar[key])).toEqual(extractPlaceholders(en[key]));
    }
  });

  it("detects RTL locales accurately and updates when locale override switches to Arabic", () => {
    expect(isRtlLocale("ar")).toBe(true);
    expect(isRtlLocale("ar-EG")).toBe(true);
    expect(isRtlLocale("he")).toBe(true);
    expect(isRtlLocale("fa")).toBe(true);
    expect(isRtlLocale("en")).toBe(false);
    expect(isRtlLocale("fr")).toBe(false);

    setLocaleOverride("ar");
    expect(getActiveLocale()).toBe("ar");
    expect(isRtlLocale()).toBe(true);
    expect(t("overlay.unlockButton")).toBe(ar["overlay.unlockButton"]);

    setLocaleOverride("en");
    expect(isRtlLocale()).toBe(false);
    expect(t("overlay.unlockButton")).toBe(en["overlay.unlockButton"]);
  });
});
