// AUTHORED-BY Claude Opus 5.6
/**
 * What a configuration's substitutions did to a profile. A settlement suite and a naming scheme
 * edit the profile in code, so no authored change shows it. The trace records the difference.
 */
import { canonicalJson } from "../core/canonical.js";
import type { JsonObject } from "../core/types.js";
import { patch } from "./patch-fixture.js";

const isObject = (value: unknown): value is JsonObject =>
  !!value && typeof value === "object" && !Array.isArray(value);

const same = (a: unknown, b: unknown): boolean =>
  a === b || (a !== undefined && b !== undefined && canonicalJson(a) === canonicalJson(b));

/** Entries of `after` that differ, with `null` for each name that is gone. */
function difference(before: JsonObject, after: JsonObject): JsonObject {
  const change: JsonObject = {};
  for (const name of Object.keys(before)) if (!Object.hasOwn(after, name)) change[name] = null;
  for (const [name, value] of Object.entries(after)) {
    const old = Object.hasOwn(before, name) ? before[name] : undefined;
    if (same(old, value)) continue;
    change[name] =
      isObject(old) && isObject(value)
        ? difference(old, value)
        : (name === "claims" && claimDifference(old, value)) || value;
  }
  return change;
}

/** Changed and added claim rules by kind, or nothing when the list changed in another way. */
function claimDifference(before: unknown, after: unknown): JsonObject | undefined {
  const [old, now] = [before, after].map((list) =>
    Array.isArray(list)
      ? list.filter(isObject).map((rule) => [String(rule.kind), rule] as const)
      : [],
  ) as [[string, JsonObject][], [string, JsonObject][]];
  if (new Set(now.map(([kind]) => kind)).size !== now.length) return undefined;
  if (old.some(([kind], i) => now[i]?.[0] !== kind)) return undefined;
  const byKind = new Map(old);
  return Object.fromEntries(
    now
      .filter(([kind, rule]) => !same(byKind.get(kind), rule))
      .map(([kind, rule]) => [kind, difference(byKind.get(kind) ?? { kind }, rule)]),
  );
}

/** Removes from `value`, which already has the change, every name the change gives as `null`. */
function prune(value: unknown, change: JsonObject): void {
  for (const [name, part] of Object.entries(change)) {
    const owner = Array.isArray(value) ? value.find((rule) => rule.kind === name) : value;
    if (part === null) delete (owner as JsonObject)[name];
    else if (isObject(part))
      prune(Array.isArray(value) ? owner : (owner as JsonObject)[name], part);
  }
}

/** A profile with one recorded change applied. A `null` in the change removes that name. */
export function applyProfileChange<T>(profile: T, change: JsonObject): T {
  const changed = patch(profile, change);
  prune(changed, change);
  return changed;
}

/** The change that turns one profile into another, or nothing when they are the same. */
export function profileDifference(before: object, after: object): JsonObject | undefined {
  const [old, now] = [before, after].map((value) => JSON.parse(JSON.stringify(value))) as [
    JsonObject,
    JsonObject,
  ];
  const change = difference(old, now);
  if (!Object.keys(change).length) return undefined;
  // Never publish a change that would lead a reader to another policy.
  if (!same(applyProfileChange(old, change), now))
    throw new Error("The change to the profile cannot be recorded exactly.");
  return change;
}
