// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { calendarDay, type Series } from "@jeswr/suite-insights";
import { oneSourceADay } from "@/apps/health/lib/data/metrics";
import type { Units } from "@/apps/health/lib/display-units";
import { boundedRead } from "@/lib/session/bounded-read";
import type { PodSession } from "@/lib/session/pod-session";
import { readCalendarEvents } from "../../sources/adapters/calendar";
import {
  readHealthGoals,
  readHealthMeasurements,
  readWeightUnit,
} from "../../sources/adapters/health";
import { readMoods } from "../../sources/adapters/journal";
import { readMoneyTransactions } from "../../sources/adapters/money";
import { readMusicHistory } from "../../sources/adapters/music";
import { readCompletedTasks } from "../../sources/adapters/tasks";
import { startOfHistory } from "../history";
import { measure } from "../measures";

export interface Measure extends Series {
  /** No readings travel with a hidden measure, or one waiting for a fresh read. */
  suppressed?: "hidden" | "unread";
  /** The current daily target in the same units as the points (steps or minutes). */
  goal?: number;
  /** The original readings, comparisons and thresholds stay in kilograms. */
  weightUnit?: Units["weight"];
}
export interface Source {
  id: string;
  label: string;
  /** `off` is a person's choice; `unread` was off when the rest was read, and is wanted again. */
  status: "found" | "empty" | "error" | "off" | "unread";
  days: number;
  series: Measure[];
  message?: string;
  /** Never substitute an older copy when the pod refused this read. */
  denied?: true;
  droppedPoints?: number;
}
export interface SourceContext {
  session: PodSession;
  now: Date;
  timeZone: string;
  signal?: AbortSignal;
  /** Only when the longer Trends view was requested. */
  year?: true;
  /** Sources the person has turned off: nothing of theirs is requested. */
  off?: readonly string[];
}
export interface SourceAdapter {
  id: string;
  label: string;
  read(context: SourceContext): Promise<Measure[]>;
}
function bounds(now: Date, year: boolean | undefined, paddingDays = 0) {
  const end = new Date(now);
  const start = new Date(now);
  start.setUTCDate(start.getUTCDate() - (year ? 366 : 150) - paddingDays);
  end.setUTCDate(end.getUTCDate() + paddingDays);
  return { start, end };
}
export const healthSource: SourceAdapter = {
  id: "health",
  label: "Health",
  async read({ session, now, timeZone, signal, year }) {
    const rows = await readHealthMeasurements(session, bounds(now, year), signal);
    const [weightUnit, goals] = await Promise.all([
      rows.some((row) => row.kind === "weight") ? readWeightUnit(session, signal) : undefined,
      rows.some((row) => row.kind === "steps" || row.kind === "sleep")
        ? readHealthGoals(session, signal)
        : undefined,
    ]);
    // As in Health: a night belongs to the morning it ends, and a day's total has one source.
    const counted = (kind: "steps" | "sleep") =>
      oneSourceADay(
        rows.filter((p) => p.kind === kind),
        kind,
        timeZone,
      ).counted;
    const days = new Map([...counted("steps"), ...counted("sleep")]);
    return (["steps", "sleep", "heartRate", "weight"] as const).map((kind) => ({
      ...measure(`health.${kind}`),
      ...(kind === "steps" && goals?.steps && { goal: goals.steps }),
      ...(kind === "sleep" && goals?.sleep && { goal: goals.sleep / 60 }),
      ...(kind === "weight" && weightUnit && { weightUnit }),
      points: rows
        .filter((p) => p.kind === kind && ((kind !== "steps" && kind !== "sleep") || days.has(p)))
        .map((p) => ({
          at: days.get(p) ?? p.at,
          value: kind === "sleep" ? p.value / 60 : p.value,
        })),
    }));
  },
};
export const moneySource: SourceAdapter = {
  id: "money",
  label: "Money",
  async read({ session, now, year }) {
    // Civil postings are compared as midnight UTC by Money. Include both local
    // boundary days here; loadSources trims the padded result to local days.
    const all = await readMoneyTransactions(session, bounds(now, year, 1));
    const rows = all.filter((r) => !r.debitAccount && !r.creditAccount);
    const currencies = [...new Set(rows.map((r) => r.currency))].sort();
    return currencies.map((currency) => {
      // Keep currencies separate. Income and transfer legs are never counted as spending.
      const points = rows
        .filter((r) => r.currency === currency && Number(r.amount) < 0)
        .map((r) => ({ at: r.postingTime, value: -Number(r.amount) }));
      // Yet they show how far the records go: up to there, a day without spending had none.
      const last = all
        .filter((r) => r.currency === currency)
        .reduce((latest, r) => (r.postingTime > latest ? r.postingTime : latest), "");
      if (points.length && points.every((p) => p.at < last)) points.push({ at: last, value: 0 });
      return {
        ...measure(`money.spending.${currency}`),
        points,
      };
    });
  },
};
export const musicSource: SourceAdapter = {
  id: "music",
  label: "Music",
  async read({ session, now, year }) {
    const rows = await readMusicHistory(session, bounds(now, year));
    return [
      {
        ...measure("music.listens"),
        points: rows.map((r) => ({ at: r.startTime, value: 1 })),
      },
    ];
  },
};
export const tasksSource: SourceAdapter = {
  id: "tasks",
  label: "Tasks",
  async read({ session }) {
    const points = await readCompletedTasks(session);
    return [
      {
        ...measure("tasks.completed"),
        points,
      },
    ];
  },
};
export const calendarSource: SourceAdapter = {
  id: "calendar",
  label: "Calendar",
  async read({ session, now, timeZone, year }) {
    const events = await readCalendarEvents(session, bounds(now, year, 1), timeZone);
    return [
      {
        ...measure("calendar.events"),
        points: events.map((e) => ({ at: e.data.start, value: 1 })),
      },
    ];
  },
};
export const journalSource: SourceAdapter = {
  id: "journal",
  label: "Journal",
  async read({ session }) {
    return [
      {
        ...measure("journal.mood"),
        points: await readMoods(session),
      },
    ];
  },
};
export const adapters = [
  healthSource,
  moneySource,
  journalSource,
  musicSource,
  tasksSource,
  calendarSource,
];

const SOURCE_TIMEOUT_MS = 15_000;

function cancellableFetch(
  fetch: typeof globalThis.fetch,
  signal: AbortSignal,
  refused: () => void,
): typeof fetch {
  return async (input, init) => {
    const requestSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    const combined = requestSignal ? AbortSignal.any([signal, requestSignal]) : signal;
    combined.throwIfAborted();
    const response = await fetch(input, { ...init, signal: combined });
    // Readers can wrap an HTTP failure in their own domain error.
    if (response.status === 401 || response.status === 403) refused();
    if (combined.aborted) {
      void response.body?.cancel().catch(() => {});
      combined.throwIfAborted();
    }
    return response;
  };
}

async function readSource(reader: SourceAdapter, context: SourceContext, refused: () => void) {
  const controller = new AbortController();
  const signal = controller.signal;
  const session = {
    ...context.session,
    fetch: cancellableFetch(context.session.fetch, signal, refused),
  };
  if (session.mode !== "demo")
    session.publicFetch = cancellableFetch(session.publicFetch, signal, refused);
  try {
    return await boundedRead(
      () => reader.read({ ...context, session, signal }),
      SOURCE_TIMEOUT_MS,
      context.signal,
      globalThis,
    );
  } finally {
    controller.abort();
  }
}

/** Each source fails independently; denied data is never presented as an empty source. */
export async function loadSources(
  context: SourceContext,
  readers: readonly SourceAdapter[] = adapters,
): Promise<Source[]> {
  const end = calendarDay(context.now, context.timeZone);
  const start = startOfHistory(end, context.year);
  return Promise.all(
    readers.map(async (reader): Promise<Source> => {
      if (context.off?.includes(reader.id))
        return { id: reader.id, label: reader.label, status: "off", days: 0, series: [] };
      let denied = false;
      try {
        let droppedPoints = 0;
        const days = new Set<string>();
        const series = (
          await readSource(reader, context, () => {
            denied = true;
          })
        ).map((s) => ({
          ...s,
          points: s.points.filter((p) => {
            let day: string;
            try {
              day = calendarDay(p.at, context.timeZone);
            } catch {
              droppedPoints++;
              return false;
            }
            if (!Number.isFinite(p.value)) {
              droppedPoints++;
              return false;
            }
            if (day < start || day > end) return false;
            days.add(day);
            return true;
          }),
        }));
        return {
          id: reader.id,
          label: reader.label,
          status: days.size ? "found" : "empty",
          days: days.size,
          droppedPoints,
          series,
        };
      } catch {
        return {
          id: reader.id,
          label: reader.label,
          status: "error",
          days: 0,
          series: [],
          ...(denied ? { denied: true } : {}),
          message: denied
            ? "Check that this account has access, then refresh."
            : "Couldn't read this. Check your connection, then refresh.",
        };
      }
    }),
  );
}
