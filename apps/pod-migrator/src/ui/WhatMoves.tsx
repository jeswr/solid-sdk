// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { useId, useMemo, useState } from "react";
import type { MigrationPlan } from "../App.js";
import { files as count, type Entry, formatSize, inside, planTree, selection } from "./leaving.js";
import { podPath } from "./report-words.js";

const PAGE = 100;
/** A file this big is worth naming: some services refuse single files over a limit. */
const LARGE = 25_000_000;

const sizeOf = (bytes: number, unknown: number) =>
  unknown && !bytes ? "size not known" : `${unknown ? "at least " : ""}${formatSize(bytes)}`;

function Branch({
  entries,
  root,
  leftOut,
  onChange,
  locked = false,
}: {
  entries: readonly Entry[];
  root: string;
  leftOut: readonly string[];
  onChange: (leftOut: string[]) => void;
  /** Inside a folder that is left out. */
  locked?: boolean;
}) {
  const [limit, setLimit] = useState(PAGE);
  return (
    <>
      <ul className="move-list">
        {entries.slice(0, limit).map((entry) => (
          <Row key={entry.url} {...{ entry, root, leftOut, onChange, locked }} />
        ))}
      </ul>
      {entries.length > limit && (
        <button type="button" className="text-button" onClick={() => setLimit(limit + PAGE)}>
          Show more ({(entries.length - limit).toLocaleString()} left)
        </button>
      )}
    </>
  );
}

function Row({
  entry,
  root,
  leftOut,
  onChange,
  locked,
}: {
  entry: Entry;
  root: string;
  leftOut: readonly string[];
  onChange: (leftOut: string[]) => void;
  locked: boolean;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const out = locked || leftOut.includes(entry.url);
  const partly = !out && leftOut.some((url) => inside(url, [entry.url]));
  const path = podPath(entry.url, root);
  const name = path.split("/").filter(Boolean).at(-1) ?? path;
  return (
    <li>
      <div className="move-row">
        <label>
          <input
            type="checkbox"
            checked={!out}
            disabled={locked}
            ref={(box) => {
              if (box) box.indeterminate = partly;
            }}
            onChange={(event) => {
              // A folder's own choice replaces the ones made inside it.
              const others = leftOut.filter((url) => !inside(url, [entry.url]));
              onChange(event.target.checked ? others : [...others, entry.url]);
            }}
          />
          <span className="move-name">{entry.folder ? `${name}/` : name}</span>
        </label>
        <span className="muted">
          {entry.folder && `${count(entry.files)}, `}
          {sizeOf(entry.bytes, entry.unknown)}
        </span>
        {entry.children.length > 0 && (
          <button
            type="button"
            className="text-button"
            aria-expanded={open}
            aria-controls={id}
            aria-label={`${open ? "Close" : "Open"} ${path}`}
            onClick={() => setOpen(!open)}
          >
            {open ? "Close" : "Open"}
          </button>
        )}
      </div>
      <div id={id} hidden={!open}>
        {open && (
          <Branch
            entries={entry.children}
            root={root}
            leftOut={leftOut}
            onChange={onChange}
            locked={out}
          />
        )}
      </div>
    </li>
  );
}

/** How much moves, and the folders and files it can be narrowed to. */
export function WhatMoves({
  plan,
  root,
  leftOut,
  updatesLinks,
  onChange,
}: {
  plan: MigrationPlan;
  root: string;
  leftOut: readonly string[];
  updatesLinks: boolean;
  onChange: (leftOut: string[]) => void;
}) {
  const tree = useMemo(() => planTree(plan), [plan]);
  const { files, folders, bytes, unknown, largest } = useMemo(
    () => selection(plan, leftOut),
    [plan, leftOut],
  );
  return (
    <>
      <dl className="stats">
        <div>
          <dt>Files</dt>
          <dd>{files.toLocaleString()}</dd>
        </div>
        <div>
          <dt>Folders</dt>
          <dd>{folders.toLocaleString()}</dd>
        </div>
        <div>
          <dt>{unknown && bytes ? "Size, at least" : "Size"}</dt>
          <dd>{unknown && !bytes ? "Not known" : formatSize(bytes)}</dd>
        </div>
      </dl>
      <section className="report-item" aria-label="What to move">
        <p>
          <strong>
            {unknown && !bytes
              ? "The old pod does not say how big your files are."
              : `Your new pod needs room for ${sizeOf(bytes, unknown)}.`}
          </strong>{" "}
          Many services limit how much a pod holds. This app can’t see that limit, so check it with
          your new service. If the pod fills up, the move stops and tells you what was copied.
        </p>
        {unknown > 0 && bytes > 0 && (
          <p className="muted">
            The old pod did not say how big {count(unknown)} {unknown === 1 ? "is" : "are"}.
          </p>
        )}
        {largest && (largest.size ?? 0) >= LARGE && (
          <p className="muted">
            The largest file is {podPath(largest.sourceUrl, root)} (
            {formatSize(largest.size as number)}). Some services refuse single files this big.
          </p>
        )}
        {tree && tree.children.length > 0 && (
          <details>
            <summary>Choose what to move</summary>
            <p className="muted">
              Untick what should stay behind. Tick it again to include it in this move.
              {updatesLinks &&
                " Links to it will already point to its place in the new pod, so they work once it is moved."}
            </p>
            <Branch entries={tree.children} root={root} leftOut={leftOut} onChange={onChange} />
          </details>
        )}
        {leftOut.length > 0 && (
          <p role="status" className="muted">
            Staying behind:{" "}
            {leftOut
              .slice(0, 3)
              .map((url) => podPath(url, root))
              .join(", ")}
            {leftOut.length > 3 && ` and ${(leftOut.length - 3).toLocaleString()} more`}. You can
            change this under “Choose what to move”.
          </p>
        )}
      </section>
    </>
  );
}
