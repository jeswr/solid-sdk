// AUTHORED-BY Codex
// AUTHORED-BY Claude Opus 5.5
"use client";
import { useEffect, useState } from "react";
import {
  accountPreferenceKey,
  DOCS_STARRED_KEY,
  readAccountPreference,
} from "@/shell/lib/account-storage";
import { useOptionalAccounts } from "@/shell/session/accounts-context";

const EMPTY: readonly string[] = [];

function parseStarred(raw: string | null): string[] {
  try {
    const value: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(value)
      ? value.filter((url): url is string => typeof url === "string")
      : [];
  } catch {
    return [];
  }
}

/**
 * Local adapter until account preferences are available. Stars belong to the active account.
 * Without an accounts provider (standalone previews) the device-wide key is used. With a
 * provider but no active account (restoring, or mid-switch) stars are kept in memory only, so
 * no unattributed key is read or written.
 */
export function useStarred() {
  const accounts = useOptionalAccounts();
  const accountId = accounts?.active?.id;
  const key = accountId
    ? accountPreferenceKey(DOCS_STARRED_KEY, accountId)
    : accounts
      ? undefined
      : DOCS_STARRED_KEY;
  // The list is held with the key it was read for: after a switch, the previous account's
  // list is never shown or written under the next account's key.
  // `null` marks a list not yet read; `undefined` is the memory-only state.
  const [state, setState] = useState<{ key: string | null | undefined; list: readonly string[] }>({
    key: null,
    list: [],
  });
  useEffect(() => {
    const read = () => {
      let list: string[] = [];
      try {
        if (accountId)
          list = parseStarred(readAccountPreference(localStorage, DOCS_STARRED_KEY, accountId));
        else if (key) list = parseStarred(localStorage.getItem(key));
      } catch {
        /* Start empty when storage is unavailable. */
      }
      setState({ key, list });
    };
    read();
    if (!key) return;
    addEventListener("storage", read);
    return () => removeEventListener("storage", read);
  }, [accountId, key]);
  const toggle = (url: string) =>
    setState((current) => {
      // Ignore a toggle until this key's list has been read.
      if (current.key !== key) return current;
      const next = current.list.includes(url)
        ? current.list.filter((item) => item !== url)
        : [...current.list, url];
      if (key) {
        try {
          localStorage.setItem(key, JSON.stringify(next));
        } catch {
          /* Memory-only when storage is unavailable. */
        }
      }
      return { key, list: next };
    });
  return { starred: state.key === key ? state.list : EMPTY, toggle };
}
