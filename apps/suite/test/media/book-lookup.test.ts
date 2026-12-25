// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { bookLookup } from "../../src/apps/media/lib/book-lookup";
import { letLookUpBooks, mayLookUpBooks } from "../../src/apps/media/state/lookup-choice";

const answer = (body: unknown, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }));
const asked = (request: ReturnType<typeof answer>) =>
  request.mock.calls as unknown as [string, RequestInit][];

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

it("sends only the words, without cookies or the page's address, and asks the same thing once", async () => {
  const request = answer({ docs: [] });
  const books = bookLookup(request);
  expect(await books.search(" The Copper Shore ", " Aster Reed ")).toEqual([]);
  await books.search("The Copper Shore", "Aster Reed");
  expect(request).toHaveBeenCalledOnce();
  const [url, init] = asked(request)[0] as [string, RequestInit];
  const { origin, pathname, searchParams } = new URL(url);
  expect(origin + pathname).toBe("https://openlibrary.org/search.json");
  expect(Object.fromEntries(searchParams)).toEqual({
    q: "The Copper Shore Aster Reed",
    fields: "key,title,author_name,first_publish_year,cover_i,number_of_pages_median",
    limit: "6",
  });
  expect(init).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer" });
  expect(init.headers).toBeUndefined();
});
it("forgets old answers rather than keeping them all", async () => {
  const request = answer({ docs: [] });
  const books = bookLookup(request);
  for (let index = 0; index <= 50; index++) await books.search(`Book ${index}`);
  await books.search("Book 0");
  expect(request).toHaveBeenCalledTimes(52);
});
it("reads what it can use from an answer and nothing else", async () => {
  const books = bookLookup(
    answer({
      docs: [
        {
          key: "/works/OL1W",
          title: " Winter Kitchen ",
          author_name: ["Greta Holm", 4, " ", "B", "C", "D"],
          first_publish_year: 2017,
          cover_i: 7,
          number_of_pages_median: 312,
        },
        {
          key: "/works/OL2W",
          title: "Bare",
          first_publish_year: 12,
          cover_i: -1,
          number_of_pages_median: 0,
        },
        { key: "/works/OL3W", title: "No author", author_name: [], first_publish_year: 99999 },
        { key: "javascript:alert(1)", title: "Not a work" },
        { key: "/works/OL4W", title: " " },
        { key: "/works/OL5W" },
        null,
        "text",
      ],
    }),
  );
  expect(await books.search("kitchen")).toEqual([
    {
      address: "https://openlibrary.org/works/OL1W",
      title: "Winter Kitchen",
      creator: "Greta Holm, B, C",
      year: 2017,
      cover: 7,
      pages: 312,
    },
    { address: "https://openlibrary.org/works/OL2W", title: "Bare" },
    { address: "https://openlibrary.org/works/OL3W", title: "No author" },
  ]);
});
it("says what to do when the site can't be reached, is busy or answers with something else", async () => {
  const down = bookLookup(
    vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }),
  );
  await expect(down.search("A")).rejects.toThrow("Couldn't reach Open Library");
  await expect(bookLookup(answer({}, 429)).search("A")).rejects.toThrow("busy");
  await expect(bookLookup(answer({}, 503)).search("A")).rejects.toThrow("busy");
  await expect(bookLookup(answer({}, 500)).search("A")).rejects.toThrow("didn't answer properly");
  await expect(bookLookup(answer({ docs: "x" })).search("A")).rejects.toThrow("didn't answer");
});
it("fetches a cover through the page's own fetch, and refuses errors and huge files", async () => {
  const fetched = vi.fn(async () => new Response("picture"));
  vi.stubGlobal("fetch", fetched);
  expect((await bookLookup().cover(7)).size).toBe(7);
  expect(fetched).toHaveBeenCalledExactlyOnceWith(
    "https://covers.openlibrary.org/b/id/7-L.jpg?default=false",
    expect.objectContaining({ credentials: "omit", referrerPolicy: "no-referrer" }),
  );
  await expect(bookLookup(answer({}, 404)).cover(7)).rejects.toThrow("404");
  const huge = vi.fn(async () => new Response(new Uint8Array(5 * 1024 * 1024 + 1)));
  await expect(bookLookup(huge).cover(7)).rejects.toThrow("Too large");
});

it("remembers the choice for each account, on this device", () => {
  const [me, other] = ["https://a.example/#me", "https://b.example/#me"];
  expect(mayLookUpBooks(me)).toBe(false);
  letLookUpBooks(me, true);
  expect(mayLookUpBooks(me)).toBe(true);
  expect(mayLookUpBooks(other)).toBe(false);
  expect(Object.keys(localStorage)).toEqual([
    "suite.media.book-lookup.v1:https%3A%2F%2Fa.example%2F%23me",
  ]);
  letLookUpBooks(me, false);
  expect(mayLookUpBooks(me)).toBe(false);
  expect(localStorage).toHaveLength(0);
});
it("keeps the choice for the visit where the browser refuses storage", () => {
  const refuse = () => {
    throw new Error("Refused");
  };
  vi.stubGlobal("localStorage", {
    getItem: refuse,
    setItem: refuse,
    removeItem: refuse,
    clear() {},
  });
  expect(mayLookUpBooks("https://a.example/#me")).toBe(false);
  letLookUpBooks("https://a.example/#me", true);
  expect(mayLookUpBooks("https://a.example/#me")).toBe(true);
  letLookUpBooks("https://a.example/#me", false);
  expect(mayLookUpBooks("https://a.example/#me")).toBe(false);
});
