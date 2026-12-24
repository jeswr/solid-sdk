// AUTHORED-BY Claude Opus 5.6
// Drop-down lists and tick boxes: what goes on the list, and which cells can take a tick.

import { CHOICE_COLOURS } from "./choice-colours";

export interface Choice {
  value: string;
  /** Empty for none. */
  color: string;
}
const TURNS = Object.values(CHOICE_COLOURS).filter(Boolean);
export const nextColour = (at: number) => TURNS[at % TURNS.length] as string;

export const MOST_CHOICES = 500;

/** The list to offer first: what the cells hold, each once, in the order they come. */
export function choicesFrom(texts: readonly string[]): Choice[] {
  const seen = new Map<string, Choice>();
  for (const text of texts) {
    const value = text.trim();
    if (value && !seen.has(value) && seen.size < 50)
      seen.set(value, { value, color: nextColour(seen.size) });
  }
  return [...seen.values()];
}

/** The list as it is kept: no empty or repeated lines. */
export function tidyChoices(choices: readonly Choice[]): Choice[] {
  const kept = new Map<string, Choice>();
  for (const { value, color } of choices) {
    const text = value.trim();
    if (text && !kept.has(text)) kept.set(text, { value: text, color });
  }
  return [...kept.values()];
}

/** Rows that come one after another, as few ranges as there can be. */
export function runs(rows: readonly number[]): { start: number; end: number }[] {
  const found: { start: number; end: number }[] = [];
  for (const row of rows) {
    const last = found.at(-1);
    if (last && row === last.end + 1) last.end = row;
    else found.push({ start: row, end: row });
  }
  return found;
}

/** Whether a cell is empty or already says yes or no, so that a tick box loses nothing. */
export const takesTick = (value: unknown) =>
  value === null || value === undefined || /^(?:|true|false|0|1)$/i.test(String(value));
