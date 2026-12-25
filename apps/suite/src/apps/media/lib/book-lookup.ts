// AUTHORED-BY Claude Opus 5.6
/**
 * Details of books from Open Library, the Internet Archive's free catalogue. It is asked only
 * after the person has agreed, once for each press of a button, and is sent the words to look for
 * and nothing else: no account, no cookies and not the page they came from. Answers are kept while
 * the page is open, so the same question is asked once. https://openlibrary.org/developers/api
 */
const SEARCH = "https://openlibrary.org/search.json";
const COVERS = "https://covers.openlibrary.org/b/id/";
const FIELDS = "key,title,author_name,first_publish_year,cover_i,number_of_pages_median";
const SHOWN = 6;
const TIMEOUT = 15_000;
const MAX_KEPT = 50;
const MAX_COVER_BYTES = 5 * 1024 * 1024;

export interface BookMatch {
  /** The book's page on Open Library. */
  address: string;
  title: string;
  creator?: string;
  year?: number;
  cover?: number;
  /** How long its editions usually are. */
  pages?: number;
}
function match(value: unknown): BookMatch | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const {
    key,
    title,
    author_name,
    first_publish_year,
    cover_i,
    number_of_pages_median: pages,
  } = value as Record<string, unknown>;
  if (typeof key !== "string" || !/^\/works\/OL\d+W$/.test(key)) return undefined;
  if (typeof title !== "string" || !title.trim()) return undefined;
  const authors = Array.isArray(author_name)
    ? author_name.filter((name) => typeof name === "string" && name.trim())
    : [];
  return {
    address: `https://openlibrary.org${key}`,
    title: title.trim().slice(0, 500),
    ...(authors.length ? { creator: authors.slice(0, 3).join(", ").slice(0, 500) } : {}),
    ...(Number.isInteger(first_publish_year) &&
    (first_publish_year as number) >= 1000 &&
    (first_publish_year as number) <= 9999
      ? { year: first_publish_year as number }
      : {}),
    ...(Number.isSafeInteger(cover_i) && (cover_i as number) > 0
      ? { cover: cover_i as number }
      : {}),
    ...(Number.isInteger(pages) && (pages as number) > 0 && (pages as number) < 100_000
      ? { pages: pages as number }
      : {}),
  };
}

export function bookLookup(request: typeof fetch = (input, init) => fetch(input, init)) {
  const kept = new Map<string, BookMatch[]>();
  const ask = (url: string) =>
    request(url, {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(TIMEOUT),
    });
  return {
    /** Up to six books for a title, and its author where that is known. */
    async search(title: string, author = ""): Promise<BookMatch[]> {
      const words = [title, author]
        .map((part) => part.trim())
        .filter(Boolean)
        .join(" ")
        .slice(0, 300);
      const url = `${SEARCH}?${new URLSearchParams({ q: words, fields: FIELDS, limit: String(SHOWN) })}`;
      const known = kept.get(url);
      if (known) return known;
      let response: Response;
      try {
        response = await ask(url);
      } catch {
        throw new Error("Couldn't reach Open Library. You can still type the details yourself.");
      }
      if (response.status === 429 || response.status === 503)
        throw new Error("Open Library is busy. Wait a minute, or type the details yourself.");
      let docs: unknown;
      try {
        if (!response.ok) throw new Error(String(response.status));
        ({ docs } = (await response.json()) as { docs?: unknown });
        if (!Array.isArray(docs)) throw new Error("No list");
      } catch {
        throw new Error("Open Library didn't answer properly. You can type the details yourself.");
      }
      const found = (docs as unknown[]).map(match).filter((book) => book !== undefined);
      if (kept.size >= MAX_KEPT) kept.clear();
      kept.set(url, found);
      return found;
    },
    /** The bytes of a cover, to keep a copy of; Open Library passes some on to the Internet Archive. */
    async cover(id: number): Promise<Blob> {
      const response = await ask(`${COVERS}${id}-L.jpg?default=false`);
      if (!response.ok) throw new Error(String(response.status));
      const picture = await response.blob();
      if (picture.size > MAX_COVER_BYTES) throw new Error("Too large");
      return picture;
    },
  };
}
/** One for the page, so that forms share its answers. */
export const books = bookLookup();
