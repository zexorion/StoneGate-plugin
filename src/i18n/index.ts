import * as obsidian from "obsidian";
import { en } from "./locales/en";
import { ar } from "./locales/ar";

export type TranslationKey = keyof typeof en;
export type TranslationDictionary = Partial<Record<TranslationKey, string>>;
export type TranslationParams = Record<string, string | number>;

// Register new locales here (keys should be lowercase BCP-47 tags, e.g. "ar", "de", "zh-tw").
export const LOCALES: Record<string, TranslationDictionary> = {
  en,
  ar,
};

export const LOCALE_DISPLAY_NAMES: Record<string, string> = {
  en: "English",
  ar: "العربية",
};

const RTL_LANGUAGE_CODES = new Set(["ar", "fa", "he", "ur", "ps", "sd", "yi"]);

let localeOverride: string | null = null;

function normalizeLocaleTag(raw: string): string {
  return raw.trim().replace(/_/g, "-").toLowerCase();
}

export function detectObsidianLocale(): string {
  // 1. Official Obsidian 1.8+ API
  const maybeGetLanguage = (obsidian as { getLanguage?: () => string }).getLanguage;
  if (typeof maybeGetLanguage === "function") {
    try {
      const lang = maybeGetLanguage();
      if (typeof lang === "string" && lang.trim().length > 0) {
        return lang;
      }
    } catch {
      // fall through
    }
  }

  // 2. Fallback for Obsidian 1.6.6+ via localStorage
  try {
    if (typeof window !== "undefined" && typeof window.localStorage?.getItem === "function") {
      const stored = window.localStorage.getItem("language");
      if (typeof stored === "string" && stored.trim().length > 0) {
        return stored;
      }
    }
  } catch {
    // fall through
  }

  // 3. Fallback via moment.locale()
  try {
    const obsidianMoment = (obsidian as { moment?: { locale?: () => string } }).moment;
    const winMoment =
      typeof window !== "undefined"
        ? (window as unknown as { moment?: { locale?: () => string } }).moment
        : undefined;
    const momentLocale = obsidianMoment?.locale?.() ?? winMoment?.locale?.();
    if (typeof momentLocale === "string" && momentLocale.trim().length > 0) {
      return momentLocale;
    }
  } catch {
    // fall through
  }

  return "en";
}

export function resolveLocale(
  rawLocale?: string | null,
  localesMap: Record<string, TranslationDictionary> = LOCALES
): string {
  if (!rawLocale || typeof rawLocale !== "string") {
    return "en";
  }

  const normalized = normalizeLocaleTag(rawLocale);
  if (!normalized) {
    return "en";
  }

  const normalizedKeys = new Map<string, string>();
  for (const key of Object.keys(localesMap)) {
    normalizedKeys.set(normalizeLocaleTag(key), key);
  }

  // Exact match (e.g. "zh-tw" -> "zh-tw" or "zh-TW")
  const exact = normalizedKeys.get(normalized);
  if (exact) {
    return exact;
  }

  // Base language fallback (e.g. "ar-eg" -> "ar", "pt-br" -> "pt")
  const base = normalized.split("-")[0];
  if (base) {
    const baseMatch = normalizedKeys.get(base);
    if (baseMatch) {
      return baseMatch;
    }
  }

  return "en";
}

export function setLocaleOverride(locale: string | null): void {
  localeOverride = locale;
}

export function getActiveLocale(): string {
  return resolveLocale(localeOverride ?? detectObsidianLocale());
}

export function getAvailableLocales(): string[] {
  return Object.keys(LOCALES);
}

export function isRtlLocale(locale?: string): boolean {
  const active = normalizeLocaleTag(locale ?? getActiveLocale());
  const base = active.split("-")[0];
  return RTL_LANGUAGE_CODES.has(base);
}

export function interpolate(template: string, params?: TranslationParams): string {
  if (!params) {
    return template;
  }
  return template.replace(/\{\{(\w+)\}\}/g, (match, token: string) => {
    if (Object.prototype.hasOwnProperty.call(params, token)) {
      return String(params[token]);
    }
    return match;
  });
}

export function translate(
  key: TranslationKey,
  params?: TranslationParams,
  rawLocale?: string | null,
  localesMap: Record<string, TranslationDictionary> = LOCALES
): string {
  const resolved = resolveLocale(rawLocale ?? localeOverride ?? detectObsidianLocale(), localesMap);
  const dict = localesMap[resolved];
  const candidate = dict?.[key];
  const template = typeof candidate === "string" && candidate.length > 0 ? candidate : en[key];
  return interpolate(template, params);
}

export function t(key: TranslationKey, params?: TranslationParams): string {
  return translate(key, params);
}
