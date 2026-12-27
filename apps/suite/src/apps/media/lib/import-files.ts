// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { MAX_IMPORT_CHARS } from "@jeswr/solid-media-log";

/** Parts of an export that aren't what someone watched or read: Letterboxd's likes and bin. */
const OTHER_FOLDER = /(?:^|\/)(?:__MACOSX|deleted|orphaned|likes)\//i;
const MAX_FILES = 40;
/** Letterboxd has a file for every list, each as small as its longest list would be here. */
const LIST_FOLDER = /(?:^|\/)lists\//i;
const MAX_LISTS = 200;
const MAX_LIST_BYTES = 512 * 1024;
const isZip = ({ name, type }: File) =>
  /\.zip$/i.test(name) || /^application\/(?:x-)?zip/.test(type);

export interface UnpackedImports {
  files: File[];
  /** The names of lists inside a ZIP that are too large to be read. */
  tooLarge: string[];
  /** Can be read separately, outside the archive. */
  separate?: ReadonlySet<string>;
}
class ArchiveProblem extends TypeError {}
const nameOf = (path: string) => path.split("/").at(-1) as string;

/** The chosen files, with the lists inside a ZIP in its place: exports come as one. */
export async function unpackImports(files: readonly File[]): Promise<UnpackedImports> {
  const tooLarge: string[] = [];
  const separate = new Set<string>();
  const unpacked = await Promise.all(
    files.map(async (file) => {
      if (!isZip(file)) return [file];
      // Loaded for a ZIP alone; it also counts what is inside before anything is unpacked.
      const [{ unzipSync }, { ZIP_LIMIT, zipEntries }] = await Promise.all([
        import("fflate"),
        import("@/apps/drive/lib/preview/zip"),
      ]);
      if (file.size > ZIP_LIMIT) throw new TypeError("Choose a ZIP file smaller than 50 MB");
      const bytes = new Uint8Array(await file.arrayBuffer());
      try {
        const { entries, total } = zipEntries(bytes);
        const lists = entries.filter(
          ({ path }) => /\.csv$/i.test(path) && !OTHER_FOLDER.test(path),
        );
        // unzipSync returns a map by path and would silently drop the earlier copy.
        if (new Set(lists.map(({ path }) => path)).size !== lists.length)
          throw new ArchiveProblem(
            "Two CSV files have the same path in this ZIP. Choose them separately.",
          );
        const wanted = new Set<string>();
        let collections = 0;
        for (const { path, size } of lists) {
          const collection = LIST_FOLDER.test(path);
          if (size > (collection ? MAX_LIST_BYTES : MAX_IMPORT_CHARS)) {
            tooLarge.push(nameOf(path));
            if (size <= MAX_IMPORT_CHARS) separate.add(nameOf(path));
          } else {
            wanted.add(path);
            if (collection) collections++;
          }
        }
        // The ZIP preview only keeps the first 500 names. Never present a truncated selection
        // as if it contained every list.
        if (
          total > entries.length ||
          collections > MAX_LISTS ||
          wanted.size - collections > MAX_FILES
        )
          throw new ArchiveProblem(
            "This ZIP has too many files. Unzip it and choose the CSV files in smaller groups.",
          );
        const contents = unzipSync(bytes, {
          filter: ({ name, originalSize }) =>
            wanted.has(name) &&
            originalSize <= (LIST_FOLDER.test(name) ? MAX_LIST_BYTES : MAX_IMPORT_CHARS),
        });
        return Object.entries(contents).map(
          ([path, content]) => new File([content.slice()], nameOf(path), { type: "text/csv" }),
        );
      } catch (error) {
        if (error instanceof ArchiveProblem) throw error;
        throw new TypeError("Couldn't open this ZIP file. Download it again.");
      }
    }),
  );
  const lists = unpacked.flat();
  if (files.length && !lists.length && !tooLarge.length)
    throw new TypeError(
      "This ZIP file has no list to import. Choose the one the service gave you.",
    );
  return { files: lists, tooLarge, ...(separate.size ? { separate } : {}) };
}
