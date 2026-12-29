// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast } from "@jeswr/suite-ui";
import { useEffect, useRef, useState } from "react";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { readDraft, readOffers, writeFieldDraft } from "./session-draft";

/**
 * A text field that saves when it is left. What was typed stays in this tab's session storage
 * until the pod has confirmed it, so neither a reload nor a failed save loses it. The draft also
 * holds the text it replaces: one that would undo a change made elsewhere is offered, not saved,
 * and stays in storage until it is used or turned down.
 */
export function useSavedDraft({
  key,
  saved,
  saving,
  tidy = (text) => text,
  save,
  changedElsewhere,
}: {
  key: string;
  saved: string;
  /** While this holds, `saved` may be an answer the pod has not confirmed yet. */
  saving: boolean;
  /** The text as it will be stored. */
  tidy?: (text: string) => string;
  /** Resolves true once the pod has the text. A failure's message offers `retry`. */
  save: (text: string, retry: () => void) => Promise<boolean>;
  /** Said when the typed text and the pod's text have both changed. */
  changedElsewhere: string;
}) {
  const [value, setValue] = useState(saved);
  const dirty = useRef(false);
  /** Counts edits, so that Retry cannot put older words back over newer ones. */
  const edits = useRef(0);
  /** Whether the last write is in storage. If it has since gone, signing out removed it. */
  const stored = useRef(false);
  const store = (typed: Record<string, string>, offers = readOffers(key)) => {
    if (stored.current && !Object.keys(readDraft(key)).length) return;
    writeFieldDraft(key, typed, offers);
    stored.current = Object.keys(readDraft(key)).length > 0;
  };
  const withdraw = (text: string) => {
    const offers = readOffers(key);
    if (!offers.includes(text)) return;
    const { offers: _offers, ...typed } = readDraft(key);
    store(
      typed,
      offers.filter((offer) => offer !== text),
    );
  };
  const show = (text: string) =>
    toast.info(changedElsewhere, {
      id: `${key} ${text}`,
      duration: Number.POSITIVE_INFINITY,
      closeButton: true,
      action: { label: "Use my text", onClick: () => latest.current.submit(text) },
      // Closing the message, or switching account, leaves the text to be offered another time.
      cancel: { label: "Discard", onClick: () => latest.current.withdraw(text) },
    });
  /** Saving `text` would undo someone else's: show theirs, and let the person choose. */
  const offer = (text: string) => {
    dirty.current = false;
    setValue(saved);
    store({}, [...readOffers(key).filter((other) => other !== text), text]);
    show(text);
  };
  const settle = (text: string) => {
    // Newer words typed meanwhile now replace the text that was just saved.
    const { text: typed } = readDraft(key);
    if (typed !== undefined) store(typed === text ? {} : { text: typed, base: text });
    if (!readOffers(key).includes(text)) return;
    withdraw(text);
    toast.dismiss(`${key} ${text}`);
  };
  const submit = (typed: string) => {
    const text = tidy(typed);
    dirty.current = false;
    setValue(text);
    withdraw(typed);
    if (text === saved && !saving) return store({});
    // Until an earlier save is confirmed, `saved` may be that save's own text.
    const { base = saved } = saving ? readDraft(key) : {};
    store({ text, base });
    const edit = edits.current;
    const attempt = async () => {
      const sent = await save(text, () => {
        if (edits.current !== edit) return latest.current.commit();
        dirty.current = false;
        void attempt();
      });
      if (sent) latest.current.settle(text);
    };
    void attempt();
  };
  const commit = () => (dirty.current ? submit(value) : setValue(saved));
  const latest = useRef({ commit, submit, offer, show, settle, withdraw });
  latest.current = { commit, submit, offer, show, settle, withdraw };
  const opened = useRef(false);
  useEffect(() => {
    const opening = !opened.current;
    opened.current = true;
    if (opening) for (const text of readOffers(key)) latest.current.show(text);
    if (dirty.current) return;
    const { text, base = saved } = readDraft(key);
    if (text === undefined || text === saved) {
      setValue(saved);
      // Already in the pod: a save sent as the page closed did arrive.
      if (text !== undefined && !saving) latest.current.settle(text);
    } else if (base === saved) {
      // Left over from a reload, or put back after a failed save.
      if (opening) latest.current.submit(text);
      else {
        dirty.current = true;
        setValue(text);
      }
    } else if (saving) setValue(saved);
    else latest.current.offer(text);
  }, [key, saved, saving]);
  useEffect(() => {
    const flush = () => {
      if (dirty.current) latest.current.commit();
    };
    addEventListener("pagehide", flush);
    const release = warnBeforeLeaving(() => dirty.current);
    return () => {
      removeEventListener("pagehide", flush);
      release();
      flush();
    };
  }, []);
  return {
    value,
    commit,
    change: (text: string) => {
      const { base = saved } = readDraft(key);
      edits.current++;
      dirty.current = true;
      setValue(text);
      store({ text, base });
    },
  };
}
