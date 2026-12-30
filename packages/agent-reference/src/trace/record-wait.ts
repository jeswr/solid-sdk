// AUTHORED-BY Codex GPT-6
import type { OutlineEntry } from "./types.js";

/** The end of an evaluation whose action waited for the record: it has no decision (CORE-OUT-9a). */
export const recordWait = (event: Pick<OutlineEntry, "part" | "kind" | "reason">): boolean =>
  event.part === "record" && event.kind === "record" && event.reason === "record-unavailable";
