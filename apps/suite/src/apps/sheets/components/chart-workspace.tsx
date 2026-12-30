// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/** @jsxImportSource react */
// Named because a browser spec renders ChartSvg itself, and Playwright has a JSX of its own.
"use client";
import { Button, IconButton, toast } from "@jeswr/suite-ui";
import { BarChart3, X } from "lucide-react";
import {
  type Ref,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { chartModel, combinedRangeHint, suggestTitle } from "../lib/charts/model";
import { freePlace, rectOf } from "../lib/charts/place";
import { chartSheet, chartSource, specValues, trackDeletedChart } from "../lib/charts/range";
import {
  CHART_UNAVAILABLE,
  type ChartSpec,
  canStack,
  canTrend,
  chartRoom,
  chartSpecSchema,
  chartStored,
  chartTypeName,
  chartTypes,
  chartViews,
  drawableCharts,
  readCharts,
  withCharts,
} from "../lib/charts/spec";
import type { SheetEngine, Snapshot } from "../lib/contract";
import { ChartLayer } from "./chart-layer";
import { ChartSvg, chartSourceValues } from "./chart-svg";

export { ChartSvg };

/** Where the panel covers the cells (`.sht-panel`). */
const COVERS = "(max-width: 767px)";

function ChartCard({
  spec,
  snapshot,
  onEdit,
  readOnly,
}: {
  spec: ChartSpec;
  snapshot: Snapshot;
  onEdit: () => void;
  readOnly: boolean;
}) {
  const { values, error } = chartSourceValues(snapshot, spec);
  return (
    <article className="sht-chart-card" aria-label={spec.title || "Untitled chart"}>
      <div className="sht-chart-heading">
        <h2>{spec.title || "Untitled chart"}</h2>
        <Button variant="ghost" size="sm" onClick={onEdit} disabled={readOnly}>
          Edit chart
        </Button>
      </div>
      {error && <p role="status">{error}</p>}
      <ChartSvg spec={spec} values={values} />
    </article>
  );
}

/** One line for a chart that is itself on the sheet. */
function ChartRow({
  spec,
  snapshot,
  onShow,
  onEdit,
  readOnly,
}: {
  spec: ChartSpec;
  snapshot: Snapshot;
  onShow: () => void;
  onEdit: () => void;
  readOnly: boolean;
}) {
  const { error } = chartSourceValues(snapshot, spec);
  const sheets = snapshot.sheets as Record<string, { name?: string }> | undefined;
  const name = spec.title || "Untitled chart";
  return (
    <article className="sht-chart-card" aria-label={name}>
      <div className="sht-chart-heading">
        <h2>{name}</h2>
        <Button variant="ghost" size="sm" onClick={onEdit} disabled={readOnly}>
          Edit chart
        </Button>
      </div>
      <p>
        {chartTypeName(spec.type)} chart
        {sheets?.[spec.sheetId]?.name && ` on ${sheets[spec.sheetId]?.name}`}
        {spec.range && `, ${spec.range}`}
      </p>
      {error && <p role="status">{error}</p>}
      {sheets?.[spec.sheetId] && (
        <Button variant="outline" size="sm" onClick={onShow}>
          Show on the sheet
        </Button>
      )}
    </article>
  );
}

/** What the editor's Insert menu can ask of the panel. */
export interface ChartActions {
  /** Start a chart from the selected cells. */
  start(): void;
}

/** The workbook's charts and their editor, in the panel beside the grid. */
export function ChartWorkspace({
  engine,
  snapshot,
  readOnly = false,
  open = true,
  onClose,
  onOpen,
  actions,
}: {
  engine: SheetEngine | null;
  snapshot: Snapshot;
  readOnly?: boolean;
  open?: boolean;
  onClose?: () => void;
  /** Asks for the panel: a chart on the sheet is to be edited. */
  onOpen?: () => void;
  actions?: Ref<ChartActions>;
}) {
  const [current, setCurrent] = useState(snapshot);
  const [draft, setDraft] = useState<ChartSpec>();
  const [draftBook, setDraftBook] = useState<Snapshot["id"]>();
  const earlier = current.id !== draftBook;
  const openedSource = useRef<ChartSpec | undefined>(undefined);
  const sourceWhenTyping = useRef<Pick<ChartSpec, "range"> | undefined>(undefined);
  const [inserting, setInserting] = useState(false);
  const [error, setError] = useState("");
  const insert = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLInputElement>(null);
  const id = useId();
  useEffect(() => {
    if (!engine) {
      setCurrent(snapshot);
      return;
    }
    // A whole copy for each change takes longer than the change itself in a big workbook.
    const refresh = () => setCurrent(engine.peek?.() ?? engine.snapshot());
    refresh();
    return engine.onValuesChange ? engine.onValuesChange(refresh) : engine.onChange(refresh);
  }, [engine, snapshot]);
  const draftId = draft?.id;
  useEffect(() => {
    if (!draftId || !open) return;
    title.current?.focus();
    // The suggested name goes with the first letter typed.
    title.current?.select();
  }, [draftId, open]);
  const charts = useMemo(() => chartViews(current), [current]);
  const count = charts.length;
  const room = chartRoom(current);
  const view = useMemo(() => engine?.view?.(), [engine]);
  /** The chart to bring on screen next. */
  const [wanted, setWanted] = useState<string>();
  const found = useCallback(() => setWanted(undefined), []);
  const close = () => {
    setDraft(undefined);
    setError("");
    insert.current?.focus();
  };
  /** The charts as they are now: somebody else may have changed them a moment ago. */
  const latestBook = () => engine?.peek?.() ?? engine?.snapshot() ?? current;
  const undo = useRef(new Set<() => void>());
  // biome-ignore lint/correctness/useExhaustiveDependencies: undo belongs to one writable grid
  useEffect(() => {
    const pending = undo.current;
    return () => {
      for (const stop of pending) stop();
    };
  }, [engine, readOnly]);
  const store = (next: ChartSpec[], previous?: Snapshot["charts"]) => {
    if (readOnly || !engine?.setCharts) return false;
    // A restore starts a new workbook, even when chart and sheet IDs
    // survive. A click or Undo can arrive before the next render.
    const latest = engine.peek?.() ?? engine.snapshot();
    if (latest.id !== current.id) {
      setCurrent(latest);
      return false;
    }
    const updated = withCharts(latest, next, previous);
    engine.setCharts(updated.charts);
    setCurrent(updated);
    return true;
  };
  const persist = (next: ChartSpec[]) => {
    const stored = store(next);
    if (stored) close();
    return stored;
  };
  const remove = (spec: ChartSpec, revision?: string) => {
    const latest = latestBook();
    const previous = latest.charts;
    const all = readCharts(latest).charts;
    const original = chartViews(latest).find(({ id }) => id === spec.id);
    const unchanged =
      original && "unavailable" in original
        ? revision === original.revision
        : JSON.stringify(original) === JSON.stringify(spec);
    if (!unchanged) {
      setCurrent(latest);
      const message = "This chart changed. Check it again before deleting it.";
      if (open) setError(message);
      else toast.error(message);
      return;
    }
    if (!persist(all.filter((chart) => chart.id !== spec.id))) return;
    if (!open) engine?.focus?.();
    // Undo puts it back beside its cells, wherever rows and columns have taken them.
    const pending = trackDeletedChart(engine, spec);
    const stop = () => {
      if (undo.current.delete(stop)) pending.dispose();
    };
    undo.current.add(stop);
    toast(`Deleted ${spec.title ? `“${spec.title}”` : "the chart"}`, {
      duration: 8000,
      onAutoClose: stop,
      onDismiss: stop,
      action: {
        label: "Undo",
        onClick: () => {
          if (!undo.current.has(stop)) return;
          const chart = pending.current();
          stop();
          const latest = latestBook();
          const now = readCharts(latest).charts;
          if (chartStored(latest, spec.id)) return;
          if (!chartRoom(latest)) {
            toast.error("There’s no room to put the chart back.");
            return;
          }
          store([...now, chart], previous);
        },
      },
    });
  };
  const edit = (spec: ChartSpec) => {
    openedSource.current = spec;
    setDraftBook(current.id);
    setDraft(spec);
    setInserting(false);
    setError("");
  };
  /** Beside its cells, unless they are on another sheet than the one on screen. */
  const settle = (spec: ChartSpec, latest: Snapshot): ChartSpec => {
    const layout = view?.layout();
    if (layout?.sheetId !== spec.sheetId || !layout) return spec;
    const taken = readCharts(latest).charts.flatMap(({ sheetId, place }) =>
      place && sheetId === spec.sheetId ? [rectOf(place, layout)] : [],
    );
    return { ...spec, place: freePlace(spec, latest, layout, taken) };
  };
  const start = () => {
    if (readOnly) return;
    const selected = engine?.selection?.();
    if (!selected) {
      setError("Select cells in the grid before inserting a chart.");
      return;
    }
    setError("");
    setInserting(true);
    const spec: ChartSpec = {
      id: crypto.randomUUID(),
      sheetId: selected.sheetId,
      // One cell of a table stands for the whole table, as it does for sorting.
      range: selected.range.includes(":")
        ? selected.range
        : (engine?.table?.()?.range ?? selected.range),
      type: "column",
      title: "",
      legend: true,
      series: "columns",
    };
    const latest = engine?.peek?.() ?? current;
    setDraftBook(latest.id);
    setDraft({ ...spec, title: suggestTitle(spec, chartSourceValues(latest, spec).values) });
  };
  const startLatest = useRef(start);
  startLatest.current = start;
  useImperativeHandle(actions, () => ({ start: () => startLatest.current() }), []);
  const sketch = useMemo(
    () => (draft ? chartSourceValues(current, draft) : { values: [], error: "none" }),
    [current, draft],
  );
  const hint = draft && !sketch.error ? combinedRangeHint(draft, sketch.values) : "";
  const layer = engine && view && (
    <ChartLayer
      engine={engine}
      view={view}
      charts={charts}
      snapshot={current}
      readOnly={readOnly}
      wanted={wanted}
      onFound={found}
      onPlace={(expected, place) => {
        const book = latestBook();
        const all = readCharts(book).charts;
        const current = drawableCharts(book).find((chart) => chart.id === expected.id);
        // A drag or Undo can span another person's move or resize. Unrelated
        // changes to the title, data or appearance stay on the live chart.
        if (
          current?.sheetId !== expected.sheetId ||
          JSON.stringify(current.place) !== JSON.stringify(expected.place)
        ) {
          setCurrent(book);
          toast.error("The chart changed. Check its position and try again.");
          return false;
        }
        return store(all.map((chart) => (chart.id === current.id ? { ...chart, place } : chart)));
      }}
      onEdit={(spec) => {
        edit(spec);
        onOpen?.();
      }}
      onDelete={remove}
    />
  );
  if (!open) return layer;
  const panel = (
    <section className="sht-panel sht-chart-workspace" aria-label="Charts">
      <div className="sht-panel-heading">
        <h2>Charts</h2>
        <Button
          ref={insert}
          variant="outline"
          size="sm"
          disabled={readOnly || !engine?.setCharts || room === 0}
          onClick={start}
        >
          Insert chart
        </Button>
        {onClose && (
          <IconButton label="Close charts" variant="ghost" onClick={onClose}>
            <X />
          </IconButton>
        )}
      </div>
      {error && (
        <p id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
      <div className="sht-chart-layout">
        {draft && (readOnly || earlier) && (
          <div className="sht-chart-editor grid gap-2">
            <p role="status">
              {earlier
                ? "This draft belongs to an earlier version."
                : "Your chart changes weren't applied."}{" "}
              You can copy the title and range.
            </p>
            <label htmlFor={`${id}-draft-title`}>Draft title</label>
            <input id={`${id}-draft-title`} readOnly value={draft.title} />
            <label htmlFor={`${id}-draft-range`}>Draft data range</label>
            <input id={`${id}-draft-range`} readOnly value={draft.range ?? ""} />
            {!readOnly && (
              <Button variant="ghost" onClick={close}>
                Dismiss draft
              </Button>
            )}
          </div>
        )}
        {count === 0 && !draft && (
          <div className="sht-panel-empty">
            <BarChart3 aria-hidden="true" />
            <p>
              {!room
                ? "These charts need a newer version of Sheets."
                : readOnly
                  ? "This spreadsheet has no charts."
                  : "Select the cells to plot, then insert a chart. It updates as the cells change."}
            </p>
          </div>
        )}
        {draft && !readOnly && !earlier && (
          <aside className="sht-chart-editor" aria-label="Chart editor">
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const latest = engine?.snapshot() ?? current;
                const latestCharts = readCharts(latest).charts;
                const live = latestCharts.find((chart) => chart.id === draft.id);
                if (
                  !inserting &&
                  chartViews(latest).some(
                    (chart) => chart.id === draft.id && "unavailable" in chart,
                  )
                ) {
                  setCurrent(latest);
                  setError(CHART_UNAVAILABLE);
                  return;
                }
                if (inserting && !chartRoom(latest)) {
                  setError("There's no room for another chart. A spreadsheet holds up to 100.");
                  return;
                }
                const initial = openedSource.current;
                if (!inserting && !live) {
                  setCurrent(latest);
                  setError("This chart was removed. You can still copy your title or range.");
                  return;
                }
                if (
                  !inserting &&
                  live &&
                  initial &&
                  ((draft.range !== initial.range &&
                    (live.sheetId !== initial.sheetId ||
                      live.range !== sourceWhenTyping.current?.range)) ||
                    ["title", "legend", "type", "series", "stacked", "trend"].some(
                      (key) => initial[key as keyof ChartSpec] !== live[key as keyof ChartSpec],
                    ))
                ) {
                  setError(
                    "This chart changed while you were editing. Copy your changes, then reopen the chart.",
                  );
                  return;
                }
                // Untouched sources follow structural edits made while this editor is open.
                const source =
                  !inserting && draft.range === openedSource.current?.range && live ? live : draft;
                const parsed = chartSpecSchema.safeParse({
                  ...draft,
                  sheetId: source.sheetId,
                  range: source.range,
                  // Moved or sized on the sheet since this editor opened.
                  ...(live?.place && { place: live.place }),
                });
                if (!parsed.success) {
                  setError("Enter a valid chart title and rectangular A1 range.");
                  return;
                }
                try {
                  // The qualifier is an editor check; stable sheet identity owns saved sources.
                  if (parsed.data.range === null) chartSheet(latest, parsed.data.sheetId);
                  else
                    parsed.data.range = chartSource(
                      latest,
                      parsed.data.sheetId,
                      parsed.data.range,
                    ).range.a1;
                  if (inserting || parsed.data.type === "combo") {
                    const values = specValues(latest, parsed.data);
                    const issue = combinedRangeHint(parsed.data, values);
                    if (issue) throw new Error(issue);
                    if (inserting && chartModel(parsed.data, values).empty)
                      throw new Error("Those cells have no numbers. Choose a range with numbers.");
                  }
                } catch (failure) {
                  setError((failure as Error).message);
                  return;
                }
                const stored = persist(
                  inserting
                    ? [...latestCharts, settle(parsed.data, latest)]
                    : latestCharts.map((chart) => (chart.id === draft.id ? parsed.data : chart)),
                );
                if (stored && inserting && view) {
                  onClose?.();
                  setWanted(draft.id);
                }
              }}
            >
              <h2>Chart editor</h2>
              <label htmlFor={`${id}-title`}>Chart title</label>
              <input
                ref={title}
                id={`${id}-title`}
                maxLength={200}
                value={draft.title}
                onChange={(event) => setDraft({ ...draft, title: event.target.value })}
              />
              <label htmlFor={`${id}-type`}>Chart type</label>
              <select
                id={`${id}-type`}
                value={draft.type}
                aria-describedby={draft.type === "combo" ? `${id}-line` : undefined}
                onChange={(event) => {
                  setError("");
                  setDraft({ ...draft, type: event.target.value as ChartSpec["type"] });
                }}
              >
                {chartTypes.map((type) => (
                  <option key={type} value={type}>
                    {chartTypeName(type)}
                  </option>
                ))}
              </select>
              <label htmlFor={`${id}-range`}>Data range (A1)</label>
              <input
                id={`${id}-range`}
                value={draft.range ?? ""}
                aria-invalid={!!(error || hint)}
                aria-describedby={error ? `${id}-error` : hint ? `${id}-series-hint` : undefined}
                onChange={(event) => {
                  // A change before the person starts typing can be intentional.
                  // A source that moves while they type must not be overwritten.
                  if (!inserting && draft.range === openedSource.current?.range)
                    sourceWhenTyping.current = charts.find((chart) => chart.id === draft.id);
                  setDraft({ ...draft, range: event.target.value });
                  setError("");
                }}
              />
              <label htmlFor={`${id}-series`}>Series from</label>
              <select
                id={`${id}-series`}
                value={draft.series}
                onChange={(event) => {
                  setError("");
                  setDraft({ ...draft, series: event.target.value as ChartSpec["series"] });
                }}
              >
                <option value="columns">Columns</option>
                <option value="rows">Rows</option>
              </select>
              <label className="sht-chart-checkbox">
                <input
                  type="checkbox"
                  checked={draft.legend}
                  onChange={(event) => setDraft({ ...draft, legend: event.target.checked })}
                />
                Show legend
              </label>
              {canStack(draft.type) && (
                <label className="sht-chart-checkbox">
                  <input
                    type="checkbox"
                    checked={draft.stacked === true}
                    onChange={(event) => {
                      const { stacked: _, ...rest } = draft;
                      setDraft(event.target.checked ? { ...rest, stacked: true } : rest);
                    }}
                  />
                  Stack the {{ bar: "bars", area: "areas" }[draft.type as string] ?? "columns"}
                </label>
              )}
              {canTrend(draft.type) && (
                <label className="sht-chart-checkbox">
                  <input
                    type="checkbox"
                    checked={draft.trend === true}
                    onChange={(event) => {
                      const { trend: _, ...rest } = draft;
                      setDraft(event.target.checked ? { ...rest, trend: true } : rest);
                    }}
                  />
                  Show trend line
                </label>
              )}
              {draft.type === "combo" && (
                <p id={`${id}-series-hint`} role="status">
                  {hint && `${hint} `}
                  <span id={`${id}-line`}>The last series is the line.</span>
                </p>
              )}
              {!sketch.error && !hint && (
                <div className="sht-chart-sketch" aria-hidden="true">
                  <ChartSvg spec={draft} values={sketch.values} />
                </div>
              )}
              <div className="sht-chart-buttons">
                <Button type="submit" disabled={!!hint}>
                  {inserting ? "Insert" : "Apply"}
                </Button>
                <Button type="button" variant="ghost" onClick={close}>
                  Cancel
                </Button>
                {!inserting && (
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={() => remove(openedSource.current as ChartSpec)}
                  >
                    Delete chart
                  </Button>
                )}
              </div>
            </form>
          </aside>
        )}
        {count > 0 && (
          <section className="sht-chart-strip" aria-label="Workbook charts">
            {charts.map((spec) =>
              "unavailable" in spec ? (
                <article
                  className="sht-chart-card"
                  key={spec.id}
                  aria-label={spec.title || "Untitled chart"}
                >
                  <div className="sht-chart-heading">
                    <h2>{spec.title || "Untitled chart"}</h2>
                  </div>
                  <p>{CHART_UNAVAILABLE}</p>
                </article>
              ) : view ? (
                <ChartRow
                  key={spec.id}
                  spec={spec}
                  snapshot={current}
                  readOnly={readOnly}
                  onShow={() => {
                    if (globalThis.matchMedia?.(COVERS).matches) onClose?.();
                    setWanted(spec.id);
                  }}
                  onEdit={() => edit(spec)}
                />
              ) : (
                <ChartCard
                  key={spec.id}
                  spec={spec}
                  snapshot={current}
                  readOnly={readOnly}
                  onEdit={() => edit(spec)}
                />
              ),
            )}
          </section>
        )}
      </div>
    </section>
  );
  return (
    <>
      {layer}
      {panel}
    </>
  );
}
