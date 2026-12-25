// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, IconButton } from "@jeswr/suite-ui";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { cellsRect, onScreen } from "../lib/charts/place";
import type { GridLayout, SheetEngine } from "../lib/contract";
import { type ChangedCell, describeChange } from "../lib/versions/compare";
import "./version-changes.css";

/** How many changes the list writes out. The buttons go through all of them. */
export const MOST_LISTED = 200;
/** How many outlines are drawn at once: far more cells than anyone can tell apart. */
const MOST_MARKED = 1000;

/** Outlines the cells that changed after a version, and goes from one to the next. */
export function VersionChanges({
  engine,
  changes,
}: {
  engine: SheetEngine;
  changes: readonly ChangedCell[];
}) {
  const [at, setAt] = useState<number>();
  const [listed, setListed] = useState(false);
  const listId = useId();
  const current = at === undefined ? undefined : changes[at];
  const go = (index: number) => {
    const next = (index + changes.length) % changes.length;
    setAt(next);
    const change = changes[next] as ChangedCell;
    if (!change.visible) return;
    const { sheetId, row, column, cell } = change;
    engine.selectCell?.({ sheetId, cell, deleted: false });
    engine.view?.().show(sheetId, { row, column });
  };
  if (!changes.length) return null;
  const more = changes.length - MOST_LISTED;
  return (
    <section aria-label="Changed cells" className="sht-changes">
      <div className="sht-changes-bar">
        <IconButton
          label="Previous change"
          variant="outline"
          onClick={() => go((at ?? changes.length) - 1)}
        >
          <ChevronUp aria-hidden="true" />
        </IconButton>
        <IconButton label="Next change" variant="outline" onClick={() => go((at ?? -1) + 1)}>
          <ChevronDown aria-hidden="true" />
        </IconButton>
        <Button
          variant="outline"
          aria-expanded={listed}
          aria-controls={listed ? listId : undefined}
          onClick={() => setListed(!listed)}
        >
          {listed ? "Hide list" : "List changes"}
        </Button>
        <p role="status">
          {current
            ? `${((at as number) + 1).toLocaleString("en-GB")} of ${changes.length.toLocaleString("en-GB")}: ${current.sheet} ${current.cell}, ${describeChange(current)}.${current.visible ? "" : " This version doesn't show that cell."}`
            : "Cells that have changed since are outlined."}
        </p>
      </div>
      {listed && (
        <div id={listId} className="sht-changes-list">
          <ul>
            {changes.slice(0, MOST_LISTED).map((change, index) => (
              <li key={`${change.sheetId} ${change.cell}`}>
                <button
                  type="button"
                  aria-current={index === at ? "true" : undefined}
                  onClick={() => go(index)}
                >
                  <strong>
                    {change.sheet} {change.cell}
                  </strong>{" "}
                  <span>{describeChange(change)}</span>
                </button>
              </li>
            ))}
          </ul>
          {more > 0 && (
            <p>{more.toLocaleString("en-GB")} more. Next change goes through all of them.</p>
          )}
        </div>
      )}
      <Marks engine={engine} changes={changes} current={current} />
    </section>
  );
}

function Marks({
  engine,
  changes,
  current,
}: {
  engine: SheetEngine;
  changes: readonly ChangedCell[];
  current: ChangedCell | undefined;
}) {
  const view = useMemo(() => engine.view?.(), [engine]);
  const [layout, setLayout] = useState<GridLayout>();
  useEffect(() => {
    if (!view) return;
    const read = () => setLayout(view.layout());
    read();
    return view.onLayout(read);
  }, [view]);
  if (!view || !layout) return null;
  const { cells: area, scale } = layout;
  const outline = (change: ChangedCell) => {
    if (change.sheetId !== layout.sheetId || !change.visible) return;
    const { row, column } = change;
    const rect = cellsRect(
      { startRow: row, endRow: row, startColumn: column, endColumn: column },
      layout,
    );
    const { left, top, hidden } = onScreen(rect, layout);
    const x = left + hidden.left * scale;
    const y = top + hidden.top * scale;
    const width = (rect.width - hidden.left) * scale;
    const height = (rect.height - hidden.top) * scale;
    if (width <= 0 || height <= 0 || x >= area.left + area.width || y >= area.top + area.height)
      return;
    return (
      <div
        key={change.cell}
        className="sht-changed"
        data-cell={change.cell}
        data-current={change === current || undefined}
        // The first row has no room for a text above it.
        data-below={y < area.top + 18 || undefined}
        aria-hidden="true"
        style={{ left: x, top: y, width, height }}
      >
        {change === current && <span>Now {change.after || "empty"}</span>}
      </div>
    );
  };
  const marks = [];
  let included = false;
  for (const change of changes) {
    const mark = outline(change);
    if (!mark) continue;
    if (change === current) included = true;
    marks.push(mark);
    if (marks.length === MOST_MARKED) {
      // The next or previous change is always marked, even when zoomed out.
      if (current && !included) {
        const selected = outline(current);
        if (selected) marks[MOST_MARKED - 1] = selected;
      }
      break;
    }
  }
  return createPortal(marks, view.host);
}
