// AUTHORED-BY Claude Opus 5.5
"use client";
/**
 * Settings › Appearance › Start page (02-suite-shell §9): where the suite opens for an account
 * after sign-in when no `next` destination was requested. Read synchronously from the account's
 * stored preferences so a redirect issued straight after `signIn()` resolves (before React has
 * committed the new account's preferences).
 */
import { START_PAGE, safeNext } from "../lib/next";
import { parsePreferences, preferencesKey } from "../lib/settings-preferences";
import { useOptionalPreferences } from "./preferences";

export function startPageFor(
  accountId: string | undefined,
  storage?: Pick<Storage, "getItem">,
): string {
  if (!accountId) return START_PAGE;
  try {
    return parsePreferences((storage ?? localStorage).getItem(preferencesKey(accountId))).startPage;
  } catch {
    return START_PAGE;
  }
}

/** An explicit, safe `next` wins; otherwise (absent or rejected) the account's start page. */
export function landingFor(
  accountId: string | undefined,
  next: string | null | undefined,
  storage?: Pick<Storage, "getItem">,
): string {
  const safe = next ? safeNext(next) : START_PAGE;
  // safeNext answers START_PAGE for a rejected destination; only a literal request keeps it.
  return safe === START_PAGE && next !== START_PAGE ? startPageFor(accountId, storage) : safe;
}

/** The active account's start page once its preferences are loaded; Home until then. */
export function useStartPage(): string {
  const binding = useOptionalPreferences();
  return binding?.ready ? binding.preferences.startPage : START_PAGE;
}
