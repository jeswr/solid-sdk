// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { calendarDay, type DailyPoint, dailySeries } from "@jeswr/suite-insights";
import { validGoal } from "@/apps/health/lib/data/goals";
import { MAX_CACHE_CHARS } from "@/lib/offline/read-cache";
import type { PodSession } from "@/lib/session/pod-session";
import { APPS } from "../lib/apps";
import { startOfHistory } from "../lib/history";
import { measure } from "../lib/measures";
import type { Measure, Source } from "../lib/sources";
import { insightsCacheKey } from "./offline-cache-key";
import { type LastRead, type ReadStart, takesPrecedence } from "./store";
import { readOff } from "./switched-off";

type SavedMeasure = Pick<Measure, "id" | "weightUnit" | "goal"> & {
  hidden?: true;
  values: [string, DailyPoint["value"]][];
};
type SavedSource = Pick<Source, "id" | "status" | "droppedPoints"> & { series: SavedMeasure[] };
interface SavedStart {
  key: string;
  now: number;
  startedAt?: number;
}
interface SavedRead extends SavedStart {
  timeZone: string;
  year?: true;
  sources: SavedSource[];
}

/** A partial refusal may still leave other apps' daily values available. */
export function refusedRead({ sources }: LastRead) {
  return sources.some((s) => s.denied) && !sources.some((s) => s.status === "found");
}

const hasSources = (saved: SavedRead | SavedStart): saved is SavedRead => "sources" in saved;

function restore(source: SavedSource, start: string, end: string): Source {
  const { id, status, droppedPoints } = source;
  const app = APPS[id];
  if (
    typeof id !== "string" ||
    !app ||
    !Object.hasOwn(APPS, id) ||
    !["found", "empty", "off", "unread"].includes(status)
  )
    throw new TypeError("Unknown source");
  const days = new Set<string>();
  const seen = new Set<string>();
  if (source.series.length > 64) throw new TypeError("Too many measures");
  const series = source.series.map((item): Measure => {
    if (!item.id.startsWith(`${id}.`) || seen.has(item.id)) throw new TypeError("Wrong source");
    seen.add(item.id);
    if (item.hidden === true) {
      if (item.values.length) throw new TypeError("Unexpected hidden values");
      return { ...measure(item.id), points: [], suppressed: "hidden" };
    }
    const { weightUnit, goal } = item;
    let previous = "";
    const points = item.values.map(([at, value]) => {
      if (
        typeof at !== "string" ||
        at <= previous ||
        at < start ||
        at > end ||
        calendarDay(at, "UTC") !== at ||
        !Number.isFinite(value)
      )
        throw new TypeError("Invalid daily value");
      previous = at;
      days.add(at);
      // Number.isFinite above also rejects a missing (null) daily value.
      return { at, value: value as number };
    });
    return {
      ...measure(item.id),
      points,
      ...(typeof goal === "number" &&
        ((item.id === "health.steps" && validGoal("steps", goal)) ||
          (item.id === "health.sleep" && validGoal("sleep", goal * 60))) && { goal }),
      ...(item.id === "health.weight" &&
        (weightUnit === "kg" || weightUnit === "lb" || weightUnit === "st") && { weightUnit }),
    };
  });
  const hasValues = days.size > 0 || series.some((s) => s.suppressed);
  if ((status === "found") !== hasValues) throw new TypeError("Incomplete source");
  return {
    id,
    status,
    label: app.label,
    series,
    days: days.size,
    ...(droppedPoints &&
      Number.isSafeInteger(droppedPoints) &&
      droppedPoints > 0 && { droppedPoints }),
  };
}

/**
 * Daily values only. Journal text, event details, individual timestamps, replies from the pod and
 * error messages never enter this copy. Restoring it requires the original account and time zone.
 */
export class InsightsCopy {
  private readonly key: string;
  private readonly webId: string;
  private generation = 0;
  constructor(
    session: Pick<PodSession, "webId" | "storageUrl">,
    private readonly timeZone: string,
  ) {
    this.key = insightsCacheKey(session);
    this.webId = session.webId;
  }
  cancel() {
    ++this.generation;
  }
  clear() {
    this.cancel();
    try {
      localStorage.removeItem(this.key);
    } catch {
      // The browser may deny access to device storage altogether.
    }
  }
  private stored(): SavedRead | SavedStart | undefined {
    try {
      const text = localStorage.getItem(this.key);
      if (!text || text.length > MAX_CACHE_CHARS) return;
      const saved = JSON.parse(text);
      if (
        saved.key === this.key &&
        Number.isFinite(saved.now) &&
        (saved.startedAt === undefined || Number.isFinite(saved.startedAt))
      )
        return saved;
    } catch {
      // A damaged entry can be replaced by a fresh read.
    }
    return undefined;
  }
  read(): LastRead | undefined {
    const latest = this.latest();
    return latest && "sources" in latest ? latest : undefined;
  }
  /** Going offline also needs the time of a refusal so it can discard older in-memory data. */
  latest(): LastRead | ReadStart | undefined {
    try {
      const saved = this.stored();
      if (!saved) return;
      const now = new Date(saved.now);
      const { startedAt } = saved;
      const version = { now, ...(startedAt !== undefined && { startedAt }) };
      if (!hasSources(saved)) return version;
      if (saved.timeZone !== this.timeZone) return;
      const end = calendarDay(now, this.timeZone);
      const year = saved.year === true;
      const start = startOfHistory(end, year);
      const seen = new Set<string>();
      const sources = saved.sources.map((s: SavedSource) => {
        if (seen.has(s.id)) throw new TypeError("Repeated source");
        seen.add(s.id);
        return restore(s, start, end);
      });
      return { ...version, sources, ...(year && { year: true }) };
    } catch {
      return undefined;
    }
  }
  /** Serialize only the comparison and write, never a pod read. Clearing or signing out
   * invalidates a write that is still waiting for another tab to release the lock. */
  async update(read: LastRead) {
    const generation = this.generation;
    const write = () => generation === this.generation && this.save(read);
    try {
      const locks = globalThis.navigator?.locks;
      return locks ? await locks.request(this.key, write) : write();
    } catch {
      return false;
    }
  }
  private daily(read: LastRead): SavedRead | SavedStart {
    const { sources, now, startedAt, year } = read;
    const version = {
      key: this.key,
      now: now.getTime(),
      ...(startedAt !== undefined && { startedAt }),
    };
    if (refusedRead(read)) return version;
    return {
      ...version,
      timeZone: this.timeZone,
      ...(year && { year }),
      sources: sources.map(({ id, status, series, droppedPoints }) => ({
        id,
        status: status === "error" ? "unread" : status,
        ...(droppedPoints !== undefined && { droppedPoints }),
        series:
          status !== "found"
            ? []
            : series.map(({ id, weightUnit, points, aggregation, goal, suppressed }) =>
                suppressed
                  ? { id, hidden: true, values: [] }
                  : {
                      id,
                      ...(goal !== undefined && { goal }),
                      ...(weightUnit && { weightUnit }),
                      values: dailySeries(points, this.timeZone, aggregation).map(
                        ({ day, value }) => [day, value],
                      ),
                    },
              ),
      })),
    };
  }
  save(read: LastRead): boolean {
    const current = this.stored();
    const stale = current && takesPrecedence(current, read.now, read.startedAt);
    try {
      // A hide choice can come from an older tab or while this write waits for its lock.
      // Apply it to the winning copy without ever taking numbers from the older read.
      const saved: SavedRead | SavedStart = stale ? current : this.daily(read);
      const off = readOff(this.webId);
      let changed = !stale;
      if (off.length && hasSources(saved))
        saved.sources = saved.sources.map((source) => {
          if (off.includes(source.id) && source.status !== "off") {
            changed = true;
            return { id: source.id, status: "off", series: [] };
          }
          source.series = source.series.map((item) => {
            if (item.hidden || !off.includes(item.id)) return item;
            changed = true;
            return { id: item.id, hidden: true, values: [] };
          });
          return source;
        });
      if (!changed) return false;
      const text = JSON.stringify(saved);
      if (text.length > MAX_CACHE_CHARS) throw new RangeError("Saved copy is too large");
      localStorage.setItem(this.key, text);
      return !stale;
    } catch {
      this.clear();
      return false;
    }
  }
}
