// AUTHORED-BY Claude Opus 5.6
/** A recipe in someone else's pod. Whoever can write that file decides what is in it. */
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { safeHttpIri } from "@jeswr/rdf-serialize";
import type { RecipeData } from "@jeswr/solid-recipe";
import { isPublicHttpsUrl } from "@jeswr/suite-sdk/shared";
import { mayOpenAddress } from "@/lib/other-pods/address";
import { sharedTransport } from "@/lib/other-pods/transport";
import type { PodSession } from "@/lib/session/types";
import { HOME, parseRoute, routeHref } from "./address";
import { isRecipePicture } from "./sharing";

/** The page a shared link opens, which also works without an account. */
export const SHARED_PATH = "/recipes/view";
export const sharedHref = (recipe: string) => routeHref({ ...HOME, recipe }, SHARED_PATH);
/** The shared recipe that a saved copy names as its source, if it came from one. */
export function sharedSource(source: string | undefined): string | undefined {
  if (!source || !URL.canParse(source)) return undefined;
  const { pathname, searchParams } = new URL(source);
  if (pathname !== SHARED_PATH) return undefined;
  return parseRoute(searchParams).recipe;
}

/** Whether an address is outside this pod. A recipe that is still saving has none yet. */
export const isElsewhere = (session: Pick<PodSession, "storageUrl">, url: string) =>
  !url.startsWith("local:") && !isWithinPodScope(session.storageUrl, url);
/** Whether a link may be followed at all, asked before any request. */
export function mayOpen(session: PodSession | undefined, url: string): boolean {
  if (safeHttpIri(url) !== url) return false;
  return session ? mayOpenAddress(session, url) : isPublicHttpsUrl(url);
}
/** Reads nothing with the reader's account until they agree. Without a session it never does. */
export function sharedFetch(session: PodSession | undefined): typeof fetch {
  if (session) return sharedTransport(session);
  return (input, init) =>
    globalThis.fetch(input, { ...init, credentials: "omit", referrerPolicy: "no-referrer" });
}

const LINES = 1000;
const cut = (text: string, length: number) =>
  text.length > length ? `${text.slice(0, length)}…` : text;
const line = (text: string | undefined) => (text === undefined ? undefined : cut(text, 200));
const address = (url: string | undefined) => (url && safeHttpIri(url) === url ? url : undefined);
/** The recipe with every part held to a size that a page can show. */
export function boundRecipe(recipe: RecipeData): RecipeData {
  const lines = (list: string[]) => list.slice(0, LINES).map((text) => cut(text, 5000));
  return {
    ...recipe,
    name: cut(recipe.name, 200),
    description: recipe.description && cut(recipe.description, 5000),
    note: recipe.note && cut(recipe.note, 10_000),
    author: line(recipe.author),
    recipeYield: line(recipe.recipeYield),
    category: line(recipe.category),
    cuisine: line(recipe.cuisine),
    calories: line(recipe.calories),
    keywords: recipe.keywords?.slice(0, 50).map((tag) => cut(tag, 50)),
    ingredients: lines(recipe.ingredients),
    instructions: lines(recipe.instructions),
    url: address(recipe.url),
    image: address(recipe.image),
  };
}

/**
 * A reader's own copy, without what is personal to the other person. It names the page it came
 * from, unless the recipe already names its source. `image` stays only for a picture on another
 * website: one shared with the recipe is copied, and one in the reader's own pod isn't theirs to
 * point at.
 */
export function copyRecipe(
  session: Pick<PodSession, "storageUrl">,
  recipe: { url: string; data: RecipeData },
  origin: string,
  now = new Date(),
): RecipeData {
  const { rating: _, note: __, image, ...data } = recipe.data;
  const website =
    image && !isRecipePicture(recipe.url, image) && isElsewhere(session, image) ? image : undefined;
  return {
    ...data,
    image: website,
    url: data.url ?? new URL(sharedHref(recipe.url), origin).href,
    favourite: false,
    created: now,
    modified: now,
  };
}

/** Where this device keeps the list of recipes opened from other people. */
export const openedKey = (webId: string) => `recipes:opened:${webId}`;
