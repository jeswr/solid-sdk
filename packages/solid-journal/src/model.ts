// AUTHORED-BY Codex (GPT-6.1 Sol)
import { DataFactory } from "n3";
import { type EntryData, entities } from "./generated/model.js";

export type { EntryData } from "./generated/model.js";
export type Mood = NonNullable<EntryData["mood"]>;
export const MOODS = [
  "awful",
  "bad",
  "okay",
  "good",
  "great",
] as const satisfies readonly NonNullable<EntryData["mood"]>[];
export const ENTRY_CLASS = "https://jeswr.org/ns/journal#Entry";
export const entryEntity = entities.Entry;

/**
 * What the pod holds for an entry without words. The entry shape needs some text, and other apps
 * show it, so it says what it means. Here such an entry has an empty `text`.
 */
export const NO_WORDS = "(No words)";
/** Give an entry of only photos, a title, a mood or other details the text its shape needs. */
function withText(data: EntryData, photos: number): EntryData {
  if (data.text.trim()) return data;
  const { title, mood, location, weather, tags = [], images = [] } = data;
  const rest = photos || images.length || mood;
  return rest || [title, location, weather, ...tags].some((value) => value?.trim())
    ? { ...data, text: NO_WORDS }
    : data;
}
/** An entry as the pod has it, with an empty `text` when it has no words. */
export const fromStored = (data: EntryData): EntryData =>
  data.text === NO_WORDS ? { ...data, text: "" } : data;

/**
 * The generated writer drops invalid fields; refuse an invalid required record before I/O.
 * `photos` is how many are still to be uploaded: they are enough for an entry without words.
 */
export function validateEntry(data: EntryData, photos = 0): EntryData {
  const url = "https://journal.invalid/validation.ttl";
  // Give a friendly error instead of the generated optional-enum writer's silent drop.
  if (data.mood !== undefined && !MOODS.includes(data.mood))
    throw new TypeError("Choose a mood from the list");
  const store = entryEntity.build(url, withText(data, photos));
  const images = new entryEntity.Wrapper(entryEntity.subject(url), store, DataFactory).images;
  if (data.images?.some((image) => !images.has(image)))
    throw new TypeError("Use a valid HTTP(S) link for every photo");
  const parsed = entryEntity.parse(url, store);
  if (!parsed) throw new TypeError("Write some words and choose a valid date");
  return fromStored(parsed);
}

export async function serializeEntry(url: string, data: EntryData): Promise<string> {
  const store = entryEntity.build(url, withText(validateEntry(data), 0));
  // Codegen emits one canonical type; add the standard superclass through its typed accessor.
  new entryEntity.Wrapper(entryEntity.subject(url), store, DataFactory).types.add(
    "http://schema.org/CreativeWork",
  );
  return entryEntity.storeToTurtle(store);
}
