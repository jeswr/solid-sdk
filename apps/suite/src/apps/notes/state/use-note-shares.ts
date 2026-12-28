// AUTHORED-BY Claude Opus 5.6
"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { discoverNoteShares } from "../lib/sharing";

/** One redraw for many answers: with hundreds of notes, one each would stall typing. */
const PUBLISH_DELAY = 250;

interface Work {
  asked: Set<string>;
  done: Set<string>;
  waiting: string[];
  shared: Record<string, boolean>;
  people: Record<string, string[]>;
  running: boolean;
  abort: AbortController;
  timer?: ReturnType<typeof setTimeout>;
}

const start = (): Work => ({
  asked: new Set(),
  done: new Set(),
  waiting: [],
  shared: {},
  people: {},
  running: false,
  abort: new AbortController(),
});

/**
 * Who each note is shared with, asked for only where it shows. Asking costs a request or two for
 * each note, so a card asks when it comes near the window, and every note is asked about only
 * while something needs them all (a sharing filter). Answers are kept until sharing changes.
 */
export function useNoteShares(session: PodSession, urls: readonly string[]) {
  const [answers, setAnswers] = useState<{
    session: PodSession;
    shared: Record<string, boolean>;
    people: Record<string, string[]>;
    /** Every note that was asked about, also those that could not be told. */
    asked: ReadonlySet<string>;
  }>({ session, shared: {}, people: {}, asked: new Set() });
  const [all, setAll] = useState(false);
  const work = useRef<Work>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another account starts from nothing
  useEffect(() => {
    work.current ??= start();
    return () => {
      work.current?.abort.abort();
      clearTimeout(work.current?.timer);
      work.current = undefined;
    };
  }, [session]);
  const ask = useCallback(
    (wanted: readonly string[]) => {
      work.current ??= start();
      const current = work.current;
      for (const url of wanted)
        if (!current.asked.has(url)) {
          current.asked.add(url);
          current.waiting.push(url);
        }
      const publish = () => {
        clearTimeout(current.timer);
        delete current.timer;
        if (current.abort.signal.aborted) return;
        setAnswers({
          session,
          shared: { ...current.shared },
          people: { ...current.people },
          asked: new Set(current.done),
        });
      };
      if (current.running || !current.waiting.length) return;
      current.running = true;
      void (async () => {
        // What came near last is looked at next: that is what the person is reading.
        while (current.waiting.length && !current.abort.signal.aborted) {
          const batch = current.waiting.splice(-4);
          await discoverNoteShares(batch, session, current.abort.signal, (url, shared, people) => {
            current.shared[url] = shared;
            current.people[url] = people;
          });
          for (const url of batch) current.done.add(url);
          current.timer ??= setTimeout(publish, PUBLISH_DELAY);
        }
        current.running = false;
        publish();
      })();
    },
    [session],
  );
  const key = all ? urls.join("\n") : "";
  useEffect(() => {
    if (key) ask(key.split("\n"));
  }, [key, ask]);
  /** Sharing of one note changed here: ask again, showing the old answer until then. */
  const refresh = useCallback(
    (url: string) => {
      work.current?.asked.delete(url);
      work.current?.done.delete(url);
      ask([url]);
    },
    [ask],
  );
  const own = answers.session === session;
  return {
    sharedNotes: own ? answers.shared : {},
    collaborators: own ? answers.people : {},
    /** While every note is wanted, a sharing filter waits instead of reporting none. */
    sharingPending: all && !(own && urls.every((url) => answers.asked.has(url))),
    /** A card near the window wants to know about its note. */
    wantSharing: ask,
    /** Something needs to know about every note. */
    wantAllSharing: setAll,
    refreshSharing: refresh,
  };
}
