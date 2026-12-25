// AUTHORED-BY Claude Opus 5.6
"use client";
import type { MediaRecord } from "@jeswr/solid-media-log";
import { IconButton, Label } from "@jeswr/suite-ui";
import { Minus, Plus } from "lucide-react";
import { useId, useState } from "react";
import { progressStep, progressUnitFor } from "../lib/view";
import { useMediaApp } from "../state/media-context";

/** The page or episode someone has reached, to type over. */
export function ProgressPlace({ record, label }: { record: MediaRecord; label?: string }) {
  const { update, offline } = useMediaApp();
  const { data } = record;
  const id = useId();
  const [draft, setDraft] = useState<string>();
  const unit = progressUnitFor(data.kind);
  const settle = () => {
    if (draft === undefined) return;
    setDraft(undefined);
    if (/^\d{1,6}$/.test(draft) && Number(draft) !== data.progress)
      update(record, { progress: Number(draft), progressUnit: unit });
  };
  return (
    <>
      <Label htmlFor={id}>{unit === "page" ? "Page" : "Episode"}</Label>
      <input
        id={id}
        className="media-place"
        aria-label={label}
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="off"
        disabled={offline}
        value={draft ?? String(data.progress ?? 0)}
        onFocus={(event) => event.target.select()}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={settle}
        onKeyDown={(event) => {
          if (event.key === "Enter") settle();
          else if (event.key === "Escape") setDraft(undefined);
        }}
      />
    </>
  );
}
/** The same, with a step back and a step on. */
export function Progress({ record }: { record: MediaRecord }) {
  const { update, offline } = useMediaApp();
  const { data } = record;
  const unit = progressUnitFor(data.kind);
  const step = progressStep(data.kind);
  const current = data.progress ?? 0;
  const set = (progress: number) =>
    update(record, { progress: Math.max(0, progress), progressUnit: unit });
  if (!unit) return null;
  return (
    <div className="media-progress">
      <IconButton
        variant="outline"
        label={unit === "page" ? "10 pages back" : "One episode back"}
        disabled={offline || !current}
        onClick={() => set(current - step)}
      >
        <Minus size={18} aria-hidden="true" />
      </IconButton>
      <ProgressPlace record={record} />
      <IconButton
        variant="outline"
        label={unit === "page" ? "10 pages on" : "Next episode"}
        disabled={offline}
        onClick={() => set(current + step)}
      >
        <Plus size={18} aria-hidden="true" />
      </IconButton>
    </div>
  );
}
