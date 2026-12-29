// AUTHORED-BY Claude Opus 5.5
"use client";
/**
 * Settings › Advanced (02-suite-shell §9): "Show technical details" and "Show Account IDs in
 * lists" for the active account. Safe outside the preferences provider (isolated previews), where
 * both stay off, so a surface can honour them without requiring the provider.
 */
import { useOptionalPreferences } from "./preferences";

export interface DisplayPreferences {
  /** Reveal raw identifiers (resource URLs, storage roots) next to friendly names. */
  technicalDetails: boolean;
  /** Show each person's Account ID (WebID) under their name in lists. */
  accountIds: boolean;
}

export function useDisplayPreferences(): DisplayPreferences {
  const binding = useOptionalPreferences();
  if (!binding?.ready) return { technicalDetails: false, accountIds: false };
  return {
    technicalDetails: binding.preferences.technicalDetails,
    accountIds: binding.preferences.accountIds,
  };
}
