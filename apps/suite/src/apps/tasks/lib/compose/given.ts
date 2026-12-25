// AUTHORED-BY Claude Opus 5.6
/** What an address may bring for a new task, as in `?create=task&title=…&description=…`. */
export const GIVEN_PARAMS = ["title", "description"] as const;
const TITLE_LIMIT = 500;
const DESCRIPTION_LIMIT = 10_000;

/** Cut without leaving half of a character that takes two places. */
const cut = (text: string, limit: number) => text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, "");

/**
 * The words an address brings for a new task. Anyone can write an address, so they are plain text,
 * cut to size, and only ever fill the form.
 */
export function givenTask(
  params: Pick<URLSearchParams, "get">,
): { title: string; description: string } | undefined {
  const title = cut((params.get("title") ?? "").replace(/[\s\p{Cc}]+/gu, " ").trim(), TITLE_LIMIT);
  const description = cut(
    (params.get("description") ?? "")
      .replace(/\r\n?/g, "\n")
      .replace(/[^\P{Cc}\n\t]/gu, "")
      .trim(),
    DESCRIPTION_LIMIT,
  );
  return title || description ? { title, description } : undefined;
}
