// AUTHORED-BY Claude Opus 5.6
import type { LibraryPhoto } from "./library";

/**
 * Whether a file is already in the library: the same name, and an original of exactly the same
 * size. An original without its location is smaller than the file, so that size counts too.
 * Nothing extra is stored for this, so photos from another device are recognised as well.
 */
export async function alreadyUploaded(
  file: Pick<File, "name" | "size">,
  photos: readonly LibraryPhoto[],
  /** The size of a stored original; undefined when it can't be told. */
  measure: (url: string) => Promise<number | undefined>,
  /** The size this file has without its location. Only asked when a name matches. */
  strippedSize: () => Promise<number | undefined>,
): Promise<boolean> {
  const name = file.name.toLowerCase();
  const sizes: number[] = [];
  for (const photo of photos) {
    if (photo.readOnly || photo.name.toLowerCase() !== name) continue;
    const size = await measure(photo.contentUrl);
    if (size === file.size) return true;
    if (size !== undefined) sizes.push(size);
  }
  if (!sizes.length) return false;
  const stripped = await strippedSize();
  return stripped !== undefined && sizes.includes(stripped);
}
