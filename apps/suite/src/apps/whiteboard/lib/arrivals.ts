// AUTHORED-BY Claude Opus 5.6
import { isRenderable, type Scene, type SceneElement } from "@jeswr/excalidraw-scene";

/** More marks than this would say nothing about where to look. */
export const MOST_MARKS = 50;
/** On a board with no more shapes than this, marking every one of them still helps. */
const FEW = 5;
/** What changes with each edit, or because of an edit to another shape, and can't be seen. */
const UNSEEN = new Set(["version", "versionNonce", "updated", "index", "boundElements"]);
function looksSame(a: SceneElement, b: SceneElement): boolean {
  if (a.version === b.version && a.versionNonce === b.versionNonce) return true;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every(
    (key) =>
      UNSEEN.has(key) || a[key] === b[key] || JSON.stringify(a[key]) === JSON.stringify(b[key]),
  );
}
/**
 * The shapes that others have added or changed, by id. A changed label counts as its shape.
 * There are none when the whole board is different, as nothing in it stands out then.
 */
export function arrivedShapes(
  arrivals: readonly { base: Scene; theirs: Scene }[],
): readonly string[] {
  const ids = new Set<string>();
  for (const { base, theirs } of arrivals) {
    const before = new Map(base.elements.map((e) => [e.id, e]));
    const there = new Map(theirs.elements.filter(isRenderable).map((e) => [e.id, e]));
    const changed = new Set<string>();
    for (const e of there.values()) {
      const old = before.get(e.id);
      if (old && isRenderable(old) && looksSame(old, e)) continue;
      const holder = e.containerId as string | null | undefined;
      changed.add(holder && there.has(holder) ? holder : e.id);
    }
    const whole = [...there.values()].filter(({ containerId }) => !containerId).length;
    if (changed.size > FEW && changed.size >= whole) continue;
    for (const id of changed) ids.add(id);
  }
  // The last ones lie on top.
  return [...ids].slice(-MOST_MARKS);
}
