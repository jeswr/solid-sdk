// AUTHORED-BY Claude Opus 5.6
import { MAX_IMPORT_CHARS } from "@jeswr/solid-media-log";

/** Parts of an export that aren't what someone watched or read: Letterboxd's likes, lists and bin. */
const OTHER_FOLDER = /(?:^|\/)(?:__MACOSX|deleted|orphaned|likes|lists)\//i;
const MAX_FILES = 40;
const isZip = ({ name, type }: File) =>
  /\.zip$/i.test(name) || /^application\/(?:x-)?zip/.test(type);

/** The chosen files, with the lists inside a ZIP in its place: exports come as one. */
export async function unpackImports(files: readonly File[]): Promise<File[]> {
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
        const wanted = new Set(
          zipEntries(bytes)
            .entries.filter(
              ({ path, size }) =>
                /\.csv$/i.test(path) && !OTHER_FOLDER.test(path) && size <= MAX_IMPORT_CHARS,
            )
            .slice(0, MAX_FILES)
            .map(({ path }) => path),
        );
        const contents = unzipSync(bytes, {
          filter: ({ name, originalSize }) => wanted.has(name) && originalSize <= MAX_IMPORT_CHARS,
        });
        return Object.entries(contents).map(
          ([path, content]) =>
            new File([content.slice()], path.split("/").at(-1) as string, { type: "text/csv" }),
        );
      } catch {
        throw new TypeError("Couldn't open this ZIP file. Download it again.");
      }
    }),
  );
  const lists = unpacked.flat();
  if (files.length && !lists.length)
    throw new TypeError(
      "This ZIP file has no list to import. Choose the one the service gave you.",
    );
  return lists;
}
