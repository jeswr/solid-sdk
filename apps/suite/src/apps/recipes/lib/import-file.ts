// AUTHORED-BY Claude Opus 5.6
/** Reading files of recipes on this device: another app's export, a saved page or a note. */
import {
  fromPaprika,
  importRecipe,
  MAX_BOX_DOCUMENTS,
  type PaprikaRecipe,
  type RecipeData,
  type RecipeListing,
  type RecipeRecord,
  recipesFromSchemaOrgJsonLd,
} from "@jeswr/solid-recipe";

export interface ImportedRecipe {
  data: RecipeData;
  /** As it was in the export: not resized yet. */
  photo?: Blob | undefined;
}
export interface ImportedFile {
  recipes: ImportedRecipe[];
  /** How many recipes in the file were left out: damaged, too large, or more than fit in a box. */
  unread: number;
}
const MAX_TEXT = 5_000_000;
const MAX_EXPORT = 500_000_000;
/** One recipe with its picture, unpacked. */
const MAX_UNPACKED = 40_000_000;
/** Everything in one file, unpacked: more than an export of `MAX_EXPORT` comes to. */
const MAX_TOTAL = 1_000_000_000;
/** An entry in a ZIP's index takes at least this many bytes. */
const ENTRY_BYTES = 46;
const UNREADABLE = "That file couldn't be read. Export it again, then choose the new file.";

/** How much more of one file may be unpacked. */
interface Allowance {
  left: number;
}
async function gunzip(bytes: Uint8Array<ArrayBuffer>, allowance: Allowance): Promise<string> {
  const reader = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"))
    .getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return new Blob(parts).text();
    size += value.length;
    allowance.left -= value.length;
    if (size > MAX_UNPACKED || allowance.left < 0) {
      await reader.cancel();
      throw new TypeError("A recipe in this file is too large");
    }
    parts.push(value);
  }
}
function photoOf({ photo }: PaprikaRecipe): Blob | undefined {
  if (!photo) return undefined;
  try {
    return new Blob([Uint8Array.from(atob(photo), (char) => char.charCodeAt(0))]);
  } catch {
    return undefined;
  }
}
async function paprika(
  bytes: Uint8Array<ArrayBuffer>,
  allowance: Allowance,
): Promise<ImportedRecipe> {
  const found = fromPaprika(JSON.parse(await gunzip(bytes, allowance)));
  return { data: found.data, photo: photoOf(found) };
}
/** The entry count at the end of a ZIP, checked so that a broken one can't keep the reader busy. */
function countIsPossible(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let end = bytes.length - 22; end >= 0 && bytes.length - end <= 65_558; end--)
    if (view.getUint32(end, true) === 0x6054b50)
      return view.getUint16(end + 8, true) <= bytes.length / ENTRY_BYTES;
  return false;
}

/** The recipes in a file. Throws a message to show when there are none. */
export async function readImportFile(file: Blob, total = MAX_TOTAL): Promise<ImportedFile> {
  if (file.size > MAX_EXPORT) throw new TypeError("Choose a file smaller than 500 MB.");
  const start = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (start[0] === 0x1f && start[1] === 0x8b) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      return { recipes: [await paprika(bytes, { left: total })], unread: 0 };
    } catch {
      throw new TypeError(UNREADABLE);
    }
  }
  if (start[0] === 0x50 && start[1] === 0x4b) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!countIsPossible(bytes)) throw new TypeError(UNREADABLE);
    const { unzipSync } = await import("fflate");
    let entries: Record<string, Uint8Array>;
    // Every recipe that the file lists, whether or not it is unpacked.
    let listed = 0;
    let left = total;
    const taken = new Set<string>();
    try {
      entries = unzipSync(bytes, {
        filter: ({ name, originalSize }) => {
          if (!/\.paprikarecipe$/i.test(name) || name.startsWith("__MACOSX/")) return false;
          listed++;
          // Two entries of one name would come out as one. Sizes are checked before unpacking.
          if (
            taken.has(name) ||
            taken.size === MAX_BOX_DOCUMENTS ||
            originalSize > Math.min(MAX_UNPACKED, left)
          )
            return false;
          taken.add(name);
          left -= originalSize;
          return true;
        },
      });
    } catch {
      throw new TypeError(UNREADABLE);
    }
    const recipes: ImportedRecipe[] = [];
    const allowance = { left: total };
    for (const entry of Object.values(entries))
      try {
        recipes.push(await paprika(new Uint8Array(entry), allowance));
      } catch {
        // Counted below, with those that were never unpacked.
      }
    if (!recipes.length)
      throw new TypeError(
        "There are no Paprika recipes in that file. In Paprika, export in the Paprika Recipe Format.",
      );
    return { recipes, unread: listed - recipes.length };
  }
  if (file.size > MAX_TEXT) throw new TypeError("Choose a file smaller than 5 MB.");
  const text = await file.text();
  // A page can carry other recipes beside its own; a data file holds what someone exported.
  if (/^\s*[{[]/.test(text)) {
    const found = recipesFromSchemaOrgJsonLd(text);
    const recipes = found.slice(0, MAX_BOX_DOCUMENTS).map((data) => ({ data }));
    return { recipes, unread: found.length - recipes.length };
  }
  return { recipes: [{ data: importRecipe(text) }], unread: 0 };
}

const identity = ({ name, url }: RecipeData) => `${name.trim().toLowerCase()} ${url ?? ""}`;
/** How many recipes can still be added. Meal plans and unreadable files take up room too. */
export const roomFor = ({ recipes, plans, skipped }: Record<keyof RecipeListing, unknown[]>) =>
  Math.max(0, MAX_BOX_DOCUMENTS - recipes.length - plans.length - skipped.length);
export const FULL = `Your recipes and meal plans are at the limit of ${MAX_BOX_DOCUMENTS.toLocaleString("en")} files. Delete some before you add more.`;
/** Of the recipes picked by `fresh`, the first ones that there is room for. */
export function withinRoom(fresh: readonly boolean[], room: number): boolean[] {
  let left = room;
  return fresh.map((isNew) => isNew && left-- > 0);
}
/** Which of the imported recipes to add: those that are not in the box, and each once. */
export function newRecipes(
  imported: readonly ImportedRecipe[],
  box: readonly Pick<RecipeRecord, "data">[],
): boolean[] {
  const known = new Set(box.map(({ data }) => identity(data)));
  return imported.map(({ data }) => {
    const id = identity(data);
    const fresh = !known.has(id);
    known.add(id);
    return fresh;
  });
}
/**
 * Add recipes one after the other. Stops at the first that isn't saved, so that a lost
 * connection says so once; importing the file again carries on from there.
 */
export async function addRecipes<Saved>(
  recipes: readonly ImportedRecipe[],
  {
    shrink,
    save,
    onProgress,
    stopped,
  }: {
    shrink: (photo: Blob) => Promise<Blob>;
    /** Resolves to undefined when it failed, which the person has been told. */
    save: (data: RecipeData, picture: Blob | undefined) => Promise<Saved | undefined>;
    onProgress: (done: number) => void;
    stopped: () => boolean;
  },
): Promise<Saved[]> {
  const added: Saved[] = [];
  for (const { data, photo } of recipes) {
    if (stopped()) break;
    // A recipe without its picture is better than no recipe.
    const picture = photo && (await shrink(photo).catch(() => undefined));
    const now = new Date();
    const saved = await save({ ...data, created: data.created ?? now, modified: now }, picture);
    if (saved === undefined) break;
    added.push(saved);
    onProgress(added.length);
  }
  return added;
}
