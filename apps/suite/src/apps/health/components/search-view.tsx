// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { Button, EmptyState, ErrorState, LoadingSkeleton } from "@jeswr/suite-ui";
import Link from "next/link";
import { useCallback } from "react";
import { encodeRef } from "@/lib/refs";
import { allergySummary, currentAllergies, loadAllergies } from "../lib/data/allergies";
import { diaryLabel } from "../lib/data/diary";
import { loadRecords } from "../lib/data/records";
import { workoutKind, workoutName } from "../lib/data/workout-stats";
import { diaryDay } from "../lib/diary-time";
import { shortDay } from "../lib/format";
import { MEASURE_PAGES } from "../lib/measure-pages";
import { useDiary } from "../state/diary-context";
import { useHealth, useHealthResource } from "../state/health-context";
import { DiaryReadNote } from "./diary-read-note";
import { SINGULAR } from "./record-sheet";

/** Other words people search for. */
const ALSO = {
  medications: "medicine medication",
  conditions: "illness diagnosis",
  immunisations: "vaccine vaccination immunization jab",
};
const empty = (result: { items: { name: string; href: string }[] }) => result.items.length === 0;
const words = (text: string) =>
  text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .match(/[\p{L}\p{N}]+/gu) ?? [];

export function SearchView({ query }: { query: string }) {
  const { store, invalidate } = useHealth();
  const { state: diary, failures } = useDiary();
  const loader = useCallback(async () => {
    const results = await Promise.allSettled([
      loadRecords(store, "medications"),
      loadRecords(store, "conditions"),
      loadRecords(store, "immunisations"),
      store.loadWorkouts(),
      loadAllergies(store),
    ]);
    const [medications, conditions, immunisations, workouts, allergies] = results;
    const records = [medications, conditions, immunisations].flatMap((result) =>
      result.status === "fulfilled" ? result.value : [],
    );
    const runs = workouts.status === "fulfilled" ? workouts.value : [];
    return {
      failedSources: results.filter((result) => result.status === "rejected").length,
      items: [
        ...MEASURE_PAGES.map(({ id, ...page }) => ({
          ...page,
          key: id,
          text: id === "heartRate" ? `${page.text} bpm` : page.text,
        })),
        ...records.map((record) => ({
          name: record.name,
          text: `${record.dose} ${record.note} ${SINGULAR[record.kind]} ${ALSO[record.kind]}`,
          key: record.iri,
          href: `/health/${record.kind}?open=${encodeRef(record.iri)}`,
        })),
        ...(allergies.status === "fulfilled"
          ? currentAllergies(allergies.value).map((item) => ({
              name: item.name,
              key: item.id,
              text: `allergy allergies ${allergySummary(item, true)}`,
              href: "/health/medications#allergies",
            }))
          : []),
        ...runs.map((workout) => ({
          name: [workoutName(workout), workout.start && shortDay(workout.start, new Date())]
            .filter(Boolean)
            .join(" · "),
          text: `workout exercise ${workoutKind(workout) ?? ""} ${workout.note ?? ""}`,
          key: workout.iri,
          href: `/health/w/${encodeRef(workout.iri)}`,
        })),
      ],
    };
  }, [store]);
  const state = useHealthResource(loader, empty);
  const terms = words(query);
  const items = [
    ...(diary.status === "ready" || diary.status === "empty" ? diary.data : []).map((entry) => ({
      name: `${entry.kind === "meal" ? "Meal" : "Symptom"}: ${diaryLabel(entry)} · ${shortDay(entry.at, new Date())}`,
      text: `${diaryLabel(entry)} ${entry.note} ${entry.kind === "meal" ? `${entry.ingredients} ${entry.tags.join(" ")}` : ""}`,
      key: entry.url,
      href: `/health/diary?date=${diaryDay(entry.at)}#diary-${encodeRef(entry.url)}`,
    })),
    ...(state.status === "ready" || state.status === "empty" ? state.data.items : []),
  ].filter((item) => {
    const tokens = words(`${item.name} ${"text" in item ? item.text : ""}`);
    // BP and bpm name different readings.
    return (
      (!query.trim() || terms.length > 0) &&
      terms.every((term) =>
        tokens.some((word) => (term === "bp" ? word === term : word.startsWith(term))),
      )
    );
  });
  return (
    <div className="hlt-page">
      <header className="hlt-page-header">
        <h1>Results for “{query}”</h1>
      </header>
      <DiaryReadNote count={failures.length} />
      {(diary.status === "error" ||
        ((state.status === "ready" || state.status === "empty") &&
          state.data.failedSources > 0)) && (
        <p className="hlt-muted" role="status">
          Some Health records couldn't be read. Other results are shown.
        </p>
      )}
      {state.status === "loading" || diary.status === "loading" ? (
        <LoadingSkeleton />
      ) : state.status === "error" ? (
        <ErrorState error="unreachable" actions={{ retry: invalidate }} />
      ) : !items.length ? (
        <EmptyState
          title="No matches in Health"
          body="Try the start of a name, a measure or a word in your notes."
          primaryAction={
            <Button asChild>
              <Link href="/health">Back to summary</Link>
            </Button>
          }
        />
      ) : (
        <ul className="hlt-search-results">
          {items.map((item) => (
            <li key={item.key}>
              <Link href={item.href}>{item.name}</Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
