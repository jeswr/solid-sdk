// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it, vi } from "vitest";
import {
  catalogs,
  compileMessage,
  createI18n,
  createSuiteI18n,
  en,
  formatMessage,
  messageParameters,
  parseMessage,
  validateCatalog,
} from "../src/index.js";

describe("message grammar", () => {
  it("interpolates without interpreting values as syntax or HTML", () => {
    expect(formatMessage("Hello {name}, {n}!", { name: "<b>{n}</b>", n: 0 })).toBe(
      "Hello <b>{n}</b>, 0!",
    );
    expect(formatMessage("plain text")).toBe("plain text");
    expect(formatMessage("")).toBe("");
    expect(formatMessage("# \\{name\\} \\# \\\\ \\x")).toBe("# {name} # \\ x");
    expect(formatMessage("{ name }", { name: "Ada" })).toBe("Ada");
  });
  it.each([
    [0, "0 files"],
    [1, "1 file"],
    [2, "2 files"],
    [1.5, "1.5 files"],
  ])("cardinal plural %s", (count, expected) => {
    expect(formatMessage("{count, plural, one {# file} other {# files}}", { count })).toBe(
      expected,
    );
  });
  it("prefers exact matches and formats # with the locale", () => {
    expect(
      formatMessage("{n, plural, =0 {empty} =-1 {negative} one {one} other {# files}}", { n: 0 }),
    ).toBe("empty");
    expect(formatMessage("{n, plural, =-1 {negative} other {#}}", { n: -1 })).toBe("negative");
    expect(formatMessage("{n, plural, =1.5 {fraction} other {#}}", { n: 1.5 })).toBe("fraction");
    expect(formatMessage("{n, plural, other {#}}", { n: 1234.5 }, "de")).toBe(
      new Intl.NumberFormat("de").format(1234.5),
    );
    expect(formatMessage("{n, plural, one {one} other {other}}", { n: 0 }, "fr")).toBe("one");
  });
  it.each([
    [0, "zero"],
    [1, "one"],
    [2, "two"],
    [3, "few"],
    [11, "many"],
    [100, "other"],
  ])("Arabic plural %s", (n, expected) => {
    expect(
      formatMessage(
        "{n, plural, zero {zero} one {one} two {two} few {few} many {many} other {other}}",
        { n },
        "ar",
      ),
    ).toBe(expected);
  });
  it("compares exact plural selectors numerically", () => {
    expect(formatMessage("{n, plural, =1.0 {exact} other {other}}", { n: 1 })).toBe("exact");
    expect(() => parseMessage("{n, plural, =1 {a} =1.0 {b} other {c}}")).toThrow(SyntaxError);
  });
  it("selects exact values including prototype names, with other as fallback", () => {
    const source = "{role, select, editor {Edit} __proto__ {safe} other {Read}}";
    expect(formatMessage(source, { role: "editor" })).toBe("Edit");
    expect(formatMessage(source, { role: "viewer" })).toBe("Read");
    expect(formatMessage(source, { role: "__proto__" })).toBe("safe");
    expect(formatMessage(source, { role: "constructor" })).toBe("Read");
  });
  it("nests choices and keeps the enclosing plural's # through select, restoring after nested plurals", () => {
    const source =
      "{n, plural, other {{role, select, a {{name}: #} other {#}} / {m, plural, other {#}} / #}}";
    expect(formatMessage(source, { n: 3, m: 9, role: "a", name: "Ada" })).toBe("Ada: 3 / 9 / 3");
    expect(formatMessage("{role, select, other {#}}", { role: "a" })).toBe("#");
    expect(formatMessage("{n, plural, other {\\# \\{literal\\}}}", { n: 2 })).toBe("# {literal}");
  });
  it.each([
    "{",
    "}",
    "{}",
    "{a",
    "{a b}",
    "{1a}",
    "{a, number}",
    "{a, select other {x}}",
    "{a, select, one {x}}",
    "{a, select, other {x} other {y}}",
    "{a, plural, banana {x} other {y}}",
    "{a, select, other {x}",
    "{a, select, other {x",
    "\\",
    "{a, select, other x}",
    "{a, plural, other {x} trailing",
    "{a, select, , {x}}",
  ])("rejects malformed input %j", (source) => {
    expect(() => parseMessage(source)).toThrow(SyntaxError);
  });
  it("bounds length and nesting", () => {
    expect(() => parseMessage("a".repeat(20_001))).toThrow("20000");
    expect(() => parseMessage(`${"{n, select, other {".repeat(33)}x${"}}".repeat(33)}`)).toThrow(
      "32",
    );
    expect(
      formatMessage(`${"{n, select, other {".repeat(32)}x${"}}".repeat(32)}`, { n: "a" }),
    ).toBe("x");
  });
  it.each([undefined, true, null, {}])("rejects missing/invalid interpolation %j", (value) => {
    expect(() => formatMessage("{name}", { name: value } as never)).toThrow(TypeError);
  });
  it.each(["1", Number.NaN, Infinity])("requires a finite plural number %s", (n) => {
    expect(() => formatMessage("{n, plural, other {#}}", { n })).toThrow(TypeError);
  });
  it("requires a string select and own parameter properties", () => {
    expect(() => formatMessage("{n, select, other {x}}", { n: 1 })).toThrow(TypeError);
    expect(() => formatMessage("{constructor}")).toThrow(TypeError);
  });
  it("extracts sorted parameter contracts across all branches and detects conflicts", () => {
    expect(
      messageParameters(
        "\\{literal\\} {z} {n, plural, one {{a}} other {{n}}} {role, select, other {#}}",
      ),
    ).toEqual({ a: "value", n: "number", role: "string", z: "value" });
    expect(messageParameters("{n} {n, plural, other {#}}")).toEqual({ n: "number" });
    expect(() => messageParameters("{n, select, other {{n, plural, other {#}}}}")).toThrow(
      "Conflicting",
    );
  });
});

describe("compiled messages", () => {
  it("parses once and formats repeatedly for any locale", () => {
    const message = compileMessage("{n, plural, one {# file} other {# files}}");
    expect(message({ n: 1 })).toBe("1 file");
    expect(message({ n: 1234 }, "de")).toBe(`${new Intl.NumberFormat("de").format(1234)} files`);
    expect(compileMessage("plain")()).toBe("plain");
    expect(() => compileMessage("{")).toThrow(SyntaxError);
    expect(() => message({})).toThrow("Missing parameter n");
  });
});

function keys(catalog: object, prefix = ""): string[] {
  return Object.entries(catalog).flatMap(([key, value]) =>
    typeof value === "string" ? [`${prefix}${key}`] : keys(value, `${prefix}${key}.`),
  );
}

describe("catalog contracts", () => {
  it.each([
    ["en", "Comment text", "Reply text"],
    ["ar", "نص التعليق", "نص الرد"],
    ["de", "Kommentartext", "Antworttext"],
    ["es", "Texto del comentario", "Texto de la respuesta"],
    ["fr", "Texte du commentaire", "Texte de la réponse"],
    ["pt", "Texto do comentário", "Texto da resposta"],
  ] as const)("%s distinguishes composer labels from actions", (locale, comment, reply) => {
    const { t } = createSuiteI18n(locale);
    expect(t("document.commentText")).toBe(comment);
    expect(t("document.replyText")).toBe(reply);
    expect(t("document.commentText")).not.toBe(t("document.comment"));
    expect(t("document.replyText")).not.toBe(t("document.reply"));
  });
  it.each(Object.entries(catalogs))("%s translates every English key", (_locale, catalog) => {
    expect(keys(en).filter((key) => !keys(catalog).includes(key))).toEqual([]);
  });
  it.each([
    ["en", [0, 1, 2, 5], ["Notifications, 0 unread", "Notifications, 1 unread"]],
    ["fr", [0, 1, 2], ["Notifications, 0 non lue", "Notifications, 2 non lues"]],
    [
      "ar",
      [0, 1, 2, 3, 11, 100],
      [
        "الإشعارات، لا توجد إشعارات غير مقروءة",
        "الإشعارات، إشعار واحد غير مقروء",
        "الإشعارات، إشعاران غير مقروءين",
        "الإشعارات، 3 إشعارات غير مقروءة",
        "الإشعارات، 11 إشعارًا غير مقروء",
        "الإشعارات، 100 إشعار غير مقروء",
      ],
    ],
  ] as const)("pluralises unread notifications in %s", (locale, counts, expected) => {
    const { t } = createSuiteI18n(locale);
    const labels = counts.map((count) => t("notifications.unread", { count }));
    for (const label of expected) expect(labels).toContain(label);
    expect(createSuiteI18n("de").t("notifications.unread", { count: 1234 })).toBe(
      `Benachrichtigungen, ${new Intl.NumberFormat("de").format(1234)} ungelesen`,
    );
  });
  it("validates every English source message even before it has a translation", () => {
    expect(validateCatalog(en, en)).toEqual([]);
  });
  it.each(
    Object.entries(catalogs),
  )("%s has only English keys and the same parameter contracts", (_locale, catalog) => {
    expect(validateCatalog(en, catalog)).toEqual([]);
  });
  it("allows partial nested translations and rejects unknown keys, shape changes and parameter changes", () => {
    const english = { a: { greet: "Hi {name}" }, count: "{n, plural, other {#}}" };
    expect(validateCatalog(english, { a: {} })).toEqual([]);
    expect(
      validateCatalog(english, {
        a: { missing: "x", greet: "Hola {person}" },
        count: "{n}",
        unknown: "x",
      }),
    ).toHaveLength(4);
    for (const catalog of [null, [], 4, { a: "x" }, { count: {} }, { count: null }])
      expect(validateCatalog(english, catalog).length).toBeGreaterThan(0);
    expect(validateCatalog(english, { count: "{" })).toEqual(["count: invalid message"]);
    expect(validateCatalog({ a: "{" }, { a: "x" })).toEqual(["a: invalid message"]);
    expect(validateCatalog(english, { count: "{n, select, other {x}}" })).toEqual([
      "count: parameter mismatch",
    ]);
  });
  it("falls back per key to English and ultimately to the key, warning optionally", () => {
    const warn = vi.fn();
    const i18n = createI18n({
      english: { a: { greeting: "Hi {name}", plain: "English" } },
      catalogs: { es: { a: { greeting: "Hola {name}" } } },
      locale: "es-MX",
      warn,
    });
    expect(i18n.locale).toBe("es");
    expect(i18n.t("a.greeting", { name: "Ada" })).toBe("Hola Ada");
    expect(i18n.t("a.plain")).toBe("English");
    expect(warn).toHaveBeenCalledWith({ key: "a.plain", locale: "es", reason: "missing" });
    expect((i18n.t as (key: string) => string)("missing")).toBe("missing");
    expect((i18n.t as (key: string) => string)("a.toString")).toBe("a.toString");
    expect((i18n.t as (key: string) => string)("a")).toBe("a");
    expect(createSuiteI18n().t("apps.home")).toBe("Home");
    expect(createI18n({ english: { a: "A" } }).t("a")).toBe("A");
  });
  it("uses English grammar for fallback messages while Intl helpers retain the active locale", () => {
    const i18n = createI18n({
      english: { files: "{count, plural, one {# file} other {# files}}" },
      catalogs: { fr: {} },
      locale: "fr",
    });
    expect(i18n.t("files", { count: 0 })).toBe("0 files");
    expect(i18n.number(1234.5)).toBe(new Intl.NumberFormat("fr").format(1234.5));
  });
  it("uses English for malformed translations, then key for malformed English", () => {
    const warn = vi.fn();
    const make = (english: string, translated: string) =>
      createI18n({
        english: { a: english },
        catalogs: { es: { a: translated } },
        locale: "es",
        warn,
      });
    expect(make("English", "{").t("a", {})).toBe("English");
    expect(make("{", "{").t("a", {})).toBe("a");
    // A missing parameter never leaks the key or a placeholder (see "missing parameters").
    expect((make("{name}", "{").t as (key: string) => string)("a")).toBe("\u2068\u2069");
    expect(
      createI18n({ english: { a: "{" }, catalogs: { es: {} }, locale: "es", warn }).t("a"),
    ).toBe("a");
    expect(warn).toHaveBeenCalledWith({ key: "a", locale: "en", reason: "invalid" });
    expect(make("{", "translated").t("a", {})).toBe("translated");
    expect(make("English", "translated").t("a", {})).toBe("translated");
    expect(createI18n({ english: { a: "{" } }).t("a")).toBe("a");
  });
});

describe("bidi isolation of interpolated values", () => {
  const Fsi = "\u2068";
  const Pdi = "\u2069";
  it("leaves same-direction values byte-identical so text lookups keep matching", () => {
    expect(formatMessage("Account: {name}", { name: "Ada Lovelace" })).toBe(
      "Account: Ada Lovelace",
    );
    expect(formatMessage("{n} items", { n: 3 })).toBe("3 items");
    expect(formatMessage("{name}", { name: "- /" }, "ar")).toBe("- /");
    expect(formatMessage("{name}", { name: "1234 -" })).toBe("1234 -");
    expect(formatMessage("{name}", { name: "日本" }, "ja")).toBe("日本");
  });
  it("isolates digit-led values in a right-to-left locale, where they would be reordered", () => {
    expect(formatMessage("الهاتف {phone}", { phone: "+44 20 7946 0000" }, "ar")).toBe(
      `الهاتف ${Fsi}+44 20 7946 0000${Pdi}`,
    );
    expect(formatMessage("{host}", { host: "10.0.0.1 8080" }, "ar")).toBe(
      `${Fsi}10.0.0.1 8080${Pdi}`,
    );
  });
  it("isolates numeric parameters in a right-to-left locale, where a sign or decimal can reorder", () => {
    expect(formatMessage("{n} items", { n: 3 }, "ar")).toBe(`${Fsi}3${Pdi} items`);
    expect(formatMessage("الرصيد {n}", { n: -5.5 }, "ar")).toBe(`الرصيد ${Fsi}-5.5${Pdi}`);
    expect(formatMessage("Balance {n}", { n: -5.5 })).toBe("Balance -5.5");
  });
  it("isolates right-to-left values in a right-to-left locale too, and scripts not listed by name", () => {
    expect(formatMessage("{name}", { name: "مريم" }, "ar")).toBe(`${Fsi}مريم${Pdi}`);
    // Hanifi Rohingya (U+10D00) and Adlam (U+1E900) are astral right-to-left scripts.
    for (const name of ["\u{10D00}\u{10D01}", "\u{1E900}\u{1E901}", "\uFB1D", "\uFE70"])
      expect(formatMessage("Hi {name}", { name })).toBe(`Hi ${Fsi}${name}${Pdi}`);
  });
  it("strips implicit direction marks, which could otherwise flip neighbouring punctuation", () => {
    expect(formatMessage("Hi {name}!", { name: "a\u200Eb\u200Fc\u061C" })).toBe(
      `Hi ${Fsi}abc${Pdi}!`,
    );
  });
  it("isolates a right-to-left value inside left-to-right text", () => {
    expect(formatMessage("Stored at {host}", { host: "مثال.com" })).toBe(
      `Stored at ${Fsi}مثال.com${Pdi}`,
    );
    expect(formatMessage("Stored at {host}", { host: "שלום" }, "de")).toBe(
      `Stored at ${Fsi}שלום${Pdi}`,
    );
  });
  it("isolates a left-to-right host inside right-to-left text", () => {
    expect(formatMessage("مخزن في {host}", { host: "pod.example.com" }, "ar")).toBe(
      `مخزن في ${Fsi}pod.example.com${Pdi}`,
    );
  });
  it("strips embedded bidi controls and isolates, so a name cannot reorder its surroundings", () => {
    const hostile = "\u202Eevil\u202D\u2066x\u2069\u202A\u202B\u202C";
    for (const locale of ["en", "ar"])
      expect(formatMessage("Hi {name}!", { name: hostile }, locale)).toBe(`Hi ${Fsi}evilx${Pdi}!`);
    expect(formatMessage("{name}", { name: "\u202E" })).toBe(`${Fsi}${Pdi}`);
  });
  it("never isolates select keys, branch text or formatted numbers", () => {
    expect(
      formatMessage("{r, select, admin {Admin {name}} other {x}}", { r: "admin", name: "Bo" }),
    ).toBe("Admin Bo");
    expect(formatMessage("{n, plural, other {# files}}", { n: 1234.5 }, "ar")).toBe(
      `${new Intl.NumberFormat("ar").format(1234.5)} files`,
    );
  });
});

describe("missing parameters", () => {
  const Fsi = "\u2068";
  const Pdi = "\u2069";
  const missing = (english: string, translated?: string, locale = "es") =>
    createI18n({
      english: { a: english },
      catalogs: translated === undefined ? {} : { es: { a: translated } },
      locale,
    }).t as (key: string, params?: Record<string, unknown>) => string;
  it("renders an empty isolated value instead of the key or a placeholder, warning in development", () => {
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(missing("Account: {name}")("a")).toBe(`Account: ${Fsi}${Pdi}`);
    expect(missing("Account: {name}", "Cuenta: {name}")("a", { name: undefined })).toBe(
      `Cuenta: ${Fsi}${Pdi}`,
    );
    expect(log).toHaveBeenCalledTimes(2);
    expect(log.mock.calls[0]?.[0]).toContain('"a"');
    log.mockRestore();
  });
  it("logs each key once in production and still reports every call through the warn hook", () => {
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("NODE_ENV", "production");
    try {
      const warn = vi.fn();
      const i18n = createI18n({ english: { a: "Hi {name}", b: "Bye {name}" }, warn });
      const t = i18n.t as (key: string) => string;
      expect(t("a")).toBe(`Hi ${Fsi}${Pdi}`);
      expect(t("a")).toBe(`Hi ${Fsi}${Pdi}`);
      expect(warn).toHaveBeenCalledWith({ key: "a", locale: "en", reason: "parameter" });
      expect(warn).toHaveBeenCalledTimes(2);
      expect(log).toHaveBeenCalledTimes(1);
      expect(log.mock.calls[0]?.[0]).toContain('"a"');
      t("b");
      expect(log).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllEnvs();
      log.mockRestore();
    }
  });
  it("treats a runtime without process or process.env as development", () => {
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    const t = createI18n({ english: { a: "Hi {name}" } }).t as (key: string) => string;
    const env = process.env;
    try {
      // @ts-expect-error a client shim may provide process without env
      process.env = undefined;
      expect(t("a")).toBe(`Hi ${Fsi}${Pdi}`);
    } finally {
      process.env = env;
    }
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });
  it("renders the other branch and no number for a missing plural or select parameter", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(missing("{n, plural, one {# file} other {# files}}")("a")).toBe(" files");
    expect(missing("{r, select, admin {Admin} other {Member}}")("a")).toBe("Member");
    expect(missing("{n, plural, other {{r, select, other {#}}}}")("a", { n: 1 })).toBe("1");
    expect(formatMessage("#")).toBe("#");
    vi.restoreAllMocks();
  });
});

// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
describe("presence messages", () => {
  it.each([
    ["es", "1 persona aquí", "2 personas aquí", "editando", "viendo"],
    ["de", "1 Person hier", "2 Personen hier", "bearbeitet", "liest"],
    [
      "fr",
      "1 personne présente",
      "2 personnes présentes",
      "en cours de modification",
      "en consultation",
    ],
    ["pt", "1 pessoa aqui", "2 pessoas aqui", "a editar", "a ver"],
    ["ar", "شخص واحد هنا", "شخصان هنا", "يعدّل", "يعرض"],
  ] as const)("translates singular, plural and activities in %s", (locale, one, two, editing, viewing) => {
    const { t } = createSuiteI18n(locale);
    expect(t("presence.group", { count: 1 })).toBe(one);
    expect(t("presence.group", { count: 2 })).toBe(two);
    expect(t("presence.editing")).toBe(editing);
    expect(t("presence.viewing")).toBe(viewing);
    const overflow = t("presence.overflow", { count: 3, names: "Ada, Bea, Cy" });
    expect(overflow).toContain("Ada, Bea, Cy");
    expect(overflow).not.toContain("and 3 more");
  });
});
