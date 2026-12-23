// AUTHORED-BY Claude Opus 5.6
import type { DemoPodSession } from "@/lib/session/types";
import type { StoryDates } from "./facts";

/** What each part of the story writes with: the pod being built and a clock it can set. */
export interface StoryContext {
  readonly now: number;
  readonly dates: StoryDates;
  readonly session: DemoPodSession;
  /** The time that the pod, and the apps' stores, record for what is written next. */
  readonly clock: () => Date;
  /** Set the clock, so that "modified" dates across the pod look lived in. */
  readonly setClock: (time: number) => void;
  /** Resource addresses of the sample places, by the start of their name. */
  readonly place: (name: string) => string;
}
const HOUR = 3_600_000;
export const hours = (count: number) => count * HOUR;
export const daysAgo = (now: number, days: number, time = 0) => now - (days * 24 + time) * HOUR;
