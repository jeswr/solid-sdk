// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { calendarDay } from "@jeswr/suite-insights";
import type { PodSession } from "@/lib/session/pod-session";
import { ensureSample } from "../demo/sample";
import { recentSources } from "../lib/history";
import { loadSources, type Measure, type Source } from "../lib/sources";
import { readOff, writeOff } from "./switched-off";
export interface InsightsSnapshot {
  status: "loading" | "ready" | "error";
  sources: Source[];
  /** A longer read for Trends, never part of the findings sample. */
  year?: Source[];
  refreshing: boolean;
  /** When what is shown was read. */
  now: Date;
  /** The last refresh failed, so what was read before is still shown. */
  stale?: true;
  /** This browser could not keep the current source choices. */
  temporaryChoices?: boolean;
}
export interface StoreDependencies {
  seed: typeof ensureSample;
  load: typeof loadSources;
  now: () => Date;
  startTime?: () => number;
}
/** A refusal keeps its place in refresh order without retaining any source data. */
export interface ReadStart {
  now: Date;
  /** A higher resolution start time, comparable between tabs even in the same millisecond. */
  startedAt?: number;
}
/** What was read last, kept while someone moves between apps. */
export interface LastRead extends ReadStart {
  sources: Source[];
  year?: true;
}
/** A refusal wins ties. Older copies have only the date captured at refresh start. */
export function takesPrecedence(
  previous: { now: number | Date; startedAt?: number },
  now: Date,
  startedAt?: number,
) {
  const order =
    previous.startedAt !== undefined && startedAt !== undefined
      ? previous.startedAt - startedAt
      : previous.now.valueOf() - now.getTime();
  return order > 0 || (order === 0 && !("sources" in previous));
}
/** Session-owned state; late reads and unmounted sessions can never publish results. */
export function createInsightsStore(
  session: PodSession,
  timeZone: string,
  dependencies: StoreDependencies = {
    seed: ensureSample,
    load: loadSources,
    now: () => new Date(),
    startTime: () => performance.timeOrigin + performance.now(),
  },
  /** Shown at once, until it has been read again. */
  last?: LastRead,
  onRead?: (read: LastRead) => void,
) {
  let generation = 0;
  let online = true;
  let yearRequested = false;
  let off = readOff(session.webId);
  /** Whether what is stored is what was chosen, and so also what another tab chose. */
  let kept = true;
  const reread = () => {
    if (kept) off = readOff(session.webId);
  };
  /** As read. What is shown leaves out the sources turned off since. */
  let loaded: Source[] = last?.sources ?? [];
  let startedAt = last?.startedAt;
  const listeners = new Set<() => void>();
  const publish = (next: InsightsSnapshot) => {
    snapshot = next;
    if (!kept) snapshot.temporaryChoices = true;
    else delete snapshot.temporaryChoices;
    for (const listener of listeners) listener();
  };
  const shown = () =>
    loaded.map((source): Source => {
      if (off.includes(source.id))
        return { id: source.id, label: source.label, status: "off", days: 0, series: [] };
      if (source.status === "off") return { ...source, status: "unread" };
      if (
        source.status !== "found" ||
        !source.series.some((s) => s.suppressed || off.includes(s.id))
      )
        return source;
      const days = new Set<string>();
      const series = source.series.map((s): Measure => {
        const hidden = off.includes(s.id);
        if (hidden || s.suppressed) {
          const { id, label, unit, aggregation } = s;
          return {
            id,
            label,
            unit,
            aggregation,
            points: [],
            suppressed: hidden ? "hidden" : "unread",
          };
        }
        for (const point of s.points) days.add(calendarDay(point.at, timeZone));
        return s;
      });
      return { ...source, series, days: days.size };
    });
  const visible = (now: Date, extended: boolean) => {
    const sources = shown();
    return extended
      ? { year: sources, sources: recentSources(sources, now, timeZone) }
      : { sources };
  };
  const remember = ({ sources, now, year }: InsightsSnapshot) =>
    onRead?.({
      sources: year ?? sources,
      now,
      ...(year && { year: true }),
      ...(startedAt !== undefined && { startedAt }),
    });
  const initial = last?.now ?? dependencies.now();
  let snapshot: InsightsSnapshot = {
    status: last ? "ready" : "loading",
    ...visible(initial, !!last?.year),
    refreshing: false,
    now: initial,
  };
  /** One failed refresh doesn't take away what is already on the screen. */
  const failed = (sources: Source[]) => {
    if (loaded.some((source) => source.status === "found"))
      return publish({ ...snapshot, refreshing: false, stale: true });
    loaded = sources;
    publish({ now: snapshot.now, status: "error", sources: shown(), refreshing: false });
  };
  const refresh = async () => {
    if (!online) return;
    const captured = ++generation;
    publish({ ...snapshot, refreshing: true });
    try {
      const now = dependencies.now();
      const start = dependencies.startTime?.();
      await dependencies.seed(session, now);
      if (captured !== generation) return;
      reread();
      const left = off;
      const extended = yearRequested;
      const sources = await dependencies.load({
        session,
        now,
        timeZone,
        ...(extended && { year: true }),
        ...(left.length > 0 && { off: left }),
      });
      if (captured !== generation) return;
      reread();
      const wanted = sources.filter((source) => source.status !== "off");
      const failedAll = wanted.length > 0 && wanted.every((source) => source.status === "error");
      if (failedAll && !wanted.some((source) => source.denied)) return failed(sources);
      loaded = sources;
      startedAt = start;
      const next: InsightsSnapshot = {
        status: failedAll ? "error" : "ready",
        ...visible(now, extended),
        now,
        refreshing: false,
      };
      remember(next);
      publish(next);
      // Turned on while the rest was being read without it.
      if (left.some((id) => !off.includes(id))) await refresh();
    } catch {
      if (captured === generation) failed([]);
    }
  };
  /** Shows a changed choice at once, and reads a source that is wanted and was never read. */
  const choose = async (change: () => void) => {
    const before = off;
    change();
    publish({ ...snapshot, ...visible(snapshot.now, !!snapshot.year) });
    // A copy may lose a source immediately, but only a fresh read can add it back.
    if (snapshot.status === "ready" && off.some((id) => !before.includes(id))) remember(snapshot);
    const wanted = before.filter((id) => !off.includes(id));
    if (
      loaded.some(
        (source) =>
          (source.status === "off" && wanted.includes(source.id)) ||
          source.series.some((s) => s.suppressed && wanted.includes(s.id)),
      )
    )
      await refresh();
  };
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    cancel() {
      generation++;
      if (snapshot.refreshing) publish({ ...snapshot, refreshing: false });
    },
    connection(connected: boolean, copy?: LastRead | ReadStart) {
      online = connected;
      if (online) return;
      generation++;
      // A refusal can still be waiting for the write lock when the connection drops.
      // An older device copy must not bring those values back to the screen.
      if (
        (snapshot.status === "ready" || snapshot.sources.some((s) => s.denied)) &&
        (!copy || !takesPrecedence(copy, snapshot.now, startedAt))
      ) {
        if (snapshot.refreshing) publish({ ...snapshot, refreshing: false });
        return;
      }
      const saved = copy && "sources" in copy ? copy : undefined;
      loaded = saved?.sources ?? [];
      startedAt = copy?.startedAt;
      publish({
        status: saved ? "ready" : "error",
        ...visible(copy?.now ?? snapshot.now, !!saved?.year),
        now: copy?.now ?? snapshot.now,
        refreshing: false,
      });
    },
    refresh,
    /** Shorter periods can reuse the year already read. Only ask for more while it is wanted. */
    async setYear(wanted: boolean) {
      // An in-flight refresh for Overview would replace even a cached year with 150 days.
      const readingShorter = snapshot.refreshing && !yearRequested;
      yearRequested = wanted;
      if (wanted && (!snapshot.year || readingShorter)) await refresh();
    },
    /** Turns a source on or off here. One that was off when the rest was read is read now. */
    setOn: (id: string, on: boolean) =>
      choose(() => {
        reread();
        off = on ? off.filter((other) => other !== id) : [...new Set([...off, id])];
        kept = writeOff(session.webId, off);
      }),
    /** Takes up what another tab chose. */
    follow: () => choose(reread),
  };
}
