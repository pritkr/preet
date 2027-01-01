import { describe, expect, it } from "bun:test";
import {
  DEFAULT_LOCALE,
  getDictionary,
  getLocaleMetadata,
  getTextDirection,
  interpolate,
  isSupportedLocale,
  LOCALE_METADATA,
  MESSAGE_KEYS,
  MESSAGES,
  normalizeLocale,
  selectPluralForm,
  SUPPORTED_LOCALES,
  t,
  tPlural,
} from "./i18n";

describe("locale registry & metadata", () => {
  it("supports en, hi, hi-Latn, and es with English as default", () => {
    expect(DEFAULT_LOCALE).toBe("en");
    expect(SUPPORTED_LOCALES).toEqual(["en", "hi", "hi-Latn", "es"]);
    for (const locale of SUPPORTED_LOCALES) {
      expect(isSupportedLocale(locale)).toBe(true);
      expect(LOCALE_METADATA[locale].id).toBe(locale);
      expect(LOCALE_METADATA[locale].nativeLabel.length).toBeGreaterThan(0);
      expect(LOCALE_METADATA[locale].direction).toBe("ltr");
    }
    expect(isSupportedLocale("fr")).toBe(false);
    expect(isSupportedLocale("__proto__")).toBe(false);
  });

  it("normalizes locale variants and falls back to English for unknown values", () => {
    expect(normalizeLocale("en")).toBe("en");
    expect(normalizeLocale("en-US")).toBe("en");
    expect(normalizeLocale("hi")).toBe("hi");
    expect(normalizeLocale("hi_IN")).toBe("hi");
    expect(normalizeLocale("hi-latn")).toBe("hi-Latn");
    expect(normalizeLocale("hi_Latn_IN")).toBe("hi-Latn");
    expect(normalizeLocale("ES-mx")).toBe("es");
    expect(normalizeLocale("fr-FR")).toBe("en");
    expect(normalizeLocale("")).toBe("en");
    expect(normalizeLocale("   ")).toBe("en");
    expect(normalizeLocale(null)).toBe("en");
    expect(normalizeLocale(undefined)).toBe("en");
  });

  it("returns ltr/rtl text-direction metadata", () => {
    expect(getTextDirection("en")).toBe("ltr");
    expect(getTextDirection("hi")).toBe("ltr");
    expect(getTextDirection("hi-Latn")).toBe("ltr");
    expect(getTextDirection("es")).toBe("ltr");
    expect(getTextDirection("ar")).toBe("rtl");
    expect(getTextDirection("ur-PK")).toBe("rtl");
    expect(getTextDirection("he_IL")).toBe("rtl");
    expect(getTextDirection("fa")).toBe("rtl");
    expect(getTextDirection("unknown")).toBe("ltr");
    expect(getTextDirection(null)).toBe("ltr");
    expect(getLocaleMetadata("hi-Latn").label).toBe("Hinglish");
  });
});

describe("dictionary parity", () => {
  it("provides non-empty values for every key across all locales", () => {
    expect(MESSAGE_KEYS.length).toBeGreaterThanOrEqual(40);
    for (const locale of SUPPORTED_LOCALES) {
      const dict = getDictionary(locale);
      expect(dict).toBe(MESSAGES[locale]);
      for (const key of MESSAGE_KEYS) {
        expect(typeof dict[key]).toBe("string");
        expect(dict[key].trim().length).toBeGreaterThan(0);
      }
    }
  });

  it("uses Devanagari script for Hindi locale core labels", () => {
    expect(t("hi", "nav.home")).toBe("होम");
    expect(t("hi", "nav.settings")).toBe("सेटिंग्स");
    expect(t("hi", "player.play")).toBe("चलाएँ");
    expect(t("hi", "settings.language")).toBe("भाषा");
    expect(t("hi", "nav.home")).toMatch(/[\u0900-\u097F]/);
  });

  it("translates Hinglish and Spanish core labels", () => {
    expect(t("hi-Latn", "nav.search")).toBe("Khojein");
    expect(t("hi-Latn", "player.pause")).toBe("Roko");
    expect(t("hi-Latn", "settings.language")).toBe("Bhasha");

    expect(t("es", "nav.home")).toBe("Inicio");
    expect(t("es", "nav.library")).toBe("Biblioteca");
    expect(t("es", "player.play")).toBe("Reproducir");
    expect(t("es", "settings.title")).toBe("Ajustes");
  });
});

describe("interpolation & safe fallback", () => {
  it("interpolates named placeholders and preserves missing ones", () => {
    expect(interpolate("Volume {percent}%", { percent: 120 })).toBe(
      "Volume 120%",
    );
    expect(
      t("en", "player.nowPlayingTrack", {
        title: "Kun Faya Kun",
        artist: "A. R. Rahman",
      }),
    ).toBe("Playing Kun Faya Kun by A. R. Rahman");
    expect(
      t("hi", "player.nowPlayingTrack", {
        title: "कुन फाया कुन",
        artist: "ए. आर. रहमान",
      }),
    ).toBe("ए. आर. रहमान का कुन फाया कुन बज रहा है");
    expect(
      t("hi-Latn", "player.nowPlayingTrack", {
        title: "Kun Faya Kun",
        artist: "A. R. Rahman",
      }),
    ).toBe("A. R. Rahman ka Kun Faya Kun baj raha hai");
    expect(
      t("es", "player.nowPlayingTrack", {
        title: "Kun Faya Kun",
        artist: "A. R. Rahman",
      }),
    ).toBe("Reproduciendo Kun Faya Kun de A. R. Rahman");

    expect(interpolate("Hello {name} {missing}", { name: "Preet" })).toBe(
      "Hello Preet {missing}",
    );
    expect(interpolate("Value {x}", { x: null })).toBe("Value {x}");
    expect(interpolate("Check {toString}", {})).toBe("Check {toString}");
  });

  it("falls back safely to English and then to the key itself", () => {
    expect(t("unknown-locale", "nav.home")).toBe("Home");
    expect(t("es", "nonexistent.key")).toBe("nonexistent.key");
    expect(t("en", "__proto__")).toBe("__proto__");
  });

  it("falls back to English when a localized entry is missing at runtime", () => {
    const hiDict = MESSAGES.hi as Record<string, string>;
    const original = hiDict["nav.back"];
    try {
      hiDict["nav.back"] = "";
      expect(t("hi", "nav.back")).toBe("Back");
    } finally {
      hiDict["nav.back"] = original;
    }
  });
});

describe("plural helper", () => {
  it("selects singular only for exact finite 1", () => {
    const forms = { one: "1 item", other: "many items" };
    expect(selectPluralForm(1, forms)).toBe("1 item");
    expect(selectPluralForm(0, forms)).toBe("many items");
    expect(selectPluralForm(2, forms)).toBe("many items");
    expect(selectPluralForm(1.5, forms)).toBe("many items");
    expect(selectPluralForm(-1, forms)).toBe("many items");
    expect(selectPluralForm(Number.NaN, forms)).toBe("many items");
  });

  it("formats localized plural strings with count interpolation", () => {
    expect(tPlural("en", "plural.track", 1)).toBe("1 track");
    expect(tPlural("en", "plural.track", 0)).toBe("0 tracks");
    expect(tPlural("en", "plural.track", 5)).toBe("5 tracks");

    expect(tPlural("hi", "plural.removedTrack", 1)).toBe("1 गीत हटाया गया");
    expect(tPlural("hi", "plural.removedTrack", 3)).toBe("3 गीत हटाए गए");

    expect(tPlural("hi-Latn", "plural.track", 1)).toBe("1 gaana");
    expect(tPlural("hi-Latn", "plural.track", 4)).toBe("4 gaane");

    expect(tPlural("es", "plural.removedTrack", 1)).toBe("Se eliminó 1 pista");
    expect(tPlural("es", "plural.removedTrack", 2)).toBe(
      "Se eliminaron 2 pistas",
    );

    expect(tPlural("en", "plural.track", Number.NaN)).toBe("0 tracks");
    expect(tPlural("fr", "plural.album", 1)).toBe("1 album");
  });
});

describe("i18n adversarial regressions", () => {
  it("never throws on malformed keys, templates, params or plural forms", () => {
    expect(t("en", null as never, { x: 1 })).toBe("");
    expect(t("en", undefined as never)).toBe("");
    expect(t("en", 123 as never)).toBe("123");
    expect(t("en", Symbol("key") as never)).toBe("Symbol(key)");
    expect(interpolate(null as never, { x: 1 })).toBe("");
    expect(interpolate(undefined as never)).toBe("");
    expect(selectPluralForm(1, null as never)).toBe("");
    expect(selectPluralForm(1, { one: 1, other: 2 } as never)).toBe("");
    expect(selectPluralForm(Number.POSITIVE_INFINITY, { one: "1", other: "many" })).toBe("many");
    expect(tPlural("en", "plural.track", 1, null as never)).toBe("1 track");
    expect(tPlural("en", Symbol("bad") as never, 1)).toBe("Symbol(bad).one");
  });
});
