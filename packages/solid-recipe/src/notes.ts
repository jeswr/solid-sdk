// AUTHORED-BY Claude Opus 5.6
/**
 * The cook's own notes. The model has no field for them, so they are the last part of the method,
 * under a "Notes:" line: any other app shows them there, where a person would have written them.
 */
const NOTES = /^(?:(?:my|cook['’]?s|recipe) )?notes?:$/i;

export interface MethodAndNotes {
  method: string[];
  notes: string[];
}
/** The steps to follow, and the notes after them. */
export function splitNotes(instructions: readonly string[]): MethodAndNotes {
  const at = instructions.findIndex((line) => NOTES.test(line.trim()));
  return at < 0
    ? { method: [...instructions], notes: [] }
    : { method: instructions.slice(0, at), notes: instructions.slice(at + 1) };
}
/** The method with these notes at its end. Notes already in `method` come first. */
export function joinNotes(method: readonly string[], notes: readonly string[]): string[] {
  const { method: steps, notes: before } = splitNotes(method);
  const all = [...before, ...notes].map((line) => line.trim()).filter(Boolean);
  return all.length ? [...steps, "Notes:", ...all] : steps;
}
