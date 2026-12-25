// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
"use client";
import {
  catalogs,
  DEVICE_LOCALE_KEY,
  dir,
  isLocale,
  type Locale,
  localeNames,
  locales,
  negotiateLocale,
  readDeviceLocale,
  resolveDateLocale,
  writeDeviceLocale,
} from "@jeswr/suite-i18n";
import { I18nProvider, useLocale, useT } from "@jeswr/suite-i18n/react";
import { DirectionProvider } from "@jeswr/suite-ui";
import { Languages } from "lucide-react";
import {
  createContext,
  type MouseEvent,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { setDateLocale } from "@/lib/dates";
import { ACCOUNTS_KEY, parseAccounts } from "./lib/accounts-store";
import { useAccounts } from "./session/accounts-provider";
import { useAllPreferences } from "./settings/preferences";

const hourCycles = { system: undefined, "12": "h12", "24": "h23" } as const;
type Choice = Locale | "";
interface LanguageChoice {
  /** The explicit choice in effect ("" follows the browser). */
  value: Choice;
  choose(value: Choice): void;
}
const LanguageContext = createContext<LanguageChoice | null>(null);

/**
 * A language picked on a signed-out page, kept until an account signs in on this device (in this
 * tab or another, such as the tab a sign-up link opens) and for at most half an hour. It is
 * separate from the device key, which also mirrors accounts, so that only a choice the person
 * made themselves while signed out can be adopted by an account.
 */
export const SIGNED_OUT_LOCALE_KEY = "suite.locale.signed-out.v2";
export const SIGNED_OUT_PICK_MS = 30 * 60_000;
function readSignedOutChoice(): Choice {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(SIGNED_OUT_LOCALE_KEY) ?? "null");
    if (!stored || typeof stored !== "object") return "";
    const { locale, at } = stored as { locale?: unknown; at?: unknown };
    const age = typeof at === "number" ? Date.now() - at : Number.NaN;
    return age >= 0 && age < SIGNED_OUT_PICK_MS && isLocale(locale) ? locale : "";
  } catch {
    return "";
  }
}
function writeSignedOutChoice(next: Choice): void {
  try {
    if (next)
      localStorage.setItem(SIGNED_OUT_LOCALE_KEY, JSON.stringify({ locale: next, at: Date.now() }));
    else localStorage.removeItem(SIGNED_OUT_LOCALE_KEY);
  } catch {
    /* Blocked storage: the choice still applies to the signed-out page. */
  }
}

/**
 * The device key is what the next cold load paints before its session restores, and that load
 * restores the persisted active account. A tab still holding another account in memory must
 * not write its language there. An unreadable or empty pointer does not block the mirror.
 */
function ownsDeviceKey(accountId: string): boolean {
  try {
    const persisted = parseAccounts(localStorage.getItem(ACCOUNTS_KEY)).activeId;
    return persisted === null || persisted === accountId;
  } catch {
    return true;
  }
}

/** `resolved` is false only for the hydration render, whose English must not undo the boot script. */
function DocumentLocale({ resolved }: { resolved: boolean }) {
  const locale = useLocale();
  useLayoutEffect(() => {
    if (!resolved) return;
    document.documentElement.lang = locale;
    document.documentElement.dir = dir(locale);
  }, [locale, resolved]);
  return null;
}

/**
 * English on the server and first hydration; the stored choice and browser languages apply
 * before paint. A signed-in account's own preference is the only thing that decides its
 * language: an explicit choice wins, and an account that never chose (or chose Automatic)
 * follows the browser, never another account's choice. The one exception is a language the
 * person picked on this device while signed out, in the last half hour: an account that never
 * chose adopts it once, when it signs in in a tab that was signed out (the sign-in page, or the
 * tab a sign-up link opens). The device key is the signed-out and pre-hydration default only. It mirrors the
 * persisted active account's resolved choice (removed for Automatic), is rewritten on every
 * account switch, is ignored by cross-tab events while an account is active, and is cleared
 * when the last account signs out.
 */
export function SuiteI18nProvider({ children }: { children: ReactNode }) {
  const { preferences, ready, update } = useAllPreferences();
  const accounts = useAccounts();
  const accountId = accounts.active?.id ?? "";
  const [device, setDevice] = useState<Choice>("");
  const [languages, setLanguages] = useState<readonly string[]>([]);
  const [resolved, setResolved] = useState(false);
  const signedIn = useRef(false);
  signedIn.current = Boolean(accountId);
  // Only a sign-in in this tab consumes a signed-out pick: a tab that settled signed out and then
  // resolves an account. A reload or switch in a signed-in tab restores (loading, then ready)
  // without ever being signed out, so it leaves a pick meant for a sign-in elsewhere alone.
  const sawSignedOut = useRef(false);
  if (!accountId && accounts.status === "signed-out") sawSignedOut.current = true;
  useLayoutEffect(() => {
    const browser = () =>
      setLanguages(navigator.languages ?? (navigator.language ? [navigator.language] : []));
    const storage = (event: StorageEvent) => {
      // Each tab has its own active account; another tab's key is never this account's choice.
      if (signedIn.current) return;
      if (event.key === DEVICE_LOCALE_KEY || event.key === null) setDevice(readDeviceLocale());
    };
    browser();
    setDevice(readDeviceLocale());
    setResolved(true);
    addEventListener("languagechange", browser);
    addEventListener("storage", storage);
    return () => {
      removeEventListener("languagechange", browser);
      removeEventListener("storage", storage);
    };
  }, []);
  const account = ready && accountId ? preferences.locale : null;
  // "" (never chose) and "auto" both follow the browser.
  const accountChoice: Choice = account === null || account === "auto" ? "" : account;
  // Mirror only when the account or its choice changes, never in reaction to the device key:
  // each tab has its own active account, so reacting to another tab's write would ping-pong.
  const mirrored = useRef("");
  const adopt = useRef((picked: Locale) => update("locale", picked));
  adopt.current = (picked) => update("locale", picked);
  useLayoutEffect(() => {
    if (account === null) return;
    // A choice made on the sign-in page is used once: adopted by an account that never chose,
    // dropped for one that has. The adopted value arrives as `account` and is mirrored then.
    if (sawSignedOut.current) {
      sawSignedOut.current = false;
      const picked = readSignedOutChoice();
      writeSignedOutChoice("");
      if (picked && account === "") return adopt.current(picked);
    }
    const tag = `${accountId}\n${account}`;
    if (tag === mirrored.current) return;
    mirrored.current = tag;
    if (!ownsDeviceKey(accountId)) return;
    writeDeviceLocale(accountChoice);
    setDevice(accountChoice);
  }, [account, accountChoice, accountId]);
  // Signing out of the last account must not leave its choice for the next person.
  const previousAccount = useRef("");
  useLayoutEffect(() => {
    if (previousAccount.current && !accountId) {
      mirrored.current = "";
      writeDeviceLocale("");
      setDevice("");
    }
    previousAccount.current = accountId;
  }, [accountId]);
  const value: Choice = account === null ? device : accountChoice;
  const choose = (next: Choice) => {
    if (!accountId) writeSignedOutChoice(next);
    if (!accountId || ownsDeviceKey(accountId)) writeDeviceLocale(next);
    setDevice(next);
    mirrored.current = `${accountId}\n${next || "auto"}`;
    // A no-op while signed out; the device choice only applies until an account loads.
    update("locale", next || "auto");
  };
  const locale = negotiateLocale(value, languages);
  // Signed-out pages and an account still loading use the default, "system".
  const clock = hourCycles[preferences.timeFormat];
  const dateLocale = resolveDateLocale(locale, languages, clock);
  // The hydration render's English isn't the reader's language yet, so it is never published.
  useLayoutEffect(() => {
    if (resolved) setDateLocale(dateLocale);
  }, [dateLocale, resolved]);
  return (
    <I18nProvider locale={locale} dateLocale={dateLocale}>
      <DirectionProvider dir={dir(locale)}>
        <LanguageContext.Provider value={{ value, choose }}>
          <DocumentLocale resolved={resolved} />
          {children}
        </LanguageContext.Provider>
      </DirectionProvider>
    </I18nProvider>
  );
}

/** The language picker's binding: the account preference, or the device choice when signed out. */
export function useLanguageChoice(): LanguageChoice {
  const context = useContext(LanguageContext);
  if (!context) throw new Error("useLanguageChoice requires SuiteI18nProvider");
  return context;
}

export function LanguageSelect(props: {
  id?: string;
  "aria-describedby"?: string;
  "aria-label"?: string;
}) {
  const t = useT();
  const language = useLanguageChoice();
  return (
    <select
      {...props}
      value={language.value}
      onChange={(event) => language.choose(event.target.value as Choice)}
    >
      <option value="">
        {t(
          process.env.NEXT_PUBLIC_SUITE_TARGET === "native"
            ? "settings.automaticDevice"
            : "settings.automatic",
        )}
      </option>
      {locales.map((locale) => (
        <option key={locale} value={locale} lang={locale}>
          {/* Named and described in the language itself, so its readers understand the note. */}
          {locale === "en"
            ? localeNames.en
            : `${localeNames[locale]} (${catalogs[locale].settings?.partlyTranslated})`}
        </option>
      ))}
    </select>
  );
}

/** Compact picker for pages shown before sign-in. */
export function LanguagePicker() {
  const t = useT();
  return (
    <span className="shell-language">
      <Languages size={16} strokeWidth={1.75} aria-hidden="true" />
      <LanguageSelect aria-label={t("settings.languageLabel")} />
    </span>
  );
}

/**
 * Moves the focus itself and leaves the address alone. With `#main-content` in it, the browser takes
 * the focus back to the page's start whenever a menu or dialog closes by going back in history.
 */
function skipToMain(event: MouseEvent<HTMLAnchorElement>) {
  const main = document.getElementById("main-content");
  if (!main || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  main.focus();
  // A page that can't take the focus is left to the browser, which reads on from there.
  if (document.activeElement !== main) return;
  event.preventDefault();
  main.scrollIntoView();
}

export function SkipLink() {
  const t = useT();
  return (
    // biome-ignore lint/a11y/useValidAnchor: it goes to a place on the page, which it focuses itself
    <a className="skip-link" href="#main-content" onClick={skipToMain}>
      {t("shell.skip")}
    </a>
  );
}
