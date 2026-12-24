// AUTHORED-BY Claude Opus 5.6
/**
 * Every recipe in one ZIP file: a schema.org document that other recipe apps read, and the photos
 * that are in the pod. The import reads it back whole. Photos on other websites stay addresses.
 */
import { type RecipeData, toSchemaOrgJsonLd } from "@jeswr/solid-recipe";
import { strToU8, Zip, ZipDeflate, ZipPassThrough } from "fflate";

const TOGETHER = 6;
const TYPES: Record<string, string> = {
  "image/webp": "webp",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/avif": "avif",
};

export interface RecipeExport {
  file: Blob;
  /** Recipes whose photo couldn't be read, so that it is not in the file. */
  withoutPhoto: string[];
}
export async function exportRecipes(
  recipes: readonly RecipeData[],
  photo: { owned(url: string): boolean; read(url: string): Promise<Blob> },
): Promise<RecipeExport> {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const zip = new Zip((_error, chunk) => {
    chunks.push(chunk as Uint8Array<ArrayBuffer>);
  });
  const withoutPhoto: string[] = [];
  const names: (string | undefined)[] = [];
  // A duplicate shares its picture with the original.
  const files = new Map<string, Promise<string>>();
  const add = async (url: string, index: number) => {
    const picture = await photo.read(url);
    const name = `photos/${index + 1}.${TYPES[picture.type.split(";")[0] as string] ?? "img"}`;
    const bytes = new Uint8Array(await picture.arrayBuffer());
    const file = new ZipPassThrough(name);
    zip.add(file);
    file.push(bytes, true);
    return name;
  };
  const queue = recipes.entries();
  await Promise.all(
    Array.from({ length: TOGETHER }, async () => {
      for (const [index, { name, image }] of queue) {
        if (image && photo.owned(image)) {
          const file = files.get(image) ?? add(image, index);
          files.set(image, file);
          try {
            names[index] = await file;
          } catch {
            withoutPhoto.push(name);
          }
        }
      }
    }),
  );
  const data = recipes.map((recipe) =>
    // An address in the pod means nothing to anyone else.
    recipe.image && photo.owned(recipe.image) ? { ...recipe, image: undefined } : recipe,
  );
  const list = new ZipDeflate("recipes.json");
  zip.add(list);
  list.push(strToU8(JSON.stringify(toSchemaOrgJsonLd(data, names), null, 1)), true);
  zip.end();
  return { file: new Blob(chunks, { type: "application/zip" }), withoutPhoto };
}
