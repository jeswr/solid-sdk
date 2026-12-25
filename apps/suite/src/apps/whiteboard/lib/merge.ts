// AUTHORED-BY Claude Opus 5.6
import { isKnown, type Scene, type SceneElement } from "@jeswr/excalidraw-scene";
import {
  COMMENTS_KEY,
  HEARD_KEY,
  mergeHeard,
  mergeThreads,
  withHeard,
  withThreads,
} from "./comments";
import { mergeRounds, ROUNDS_KEY, withRounds } from "./votes";

/** Two versions of a shape as saved: every edit gives it a new number. */
const same = (a: SceneElement, b: SceneElement) =>
  isKnown(a) && isKnown(b)
    ? a.version === b.version && a.versionNonce === b.versionNonce
    : JSON.stringify(a) === JSON.stringify(b);
const alike = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
/** Fields that only make sense together: where a shape is, its size, its path and its words. */
const FORM = [
  "x",
  "y",
  "width",
  "height",
  "angle",
  "points",
  "pressures",
  "text",
  "originalText",
  "fontSize",
  "startBinding",
  "endBinding",
  "containerId",
];
type Link = { id: string; type: string };
const linksOf = (e: SceneElement) =>
  (Array.isArray(e.boundElements) ? e.boundElements : []) as Link[];
/** One shape changed in both places keeps both changes, and mine where they are the same change. */
function mergeShape(base: SceneElement, mine: SceneElement, theirs: SceneElement): SceneElement {
  const next: SceneElement = { ...theirs };
  for (const key of new Set([...Object.keys(mine), ...Object.keys(theirs)]))
    if (!FORM.includes(key) && !alike(mine[key], base[key])) next[key] = mine[key];
  if (FORM.some((key) => !alike(mine[key], base[key])))
    for (const key of FORM) if (key in mine || key in theirs) next[key] = mine[key];
  const [before, here, there] = [base, mine, theirs].map(linksOf) as [Link[], Link[], Link[]];
  const has = (links: Link[], { id }: Link) => links.some((link) => link.id === id);
  if (before.length || here.length || there.length)
    next.boundElements = [
      ...there.filter((link) => has(here, link) || !has(before, link)),
      ...here.filter((link) => !has(there, link) && !has(before, link)),
    ];
  next.version = Math.max(mine.version, theirs.version) + 1;
  return next;
}
/**
 * Brings together two drawings that began as `base`. Shapes added, changed or deleted on either
 * side are added, changed or deleted here; a shape deleted on one side and changed on the other
 * stays.
 */
export function mergeScenes(base: Scene, mine: Scene, theirs: Scene): Scene {
  const byId = (scene: Scene) => new Map(scene.elements.map((e) => [e.id, e]));
  const [before, here, there] = [byId(base), byId(mine), byId(theirs)];
  const merged: SceneElement[] = [];
  for (const e of theirs.elements) {
    const [b, m] = [before.get(e.id), here.get(e.id)];
    if (!m || m.isDeleted) {
      if (!b || !same(b, e)) merged.push(e);
    } else if (!b || same(b, m)) merged.push(b ? e : m.version > e.version ? m : e);
    else merged.push(same(b, e) ? m : isKnown(m) ? mergeShape(b, m, e) : m);
  }
  for (const e of mine.elements) {
    if (there.has(e.id) || e.isDeleted) continue;
    const b = before.get(e.id);
    if (!b || !same(b, e)) merged.push(e);
  }
  const ids = new Set(merged.map((e) => e.id));
  // A shape may have gone from under a label, an arrow or a section that the other side changed.
  const elements = merged.map((e) => {
    if (!isKnown(e)) return e;
    const patch: Partial<SceneElement> = {};
    for (const key of ["containerId", "frameId"])
      if (typeof e[key] === "string" && !ids.has(e[key] as string)) patch[key] = null;
    for (const key of ["startBinding", "endBinding"]) {
      const binding = e[key] as { elementId?: string } | null | undefined;
      if (binding?.elementId && !ids.has(binding.elementId)) patch[key] = null;
    }
    if (linksOf(e).some((link) => !ids.has(link.id)))
      patch.boundElements = linksOf(e).filter((link) => ids.has(link.id));
    return Object.keys(patch).length ? { ...e, ...patch, version: e.version + 1 } : e;
  });
  const used = new Set(elements.map((e) => e.fileId));
  const files = Object.fromEntries(
    Object.entries({ ...theirs.files, ...mine.files }).filter(
      ([id]) => used.has(id) || (Object.hasOwn(theirs.files, id) && Object.hasOwn(mine.files, id)),
    ),
  );
  const rest = (part: "scene" | "appState") => {
    const [b, m, t] = (part === "scene"
      ? [base, mine, theirs]
      : [base.appState, mine.appState, theirs.appState]) as Record<string, unknown>[] as [
      Record<string, unknown>,
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    return Object.fromEntries(
      [...new Set([...Object.keys(t), ...Object.keys(m)])]
        .filter(
          (key) =>
            part === "appState" ||
            !["elements", "files", COMMENTS_KEY, ROUNDS_KEY, HEARD_KEY].includes(key),
        )
        .map((key) => [key, alike(m[key], b[key]) ? t[key] : m[key]])
        .filter(([, value]) => value !== undefined),
    );
  };
  const drawn = { ...(rest("scene") as Scene), appState: rest("appState"), elements, files };
  return withRounds(
    withHeard(withThreads(drawn, mergeThreads(base, mine, theirs)), mergeHeard(mine, theirs)),
    mergeRounds(base, mine, theirs),
  );
}
