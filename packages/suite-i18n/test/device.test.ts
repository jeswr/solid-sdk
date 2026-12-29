// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEVICE_LOCALE_KEY,
  dir,
  localeBootScript,
  locales,
  negotiateLocale,
  readDeviceLocale,
  rtlLanguages,
  writeDeviceLocale,
} from "../src/index.js";

beforeEach(() => {
  localStorage.clear();
  document.documentElement.lang = "en";
  document.documentElement.dir = "ltr";
});
afterEach(() => vi.restoreAllMocks());

describe("device locale", () => {
  it("round-trips a supported locale and removes it for automatic", () => {
    expect(readDeviceLocale()).toBe("");
    expect(writeDeviceLocale("ar")).toBe(true);
    expect(localStorage.getItem(DEVICE_LOCALE_KEY)).toBe("ar");
    expect(readDeviceLocale()).toBe("ar");
    expect(writeDeviceLocale("")).toBe(true);
    expect(localStorage.getItem(DEVICE_LOCALE_KEY)).toBeNull();
    writeDeviceLocale("fr", "custom");
    expect(readDeviceLocale("custom")).toBe("fr");
  });
  it("ignores invalid stored values and survives blocked storage", () => {
    localStorage.setItem(DEVICE_LOCALE_KEY, "xx");
    expect(readDeviceLocale()).toBe("");
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(readDeviceLocale()).toBe("");
    expect(writeDeviceLocale("es")).toBe(false);
  });
  it("reads nothing where there is no browser storage", () => {
    vi.stubGlobal("localStorage", undefined);
    try {
      expect(readDeviceLocale()).toBe("");
      expect(writeDeviceLocale("es")).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("boot script", () => {
  const run = (languages: readonly string[] | undefined, language = "en") => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(languages as readonly string[]);
    vi.spyOn(navigator, "language", "get").mockReturnValue(language);
    new Function(localeBootScript())();
    return [document.documentElement.lang, document.documentElement.dir];
  };
  it("is a stable constant safe to inline, so build-time CSP hashes keep matching", () => {
    expect(localeBootScript()).toBe(localeBootScript());
    expect(localeBootScript("</script>")).not.toContain("</script>");
    for (const locale of locales) expect(localeBootScript()).toContain(`"${locale}"`);
  });
  it("prefers the device choice, then browser languages by base language, then English", () => {
    localStorage.setItem(DEVICE_LOCALE_KEY, "ar");
    expect(run(["en-GB"])).toEqual(["ar", "rtl"]);
    localStorage.clear();
    expect(run(["xx", "PT-br", "es"])).toEqual(["pt", "ltr"]);
    expect(run(["zh"])).toEqual(["en", "ltr"]);
    expect(run(undefined, "ar-EG")).toEqual(["ar", "rtl"]);
    expect(run([""])).toEqual(["en", "ltr"]);
  });
  it("falls back to browser languages when storage throws, and never throws itself", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(run(["fr-CA"])).toEqual(["fr", "ltr"]);
    vi.spyOn(document, "documentElement", "get").mockImplementation(() => {
      throw new Error("no document");
    });
    expect(() => new Function(localeBootScript())()).not.toThrow();
  });
  it("applies exactly the stored-value rule of readDeviceLocale, then falls back to browsers", () => {
    const stored = ["ar", "de", "AR", "ar-EG", "ar ", " ar", "xx", "", "constructor", "length"];
    for (const value of stored) {
      localStorage.setItem(DEVICE_LOCALE_KEY, value);
      const expected = readDeviceLocale() || "fr";
      const [lang, direction] = run(["fr-CA"]);
      expect(lang, JSON.stringify(value)).toBe(expected);
      expect(direction).toBe(dir(expected));
    }
  });
  it("matches the provider's negotiation for browser languages, including malformed tags", () => {
    for (const languages of [["fr-"], ["pt_BR", "de"], ["EN-us"], ["ar-u-nu-latn"], ["x", "es"]]) {
      const expected = negotiateLocale("", languages);
      expect(run(languages), JSON.stringify(languages)).toEqual([expected, dir(expected)]);
    }
  });
  it("contains no value that could differ per user or per request", () => {
    expect(localeBootScript()).toBe(localeBootScript(DEVICE_LOCALE_KEY));
    expect(localeBootScript()).not.toMatch(/\d{6,}/);
  });
  describe("with the persisted active account", () => {
    const keys = { accountsKey: "app.accounts", preferencesKeyPrefix: "app.prefs." };
    const boot = (languages: readonly string[]) => {
      vi.spyOn(navigator, "languages", "get").mockReturnValue(languages);
      new Function(localeBootScript(DEVICE_LOCALE_KEY, keys))();
      return [document.documentElement.lang, document.documentElement.dir];
    };
    const accounts = (activeId: unknown, ids: unknown[] = ["a", "b"]) =>
      localStorage.setItem(
        keys.accountsKey,
        JSON.stringify({ accounts: ids.map((id) => ({ id })), activeId }),
      );
    it("uses the active account's own language over a device key another tab wrote", () => {
      accounts("b");
      localStorage.setItem("app.prefs.a", JSON.stringify({ locale: "de" }));
      localStorage.setItem("app.prefs.b", JSON.stringify({ locale: "ar" }));
      localStorage.setItem(DEVICE_LOCALE_KEY, "de");
      expect(boot(["fr"])).toEqual(["ar", "rtl"]);
    });
    it("follows the browser, never the device key, for an account without a supported choice", () => {
      localStorage.setItem(DEVICE_LOCALE_KEY, "de");
      accounts("b");
      for (const prefs of [
        null,
        "{",
        "null",
        "7",
        JSON.stringify({}),
        JSON.stringify({ locale: "" }),
        JSON.stringify({ locale: "auto" }),
        JSON.stringify({ locale: "AR" }),
        JSON.stringify({ locale: 3 }),
      ]) {
        if (prefs === null) localStorage.removeItem("app.prefs.b");
        else localStorage.setItem("app.prefs.b", prefs);
        expect(boot(["fr-CA"]), String(prefs)).toEqual(["fr", "ltr"]);
        expect(boot(["zh"]), String(prefs)).toEqual(["en", "ltr"]);
      }
    });
    it("falls back to the device key when no account is persisted as active", () => {
      localStorage.setItem(DEVICE_LOCALE_KEY, "ar");
      localStorage.setItem("app.prefs.c", JSON.stringify({ locale: "de" }));
      for (const state of [
        () => localStorage.removeItem(keys.accountsKey),
        () => localStorage.setItem(keys.accountsKey, "{"),
        () => localStorage.setItem(keys.accountsKey, "null"),
        () => accounts(null),
        () => accounts(""),
        () => accounts(7, [7]),
        () => accounts("c"),
        () =>
          localStorage.setItem(
            keys.accountsKey,
            JSON.stringify({ accounts: [null], activeId: "c" }),
          ),
        () => localStorage.setItem(keys.accountsKey, JSON.stringify({ activeId: "c" })),
      ]) {
        state();
        expect(boot(["fr"])).toEqual(["ar", "rtl"]);
      }
      localStorage.removeItem(DEVICE_LOCALE_KEY);
      expect(boot(["fr"])).toEqual(["fr", "ltr"]);
    });
    it("falls back to browser languages when storage throws", () => {
      accounts("b");
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        throw new Error("blocked");
      });
      expect(boot(["es"])).toEqual(["es", "ltr"]);
    });
    it("is a constant that never inlines a key unescaped", () => {
      const script = localeBootScript(DEVICE_LOCALE_KEY, keys);
      expect(script).toBe(localeBootScript(DEVICE_LOCALE_KEY, keys));
      expect(script).not.toBe(localeBootScript());
      const hostile = { accountsKey: "</script>", preferencesKeyPrefix: "</script>" };
      expect(localeBootScript(DEVICE_LOCALE_KEY, hostile)).not.toContain("</script>");
    });
  });
  it("agrees with dir() for every supported locale", () => {
    for (const locale of locales) {
      localStorage.setItem(DEVICE_LOCALE_KEY, locale);
      expect(run([])).toEqual([locale, dir(locale)]);
    }
    expect(rtlLanguages).toContain("ar");
  });
});
