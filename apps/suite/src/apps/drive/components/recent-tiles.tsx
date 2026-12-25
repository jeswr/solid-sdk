// AUTHORED-BY Claude Opus 5.6
"use client";
/**
 * The files changed last, as pictures above My Drive. They come from the walk that measures
 * how much space Drive uses, so the first page asks the storage for nothing extra.
 */
import { nameOf } from "../lib/files/paths";
import { formatModified } from "../lib/view/view";
import { useDrive } from "../state/drive-context";
import { useStaying } from "../state/leaving";
import { useDriveSurvey } from "../state/survey";
import { useDriveActions, useDriveUi } from "../state/ui";
import { Thumbnail } from "./thumbnail";

/** Fewer than this and the list below says it all. */
const LEAST = 3;
const SHOWN = 5;

export function RecentTiles() {
  const { survey, failed } = useDriveSurvey();
  const { client, driveRoot } = useDrive();
  const actions = useDriveActions();
  const ui = useDriveUi();
  const recent = useStaying(client, survey?.recent)?.slice(0, SHOWN) ?? [];
  if (survey ? recent.length < LEAST : failed) return null;
  return (
    <section className="drv-quick" aria-label="Recently changed" aria-busy={!survey}>
      <ul>
        {survey
          ? recent.map((item) => (
              <li key={item.url}>
                <button
                  type="button"
                  className="drv-quick-tile"
                  onClick={() => actions.open(item, recent, ui.setPreview)}
                >
                  <Thumbnail item={item} place="card" />
                  <span className="drv-quick-name">{item.name}</span>
                  <span className="drv-quick-meta">
                    {formatModified(item.modified)}
                    {item.folder === driveRoot ? "" : ` · ${nameOf(item.folder)}`}
                  </span>
                </button>
              </li>
            ))
          : // The row keeps its height, so the list below does not jump.
            Array.from({ length: SHOWN }, (_, n) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: identical placeholders
              <li key={n} className="drv-quick-tile drv-quick-wait" />
            ))}
      </ul>
    </section>
  );
}
