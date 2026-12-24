// AUTHORED-BY Claude Opus 5.6
/** Reading files of recipes on this device: another app's export, a saved page or a note. */
import {
  fromPaprika,
  importRecipe,
  type PaprikaRecipe,
  type RecipeData,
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
  /** How many recipes in the file could not be read. */
  unread: number;
}
const MAX_TEXT = 5_000_000;
const MAX_EXPORT = 500_000_000;
const MAX_RECIPES = 5000;
/** One recipe with its picture, unpacked. */
const MAX_UNPACKED = 40_000_000;
/** An entry in a ZIP's index takes at least this many bytes. */
const ENTRY_BYTES = 46;
const UNREADABLE = "That file couldn't be read. Export it again, then choose the new file.";

async function gunzip(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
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
    if (size > MAX_UNPACKED) {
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
async function paprika(bytes: Uint8Array<ArrayBuffer>): Promise<ImportedRecipe> {
  const found = fromPaprika(JSON.parse(await gunzip(bytes)));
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
export async function readImportFile(file: Blob): Promise<ImportedFile> {
  if (file.size > MAX_EXPORT) throw new TypeError("Choose a file smaller than 500 MB.");
  const start = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (start[0] === 0x1f && start[1] === 0x8b) {
    try {
      return { recipes: [await paprika(new Uint8Array(await file.arrayBuffer()))], unread: 0 };
    } catch {
      throw new TypeError(UNREADABLE);
    }
  }
  if (start[0] === 0x50 && start[1] === 0x4b) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!countIsPossible(bytes)) throw new TypeError(UNREADABLE);
    const { unzipSync } = await import("fflate");
    let entries: Record<string, Uint8Array>;
    let count = 0;
    try {
      entries = unzipSync(bytes, {
        filter: ({ name, originalSize }) =>
          /\.paprikarecipe$/i.test(name) &&
          !name.startsWith("__MACOSX/") &&
          originalSize <= MAX_UNPACKED &&
          ++count <= MAX_RECIPES,
      });
    } catch {
      throw new TypeError(UNREADABLE);
    }
    const recipes: ImportedRecipe[] = [];
    let unread = 0;
    for (const entry of Object.values(entries))
      try {
        recipes.push(await paprika(new Uint8Array(entry)));
      } catch {
        unread++;
      }
    if (!recipes.length)
      throw new TypeError(
        "There are no Paprika recipes in that file. In Paprika, export in the Paprika Recipe Format.",
      );
    return { recipes, unread };
  }
  if (file.size > MAX_TEXT) throw new TypeError("Choose a file smaller than 5 MB.");
  const text = await file.text();
  // A page can carry other recipes beside its own; a data file holds what someone exported.
  if (/^\s*[{[]/.test(text))
    return {
      recipes: recipesFromSchemaOrgJsonLd(text)
        .slice(0, MAX_RECIPES)
        .map((data) => ({ data })),
      unread: 0,
    };
  return { recipes: [{ data: importRecipe(text) }], unread: 0 };
}

const identity = ({ name, url }: RecipeData) => `${name.trim().toLowerCase()} ${url ?? ""}`;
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
