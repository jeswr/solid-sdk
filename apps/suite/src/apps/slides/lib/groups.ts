// AUTHORED-BY GPT-6.3 Astra
/** Groups are flat and local to one slide. The member order is always the drawing order. */
import { copyObjectGroups, type SlideObject } from "@jeswr/solid-slides";
import { SLIDE_WIDTH } from "./design";

/** Each entry is an ungrouped object or all the members of one group. */
export function groupsOf(objects: readonly SlideObject[]): SlideObject[][] {
  const units: SlideObject[][] = [];
  const groups = new Map<string, SlideObject[]>();
  for (const object of objects) {
    const { group } = object;
    const members = group === undefined ? undefined : groups.get(group);
    if (members) members.push(object);
    else {
      const entry = [object];
      units.push(entry);
      if (group !== undefined) groups.set(group, entry);
    }
  }
  return units;
}

export function groupNames(objects: readonly SlideObject[]): Map<string, string> {
  const names = new Map<string, string>();
  let number = 0;
  for (const group of groupsOf(objects)) {
    if (group.length < 2) continue;
    number++;
    for (const [at, { id }] of group.entries())
      names.set(id, `Group ${number}, item ${at + 1} of ${group.length}`);
  }
  return names;
}

function chosenGroups(objects: readonly SlideObject[], ids: ReadonlySet<string>) {
  const groups = new Set<string>();
  for (const { id, group } of objects) if (group !== undefined && ids.has(id)) groups.add(group);
  return groups;
}
/** Selecting a member from outside its group selects the whole group. */
export function groupMembers(objects: readonly SlideObject[], ids: readonly string[]): string[] {
  const chosen = new Set(ids);
  const groups = chosenGroups(objects, chosen);
  return objects
    .filter(({ id, group }) => chosen.has(id) || (group !== undefined && groups.has(group)))
    .map(({ id }) => id);
}
/** Retain the position in the stack of the frontmost selected object, including its side of text. */
export function groupedObjects(
  objects: readonly SlideObject[],
  ids: readonly string[],
  group: string,
): readonly SlideObject[] {
  const selected = new Set(groupMembers(objects, ids));
  const pile = [...objects.filter((o) => o.behindText), ...objects.filter((o) => !o.behindText)];
  const joining = pile.filter((o) => selected.has(o.id));
  if (groupsOf(joining).length < 2) return objects;
  const top = joining.at(-1) as SlideObject;
  return pile.flatMap((object) => {
    if (object !== top) return selected.has(object.id) ? [] : [object];
    return joining.map(({ behindText: _, ...member }) => ({
      ...member,
      group,
      ...(top.behindText ? { behindText: true } : {}),
    }));
  });
}
const separate = ({ group: _, ...object }: SlideObject) => object;
export function ungroupedObjects(
  objects: readonly SlideObject[],
  ids: readonly string[],
): SlideObject[] {
  const chosen = chosenGroups(objects, new Set(ids));
  return objects.map((object) =>
    object.group !== undefined && chosen.has(object.group) ? separate(object) : object,
  );
}
/** A deleted, missing or separately copied member must not leave a group of one. */
export function withoutLoneGroups(objects: readonly SlideObject[]): SlideObject[] {
  const sizes = new Map<string, number>();
  for (const { group } of objects)
    if (group !== undefined) sizes.set(group, (sizes.get(group) ?? 0) + 1);
  return objects.map((object) =>
    object.group !== undefined && sizes.get(object.group) === 1 ? separate(object) : object,
  );
}

/** Move all the copies the same distance so collisions cannot change the layout within a group. */
export function pastedObjects(
  pasted: readonly SlideObject[],
  existing: readonly SlideObject[],
  duplicate = false,
  height = 540,
) {
  const taken = new Set(existing.map(({ x, y }) => `${x},${y}`));
  const collides = (dx: number, dy: number) =>
    pasted.some(({ x, y }) => taken.has(`${x + dx},${y + dy}`));
  const offset = () => {
    if (!duplicate && !collides(0, 0)) return { dx: 0, dy: 0 };
    // Step back into the slide at an edge. Bound the search even with a huge imported position.
    for (const [across, down] of [
      [1, 1],
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 0],
      [0, 1],
    ] as const) {
      for (let step = 20; step <= 240; step += 20) {
        const dx = across * step,
          dy = down * step;
        if (
          !pasted.every(
            ({ x, y, width, height: h }) =>
              x + dx >= 0 && y + dy >= 0 && x + width + dx <= SLIDE_WIDTH && y + h + dy <= height,
          )
        )
          break;
        if (!collides(dx, dy)) return { dx, dy };
      }
    }
    return { dx: 8, dy: 8 };
  };
  const { dx, dy } = offset();
  return copyObjectGroups(withoutLoneGroups(pasted)).map((object) => ({
    ...object,
    x: object.x + dx,
    y: object.y + dy,
    id: crypto.randomUUID(),
  }));
}
