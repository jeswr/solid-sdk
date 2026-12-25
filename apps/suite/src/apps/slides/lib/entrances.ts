// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/** Setting up what comes onto a slide at each click; `reveal.ts` says what shows when. */
import type { SlideObject } from "@jeswr/solid-slides";
import { objectName } from "./objects";
import { clickOrder, ENTRANCES, type Entrance, entranceOf, lastObjectClick } from "./reveal";

/** What changes on each object; an entry that is undefined is one taken away. */
export type EntrancePatches = Map<string, Partial<SlideObject>>;
/** Something that comes in by itself: one object, or a group. */
export interface Arrival {
  key: string;
  ids: string[];
  name: string;
  click: number;
  entrance: Entrance;
}

/** In the order they come in. */
export function arrivals(objects: readonly SlideObject[]): Arrival[] {
  const found = new Map<string, Arrival>();
  for (const object of objects) {
    const entrance = entranceOf(object);
    if (!entrance) continue;
    // A group may keep different effects on individual members. Its name is independent of ids.
    const key = JSON.stringify(
      object.group === undefined ? [object.id] : [object.group, object.entranceClick, entrance],
    );
    const has = found.get(key);
    if (has) has.ids.push(object.id);
    else
      found.set(key, {
        key: object.id,
        ids: [object.id],
        name: objectName(object),
        click: object.entranceClick as number,
        entrance,
      });
  }
  return [...found.values()]
    .map((arrival) =>
      arrival.ids.length > 1
        ? { ...arrival, name: `${arrival.name} and ${arrival.ids.length - 1} more` }
        : arrival,
    )
    .sort((one, other) => one.click - other.click);
}
export const whenName = (click: number) => (click ? `On click ${click}` : "As the slide opens");
/** What is said once an effect is chosen. */
export const saidOf = (entrance: Entrance | undefined) =>
  entrance ? ENTRANCES[entrance] : "There from the start";

/**
 * The last click that shows anything. `points` is, here and below, how many clicks bring in the
 * slide's own text: 0 where that is there from the start.
 */
const lastOf = (objects: readonly SlideObject[], points: number) =>
  Math.max(points, lastObjectClick({ objects }));
const clicksOf = (objects: readonly SlideObject[]) =>
  new Map(
    objects.flatMap(({ id, entranceClick }) =>
      entranceClick === undefined ? [] : [[id, entranceClick] as const],
    ),
  );
/**
 * The changes that bring the objects to these clicks. No click is left with nothing to show, unless
 * the slide's text uses the clicks as well.
 */
function settled(
  objects: readonly SlideObject[],
  clicks: ReadonlyMap<string, number>,
  points: number,
): EntrancePatches {
  const used = new Map(
    [...new Set([0, ...clicks.values()])]
      .sort((one, other) => one - other)
      .map((click, step) => [click, step]),
  );
  const patches: EntrancePatches = new Map();
  for (const { id, entranceClick } of objects) {
    const click = clicks.get(id);
    if (click === undefined) continue;
    const next = points ? click : (used.get(click) as number);
    if (next !== entranceClick) patches.set(id, { entranceClick: next });
  }
  return patches;
}

/** Gives some objects an effect, or none. What wasn't coming in yet does so on a new last click. */
export function withEffect(
  objects: readonly SlideObject[],
  ids: readonly string[],
  entrance: Entrance | undefined,
  points: number,
): EntrancePatches {
  const clicks = clicksOf(objects);
  const added = lastOf(objects, points) + 1;
  for (const id of ids)
    if (!entrance) clicks.delete(id);
    else if (!clicks.has(id)) clicks.set(id, added);
  const patches = settled(objects, clicks, points);
  for (const id of ids)
    patches.set(
      id,
      entrance
        ? { ...patches.get(id), entrance }
        : ({ entrance: undefined, entranceClick: undefined } as unknown as Partial<SlideObject>),
    );
  return patches;
}
export function atClick(
  objects: readonly SlideObject[],
  ids: readonly string[],
  click: number,
  points: number,
): EntrancePatches {
  const clicks = clicksOf(objects);
  for (const id of ids) clicks.set(id, click);
  return settled(objects, clicks, points);
}
/** The clicks to choose from: a new last one too, unless that is what these have already. */
export function clickChoices(
  objects: readonly SlideObject[],
  ids: readonly string[],
  points: number,
): number[] {
  const last = lastOf(objects, points);
  const alone =
    !points &&
    last > 0 &&
    objects.every(({ id, entranceClick }) => entranceClick !== last || ids.includes(id));
  const choices = clickOrder(objects, points);
  if (!alone && last < Number.MAX_SAFE_INTEGER) choices.push(last + 1);
  return choices;
}

/** Show the same numbering as the speaker sees. Apply it only as part of an explicit edit. */
export function numberedEntrances(objects: readonly SlideObject[], points: number) {
  const steps = new Map(clickOrder(objects, points).map((click, step) => [click, step]));
  const patches: EntrancePatches = new Map();
  const numbered = objects.map((object) => {
    const click = object.entranceClick;
    if (click === undefined || steps.get(click) === click) return object;
    const patch = { entranceClick: steps.get(click) as number };
    patches.set(object.id, patch);
    return { ...object, ...patch };
  });
  return { numbered, patches };
}

/**
 * Brings something in one step earlier or later. It changes places with what comes in there; what
 * shares its click gets one of its own first. Undefined where there is no such step.
 */
export function shifted(
  objects: readonly SlideObject[],
  { ids, click }: Pick<Arrival, "ids" | "click">,
  by: -1 | 1,
  points: number,
): EntrancePatches | undefined {
  const clicks = clicksOf(objects);
  const others = [...clicks].filter(([id]) => !ids.includes(id));
  const at = (place: number) => others.some(([, click]) => click === place);
  if (by < 0 ? click === 0 : !points && click > 0 && others.every(([, other]) => other < click))
    return undefined;
  let to = click + by;
  if (click === 0 || at(click)) {
    if (by < 0) to = click;
    if (at(to)) for (const [id, other] of others) if (other >= to) clicks.set(id, other + 1);
  } else if (to > 0) for (const [id, other] of others) if (other === to) clicks.set(id, click);
  for (const id of ids) clicks.set(id, to);
  return settled(objects, clicks, points);
}
