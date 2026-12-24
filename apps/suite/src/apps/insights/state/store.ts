// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import type { PodSession } from "@/lib/session/pod-session";
import { ensureSample } from "../demo/sample";
import { loadSources, type Source } from "../lib/sources";
import { readOff, writeOff } from "./switched-off";
export interface InsightsSnapshot {
  status: "loading" | "ready" | "error";
  sources: Source[];
  refreshing: boolean;
  /** When what is shown was read. */
  now: Date;
  /** The last refresh failed, so what was read before is still shown. */
  stale?: true;
}
export interface StoreDependencies {
  seed: typeof ensureSample;
  load: typeof loadSources;
  now: () => Date;
}
/** What was read last, kept while someone moves between apps. */
export interface LastRead {
  sources: Source[];
  now: Date;
}
/** Session-owned state; late reads and unmounted sessions can never publish results. */
export function createInsightsStore(
  session: PodSession,
  timeZone: string,
  dependencies: StoreDependencies = {
    seed: ensureSample,
    load: loadSources,
    now: () => new Date(),
  },
  /** Shown at once, until it has been read again. */
  last?: LastRead,
  onRead?: (read: LastRead) => void,
) {
  let generation = 0;
  let off = readOff(session.webId);
  /** Whether what is stored is what was chosen, and so also what another tab chose. */
  let kept = true;
  const reread = () => {
    if (kept) off = readOff(session.webId);
  };
  /** As read. What is shown leaves out the sources turned off since. */
  let loaded: Source[] = last?.sources ?? [];
  const listeners = new Set<() => void>();
  const publish = (next: InsightsSnapshot) => {
    snapshot = next;
    for (const listener of listeners) listener();
  };
  const shown = () =>
    loaded.map((source): Source => {
      if (off.includes(source.id))
        return { id: source.id, label: source.label, status: "off", days: 0, series: [] };
      return source.status === "off" ? { ...source, status: "unread" } : source;
    });
  let snapshot: InsightsSnapshot = {
    status: last ? "ready" : "loading",
    sources: shown(),
    refreshing: false,
    now: last?.now ?? dependencies.now(),
  };
  /** One failed refresh doesn't take away what is already on the screen. */
  const failed = (sources: Source[]) => {
    if (loaded.some((source) => source.status === "found"))
      return publish({ ...snapshot, refreshing: false, stale: true });
    loaded = sources;
    publish({ ...snapshot, status: "error", sources: shown(), refreshing: false });
  };
  const refresh = async () => {
    const captured = ++generation;
    publish({ ...snapshot, refreshing: true });
    try {
      const now = dependencies.now();
      await dependencies.seed(session, now);
      reread();
      const left = off;
      const sources = await dependencies.load({
        session,
        now,
        timeZone,
        ...(left.length > 0 && { off: left }),
      });
      if (captured !== generation) return;
      const wanted = sources.filter((source) => source.status !== "off");
      if (wanted.length > 0 && wanted.every((source) => source.status === "error"))
        return failed(sources);
      loaded = sources;
      onRead?.({ sources, now });
      publish({ status: "ready", sources: shown(), now, refreshing: false });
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
    publish({ ...snapshot, sources: shown() });
    const wanted = before.filter((id) => !off.includes(id));
    if (loaded.some((source) => source.status === "off" && wanted.includes(source.id)))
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
    refresh,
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
