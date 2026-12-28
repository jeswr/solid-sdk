// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, Progress } from "@jeswr/suite-ui";
import { useSyncExternalStore } from "react";
import type { ImportRun } from "../state/import-run";
import { count } from "./import-review";

export const useRun = (run: ImportRun) =>
  useSyncExternalStore(run.subscribe, run.getSnapshot, run.getSnapshot);

/** While a collection is added, and what became of it when that isn't simply "all of it". */
export function ImportProgress({
  run,
  offline,
  onHide,
  onUndo,
  onDone,
}: {
  run: ImportRun;
  offline: boolean;
  onHide: () => void;
  onUndo: () => void;
  onDone: () => void;
}) {
  const { busy, done, total, added, failed, left, withoutPhoto } = useRun(run);
  if (busy)
    return (
      <div className="recipes-adding">
        <p>
          Adding {Math.min(done + 1, total).toLocaleString()} of {count(total, "recipe")}
        </p>
        <Progress value={done} max={total} aria-label="Adding recipes" />
        <p className="recipes-muted">You can carry on in Recipes meanwhile. Keep this page open.</p>
        <div className="recipes-form-footer">
          <Button variant="ghost" onClick={run.stop}>
            Stop
          </Button>
          <Button onClick={onHide}>Carry on in Recipes</Button>
        </div>
      </div>
    );
  const missing = failed.length + left;
  return (
    <div className="recipes-adding">
      <p role="status">
        <strong>
          {missing
            ? `Added ${added.length.toLocaleString()} of ${count(added.length + missing, "recipe")}.`
            : `Added ${count(added.length, "recipe")}.`}
        </strong>
      </p>
      {failed.length > 0 && (
        <section>
          <h3>These were not added</h3>
          <ul>
            {failed.map(({ name, reason }, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the list changes as a whole, and names repeat
              <li key={index}>
                <strong>{name}</strong> {reason}
              </li>
            ))}
          </ul>
        </section>
      )}
      {left > 0 && <p>{count(left, "recipe")} had not been started.</p>}
      {withoutPhoto.length > 0 && (
        <section>
          <h3>Added, but their photo couldn't be opened</h3>
          <ul>
            {withoutPhoto.map((name, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the list changes as a whole, and names repeat
              <li key={index}>{name}</li>
            ))}
          </ul>
        </section>
      )}
      <div className="recipes-form-footer">
        {added.length > 0 && (
          <Button variant="ghost" onClick={onUndo}>
            Undo
          </Button>
        )}
        <Button variant={missing ? "outline" : "default"} onClick={onDone}>
          Done
        </Button>
        {missing > 0 && (
          <Button disabled={offline} onClick={() => void run.retry()}>
            {failed.length ? "Try again" : "Add the rest"}
          </Button>
        )}
      </div>
    </div>
  );
}

/** One line in the page while the dialog is out of the way. */
export function ImportStrip({ run, onShow }: { run: ImportRun; onShow: () => void }) {
  const { busy, done, total, added, failed, left } = useRun(run);
  return (
    <div className="recipes-notice recipes-strip">
      {busy ? (
        <>
          <span>
            Adding {Math.min(done + 1, total).toLocaleString()} of {count(total, "recipe")}
          </span>
          <Progress value={done} max={total} aria-label="Adding recipes" />
        </>
      ) : (
        <span>
          Added {added.length.toLocaleString()} of{" "}
          {count(added.length + failed.length + left, "recipe")}
        </span>
      )}
      <Button variant="outline" size="sm" onClick={onShow}>
        Show
      </Button>
    </div>
  );
}
