// AUTHORED-BY Claude Opus 5.6
/** What the demo agent shares with Ask: the same reading of the pod and the same answers. */
import { answerQuestion, type PodItem } from "@jeswr/pod-ask";
import { ALICE } from "../../../lib/demo-pod/story/facts";
import type { PodSession } from "../../../lib/session/pod-session";
import { readPodItems } from "../../ask/lib/pod-items";
import type { DemoSources } from "./demo-runtime";

/** Repeating events are laid out around the time of reading, so a reading does grow old. */
export const DEMO_READING_MS = 10 * 60_000;
interface Reading {
  readonly at: number;
  readonly items: Promise<readonly PodItem[]>;
}
const readings = new WeakMap<PodSession, Reading>();

export type { PodAnswer, PodItem } from "@jeswr/pod-ask";

/** The owner's pod, read once and kept until something in it changes. */
function items(session: PodSession): Promise<readonly PodItem[]> {
  const held = readings.get(session);
  if (held && Date.now() - held.at < DEMO_READING_MS) return held.items;
  const reading: Reading = {
    at: Date.now(),
    items: readPodItems(session, { signal: new AbortController().signal }).then((pod) => pod.items),
  };
  readings.set(session, reading);
  const forget = () => {
    unsubscribe();
    if (readings.get(session) === reading) readings.delete(session);
  };
  // The agent's own records are not part of the reading, and change with every message.
  const unsubscribe = session.subscribe((url) => {
    if (!url.startsWith(`${session.storageUrl}agent/`)) forget();
  });
  reading.items.catch(forget);
  return reading.items;
}
export const demoSources: DemoSources = {
  items,
  answer: (question, found) =>
    answerQuestion(question, found, { now: new Date(), owner: ALICE.name }),
};
