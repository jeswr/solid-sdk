// AUTHORED-BY Claude Opus 5.6
/**
 * A trip's packing list is the lines "- [ ] Passport" and "- [x] Charger", which other apps for
 * plain text read as a checklist too. It has a field of its own. Lists were kept among the notes at
 * first, and are still read there: the next change moves them.
 */
import type { Trip } from "@jeswr/solid-trips";

export interface PackingItem {
  text: string;
  done: boolean;
}
const LINE = /^\s*[-*] \[([ xX])\][ \t]+(\S.*)$/;
export const MAX_ITEM = 200;

export function readNotes(notes: string | undefined): { text: string; packing: PackingItem[] } {
  const packing: PackingItem[] = [];
  const rest: string[] = [];
  for (const line of (notes ?? "").split(/\r?\n/)) {
    const item = LINE.exec(line);
    if (item) packing.push({ done: item[1] !== " ", text: (item[2] as string).trim() });
    else rest.push(line);
  }
  // Without a list the notes are left exactly as they are.
  return { packing, text: packing.length ? rest.join("\n").trim() : (notes ?? "") };
}
export function writeNotes(text: string, packing: readonly PackingItem[]): string | undefined {
  const list = packing.map((item) => `- [${item.done ? "x" : " "}] ${item.text}`).join("\n");
  return [text.trim(), list].filter(Boolean).join("\n\n") || undefined;
}
export interface TripWords {
  /** The notes without any list in them. */
  text: string;
  /** What another app wrote beside the list, which is kept. */
  beside: string;
  packing: readonly PackingItem[];
}
type Written = Pick<Trip, "notes" | "checklist">;
export function readWords({ notes, checklist }: Written): TripWords {
  const list = readNotes(checklist);
  const { text, packing } = readNotes(notes);
  return { text, beside: list.text, packing: [...list.packing, ...packing] };
}
export const writeWords = ({ text, beside, packing }: TripWords): Written => ({
  notes: text.trim() || undefined,
  checklist: writeNotes(beside, packing),
});
/** The items someone typed or pasted: one a line, whatever marks the lines began with. */
export function packingFrom(typed: string): PackingItem[] {
  return typed.split(/\r?\n/).flatMap((line) => {
    const known = LINE.exec(line);
    const text = (known ? (known[2] as string) : line.replace(/^\s*(?:[-*•◦]|\d+[.)])\s+/, ""))
      .trim()
      .slice(0, MAX_ITEM);
    return text ? [{ text, done: !!known && known[1] !== " " }] : [];
  });
}
