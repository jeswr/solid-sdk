// AUTHORED-BY Claude Opus 5.6
// A recipe in someone else's pod: which links may be followed, what is shown of it, what is copied.
import type { RecipeData } from "@jeswr/solid-recipe";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HOME, parseRoute, routeHref } from "../src/apps/recipes/lib/address";
import {
  boundRecipe,
  copyRecipe,
  isElsewhere,
  mayOpen,
  openedKey,
  SHARED_PATH,
  sharedFetch,
  sharedHref,
  sharedSource,
} from "../src/apps/recipes/lib/shared-recipe";
import type { PodSession } from "../src/lib/session/pod-session";

const url = "https://alice.example/recipes/soup.ttl";
const session = {
  mode: "solid",
  webId: "https://bob.example/profile/card#me",
  storageUrl: "https://bob.example/",
  fetch: vi.fn(),
} as unknown as PodSession;
const soup: RecipeData = {
  name: "Soup",
  ingredients: ["2 eggs"],
  instructions: ["Mix"],
  rating: 4,
  favourite: true,
  created: new Date("2026-01-01T00:00:00Z"),
  modified: new Date("2026-01-02T00:00:00Z"),
};
const now = new Date("2026-12-24T12:00:00Z");
afterEach(() => vi.unstubAllGlobals());

it("gives a shared recipe a page of its own that names only the recipe", () => {
  const href = sharedHref(url);
  const link = new URL(href, "https://suite.example");
  expect(link.pathname).toBe(SHARED_PATH);
  expect([...link.searchParams.keys()]).toEqual(["recipe"]);
  expect(parseRoute(link.searchParams)).toEqual({ ...HOME, recipe: url });
  expect(routeHref({ ...HOME, recipe: url })).toBe(href.replace(SHARED_PATH, "/recipes"));
});

it("knows a copied recipe's source when that is a shared recipe's page", () => {
  const page = (recipe: string) =>
    new URL(routeHref({ ...HOME, recipe }, SHARED_PATH), "https://suite.example").href;
  expect(sharedSource(page(url))).toBe(url);
  expect(sharedSource(undefined)).toBeUndefined();
  expect(sharedSource("not a link")).toBeUndefined();
  expect(sharedSource("https://food.example/soup")).toBeUndefined();
  expect(sharedSource(`https://suite.example${SHARED_PATH}`)).toBeUndefined();
  expect(
    sharedSource(`https://suite.example${SHARED_PATH}?recipe=${btoa("javascript:alert(1)")}`),
  ).toBeUndefined();
});

it("tells other people's recipes from this pod's own", () => {
  expect(isElsewhere(session, url)).toBe(true);
  expect(isElsewhere(session, "https://bob.example/recipes/soup.ttl")).toBe(false);
  expect(isElsewhere(session, "local:1")).toBe(false);
});

it.each([
  ["a public https address", url, true, true],
  ["the reader's own server", "https://bob.example/recipes/soup.ttl", true, true],
  ["plain http", "http://alice.example/recipes/soup.ttl", false, false],
  ["this computer", "https://127.0.0.1/recipes/soup.ttl", false, false],
  ["a script", "javascript:alert(1)", false, false],
  ["a password in the address", "https://a:b@alice.example/soup.ttl", false, false],
])("follows a link only to a public address: %s", (_name, address, account, nobody) => {
  expect(mayOpen(session, address)).toBe(account);
  expect(mayOpen(undefined, address)).toBe(nobody);
});

it("sends nothing that identifies a reader without an account", async () => {
  const fetch = vi.fn(async () => new Response(""));
  vi.stubGlobal("fetch", fetch);
  await sharedFetch(undefined)(url, { headers: { accept: "text/turtle" }, credentials: "include" });
  expect(fetch).toHaveBeenCalledExactlyOnceWith(url, {
    headers: { accept: "text/turtle" },
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });
  expect(sharedFetch(session)).toBe(session.fetch);
});

describe("what someone else wrote", () => {
  it("is held to a size that a page can show", () => {
    const long = "x".repeat(10_000);
    const shown = boundRecipe({
      ...soup,
      name: long,
      description: long,
      note: `${long}${long}`,
      author: long,
      recipeYield: long,
      category: long,
      cuisine: long,
      calories: long,
      keywords: Array.from({ length: 100 }, () => long),
      ingredients: Array.from({ length: 1500 }, () => long),
      instructions: [long],
    });
    expect(shown.name).toHaveLength(201);
    expect(shown.description).toHaveLength(5001);
    expect(shown.note).toHaveLength(10_001);
    for (const key of ["author", "recipeYield", "category", "cuisine", "calories"] as const)
      expect(shown[key], key).toHaveLength(201);
    expect(shown.keywords).toHaveLength(50);
    expect(shown.keywords?.[0]).toHaveLength(51);
    expect(shown.ingredients).toHaveLength(1000);
    expect(shown.ingredients[0]).toHaveLength(5001);
    expect(shown.instructions[0]).toHaveLength(5001);
  });
  it("is otherwise shown as it is, with links and pictures only at web addresses", () => {
    const web = { url: "https://food.example/soup", image: "https://food.example/soup.jpg" };
    expect(boundRecipe({ ...soup, ...web })).toEqual({ ...soup, ...web });
    expect(boundRecipe({ ...soup, url: "javascript:alert(1)", image: "data:image/png,x" })).toEqual(
      soup,
    );
  });
});

describe("a saved copy", () => {
  const copied = (more: Partial<RecipeData> = {}) =>
    copyRecipe(session, { url, data: { ...soup, ...more } }, "https://suite.example", now);
  it("leaves out what is personal and says where it came from", () => {
    const copy = copied({ note: "Too salty for Sam" });
    expect(copy).toEqual({
      name: "Soup",
      ingredients: ["2 eggs"],
      instructions: ["Mix"],
      favourite: false,
      created: now,
      modified: now,
      url: `https://suite.example${sharedHref(url)}`,
    });
    expect("rating" in copy).toBe(false);
    expect("note" in copy).toBe(false);
    expect(sharedSource(copy.url)).toBe(url);
  });
  it("keeps the source that the recipe already names", () => {
    expect(copied({ url: "https://food.example/soup" }).url).toBe("https://food.example/soup");
  });
  it("points only at a picture on another website", () => {
    const image = (address: string) => copied({ image: address }).image;
    expect(image("https://food.example/soup.jpg")).toBe("https://food.example/soup.jpg");
    expect(image("https://alice.example/recipes/pictures/soup.jpg")).toBeUndefined();
    expect(image("https://bob.example/photos/private.jpg")).toBeUndefined();
  });
  it("is dated now", () => {
    const before = Date.now();
    const { created } = copyRecipe(session, { url, data: soup }, "https://suite.example");
    expect(created?.getTime()).toBeGreaterThanOrEqual(before);
  });
});

it("keeps the list of opened recipes apart for each account", () => {
  expect(openedKey("https://a.example/#me")).not.toBe(openedKey("https://b.example/#me"));
});
