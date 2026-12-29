// AUTHORED-BY Claude Opus 5.6
const alike = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
/**
 * Brings together two lists that began as `base`: what either side added stays, and what either
 * side took away goes unless the other changed it. `merge` joins an item changed on both.
 */
export function mergeById<T extends { id: string }>(
  base: readonly T[],
  mine: readonly T[],
  theirs: readonly T[],
  merge: (base: T | undefined, mine: T, theirs: T) => T,
): T[] {
  const byId = (list: readonly T[]) => new Map(list.map((item) => [item.id, item]));
  const [before, here, there] = [byId(base), byId(mine), byId(theirs)];
  const merged: T[] = [];
  for (const t of theirs) {
    const [b, m] = [before.get(t.id), here.get(t.id)];
    if (m) merged.push(alike(m, t) ? t : merge(b, m, t));
    else if (!b || !alike(b, t)) merged.push(t);
  }
  for (const m of mine) {
    const b = before.get(m.id);
    if (!there.has(m.id) && (!b || !alike(b, m))) merged.push(m);
  }
  return merged;
}
