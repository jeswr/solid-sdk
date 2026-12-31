// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { useEffect, useRef, useState } from "react";

/**
 * Text not yet saved to the pod, kept for this tab so a reload or a stray click elsewhere does
 * not lose it. Session storage is dropped with the tab, and each key names its account.
 */
const PREFIX = "suite.tasks.draft.v1";
export const draftKey = (webId: string | undefined, place: string) =>
  `${PREFIX}:${webId ?? ""}:${place}`;

type Draft = Record<string, string>;
// A full or blocked tab can still keep the latest words through closing a drawer.
// Scope this fallback to the open account's cache. A failed removal must also
// hide any older words in storage until the account closes.
const memory = new WeakMap<object, Map<string, Draft>>();
export function temporaryDraft(key: string, scope: object) {
  return Object.keys(memory.get(scope)?.get(key) ?? {}).length > 0;
}
export function readDraft(key: string, scope?: object): Draft {
  const local = scope && memory.get(scope)?.get(key);
  if (local) return local;
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(key) ?? "{}");
    return Object.fromEntries(
      Object.entries(value as object).filter(([, text]) => typeof text === "string"),
    );
  } catch {
    return {};
  }
}

export function writeDraft(key: string, fields: Draft, scope?: object): boolean {
  const hasText = Object.values(fields).some((text) => typeof text === "string" && text.trim());
  try {
    if (hasText) sessionStorage.setItem(key, JSON.stringify(fields));
    else sessionStorage.removeItem(key);
    if (scope) memory.get(scope)?.delete(key);
    return true;
  } catch {
    if (scope) {
      const drafts = memory.get(scope) ?? new Map<string, Draft>();
      drafts.set(key, hasText ? fields : {});
      memory.set(scope, drafts);
    }
    return false;
  }
}

/** Keep each edited suggestion where it was typed. Opening the next one
 * needs no space for a second copy of the first, even in a full tab. */
export function suggestionKey(place: string, incoming: boolean, scope?: object) {
  const first = `${place} given`;
  const index = (key: string) => Number(key.slice(first.length));
  const available = new Set<string>();
  try {
    for (const key of Object.keys(sessionStorage)) available.add(key);
  } catch {
    // This account can still have drafts in memory.
  }
  if (scope)
    for (const [key, fields] of memory.get(scope) ?? []) {
      if (Object.keys(fields).length) available.add(key);
      else available.delete(key);
    }
  const keys = [...available]
    .filter(
      (key) => key === first || (key.startsWith(`${first} `) && Number.isSafeInteger(index(key))),
    )
    .sort((a, b) => index(a) - index(b));
  if (!incoming) return keys[0];
  const last = keys.at(-1);
  return last ? `${first} ${index(last) + 1}` : first;
}

/** Texts at this key that lost to a change made elsewhere, kept until the person decides. */
export function readOffers(key: string): string[] {
  try {
    const offers: unknown = JSON.parse(readDraft(key).offers ?? "[]");
    return Array.isArray(offers) ? offers.filter((text) => typeof text === "string") : [];
  } catch {
    return [];
  }
}
/** Replace what is being typed at this key, or the texts on offer; either leaves the other. */
export function writeFieldDraft(
  key: string,
  typed: Record<string, string>,
  offers = readOffers(key),
): void {
  writeDraft(key, { ...typed, ...(offers.length ? { offers: JSON.stringify(offers) } : {}) });
}

/** Drafts whose save failed after their form had moved on, oldest first. */
export function readReturned(key: string, scope?: object): Draft[] {
  try {
    const list: unknown = JSON.parse(readDraft(key, scope).returned ?? "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
const sameFields = (draft: Record<string, string>, fields: Record<string, string>) =>
  Object.entries(fields).every(([name, text]) => (draft[name] ?? "") === text);
const writeReturned = (key: string, list: Draft[], scope?: object) =>
  writeDraft(key, list.length ? { returned: JSON.stringify(list) } : {}, scope);
export function addReturned(key: string, draft: Draft, scope?: object): boolean {
  const list = readReturned(key, scope);
  // Trying again and failing again gives back the same words.
  return (
    list.some((item) => sameFields(item, draft)) || writeReturned(key, [...list, draft], scope)
  );
}
/** Take the first draft with these words off the list, as it was saved or given back. */
export function dropReturned(key: string, fields: Draft, scope?: object): void {
  const list = readReturned(key, scope);
  const at = list.findIndex((item) => sameFields(item, fields));
  if (at >= 0) writeReturned(key, list.toSpliced(at, 1), scope);
}

const SENT = "tasks:draft-sent";
/**
 * What a form sent is saved, though the form itself has gone. The draft it left is dropped, and
 * a form opened there meanwhile hears of it, unless the words have changed since.
 */
export function dropSentDraft(key: string, fields: Draft, scope?: object): void {
  const draft = readDraft(key, scope);
  if (!sameFields(draft, fields)) return;
  writeDraft(key, {}, scope);
  window.dispatchEvent(new CustomEvent(SENT, { detail: key }));
}
/** Run `clear` when this key's words were saved by a form that was open before this one. */
export function useSentDraft(key: string, clear: () => void): void {
  const latest = useRef(clear);
  latest.current = clear;
  useEffect(() => {
    const sent = (event: Event) => {
      if ((event as CustomEvent<string>).detail === key) latest.current();
    };
    window.addEventListener(SENT, sent);
    return () => window.removeEventListener(SENT, sent);
  }, [key]);
}

/**
 * Keep `fields` as this key's draft while mounted; it survives an unmount until cleared. When the
 * key changes, the draft moves with it.
 */
export function useKeepDraft(key: string, fields: Draft, scope?: object): boolean {
  const serialised = JSON.stringify(fields);
  const previous = useRef({ key, serialised });
  const [kept, setKept] = useState(() => !scope || !temporaryDraft(key, scope));
  useEffect(() => {
    // Opening (including a replayed mount) does not change a draft.
    const last = previous.current;
    if (last.key === key && last.serialised === serialised) {
      setKept(!scope || !temporaryDraft(key, scope));
      return;
    }
    const saved = writeDraft(key, JSON.parse(serialised) as Draft, scope);
    setKept(saved || Boolean(scope && !temporaryDraft(key, scope)));
    if (!saved && !scope) return;
    if (saved && last.key !== key) writeDraft(last.key, {}, scope);
    previous.current = { key, serialised };
  }, [key, serialised, scope]);
  return kept;
}
