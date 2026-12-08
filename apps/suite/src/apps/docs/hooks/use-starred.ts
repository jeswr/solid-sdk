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
 * Local adapter until account preferences are available. Stars belong to the active account;
 * without an accounts provider (standalone previews) the device-wide key is used.
 */
export function useStarred() {
  const accountId = useOptionalAccounts()?.active?.id;
  const key = accountId ? accountPreferenceKey(DOCS_STARRED_KEY, accountId) : DOCS_STARRED_KEY;
  const [starred, setStarred] = useState<readonly string[]>([]);
  useEffect(() => {
    const read = () => {
      try {
        setStarred(
          parseStarred(
            accountId
              ? readAccountPreference(localStorage, DOCS_STARRED_KEY, accountId)
              : localStorage.getItem(DOCS_STARRED_KEY),
          ),
        );
      } catch {
        setStarred([]);
      }
    };
    read();
    addEventListener("storage", read);
    return () => removeEventListener("storage", read);
  }, [accountId]);
  const toggle = (url: string) =>
    setStarred((current) => {
      const next = current.includes(url)
        ? current.filter((item) => item !== url)
        : [...current, url];
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        /* Memory-only when storage is unavailable. */
      }
      return next;
    });
  return { starred, toggle };
}
