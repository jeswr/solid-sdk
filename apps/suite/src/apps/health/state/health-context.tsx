// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { toast } from "@jeswr/suite-ui";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { useDateRefresh } from "@/lib/use-date-format";
import { ensureSample } from "../demo/sample";
import { manualReadings, type PendingReading, writeManual } from "../lib/browser/pending";
import { deleteForGood } from "../lib/data/doses";
import { PartialImportError } from "../lib/data/import";
import {
  canonicalValue,
  type HealthStore,
  loadMetric,
  metricRange,
  summarizeMetric,
  withinDays,
} from "../lib/data/metrics";
import { Opening } from "../lib/data/opening";
import {
  type ClinicalKind,
  type ClinicalRecord,
  loadRecords,
  type RecordDraft,
  saveRecord,
  scheduleChange,
  scheduleHistory,
  timesOf,
} from "../lib/data/records";
import { createHealthDataStore } from "../lib/data/store";
import { PartialGpxImportError } from "../lib/data/workouts";
import { diaryDay } from "../lib/diary-time";
import type { Measurement, MetricKind, Precondition } from "../lib/model";
import { HealthPrivacyError } from "../lib/model/privacy";
import { unreachable, useDeviceLog } from "./device-log";
import { DiaryProvider } from "./diary-context";
import { type ReadingActions, showEdits, useReadingEdits } from "./readings";
import { useStoredUnits, useUnitRefresh } from "./units";

export type AsyncState<T> =
  | { status: "loading" }
  | { status: "error"; error: unknown }
  | { status: "ready" | "empty"; data: T; stale?: boolean };
interface HealthContextValue extends ReadingActions {
  session: PodSession;
  store: HealthStore;
  revision: number;
  boot: AsyncState<null>;
  /** The demo's sample is in place, so what is read from now on is what the pod holds. */
  readable: boolean;
  /** The summary was asked for first: its reads start as soon as `readable`. */
  summary: boolean;
  opening: Opening;
  retryBoot(): void;
  pending: Measurement[];
  clock: Date;
  acknowledge(loaded: readonly Measurement[], hasWeights: boolean): void;
  loadedWeights(): readonly Measurement[];
  recordReadGeneration(): number;
  acknowledgeRecords(kind: ClinicalKind, generation: number): void;
  recordEdits: (ClinicalRecord & { generation: number })[];
  saving: number;
  invalidate(): void;
  device: ReturnType<typeof useDeviceLog>;
  mutate<T>(write: () => Promise<T>, message?: string, inline?: InlineError): Promise<T>;
  add(
    kind: MetricKind | "blood-pressure",
    value: number,
    unit: string,
    at: Date,
    note: string,
    second?: number,
    operationId?: string,
    pulse?: number,
  ): Promise<void>;
  save(
    kind: ClinicalKind,
    draft: RecordDraft,
    existing?: ClinicalRecord,
    operation?: { id: string; at: Date },
  ): Promise<void>;
  removeRecord(record: ClinicalRecord): Promise<void>;
  /** By record, the end "Stop after today" gave it in this visit, and the end that replaced. */
  stopped: Map<string, { end: string; before: string }>;
}
/** The caller may handle only some failures with its own inline message. */
type InlineError = boolean | ((error: unknown) => boolean);
const Context = createContext<HealthContextValue | null>(null);
interface HealthProviderProps {
  session: PodSession;
  children: ReactNode;
  enabled?: boolean;
  summary?: boolean;
}
export function HealthProvider(props: HealthProviderProps) {
  // The very first render must wait for this account's check. Resetting boot in an effect
  // alone exposes a render with the previous check and that account's pending edits.
  const { webId, storageUrl, mode } = props.session;
  const key = JSON.stringify([mode, webId, storageUrl, props.enabled ?? true]);
  return <HealthSession key={key} {...props} />;
}
function HealthSession({
  session,
  children,
  enabled = true,
  summary = false,
}: HealthProviderProps) {
  const store = useMemo(
    () => createHealthDataStore(session.fetch, session.storageUrl, session.webId),
    [session],
  );
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => setClock(new Date()), 60000);
    return () => clearInterval(timer);
  }, [enabled]);
  const [revision, setRevision] = useState(0);
  const [boot, setBoot] = useState<AsyncState<null>>({ status: "loading" });
  const [readable, setReadable] = useState(false);
  const [opening] = useState(() => new Opening());
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState<Measurement[]>([]);
  const [recordEdits, setRecordEdits] = useState<(ClinicalRecord & { generation: number })[]>([]);
  const recordGeneration = useRef(0);
  const completedRecordGeneration = useRef(0);
  const recordReadGeneration = useCallback(() => completedRecordGeneration.current, []);
  const [stopped] = useState(() => new Map<string, { end: string; before: string }>());
  const [saving, setSaving] = useState(0);
  const recent = useRef<Measurement[]>([]);
  const loadedWeights = useCallback(() => recent.current, []);
  const acknowledge = useCallback((loaded: readonly Measurement[], hasWeights: boolean) => {
    if (hasWeights) recent.current = loaded.filter((item) => item.kind === "weight");
    const known = new Set(loaded.map((item) => item.iri));
    setPending((current) =>
      current.some((entry) => known.has(entry.iri))
        ? current.filter((entry) => !known.has(entry.iri))
        : current,
    );
  }, []);
  const acknowledgeRecords = useCallback((kind: ClinicalKind, generation: number) => {
    setRecordEdits((current) => {
      // A read begun after a completed write is authoritative, including when an
      // external writer changed or deleted the record before that read returned.
      const remaining = current.filter(
        (edit) => edit.kind !== kind || edit.generation > generation,
      );
      return remaining.length === current.length ? current : remaining;
    });
  }, []);
  const queue = useRef(Promise.resolve());
  const invalidate = useCallback(() => {
    opening.clear();
    setRevision((value) => value + 1);
  }, [opening]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt retries initialization; the page asked for first is the one that opens
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    setBoot({ status: "loading" });
    setReadable(false);
    void ensureSample(session)
      .then(() => {
        if (!live) return;
        setReadable(true);
        if (summary) opening.start(store);
        return store.initialize();
      })
      .then(
        () => {
          if (live) setBoot({ status: "ready", data: null });
        },
        (error: unknown) => {
          if (live) setBoot({ status: "error", error });
        },
      );
    return () => {
      live = false;
      opening.clear();
    };
  }, [session, store, attempt, enabled]);
  // Runs after the effects of the page below, which has then asked for all it needs.
  useEffect(() => {
    if (boot.status !== "loading") opening.clear();
  }, [boot, opening]);
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout>;
    const off = session.subscribe((url) => {
      // Focus reconciliation can invalidate the storage root or an ancestor
      // container rather than a specific Health resource.
      if (url.startsWith(store.base) || (url.endsWith("/") && store.base.startsWith(url))) {
        clearTimeout(timer);
        timer = setTimeout(invalidate, 100);
      }
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [session, store, invalidate, enabled]);
  useStoredUnits(store, readable, revision);
  const mutate = useCallback(
    async <T,>(
      write: () => Promise<T>,
      message?: string,
      inline: InlineError = false,
    ): Promise<T> => {
      setSaving((value) => value + 1);
      const task = queue.current.then(write);
      queue.current = task.then(
        () => {},
        () => {},
      );
      try {
        const result = await task;
        invalidate();
        if (message) toast.success(message);
        return result;
      } catch (error) {
        invalidate();
        if (typeof inline === "function" ? inline(error) : inline) throw error;
        const underlying =
          error instanceof PartialImportError || error instanceof PartialGpxImportError
            ? error.cause
            : error;
        const conflict =
          typeof underlying === "object" &&
          underlying !== null &&
          "status" in underlying &&
          underlying.status === 412;
        toast.error(
          error instanceof HealthPrivacyError
            ? error.message
            : error instanceof PartialGpxImportError
              ? error.message
              : conflict
                ? "This item changed elsewhere. We refreshed your data. Review it before saving again."
                : error instanceof PartialImportError
                  ? error.message
                  : "Couldn't confirm the change on your pod. Check your connection and try again.",
        );
        throw error;
      } finally {
        setSaving((value) => value - 1);
      }
    },
    [invalidate],
  );
  const device = useDeviceLog(session, store, enabled && boot.status === "ready", mutate);
  const { offline, keep } = device;
  const forget = useCallback((iris: ReadonlySet<string>) => {
    setPending((current) => current.filter((entry) => !iris.has(entry.iri)));
  }, []);
  const readings = useReadingEdits(store, mutate, forget);
  const add = useCallback(
    async (
      kind: MetricKind | "blood-pressure",
      value: number,
      unit: string,
      at: Date,
      note: string,
      second?: number,
      operationId?: string,
      pulse?: number,
    ) => {
      const id = operationId ?? crypto.randomUUID();
      if (kind === "blood-pressure" && second === undefined)
        throw new Error("Both blood pressure values are required");
      const values: { kind: MetricKind; value: number }[] =
        kind === "blood-pressure"
          ? [
              { kind: "systolic", value },
              { kind: "diastolic", value: second as number },
            ]
          : [{ kind, value }];
      const entry: PendingReading = {
        type: "reading",
        id,
        at: at.toISOString(),
        note,
        parts: values.map((part) => ({
          kind: part.kind,
          value: canonicalValue(part.kind, part.value, unit),
        })),
      };
      if (kind === "blood-pressure" && pulse !== undefined)
        entry.parts.push({ kind: "heartRate", value: pulse });
      if (offline) return keep(entry);
      const items = manualReadings(store, entry);
      setPending((current) => [...current, ...items]);
      try {
        await mutate(
          () => writeManual(store, session.webId, items),
          "Measurement saved",
          !!operationId,
        );
      } catch (error) {
        const failed = new Set(items.map((entry) => entry.iri));
        setPending((current) => current.filter((entry) => !failed.has(entry.iri)));
        if (unreachable(error)) return keep(entry);
        throw error;
      }
    },
    [store, mutate, session, offline, keep],
  );
  const save = useCallback(
    async (
      kind: ClinicalKind,
      input: RecordDraft,
      existing?: ClinicalRecord,
      operation?: { id: string; at: Date },
    ) => {
      const draft = { ...input, times: timesOf(input) };
      const id = existing?.id ?? operation?.id ?? crypto.randomUUID();
      const iri = existing?.iri ?? `${store.base}${kind}/${id}.ttl#it`;
      if (existing && !existing.etag)
        throw new Error("This record cannot be safely edited without a version");
      const condition: Precondition = existing
        ? { etag: existing.etag as string }
        : { create: true };
      const generation = ++recordGeneration.current;
      const at = operation?.at ?? new Date();
      const optimistic = {
        ...draft,
        scheduleChanged: existing && scheduleChange(existing, draft, at),
        past: existing && kind === "medications" ? scheduleHistory(existing, draft, at) : undefined,
        id,
        iri,
        kind,
        // A pending calendar has no version a dose can safely refer to yet.
        etag: null,
        reminders: [],
        generation,
      };
      setRecordEdits((current) => [...current.filter((record) => record.iri !== iri), optimistic]);
      try {
        await mutate(
          async () => {
            await saveRecord(store, session.webId, kind, id, draft, condition, at, existing?.iri);
            completedRecordGeneration.current = generation;
          },
          `${draft.name.trim()} saved`,
          !!operation,
        );
      } catch (error) {
        setRecordEdits((current) => current.filter((record) => record !== optimistic));
        throw error;
      }
    },
    [store, session, mutate],
  );
  const removeRecord = useCallback(
    (record: ClinicalRecord) =>
      mutate(() => deleteForGood(store, record), `${record.name} deleted`),
    [store, mutate],
  );
  return (
    <Context
      value={{
        session,
        store,
        revision,
        boot,
        readable,
        summary,
        opening,
        retryBoot: () => setAttempt((value) => value + 1),
        pending,
        clock,
        acknowledge,
        loadedWeights,
        acknowledgeRecords,
        recordReadGeneration,
        recordEdits,
        saving,
        invalidate,
        mutate,
        device,
        add,
        save,
        removeRecord,
        stopped,
        ...readings,
      }}
    >
      <DiaryProvider key={`${session.webId}:${session.storageUrl}`}>{children}</DiaryProvider>
      {boot.status === "ready" && device.dialog}
    </Context>
  );
}
export function useHealth() {
  useDateRefresh();
  useUnitRefresh();
  const context = useContext(Context);
  if (!context) throw new Error("Health provider is required");
  return context;
}
export function useHealthResource<T>(
  loader: () => Promise<T>,
  empty: (data: T) => boolean,
  // Only callers that show an explicit warning may keep an in-memory snapshot
  // through a network interruption. Never reuse one across accounts or days.
  snapshotKey?: object,
): AsyncState<T> {
  const { revision, saving } = useHealth();
  const [state, setState] = useState<AsyncState<T>>({ status: "loading" });
  const read = useRef<() => Promise<T>>(undefined);
  const key = useRef<object | undefined>(undefined);
  // Writes invalidate after settlement. Avoid exposing a half-written shard batch, but don't
  // keep a page empty for it: a write can wait on another tab. It is read again afterwards.
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision is the invalidation event
  useEffect(() => {
    if (saving && read.current === loader) return;
    let live = true;
    void loader().then(
      (data) => {
        if (!live) return;
        read.current = loader;
        key.current = snapshotKey;
        setState({ status: empty(data) ? "empty" : "ready", data });
      },
      (error: unknown) => {
        if (!live) return;
        const keep = snapshotKey && key.current === snapshotKey && unreachable(error);
        setState((previous) =>
          keep && "data" in previous ? { ...previous, stale: true } : { status: "error", error },
        );
      },
    );
    return () => {
      live = false;
    };
  }, [loader, empty, revision, saving, snapshotKey]);
  return state;
}
const EMPTY_MEASUREMENTS: Measurement[] = [];
const noEntries = (data: { entries: Measurement[] }) => data.entries.length === 0;
export function useMetric(kind: MetricKind | null, range: "7d" | "30d" | "1y", back = 0) {
  const { store, pending, clock, acknowledge, readingEdits, readingReadGeneration } = useHealth();
  const day = diaryDay(clock);
  const bounds = useMemo(
    () => metricRange(range, new Date(`${day}T12:00:00`), back),
    [range, day, back],
  );
  const signature = `${kind}:${range}:${day}:${back}`;
  const loader = useCallback(async () => {
    const generation = readingReadGeneration();
    return {
      ...(kind
        ? await loadMetric(store, kind, bounds, range === "1y" ? "week" : "day")
        : { ...summarizeMetric([], "weight", "day"), leftOut: [] }),
      signature,
      generation,
    };
  }, [store, kind, bounds, range, signature, readingReadGeneration]);
  const state = useHealthResource(loader, noEntries);
  const loaded =
    state.status === "ready" || state.status === "empty" ? state.data.entries : EMPTY_MEASUREMENTS;
  useEffect(() => {
    if (loaded !== EMPTY_MEASUREMENTS) acknowledge(loaded, kind === "weight");
  }, [loaded, kind, acknowledge]);
  if (state.status === "loading" || state.status === "error") return state;
  if (state.data.signature !== signature) return { status: "loading" as const };
  const entries = new Map(state.data.entries.map((entry) => [entry.iri, entry]));
  for (const entry of pending) if (entry.kind === kind) entries.set(entry.iri, entry);
  showEdits(
    entries,
    readingEdits.filter(({ generation }) => generation > state.data.generation),
    (entry) => entry.kind === kind,
  );
  const measured = kind ?? "weight";
  const data = {
    ...summarizeMetric(
      withinDays([...entries.values()], measured, bounds),
      measured,
      range === "1y" ? "week" : "day",
    ),
    leftOut: state.data.leftOut,
  };
  return { status: data.entries.length ? ("ready" as const) : ("empty" as const), data };
}
const noRecords = (data: { records: ClinicalRecord[] }) => data.records.length === 0;
export function useRecords(kind: ClinicalKind, keepOffline = false) {
  const { store, recordEdits, acknowledgeRecords, recordReadGeneration, opening } = useHealth();
  const loader = useCallback(async () => {
    const generation = recordReadGeneration();
    const read = () => loadRecords(store, kind);
    const records = await (kind === "medications" ? opening.take(kind, read) : read());
    return { records, generation, kind };
  }, [store, kind, recordReadGeneration, opening]);
  const state = useHealthResource(loader, noRecords, keepOffline ? loader : undefined);
  const loaded = state.status === "ready" || state.status === "empty" ? state.data : null;
  useEffect(() => {
    if (loaded) acknowledgeRecords(loaded.kind, loaded.generation);
  }, [loaded, acknowledgeRecords]);
  if (state.status === "loading" || state.status === "error") return state;
  if (state.data.kind !== kind) return { status: "loading" as const };
  const records = new Map(state.data.records.map((record) => [record.iri, record]));
  for (const record of recordEdits)
    if (record.kind === kind && record.generation > state.data.generation)
      records.set(record.iri, record);
  return {
    status: records.size ? ("ready" as const) : ("empty" as const),
    data: [...records.values()],
    stale: state.stale,
  };
}
