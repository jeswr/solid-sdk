// AUTHORED-BY GPT-6.3 Astra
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
import { groupsOf, withoutLoneGroups } from "./groups";
import { mergeText } from "./merge-text";
import { parseSlideMarkdown } from "./text/markdown";

/** The same for two values that say the same, however they came about. */
function canonical(value: unknown, field?: PropertyKey): string | undefined {
  if (value === undefined || value === false) return undefined;
  if (value === "" && field !== "group" && field !== "entrance") return undefined;
  if (Array.isArray(value)) return value.length ? `[${value.map(canonical).join()}]` : undefined;
  if (value instanceof Date || value === null || typeof value !== "object")
    return JSON.stringify(value);
  return `{${Object.entries(value)
    .flatMap(([key, entry]) => {
      const text = canonical(entry, key);
      return text === undefined ? [] : [`${key}:${text}`];
    })
    .sort()
    .join()}}`;
}
const same = (a: unknown, b: unknown, key?: PropertyKey) =>
  a === b || canonical(a, key) === canonical(b, key);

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
    if (same(theirs[key], base[key], key) || same(theirs[key], mine[key], key)) continue;
    if (!same(mine[key], base[key], key)) {
      if (!TEXTS.has(key)) throw new Clash();
      const [was, own, other] = [base, mine, theirs].map((entry) => String(entry[key] ?? "")) as [
        string,
        string,
        string,
      ];
      // Never duplicate a word, split a tag or cover another editor's cell.
      const styled = [was, own, other].some((text) =>
        /<(?:mark|span) style=|<!--sld-merge:/.test(text),
      );
      const joined = mergeText(was, own, other, apart || styled);
      if (
        joined === undefined ||
        (styled &&
          parseSlideMarkdown(joined).blocks.some(
            ({ node, raw }) =>
              (node.type === "verbatim" && /<\/?(?:span|mark)\b/.test(raw)) ||
              (node.type !== "table" && raw.includes("<!--sld-merge:")),
          ))
      )
        throw new Clash();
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
  const own = ids(mine);
  const other = ids(theirs);
  const held = new Set(own);
  const both = new Set(other.filter((id) => held.has(id)));
  const earlier = ids(base).filter((id) => both.has(id));
  const common = new Set(earlier);
  const here = own.filter((id) => common.has(id));
  const there = other.filter((id) => common.has(id));
  // Compare positions on the common part only. Keep two independent permutations, but
  // don't silently pick a side if the moves overlap or try to move one item twice.
  const order = earlier.map((id, at) => {
    const local = here[at] as string;
    const remote = there[at] as string;
    if (local === id) return remote;
    if (remote === id || local === remote) return local;
    throw new Clash();
  });
  if (new Set(order).size !== order.length) throw new Clash();
  // Additions follow the same neighbour even when that neighbour moved in the other tab.
  const insert = (into: string[], from: string[]) => {
    const already = new Set(into);
    const after = new Map<string | undefined, string[]>();
    let anchor: string | undefined;
    for (const id of from) {
      if (already.has(id)) anchor = id;
      else {
        const add = after.get(anchor);
        if (add) add.push(id);
        else after.set(anchor, [id]);
      }
    }
    return [
      ...(after.get(undefined) ?? []),
      ...into.flatMap((id) => [id, ...(after.get(id) ?? [])]),
    ];
  };
  return insert(insert(order, other), own);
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
  if (!objects.length) return slide;
  // Leave imported stacking alone when both people kept it as it was.
  const earlier = base.objects;
  if (
    earlier?.length === objects.length &&
    objects.every(({ id, group, behindText }, at) => {
      const before = earlier[at] as SlideObject;
      return before.id === id && before.group === group && !!before.behindText === !!behindText;
    })
  )
    return { ...slide, objects };
  // Inserting at a member must not split the group. Changing the side of the text
  // for just part of a new group would change what covers what, so ask first.
  const units = groupsOf(objects);
  for (const unit of units) {
    if (unit.some((member) => !!member.behindText !== !!unit[0]?.behindText)) throw new Clash();
  }
  // Two separate deletions can leave just one member, even if both editors still saw a pair.
  return { ...slide, objects: withoutLoneGroups(units.flat()) };
}
/**
 * Both changes together, or undefined where they are to the same thing. With `apart`, words both
 * wrote in the same place of a text count as the same thing too.
 */
export function mergeDecks(base: Deck, mine: Deck, theirs: Deck, apart = false): Deck | undefined {
  // Reusing an address after deletion must not carry edits or undo history into another talk.
  const created = base.created.getTime();
  if (mine.created.getTime() !== created || theirs.created.getTime() !== created) return;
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
