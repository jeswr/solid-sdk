// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useRef } from "react";

/**
 * Text not yet saved to the pod, kept for this tab so a reload or a stray click elsewhere does
 * not lose it. Session storage is dropped with the tab, and each key names its account.
 */
const PREFIX = "suite.tasks.draft.v1";
export const draftKey = (webId: string | undefined, place: string) =>
  `${PREFIX}:${webId ?? ""}:${place}`;

export function readDraft(key: string): Record<string, string> {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(key) ?? "{}");
    return Object.fromEntries(
      Object.entries(value as object).filter(([, text]) => typeof text === "string"),
    );
  } catch {
    return {};
  }
}

export function writeDraft(key: string, fields: Record<string, string>): void {
  try {
    if (Object.values(fields).some((text) => text.trim()))
      sessionStorage.setItem(key, JSON.stringify(fields));
    else sessionStorage.removeItem(key);
  } catch {
    // Storage can be full or blocked; the text is still on screen.
  }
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
export function readReturned(key: string): Record<string, string>[] {
  try {
    const list: unknown = JSON.parse(readDraft(key).returned ?? "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
const sameFields = (draft: Record<string, string>, fields: Record<string, string>) =>
  Object.entries(fields).every(([name, text]) => (draft[name] ?? "") === text);
const writeReturned = (key: string, list: Record<string, string>[]) =>
  writeDraft(key, list.length ? { returned: JSON.stringify(list) } : {});
export function addReturned(key: string, draft: Record<string, string>): void {
  const list = readReturned(key);
  // Trying again and failing again gives back the same words.
  if (!list.some((item) => sameFields(item, draft))) writeReturned(key, [...list, draft]);
}
/** Take the first draft with these words off the list, as it was saved or given back. */
export function dropReturned(key: string, fields: Record<string, string>): void {
  const list = readReturned(key);
  const at = list.findIndex((item) => sameFields(item, fields));
  if (at >= 0) writeReturned(key, list.toSpliced(at, 1));
}

const SENT = "tasks:draft-sent";
/**
 * What a form sent is saved, though the form itself has gone. The draft it left is dropped, and
 * a form opened there meanwhile hears of it, unless the words have changed since.
 */
export function dropSentDraft(key: string, fields: Record<string, string>): void {
  const draft = readDraft(key);
  if (!sameFields(draft, fields)) return;
  writeDraft(key, {});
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
export function useKeepDraft(key: string, fields: Record<string, string>): void {
  const serialised = JSON.stringify(fields);
  const first = useRef(true);
  const place = useRef(key);
  useEffect(() => {
    // Opening must not clear a draft before it has been read back.
    if (first.current) {
      first.current = false;
      return;
    }
    if (place.current !== key) writeDraft(place.current, {});
    place.current = key;
    writeDraft(key, JSON.parse(serialised) as Record<string, string>);
  }, [key, serialised]);
}
