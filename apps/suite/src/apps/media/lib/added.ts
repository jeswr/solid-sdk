// AUTHORED-BY Claude Opus 5.6
import type { MediaRecord } from "@jeswr/solid-media-log";

/** When it was put on the shelf. Entries from before that was kept have only their last change. */
export const addedAt = ({ data, modified }: MediaRecord): string => data.added ?? modified ?? "";
/** The calendar day of an instant where the person is, as the item's own dates are. */
export function localDay(instant: string): string {
  const at = new Date(instant);
  if (!Number.isFinite(at.getTime())) return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}
