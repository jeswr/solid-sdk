// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { ErrorState, LoadingSkeleton } from "@jeswr/suite-ui";
import Link from "next/link";
import { diaryLabel } from "../lib/data/diary";
import { diaryWeek } from "../lib/diary-time";
import { capital, momentLabel } from "../lib/format";
import { useDiary } from "../state/diary-context";
import { useHealth } from "../state/health-context";
import { DiaryReadNote } from "./diary-read-note";

/** The last few diary entries, as a way into the diary. */
export function DiaryCard() {
  const { clock } = useHealth();
  const { state, failures, retry } = useDiary(diaryWeek(clock, null, 0));
  const now = new Date();
  const recent =
    state.status === "ready" || state.status === "empty"
      ? state.data.filter((entry) => entry.at <= now).slice(0, 3)
      : [];
  return (
    <section className="hlt-panel" aria-label="Diary summary">
      <div className="hlt-section-heading">
        <h2>Diary</h2>
        <Link href="/health/diary">Open diary</Link>
      </div>
      <DiaryReadNote count={failures.length} />
      {state.status === "loading" ? (
        <LoadingSkeleton count={1} label="Loading diary summary" />
      ) : state.status === "error" ? (
        <ErrorState error="unreachable" actions={{ retry }}>
          <p>Couldn't load diary summary.</p>
        </ErrorState>
      ) : recent.length ? (
        <ul className="hlt-diary-recent">
          {recent.map((entry) => (
            <li key={entry.url}>
              <span>{capital(diaryLabel(entry))}</span>
              <time className="hlt-muted" dateTime={entry.at.toISOString()}>
                {momentLabel(entry.at, now)}
              </time>
            </li>
          ))}
        </ul>
      ) : (
        <p className="hlt-muted">Nothing logged in the last seven days.</p>
      )}
    </section>
  );
}
