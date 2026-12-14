// AUTHORED-BY Claude Fable 5.2
/**
 * TEST-ONLY reference: `slugify` of `src/core/slug.ts` exactly as it stood before it was made to
 * read its input in bounded pieces (whole-input `normalize` and `replace` calls, which keep one
 * match record per replaced run alive: a 63 MiB label of punctuation exhausted a 1 GiB heap).
 * The differential test compares the production function against it; nothing in `src/` may
 * import it.
 */

/** Lowercase, hyphenated, ASCII-only slug of up to 48 chars (may be empty). */
export function slugify(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "") // strip combining accents
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
}
