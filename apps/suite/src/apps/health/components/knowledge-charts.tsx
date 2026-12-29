// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
"use client";
import {
  type HealthFact,
  type HealthGraphView,
  healthTimeline,
  observationSeries,
} from "@jeswr/pkg-health";
import { LineChart, TimelineChart } from "@jeswr/suite-charts";
import { DataTable, FilterChips } from "@jeswr/suite-ui";
import { useMemo, useState } from "react";
import {
  BELIEFS,
  factKey,
  formatKnowledgeDate,
  KNOWLEDGE_PAGE_SIZE,
  MAX_TIMELINE_ITEMS_PER_LANE,
  timelineSpan,
  uncertaintySuffix,
} from "../lib/knowledge/view-model";
import { ShowMore, UncertaintyBadge, usePaged } from "./knowledge-paging";

export function KnowledgeTimeline({ view }: { view: HealthGraphView }) {
  const [beliefs, setBeliefs] = useState<string[]>(["definitely", "past"]);
  const lanes = useMemo(
    () =>
      healthTimeline(view, {
        beliefs: BELIEFS.filter((b) => !beliefs.length || beliefs.includes(b.id)).map((b) => b.id),
      }),
    [view, beliefs],
  );
  const kinds = ["condition", "medication", "immunization", "encounter"] as const;
  const labels = {
    condition: "Conditions",
    medication: "Medicines",
    immunization: "Immunisations",
    encounter: "Encounters",
  };
  const hidden = kinds.reduce(
    (n, kind) => n + Math.max(0, lanes[kind].length - MAX_TIMELINE_ITEMS_PER_LANE),
    0,
  );
  const count = kinds.reduce((n, kind) => n + lanes[kind].length, 0);
  // The reader's parsed instants place zoned dates too; items carry only the recorded text.
  const periods = useMemo(
    () => new Map(view.facts.map((fact) => [`${fact.kind}:${fact.id}`, fact.period])),
    [view],
  );
  const span = (kind: (typeof kinds)[number], item: { id: string; start?: string; end?: string }) =>
    timelineSpan(item, periods.get(`${kind}:${item.id}`));
  const undated = kinds.reduce(
    (n, kind) => n + lanes[kind].filter((item) => span(kind, item).start === undefined).length,
    0,
  );
  return (
    <div className="hlt-knowledge-stack">
      <h2>Your health timeline</h2>
      <FilterChips
        label="Timeline belief"
        options={BELIEFS}
        value={beliefs}
        onChange={setBeliefs}
        resultCount={count}
      />
      <TimelineChart
        title="Assistant knowledge over time"
        formatX={(time) => formatKnowledgeDate(new Date(time).toISOString())}
        description="Dates recorded in your graph. A partial start uses the first day of that period and a partial end its last. Undated facts remain in Facts."
        lanes={kinds.map((kind) => ({
          id: kind,
          label: labels[kind],
          items: lanes[kind].slice(0, MAX_TIMELINE_ITEMS_PER_LANE).flatMap((item, i) => {
            const { start, end } = span(kind, item);
            return start === undefined
              ? []
              : [
                  {
                    id: `${item.id}:${i}`,
                    label: `${item.label}${uncertaintySuffix(item)}`,
                    tone: item.tone,
                    start,
                    ...(end === undefined ? {} : { end }),
                  },
                ];
          }),
        }))}
      />
      <p className="hlt-muted">{undated} undated facts could not be placed on the timeline.</p>
      {hidden > 0 && (
        <p className="hlt-muted">
          {hidden} more facts are not drawn here to keep the timeline readable. Find them in Facts.
        </p>
      )}
    </div>
  );
}
export function KnowledgeResults({
  view,
  onSelect,
}: {
  view: HealthGraphView;
  onSelect(fact: HealthFact): void;
}) {
  const { series, skipped } = useMemo(() => observationSeries(view), [view]);
  const sorted = useMemo(
    () =>
      [...series].sort(
        (a, b) => b.points.length - a.points.length || a.label.localeCompare(b.label),
      ),
    [series],
  );
  const qualitative = useMemo(
    () =>
      view.facts.filter(
        (f) => f.kind === "observation" && (typeof f.value === "string" || !!f.interpretation),
      ),
    [view],
  );
  const charts = usePaged(sorted, KNOWLEDGE_PAGE_SIZE / 5);
  const rows = usePaged(qualitative);
  return (
    <div className="hlt-knowledge-stack">
      <h2>Results recorded by your assistant</h2>
      <p className="hlt-muted">
        Stored values and units, without conversion or clinical interpretation.
      </p>
      {charts.visible.map((s) => {
        const last = s.points.at(-1);
        const uncertain = s.points.some((point) => point.affectedBySkipped);
        const unsourced = s.points.some((point) => point.provenanceUnavailable);
        return (
          <section className="hlt-panel" aria-label={`${s.label} results`} key={s.id}>
            {last && (
              <p className="hlt-latest">
                <strong>
                  Last value: {last.y} {s.unit}
                </strong>{" "}
                · {formatKnowledgeDate(last.x)}
              </p>
            )}
            {uncertain && (
              <p className="hlt-small hlt-muted">
                <UncertaintyBadge note="A later update to some of these values could not be read." />
              </p>
            )}
            {unsourced && (
              <p className="hlt-small hlt-muted">
                <UncertaintyBadge
                  label="Source details missing"
                  note="The source details of some of these values could not be read."
                />
              </p>
            )}
            <LineChart
              title={s.label}
              unit={s.unit ?? ""}
              series={[s]}
              formatX={(t) => formatKnowledgeDate(new Date(t).toISOString())}
            />
          </section>
        );
      })}
      <ShowMore remaining={charts.remaining} noun="result charts" onMore={charts.more} />
      {!series.length && <p>No dated numeric results to chart.</p>}
      <p className="hlt-muted">
        {skipped} observations could not be charted (qualitative values or missing numeric values or
        dates).
      </p>
      <h3>Qualitative observations</h3>
      {qualitative.length ? (
        <DataTable
          items={rows.visible}
          onOpen={onSelect}
          getKey={factKey}
          getLabel={(f) => f.label}
          label="Qualitative observations"
          columns={[
            {
              id: "label",
              header: "Observation",
              accessor: (f) => `${f.label}${uncertaintySuffix(f)}`,
              size: 180,
            },
            {
              id: "value",
              header: "Result",
              accessor: (f) => (f.kind === "observation" ? String(f.value) : ""),
              size: 160,
            },
            {
              id: "interpretation",
              header: "Recorded interpretation",
              accessor: (f) =>
                f.kind === "observation" ? (f.interpretation ?? "Not recorded") : "",
              size: 170,
            },
            {
              id: "date",
              header: "Date",
              accessor: (f) =>
                f.kind === "observation"
                  ? formatKnowledgeDate(f.effectiveTime ?? f.period.start)
                  : "",
              size: 140,
            },
          ]}
        />
      ) : (
        <p className="hlt-muted">No qualitative observations in this graph.</p>
      )}
      <ShowMore remaining={rows.remaining} noun="observations" onMore={rows.more} />
    </div>
  );
}
