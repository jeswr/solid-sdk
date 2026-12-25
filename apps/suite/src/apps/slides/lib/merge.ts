// AUTHORED-BY Claude Opus 5.6
/**
 * Brings together what two people changed in the same presentation at the same time.
 *
 * Each change is told from the version both started with. Changes to different slides, to different
 * parts of one slide or to different objects on it are all kept, and so are the words that both
 * wrote in one text. When both chose something different for the same thing, such as a layout or a
 * place, there is no telling which is right, so nothing is merged and the person is asked.
 */
import type { Deck, Slide, SlideObject } from "@jeswr/solid-slides";
import { isPlaced } from "./design";
import { mergeText } from "./merge-text";

/** The same for two values that say the same, however they came about. */
function canonical(value: unknown): string | undefined {
  if (value === undefined || value === "" || value === false) return undefined;
  if (Array.isArray(value)) return value.length ? `[${value.map(canonical).join()}]` : undefined;
  if (value instanceof Date || value === null || typeof value !== "object")
    return JSON.stringify(value);
  return `{${Object.entries(value)
    .flatMap(([key, entry]) => {
      const text = canonical(entry);
      return text === undefined ? [] : [`${key}:${text}`];
    })
    .sort()
    .join()}}`;
}
const same = (a: unknown, b: unknown) => a === b || canonical(a) === canonical(b);

class Clash extends Error {}

/** What people write on a slide, as opposed to what they choose for it. */
const TEXTS: ReadonlySet<PropertyKey> = new Set<keyof Slide | keyof SlideObject>([
  "title",
  "body",
  "secondBody",
  "notes",
  "imageAlt",
  "text",
  "alt",
]);

/** Each of `keys` from whoever changed it. */
function mergeFields<T extends object>(
  base: T,
  mine: T,
  theirs: T,
  keys: readonly (keyof T)[],
  apart: boolean,
): T {
  const result = { ...mine };
  for (const key of keys) {
    if (same(theirs[key], base[key]) || same(theirs[key], mine[key])) continue;
    if (!same(mine[key], base[key])) {
      if (!TEXTS.has(key)) throw new Clash();
      const [was, own, other] = [base, mine, theirs].map((entry) => String(entry[key] ?? "")) as [
        string,
        string,
        string,
      ];
      const joined = mergeText(was, own, other, apart);
      if (joined === undefined) throw new Clash();
      result[key] = joined as T[typeof key];
      continue;
    }
    if (theirs[key] === undefined) delete result[key];
    else result[key] = theirs[key];
  }
  return result;
}
const keysOf = <T extends object>(...values: T[]) =>
  [...new Set(values.flatMap((value) => Object.keys(value)))] as (keyof T)[];

/** The entries of a list in one order: whoever moved them, and new ones after what they follow. */
function mergeOrder<T extends { id: string }>(
  base: readonly T[],
  mine: readonly T[],
  theirs: readonly T[],
  kept: ReadonlySet<string>,
): string[] {
  const ids = (list: readonly T[]) => list.map(({ id }) => id).filter((id) => kept.has(id));
  const shared = (list: readonly T[], other: readonly T[]) => {
    const there = new Set(ids(other));
    return ids(list).filter((id) => there.has(id));
  };
  const moved = shared(mine, base).join() !== shared(base, mine).join();
  const [first, second] = moved ? [ids(mine), ids(theirs)] : [ids(theirs), ids(mine)];
  const order = [...first];
  second.forEach((id, at) => {
    if (order.includes(id)) return;
    const before = second.slice(0, at).findLast((earlier) => order.includes(earlier));
    order.splice(before === undefined ? 0 : order.indexOf(before) + 1, 0, id);
  });
  return order;
}
function mergeList<T extends { id: string }>(
  base: readonly T[],
  mine: readonly T[],
  theirs: readonly T[],
  merge: (base: T, mine: T, theirs: T) => T,
): T[] {
  const [was, own, other] = [base, mine, theirs].map(
    (list) => new Map(list.map((entry) => [entry.id, entry])),
  ) as [Map<string, T>, Map<string, T>, Map<string, T>];
  const kept = new Map<string, T>();
  for (const id of new Set([...own.keys(), ...other.keys()])) {
    const [before, here, there] = [was.get(id), own.get(id), other.get(id)];
    if (here && there) {
      // Both have it but the start doesn't: with nothing to compare to, neither is known to be newer.
      if (!before && !same(content(here), content(there))) throw new Clash();
      kept.set(id, before ? merge(before, here, there) : here);
    } else {
      const only = (here ?? there) as T;
      // What one deleted stays only if the other has worked on it since.
      if (!before || !same(content(before), content(only))) kept.set(id, only);
    }
  }
  return mergeOrder(base, mine, theirs, new Set(kept.keys())).map((id) => kept.get(id) as T);
}
/** All that an entry holds but its place in the list. */
const content = (entry: object) => ({ ...entry, position: undefined });

function mergeSlide(base: Slide, mine: Slide, theirs: Slide, apart: boolean): Slide {
  if (same(content(theirs), content(base))) return mine;
  if (same(content(mine), content(base))) return theirs;
  const keys = keysOf(base, mine, theirs).filter((key) => key !== "position" && key !== "objects");
  const { objects: _, ...slide } = mergeFields(base, mine, theirs, keys, apart);
  // One of them put the slide's own picture somewhere else, and the other changed the picture.
  const old = base.image;
  const placed = (side: Slide) =>
    !!old && !isPlaced(base) && !!side.objects?.some(({ image }) => image === old);
  const changed = (side: Slide) => !same(side.image, old);
  if ((placed(mine) && changed(theirs)) || (placed(theirs) && changed(mine))) throw new Clash();
  const objects = mergeList(
    base.objects ?? [],
    mine.objects ?? [],
    theirs.objects ?? [],
    (was: SlideObject, own: SlideObject, other: SlideObject) =>
      mergeFields(was, own, other, keysOf(was, own, other), apart),
  );
  return { ...slide, ...(objects.length ? { objects } : {}) };
}
/**
 * Both changes together, or undefined where they are to the same thing. With `apart`, words both
 * wrote in the same place of a text count as the same thing too.
 */
export function mergeDecks(base: Deck, mine: Deck, theirs: Deck, apart = false): Deck | undefined {
  try {
    const deck = mergeFields(
      base,
      mine,
      theirs,
      keysOf<Deck>(base, mine, theirs).filter(
        (key) => key !== "slides" && key !== "modified" && key !== "created",
      ),
      apart,
    );
    const slides = mergeList(base.slides, mine.slides, theirs.slides, (was, own, other) =>
      mergeSlide(was, own, other, apart),
    );
    return { ...deck, slides: slides.map((slide, position) => ({ ...slide, position })) };
  } catch (error) {
    if (error instanceof Clash) return undefined;
    throw error;
  }
}
