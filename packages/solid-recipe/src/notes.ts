// AUTHORED-BY Claude Opus 5.6
/**
 * The cook's own notes. The model has no field for them, so they are the last part of the method,
 * under a "Notes:" line: any other app shows them there, where a person would have written them.
 * Only the last line that is exactly that starts them. Anything else like it is a step: a method
 * can say "Note:" in the middle, and the steps after it still have to be done.
 */
const HEADING = "Notes:";

export interface MethodAndNotes {
  method: string[];
  notes: string[];
}
/** The steps to follow, and the notes after them. */
export function splitNotes(instructions: readonly string[]): MethodAndNotes {
  const at = instructions.lastIndexOf(HEADING);
  return at < 0
    ? { method: [...instructions], notes: [] }
    : { method: instructions.slice(0, at), notes: instructions.slice(at + 1) };
}
/**
 * The method with these notes at its end, which `splitNotes` takes apart again. A method with a
 * "Notes:" line of its own gets the heading even without notes, so that its steps stay steps.
 */
export function joinNotes(method: readonly string[], notes: readonly string[]): string[] {
  const all = notes.map((line) => line.trim()).filter(Boolean);
  return all.length || method.includes(HEADING) ? [...method, HEADING, ...all] : [...method];
}
