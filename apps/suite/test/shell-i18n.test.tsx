// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// @vitest-environment jsdom
import { DEVICE_LOCALE_KEY } from "@jeswr/suite-i18n";
import { useLocale, useT } from "@jeswr/suite-i18n/react";
import { useDirection } from "@jeswr/suite-ui";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { startOfWeek } from "../src/apps/tasks/lib/views/days";
import { useTasksPreferences } from "../src/apps/tasks/state/preferences";
import { useDateFormat } from "../src/lib/use-date-format";
import {
  LanguagePicker,
  SIGNED_OUT_LOCALE_KEY,
  SIGNED_OUT_PICK_MS,
  SkipLink,
  SuiteI18nProvider,
  useLanguageChoice,
} from "../src/shell/i18n";
import { ACCOUNTS_KEY } from "../src/shell/lib/accounts-store";
import { parsePreferences, preferencesKey } from "../src/shell/lib/settings-preferences";
import { AppearanceSettings } from "../src/shell/settings/appearance";
import { AutosaveStatus, PreferencesProvider } from "../src/shell/settings/preferences";

const account = vi.hoisted(() => ({ id: "first" as string | null, loading: false }));
vi.mock("../src/shell/session/accounts-provider", () => ({
  useAccounts: () => ({
    active: account.id ? { id: account.id } : null,
    status: account.id ? "ready" : account.loading ? "loading" : "signed-out",
  }),
}));
function Copy() {
  const t = useT();
  const locale = useLocale();
  return (
    <p data-testid="copy">
      {locale}: {t("apps.home")}
    </p>
  );
}
function Harness() {
  return (
    <PreferencesProvider>
      <SuiteI18nProvider>
        <Copy />
        <AppearanceSettings />
        <AutosaveStatus />
      </SuiteI18nProvider>
    </PreferencesProvider>
  );
}
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  account.id = "first";
  account.loading = false;
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["en"]);
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
it("switches immediately, persists via account preferences and sets html language/direction", () => {
  const view = render(<Harness />);
  fireEvent.change(screen.getByRole("combobox", { name: "Language" }), { target: { value: "es" } });
  expect(screen.getByTestId("copy").textContent).toBe("es: Inicio");
  expect(document.documentElement.lang).toBe("es");
  expect(document.documentElement.dir).toBe("ltr");
  expect(screen.getByText("Idioma y región")).toBeTruthy();
  expect(screen.getByRole("status").textContent).toBe("Guardado");
  expect(parsePreferences(localStorage.getItem(preferencesKey("first"))).locale).toBe("es");
  view.unmount();
  render(<Harness />);
  expect(screen.getByTestId("copy").textContent).toBe("es: Inicio");
  fireEvent.change(screen.getByRole("combobox", { name: "Idioma" }), { target: { value: "ar" } });
  expect(document.documentElement.lang).toBe("ar");
  expect(document.documentElement.dir).toBe("rtl");
  expect(screen.getByText("اللغة والمنطقة")).toBeTruthy();
});
it("negotiates browser languages, handles languagechange and restores automatic selection", () => {
  const browser = vi.spyOn(navigator, "languages", "get").mockReturnValue(["pt-BR", "es"]);
  render(<Harness />);
  expect(document.documentElement.lang).toBe("pt");
  fireEvent.change(screen.getByRole("combobox", { name: "Idioma" }), { target: { value: "es" } });
  browser.mockReturnValue(["de-DE"]);
  fireEvent(window, new Event("languagechange"));
  expect(document.documentElement.lang).toBe("es");
  fireEvent.change(screen.getByRole("combobox", { name: "Idioma" }), { target: { value: "" } });
  expect(document.documentElement.lang).toBe("de");
});
it("speaks of the device, not a browser, in the phone app", () => {
  const automatic = () =>
    screen.getByRole("combobox", { name: "Language" }).querySelector('option[value=""]')
      ?.textContent;
  const web = render(<Harness />);
  expect(automatic()).toBe("Follow browser language");
  web.unmount();
  vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
  render(<Harness />);
  expect(automatic()).toBe("Follow device language");
});
it("isolates account choices and follows browser language while signed out", () => {
  localStorage.setItem(preferencesKey("first"), JSON.stringify({ locale: "ar" }));
  localStorage.setItem(preferencesKey("second"), JSON.stringify({ locale: "fr" }));
  const view = render(<Harness />);
  expect(document.documentElement.dir).toBe("rtl");
  account.id = "second";
  view.rerender(<Harness />);
  expect(document.documentElement.lang).toBe("fr");
  expect(document.documentElement.dir).toBe("ltr");
  // The active account's choice is mirrored for the pre-hydration boot script.
  expect(localStorage.getItem(DEVICE_LOCALE_KEY)).toBe("fr");
  // Signing out leaves nothing of the last account's choice behind.
  account.id = null;
  view.rerender(<Harness />);
  expect(document.documentElement.lang).toBe("en");
  expect(localStorage.getItem(DEVICE_LOCALE_KEY)).toBeNull();
});
it("works in memory when persistence is unavailable and rejects invalid stored locales", () => {
  expect(parsePreferences('{"locale":"invalid","theme":"dark"}')).toMatchObject({
    locale: "",
    theme: "dark",
  });
  render(<Harness />);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("denied");
  });
  fireEvent.change(screen.getByRole("combobox", { name: "Language" }), { target: { value: "fr" } });
  expect(document.documentElement.lang).toBe("fr");
  expect(screen.getByRole("status").textContent).toContain("cette visite");
});

function Direction() {
  return <output data-testid="direction">{useDirection()}</output>;
}
function SignedOut() {
  return (
    <PreferencesProvider>
      <SuiteI18nProvider>
        <Copy />
        <Direction />
        <LanguagePicker />
      </SuiteI18nProvider>
    </PreferencesProvider>
  );
}
it("applies a language picked while signed out, before any account or while it restores", () => {
  account.id = null;
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["ar-EG"]);
  const view = render(<SignedOut />);
  expect(document.documentElement.dir).toBe("rtl");
  expect(screen.getByTestId("direction").textContent).toBe("rtl");
  fireEvent.change(screen.getByRole("combobox", { name: "اللغة" }), { target: { value: "en" } });
  expect(screen.getByTestId("copy").textContent).toBe("en: Home");
  expect(document.documentElement.dir).toBe("ltr");
  expect(screen.getByTestId("direction").textContent).toBe("ltr");
  expect(localStorage.getItem(DEVICE_LOCALE_KEY)).toBe("en");
  expect(localStorage.getItem(preferencesKey("first"))).toBeNull();
  // A reload paints the device choice even while the session is still restoring.
  view.unmount();
  render(<SignedOut />);
  expect(document.documentElement.lang).toBe("en");
  expect(screen.getByRole("combobox", { name: "Language" })).toHaveProperty("value", "en");
});
it("lets an account's explicit choice win once loaded, and never lends it to another account", () => {
  localStorage.setItem(DEVICE_LOCALE_KEY, "es");
  account.id = null;
  const view = render(<SignedOut />);
  expect(document.documentElement.lang).toBe("es");
  localStorage.setItem(preferencesKey("first"), JSON.stringify({ locale: "ar" }));
  account.id = "first";
  view.rerender(<SignedOut />);
  expect(document.documentElement.lang).toBe("ar");
  expect(screen.getByTestId("direction").textContent).toBe("rtl");
  expect(localStorage.getItem(DEVICE_LOCALE_KEY)).toBe("ar");
  account.id = "second";
  view.rerender(<SignedOut />);
  // A second account that never chose follows the browser, not the first account's Arabic.
  expect(document.documentElement.lang).toBe("en");
  expect(localStorage.getItem(DEVICE_LOCALE_KEY)).toBeNull();
  fireEvent.change(screen.getByRole("combobox", { name: "Language" }), { target: { value: "de" } });
  expect(parsePreferences(localStorage.getItem(preferencesKey("second"))).locale).toBe("de");
  expect(localStorage.getItem(DEVICE_LOCALE_KEY)).toBe("de");
  fireEvent.change(screen.getByRole("combobox", { name: "Sprache" }), { target: { value: "" } });
  expect(localStorage.getItem(DEVICE_LOCALE_KEY)).toBeNull();
  expect(document.documentElement.lang).toBe("en");
});
it("requires the provider for the picker binding", () => {
  function Orphan() {
    useLanguageChoice();
    return null;
  }
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(() => render(<Orphan />)).toThrow("useLanguageChoice requires SuiteI18nProvider");
});
it("never writes the device key back in reaction to another tab's write", () => {
  localStorage.setItem(preferencesKey("first"), JSON.stringify({ locale: "de" }));
  render(<SignedOut />);
  expect(document.documentElement.lang).toBe("de");
  expect(localStorage.getItem(DEVICE_LOCALE_KEY)).toBe("de");
  // Another tab, signed in as an account that prefers French, mirrors its choice.
  localStorage.setItem(DEVICE_LOCALE_KEY, "fr");
  const write = vi.spyOn(Storage.prototype, "setItem");
  const remove = vi.spyOn(Storage.prototype, "removeItem");
  fireEvent(window, new StorageEvent("storage", { key: DEVICE_LOCALE_KEY }));
  expect(write).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
  expect(document.documentElement.lang).toBe("de");
  expect(localStorage.getItem(DEVICE_LOCALE_KEY)).toBe("fr");
});
it("stores Automatic per account, so it follows the browser rather than another account's choice", () => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["pt-PT"]);
  const view = render(<SignedOut />);
  fireEvent.change(screen.getByRole("combobox", { name: "Idioma" }), { target: { value: "" } });
  expect(parsePreferences(localStorage.getItem(preferencesKey("first"))).locale).toBe("auto");
  expect(screen.getByRole("combobox", { name: "Idioma" })).toHaveProperty("value", "");
  // Another account (or tab) leaves a device choice behind; "auto" still follows the browser.
  localStorage.setItem(DEVICE_LOCALE_KEY, "ar");
  fireEvent(window, new StorageEvent("storage", { key: DEVICE_LOCALE_KEY }));
  expect(document.documentElement.lang).toBe("pt");
  view.unmount();
  render(<SignedOut />);
  expect(document.documentElement.lang).toBe("pt");
  // Loading an Automatic account mirrors it: the device follows the browser too.
  expect(localStorage.getItem(DEVICE_LOCALE_KEY)).toBeNull();
  // An account that never chose does not inherit the device's (or another account's) choice.
  localStorage.setItem(DEVICE_LOCALE_KEY, "ar");
  account.id = "second";
  cleanup();
  render(<SignedOut />);
  expect(document.documentElement.lang).toBe("pt");
  expect(document.documentElement.dir).toBe("ltr");
  expect(localStorage.getItem(DEVICE_LOCALE_KEY)).toBeNull();
});
it("does not apply one account's language choice to another account", () => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["pt-PT"]);
  localStorage.setItem(preferencesKey("first"), JSON.stringify({ locale: "fr" }));
  const view = render(<SignedOut />);
  expect(document.documentElement.lang).toBe("fr");
  expect(localStorage.getItem(DEVICE_LOCALE_KEY)).toBe("fr");
  account.id = "second"; // never chose a language
  view.rerender(<SignedOut />);
  expect(screen.getByTestId("copy").textContent).toBe("pt: Início");
  expect(document.documentElement.lang).toBe("pt");
  // The device mirror is overwritten with the new active account's resolved choice.
  expect(localStorage.getItem(DEVICE_LOCALE_KEY)).toBeNull();
  account.id = "first";
  view.rerender(<SignedOut />);
  expect(document.documentElement.lang).toBe("fr");
  expect(localStorage.getItem(DEVICE_LOCALE_KEY)).toBe("fr");
});
it("ignores another tab's device-key change while an account is active", () => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["pt-PT"]);
  render(<SignedOut />);
  expect(document.documentElement.lang).toBe("pt");
  // Another tab, signed in as an account that chose French, mirrors its choice.
  localStorage.setItem(DEVICE_LOCALE_KEY, "fr");
  fireEvent(window, new StorageEvent("storage", { key: DEVICE_LOCALE_KEY, newValue: "fr" }));
  fireEvent(window, new StorageEvent("storage", { key: null }));
  expect(document.documentElement.lang).toBe("pt");
  expect(screen.getByTestId("copy").textContent).toBe("pt: Início");
});
it("still follows the device key across tabs while signed out", () => {
  account.id = null;
  render(<SignedOut />);
  expect(document.documentElement.lang).toBe("en");
  localStorage.setItem(DEVICE_LOCALE_KEY, "de");
  fireEvent(window, new StorageEvent("storage", { key: DEVICE_LOCALE_KEY }));
  expect(document.documentElement.lang).toBe("de");
});
it("clears the device key when signing out of all accounts", () => {
  localStorage.setItem(preferencesKey("first"), JSON.stringify({ locale: "ar" }));
  const view = render(<SignedOut />);
  expect(localStorage.getItem(DEVICE_LOCALE_KEY)).toBe("ar");
  expect(document.documentElement.dir).toBe("rtl");
  account.id = null;
  view.rerender(<SignedOut />);
  expect(localStorage.getItem(DEVICE_LOCALE_KEY)).toBeNull();
  expect(document.documentElement.lang).toBe("en");
  expect(document.documentElement.dir).toBe("ltr");
  expect(screen.getByTestId("direction").textContent).toBe("ltr");
});
it("copes with browsers that have no navigator.languages", () => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(undefined as never);
  vi.spyOn(navigator, "language", "get").mockReturnValue("de-AT");
  render(<SignedOut />);
  expect(document.documentElement.lang).toBe("de");
  cleanup();
  vi.spyOn(navigator, "language", "get").mockReturnValue(undefined as never);
  render(<SignedOut />);
  expect(document.documentElement.lang).toBe("en");
});
it("gives the language help text a per-instance id", () => {
  render(
    <>
      <Harness />
      <Harness />
    </>,
  );
  const selects = screen.getAllByRole("combobox", { name: "Language" });
  const ids = selects.map((select) => select.getAttribute("aria-describedby"));
  expect(new Set(ids).size).toBe(2);
  for (const id of ids)
    expect(document.getElementById(id as string)?.textContent).toBe(
      "Menus and app names are translated. Much of the text inside apps is still in English. Dates and times follow your language.",
    );
});

const stored = (id: string) => ({
  id,
  webId: `https://${id}.example/profile#me`,
  name: id,
  storageUrl: `https://${id}.example/`,
  kind: "solid",
});
it("does not mirror a tab's in-memory account over the persisted active account's language", () => {
  // Another tab switched the device to "second"; this tab still holds "first" in memory.
  localStorage.setItem(
    ACCOUNTS_KEY,
    JSON.stringify({ accounts: [stored("first"), stored("second")], activeId: "second" }),
  );
  localStorage.setItem(DEVICE_LOCALE_KEY, "fr");
  localStorage.setItem(preferencesKey("first"), JSON.stringify({ locale: "de" }));
  render(<Harness />);
  expect(document.documentElement.lang).toBe("de");
  expect(localStorage.getItem(DEVICE_LOCALE_KEY)).toBe("fr");
  fireEvent.change(screen.getByRole("combobox", { name: "Sprache" }), { target: { value: "ar" } });
  // This tab changes language at once, and saves it for its own account only.
  expect(document.documentElement.lang).toBe("ar");
  expect(parsePreferences(localStorage.getItem(preferencesKey("first"))).locale).toBe("ar");
  expect(localStorage.getItem(DEVICE_LOCALE_KEY)).toBe("fr");
  cleanup();
  // The persisted active account itself still mirrors.
  account.id = "second";
  localStorage.setItem(preferencesKey("second"), JSON.stringify({ locale: "es" }));
  render(<Harness />);
  expect(localStorage.getItem(DEVICE_LOCALE_KEY)).toBe("es");
  fireEvent.change(screen.getByRole("combobox", { name: "Idioma" }), { target: { value: "pt" } });
  expect(localStorage.getItem(DEVICE_LOCALE_KEY)).toBe("pt");
});
it("mirrors when the accounts pointer cannot be read", () => {
  localStorage.setItem(preferencesKey("first"), JSON.stringify({ locale: "de" }));
  const read = Storage.prototype.getItem;
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key) {
    if (key === ACCOUNTS_KEY) throw new Error("denied");
    return read.call(this, key);
  });
  render(<Harness />);
  expect(localStorage.getItem(DEVICE_LOCALE_KEY)).toBe("de");
});
const signedOutPick = () =>
  (JSON.parse(localStorage.getItem(SIGNED_OUT_LOCALE_KEY) ?? "null") as { locale?: string } | null)
    ?.locale;
it("adopts a language picked on the sign-in page into an account that never chose", () => {
  account.id = null;
  const view = render(<SignedOut />);
  fireEvent.change(screen.getByRole("combobox", { name: "Language" }), { target: { value: "fr" } });
  expect(signedOutPick()).toBe("fr");
  account.id = "first";
  view.rerender(<SignedOut />);
  expect(document.documentElement.lang).toBe("fr");
  expect(parsePreferences(localStorage.getItem(preferencesKey("first"))).locale).toBe("fr");
  expect(localStorage.getItem(DEVICE_LOCALE_KEY)).toBe("fr");
  // Used once: it does not follow the tab to the next account.
  expect(localStorage.getItem(SIGNED_OUT_LOCALE_KEY)).toBeNull();
  account.id = "second";
  view.rerender(<SignedOut />);
  expect(document.documentElement.lang).toBe("en");
  expect(localStorage.getItem(preferencesKey("second"))).toBeNull();
});
it("drops a signed-out pick for an account with its own choice, and when Automatic is picked", () => {
  localStorage.setItem(preferencesKey("first"), JSON.stringify({ locale: "de" }));
  localStorage.setItem(preferencesKey("second"), JSON.stringify({ locale: "auto" }));
  account.id = null;
  const view = render(<SignedOut />);
  fireEvent.change(screen.getByRole("combobox", { name: "Language" }), { target: { value: "fr" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Langue" }), { target: { value: "" } });
  expect(localStorage.getItem(SIGNED_OUT_LOCALE_KEY)).toBeNull();
  fireEvent.change(screen.getByRole("combobox", { name: "Language" }), { target: { value: "fr" } });
  account.id = "first";
  view.rerender(<SignedOut />);
  expect(document.documentElement.lang).toBe("de");
  expect(parsePreferences(localStorage.getItem(preferencesKey("first"))).locale).toBe("de");
  expect(localStorage.getItem(SIGNED_OUT_LOCALE_KEY)).toBeNull();
  // An explicit Automatic is a choice too.
  account.id = null;
  view.rerender(<SignedOut />);
  fireEvent.change(screen.getByRole("combobox", { name: "Language" }), { target: { value: "es" } });
  account.id = "second";
  view.rerender(<SignedOut />);
  expect(document.documentElement.lang).toBe("en");
  expect(parsePreferences(localStorage.getItem(preferencesKey("second"))).locale).toBe("auto");
});
it("adopts a recent pick made in another tab, but not a stale or malformed one", () => {
  // Another tab's sign-in page wrote the pick; this tab (say, a sign-up link) signs in.
  localStorage.setItem(SIGNED_OUT_LOCALE_KEY, JSON.stringify({ locale: "es", at: Date.now() }));
  const signIn = () => {
    account.id = null;
    const view = render(<SignedOut />);
    account.id = "first";
    view.rerender(<SignedOut />);
    return view;
  };
  signIn().unmount();
  expect(document.documentElement.lang).toBe("es");
  expect(parsePreferences(localStorage.getItem(preferencesKey("first"))).locale).toBe("es");
  expect(localStorage.getItem(SIGNED_OUT_LOCALE_KEY)).toBeNull();
  for (const stored of [
    { locale: "fr", at: Date.now() - SIGNED_OUT_PICK_MS },
    { locale: "fr", at: Date.now() + 60_000 },
    { locale: "fr" },
    "fr",
    null,
  ]) {
    localStorage.clear();
    localStorage.setItem(SIGNED_OUT_LOCALE_KEY, JSON.stringify(stored));
    signIn().unmount();
    expect(document.documentElement.lang).toBe("en");
    expect(localStorage.getItem(preferencesKey("first"))).toBeNull();
  }
  localStorage.setItem(SIGNED_OUT_LOCALE_KEY, "{");
  signIn();
  expect(document.documentElement.lang).toBe("en");
});
it("leaves a pick alone when a signed-in tab restores or switches accounts", () => {
  // Review C L1: a reload restores (loading, then ready) without being signed out.
  localStorage.setItem(SIGNED_OUT_LOCALE_KEY, JSON.stringify({ locale: "es", at: Date.now() }));
  account.id = null;
  account.loading = true;
  const view = render(<SignedOut />);
  account.id = "first";
  view.rerender(<SignedOut />);
  account.id = "second";
  view.rerender(<SignedOut />);
  expect(document.documentElement.lang).toBe("en");
  expect(localStorage.getItem(preferencesKey("first"))).toBeNull();
  expect(localStorage.getItem(preferencesKey("second"))).toBeNull();
  expect(signedOutPick()).toBe("es");
});
it("ignores an invalid stored pick and blocked storage", () => {
  localStorage.setItem(SIGNED_OUT_LOCALE_KEY, JSON.stringify({ locale: "xx", at: Date.now() }));
  render(<Harness />);
  expect(document.documentElement.lang).toBe("en");
  expect(localStorage.getItem(preferencesKey("first"))).toBeNull();
  cleanup();
  account.id = null;
  const blocked = (key: string) => key === SIGNED_OUT_LOCALE_KEY;
  const { getItem, setItem, removeItem } = Storage.prototype;
  for (const [name, original] of [
    ["getItem", getItem],
    ["setItem", setItem],
    ["removeItem", removeItem],
  ] as const)
    vi.spyOn(Storage.prototype, name).mockImplementation(function (this: Storage, key: string) {
      if (blocked(key)) throw new Error("denied");
      // biome-ignore lint/complexity/noArguments: forwards every storage argument unchanged
      return Reflect.apply(original, this, arguments);
    } as never);
  const view = render(<SignedOut />);
  fireEvent.change(screen.getByRole("combobox", { name: "Language" }), { target: { value: "fr" } });
  expect(document.documentElement.lang).toBe("fr");
  account.id = "first";
  view.rerender(<SignedOut />);
  expect(document.documentElement.lang).toBe("en");
});
it("applies the account's week start to Tasks without changing another account", () => {
  function FirstDay() {
    const { preferences } = useTasksPreferences();
    return <output>{startOfWeek(new Date(2026, 10, 4), preferences.weekStart).getDay()}</output>;
  }
  const ui = () => (
    <PreferencesProvider>
      <SuiteI18nProvider>
        <AppearanceSettings />
        <FirstDay />
      </SuiteI18nProvider>
    </PreferencesProvider>
  );
  const view = render(ui());
  const choose = () => screen.getByRole("combobox", { name: "Week starts on" });
  for (const day of [0, 1, 6]) {
    fireEvent.change(choose(), { target: { value: String(day) } });
    expect(view.container.querySelector("output")?.textContent).toBe(String(day));
    expect(parsePreferences(localStorage.getItem(preferencesKey("first"))).weekStart).toBe(day);
  }
  account.id = "second";
  view.rerender(ui());
  expect(choose()).toHaveProperty("value", "");
  account.id = "first";
  view.rerender(ui());
  expect(choose()).toHaveProperty("value", "6");
  fireEvent.change(choose(), { target: { value: "" } });
  expect(parsePreferences(localStorage.getItem(preferencesKey("first"))).weekStart).toBeNull();
});

it("formats dates and times in the chosen language and clock, everywhere at once", () => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["en-GB"]);
  const at = new Date(2026, 11, 24, 14, 5);
  function When() {
    return <time>{useDateFormat().formatDateTime(at)}</time>;
  }
  const view = render(
    <PreferencesProvider>
      <When />
      <SuiteI18nProvider>
        <AppearanceSettings />
      </SuiteI18nProvider>
    </PreferencesProvider>,
  );
  const shown = () => view.container.querySelector("time")?.textContent;
  expect(shown()).toBe("24 Dec 2026, 14:05");
  fireEvent.change(screen.getByRole("combobox", { name: "Time format" }), {
    target: { value: "12" },
  });
  expect(shown()).toMatch(/^24 Dec 2026, 2:05\spm$/u);
  expect(parsePreferences(localStorage.getItem(preferencesKey("first"))).timeFormat).toBe("12");
  fireEvent.change(screen.getByRole("combobox", { name: "Language" }), { target: { value: "de" } });
  expect(shown()).toMatch(/^24\.12\.2026, 2:05\sPM$/u);
});
it("says which languages are only partly translated, in those languages", () => {
  render(<Harness />);
  const names = [
    ...(screen.getByRole("combobox", { name: "Language" }) as HTMLSelectElement).options,
  ].map((option) => option.text);
  expect(names).toContain("English");
  expect(names).toContain("Français (traduction partielle)");
  expect(names.filter((name) => name.includes("("))).toHaveLength(5);
});

it("the skip link moves the focus and keeps the address, where the page can take the focus", () => {
  Element.prototype.scrollIntoView ??= () => {};
  const page = (tabIndex?: number) => (
    <PreferencesProvider>
      <SuiteI18nProvider>
        <SkipLink />
        <main id="main-content" tabIndex={tabIndex} />
      </SuiteI18nProvider>
    </PreferencesProvider>
  );
  const { rerender } = render(page(-1));
  const link = screen.getByRole("link", { name: "Skip to main content" });
  expect(fireEvent.click(link)).toBe(false);
  expect(screen.getByRole("main")).toBe(document.activeElement);
  link.focus();
  expect(fireEvent.click(link, { ctrlKey: true })).toBe(true);
  expect(link).toBe(document.activeElement);
  rerender(page());
  expect(fireEvent.click(link)).toBe(true);
});
