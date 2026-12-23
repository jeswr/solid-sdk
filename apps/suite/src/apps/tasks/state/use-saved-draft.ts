// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast } from "@jeswr/suite-ui";
import { useEffect, useRef, useState } from "react";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { readDraft, settleDraft, writeDraft } from "./session-draft";

/**
 * A text field that saves when it is left. What was typed stays in this tab's session storage
 * until the pod has confirmed it, so neither a reload nor a failed save loses it. The draft also
 * holds the text it replaces: one that would undo a change made elsewhere is offered, not saved.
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
  /** Said when a leftover draft and the pod's text have both changed. */
  changedElsewhere: string;
}) {
  const [value, setValue] = useState(saved);
  const dirty = useRef(false);
  /** Counts edits, so that Retry cannot put older words back over newer ones. */
  const edits = useRef(0);
  const submit = (typed: string) => {
    const text = tidy(typed);
    dirty.current = false;
    setValue(text);
    if (text === saved && !saving) return writeDraft(key, {});
    writeDraft(key, { text, base: saved });
    const edit = edits.current;
    const attempt = async () => {
      const sent = await save(text, () => {
        if (edits.current !== edit) return latest.current.commit();
        dirty.current = false;
        void attempt();
      });
      if (sent) settleDraft(key, text);
    };
    void attempt();
  };
  const commit = () => (dirty.current ? submit(value) : setValue(saved));
  const latest = useRef({ commit, submit, changedElsewhere });
  latest.current = { commit, submit, changedElsewhere };
  const opened = useRef(false);
  useEffect(() => {
    const opening = !opened.current;
    opened.current = true;
    if (dirty.current) return;
    const { text, base = saved } = readDraft(key);
    if (text === undefined || text === saved || base !== saved) setValue(saved);
    if (text === undefined) return;
    if (text === saved) {
      // Already in the pod: a save sent as the page closed did arrive.
      if (!saving) writeDraft(key, {});
    } else if (base === saved) {
      // Left over from a reload, or put back after a failed save.
      if (opening) latest.current.submit(text);
      else {
        dirty.current = true;
        setValue(text);
      }
    } else if (opening)
      toast.info(latest.current.changedElsewhere, {
        id: key,
        duration: Number.POSITIVE_INFINITY,
        closeButton: true,
        action: { label: "Use my text", onClick: () => latest.current.submit(text) },
        onDismiss: () => settleDraft(key, text),
      });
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
      writeDraft(key, { text, base });
    },
  };
}
