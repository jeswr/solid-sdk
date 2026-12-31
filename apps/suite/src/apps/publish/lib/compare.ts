// AUTHORED-BY GPT-6.3 Astra
import { openBody, type SourcePiece } from "./body/parse";
import { type EditorDraft, FIELDS } from "./editor";

export type Choice = "mine" | "other" | "both";
export interface Difference {
  field: keyof EditorDraft;
  choice?: Choice;
  combined?: string;
}

const raw = (piece: SourcePiece) => piece.source + piece.gap;
function pieces(text: string) {
  const parts = openBody(text).pieces;
  // Definitions can change a link elsewhere. Never normalise away any whitespace either.
  if (parts.some((part) => part.kind === "definition") || parts.map(raw).join("") !== text)
    return undefined;
  return parts;
}

/** A contiguous run of whole blocks changed by one writer, with its original spelling. */
function edit(before: SourcePiece[], after: SourcePiece[]) {
  const initial = before.map(raw);
  const next = after.map(raw);
  const end = Math.min(before.length, after.length);
  let from = 0;
  let tail = 0;
  while (from < end && initial[from] === next[from]) from++;
  while (tail < end - from && initial.at(-tail - 1) === next.at(-tail - 1)) tail++;
  return { from, to: before.length - tail, parts: after.slice(from, after.length - tail) };
}

function combineBody(base: string, mine: string, other: string) {
  const start = pieces(base);
  const a = pieces(mine);
  const b = pieces(other);
  if (!start || !a || !b) return;
  const left = edit(start, a);
  const right = edit(start, b);
  const [first, last] =
    left.from < right.from ? ([left, right] as const) : ([right, left] as const);
  if (first.from === last.from || first.to > last.from) return;
  const joined = [
    ...start.slice(0, first.from),
    ...first.parts,
    ...start.slice(first.to, last.from),
    ...last.parts,
    ...start.slice(last.to),
  ];
  const text = joined.map(raw).join("");
  // The boundary between two edits must still mean exactly what each writer saw.
  const blocks = (parts: SourcePiece[]) => JSON.stringify(parts.flatMap((part) => part.blocks));
  if (blocks(openBody(text).pieces) === blocks(joined)) return text;
}

/** Suggestions for review only. No decision is made about overlapping edits or an unknown base. */
export function compareDrafts(
  base: EditorDraft | undefined,
  mine: EditorDraft,
  other: EditorDraft,
) {
  const differences: Difference[] = [];
  for (const field of FIELDS) {
    if (mine[field] === other[field]) continue;
    if (base && base[field] === other[field]) differences.push({ field, choice: "mine" });
    else if (base && base[field] === mine[field]) differences.push({ field, choice: "other" });
    else {
      const combined =
        base && field === "body" ? combineBody(base.body, mine.body, other.body) : undefined;
      differences.push(combined === undefined ? { field } : { field, choice: "both", combined });
    }
  }
  return differences;
}
