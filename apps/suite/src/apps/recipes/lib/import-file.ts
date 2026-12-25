// AUTHORED-BY Claude Opus 5.6
/**
 * The recipes in files that a person chose: one recipe, or a whole collection from another app.
 *
 * The files are untrusted. Sizes and counts are bounded, HTML is parsed into a document that is
 * never shown and never loads anything, and a picture is only ever a file beside its recipe.
 */
import {
  type FoundPicture,
  type FoundRecipe,
  type FoundRecipes,
  fromRecipeKeeper,
  importRecipe,
  MAX_BOX_DOCUMENTS,
  type RecipeData,
  RecipeInputError,
  recipesFromJson,
  type UnreadRecipe,
} from "@jeswr/solid-recipe";
import {
  gunzip,
  ImportError,
  listZip,
  packedAs,
  readEntry,
  type Spend,
  type ZipEntry,
} from "./import-zip";

const MB = 1024 * 1024;
export const IMPORT_LIMITS = {
  /** What a recipe box can show at once. */
  recipes: MAX_BOX_DOCUMENTS,
  /** The files themselves. They stay on the disk and are read a part at a time. */
  file: 2_048 * MB,
  /** One recipe with its photo inside, or one document that lists many. */
  document: 64 * MB,
  picture: 32 * MB,
  /** Everything that is unpacked while looking for recipes. */
  total: 4_096 * MB,
};
export type ImportLimits = typeof IMPORT_LIMITS;

export interface ImportItem {
  data: RecipeData;
  problems: string[];
  /** The photo that came with it, read when it is needed. */
  picture?: () => Promise<Blob>;
}
export interface Collection {
  items: ImportItem[];
  unread: UnreadRecipe[];
}
export interface ReadOptions {
  signal?: AbortSignal;
  /** How much of the files has been looked at, from 0 to 1. */
  onProgress?: (share: number) => void;
  limits?: ImportLimits;
}

const RECIPE_FILE = /\.(?:paprikarecipe|melarecipe|json|jsonld|html?|zip)$/i;
/** What the photo beside a recipe is called by Nextcloud Cookbook, Tandoor and Mealie. */
const PHOTO = /^(?:images\/)?(?:full|image|original)\.(?:jpe?g|png|webp|gif|avif|heic)$/i;

function fromBase64(text: string): Blob {
  const binary = atob(text.replace(/\s+/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let at = 0; at < binary.length; at++) bytes[at] = binary.charCodeAt(at);
  return new Blob([bytes]);
}

/** The marked parts of each recipe on a page that Recipe Keeper wrote. */
function recipeKeeper(page: Document): FoundRecipe[] {
  return [...page.querySelectorAll(".recipe-details")].map((part) => {
    // The names are the file's own, so they mustn't find what every object has.
    const fields: Record<string, string[]> = Object.create(null);
    for (const element of part.querySelectorAll("[itemprop]")) {
      const name = element.getAttribute("itemprop") as string;
      fields[name] ??= [];
      const rows = [...element.querySelectorAll("p, li")];
      const link = element.querySelector("a[href]")?.getAttribute("href");
      const values =
        element.getAttribute("content") !== null
          ? [element.getAttribute("content")]
          : name === "recipeSource" && link
            ? [link]
            : (rows.length ? rows : [element]).map((row) => row.textContent);
      for (const value of values) if (value?.trim()) fields[name].push(value.trim());
    }
    const photo = part.querySelector("img[src]")?.getAttribute("src");
    return fromRecipeKeeper({ ...fields, ...(photo && { photo: [photo] }) });
  });
}
function fromHtml(html: string): FoundRecipes {
  const page = new DOMParser().parseFromString(html, "text/html");
  const kept = recipeKeeper(page);
  if (kept.length) return { recipes: kept, unread: [] };
  const all: FoundRecipes = { recipes: [], unread: [] };
  for (const script of page.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const { recipes, unread } = recipesFromJson(JSON.parse(script.textContent as string));
      all.recipes.push(...recipes);
      all.unread.push(...unread);
    } catch {
      // A broken block must not hide the others.
    }
  }
  return all;
}
function fromText(text: string): FoundRecipes {
  const start = text.trimStart().charAt(0);
  if (start === "<") return fromHtml(text);
  try {
    return recipesFromJson(JSON.parse(text));
  } catch {
    throw new ImportError("Part of it is missing. Export it again and try that.");
  }
}

/** Reads a document, and again when its photo is needed. */
type Load = (spend?: Spend) => Promise<Blob>;
/** Where a recipe's photo can be: named by the recipe, or beside it. */
interface Beside {
  find(path: string | undefined, alone: boolean): (() => Promise<Blob>) | undefined;
}
const NOTHING_BESIDE: Beside = { find: () => undefined };

export async function readCollection(
  files: readonly File[],
  { signal, onProgress, limits = IMPORT_LIMITS }: ReadOptions = {},
): Promise<Collection> {
  const result: Collection = { items: [], unread: [] };
  let budget = limits.total;
  // Counted while unpacking, so that what is refused in the end has been counted too.
  const spend: Spend = (bytes) => {
    budget -= bytes;
    if (budget < 0) throw new ImportError("There is too much in it to unpack.");
  };

  const tooMany = (left: number) =>
    `Only the first ${limits.recipes.toLocaleString("en")} recipes can be read at once. ${left.toLocaleString("en")} more ${left === 1 ? "was" : "were"} left out.`;
  /** The recipes of one document. */
  async function take(load: Load, beside: Beside, loose: boolean) {
    const text = await (await load(spend)).text();
    let found: FoundRecipes;
    // A page or note with one recipe in plain words, as when it is pasted.
    const words = () => ({
      recipes: [{ data: importRecipe(text), problems: [] }],
      unread: [],
    });
    if (loose && !/^\s*[<{[]/.test(text)) found = words();
    else {
      found = fromText(text);
      if (loose && !found.recipes.length && !found.unread.length && /^\s*</.test(text))
        found = words();
    }
    const alone = found.recipes.length === 1;
    result.unread.push(...found.unread);
    for (const [index, { data, problems, picture }] of found.recipes.entries()) {
      if (result.items.length >= limits.recipes)
        throw new ImportError(tooMany(found.recipes.length - index));
      result.items.push({ data, problems, ...pictureOf(picture, alone, load, beside) });
    }
  }
  function pictureOf(
    picture: FoundPicture | undefined,
    alone: boolean,
    load: Load,
    beside: Beside,
  ): Pick<ImportItem, "picture"> {
    if (picture && "base64" in picture) {
      const { base64 } = picture;
      // A photo inside the recipe's own file is read again later, not held for the whole import.
      if (!alone) return { picture: async () => fromBase64(base64) };
      return {
        picture: async () => {
          const again = fromText(await (await load()).text()).recipes;
          return fromBase64(
            again.map(({ picture }) => (picture as { base64: string }).base64).join(""),
          );
        },
      };
    }
    const file = beside.find(picture?.path, alone);
    return file ? { picture: file } : {};
  }

  async function takeZip(file: Blob, nested: boolean, progress: (share: number) => void) {
    const entries = await listZip(file);
    const byName = new Map(entries.map((entry) => [entry.name.toLowerCase(), entry]));
    const reading = entries.filter(
      ({ name }) => RECIPE_FILE.test(name) && !(nested && /\.zip$/i.test(name)),
    );
    for (const [index, entry] of reading.entries()) {
      signal?.throwIfAborted();
      const load: Load = async (spend) => {
        const part = await readEntry(file, entry, limits.document, spend);
        return (await packedAs(part)) === "gzip" ? gunzip(part, limits.document, spend) : part;
      };
      const name = entry.name.split("/").at(-1) as string;
      try {
        if (/\.zip$/i.test(name)) await takeZip(await load(spend), true, () => {});
        else await take(load, besideOf(file, entry, byName), false);
      } catch (error) {
        report(name.replace(/\.\w+$/, ""), error);
      }
      progress((index + 1) / reading.length);
      const left = reading.length - index - 1;
      if (!left) return;
      if (result.items.length >= limits.recipes) throw new ImportError(tooMany(left));
      if (budget < 0)
        throw new ImportError(
          `There is too much in it to unpack. ${left.toLocaleString("en")} more ${left === 1 ? "file was" : "files were"} left out.`,
        );
    }
  }
  function besideOf(file: Blob, { name }: ZipEntry, byName: Map<string, ZipEntry>): Beside {
    const folder = name.slice(0, name.lastIndexOf("/") + 1).toLowerCase();
    return {
      find(path, alone) {
        const wanted = path?.replace(/^(?:\.?\/)+/, "").toLowerCase();
        const entry =
          (wanted && (byName.get(folder + wanted) ?? byName.get(wanted))) ||
          (alone &&
            [...byName].find(
              ([other]) => other.startsWith(folder) && PHOTO.test(other.slice(folder.length)),
            )?.[1]);
        return entry ? () => readEntry(file, entry, limits.picture) : undefined;
      },
    };
  }
  function report(name: string, error: unknown) {
    signal?.throwIfAborted();
    result.unread.push({
      name,
      problem:
        error instanceof ImportError || error instanceof RecipeInputError
          ? error.message
          : "It couldn't be opened. Try choosing it again.",
    });
  }

  for (const [index, file] of files.entries()) {
    signal?.throwIfAborted();
    const progress = (share: number) => onProgress?.((index + share) / files.length);
    try {
      if (file.size > limits.file) throw new ImportError("It is larger than 2 GB.");
      const packed = await packedAs(file);
      if (packed === "zip") await takeZip(file, false, progress);
      else {
        const load: Load = async (spend) => {
          if (packed) return gunzip(file, limits.document, spend);
          if (file.size > limits.document) throw new ImportError("It is too large.");
          spend?.(file.size);
          return file;
        };
        await take(load, NOTHING_BESIDE, true);
      }
    } catch (error) {
      report(file.name, error);
    }
    progress(1);
  }
  return result;
}
