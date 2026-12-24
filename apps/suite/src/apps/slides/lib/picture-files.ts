// AUTHORED-BY Claude Opus 5.6
/** Pictures dropped, pasted or chosen from this device. */
export const PICTURE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
export const PICTURE_LIMIT = 10 * 1024 * 1024;

/** While dragging, browsers say only that there are files and of which type. */
export function offersPictures(data: Pick<DataTransfer, "items" | "types"> | null): boolean {
  if (!data?.types.includes("Files")) return false;
  const items = Array.from(data.items);
  return !items.length || items.some((item) => item.type.startsWith("image/"));
}
export function pictureFiles(data: Pick<DataTransfer, "files"> | null): File[] {
  return Array.from(data?.files ?? []).filter((file) => file.type.startsWith("image/"));
}
/** Why a file can't go on a slide, in words, or undefined if it can. */
export function pictureProblem(file: Pick<File, "name" | "type" | "size">): string | undefined {
  if (!PICTURE_TYPES.includes(file.type))
    return `“${file.name}” can't be added. Choose a PNG, JPEG, WebP or GIF picture.`;
  if (file.size > PICTURE_LIMIT)
    return `“${file.name}” is too large. Choose a picture smaller than 10 MB.`;
}
