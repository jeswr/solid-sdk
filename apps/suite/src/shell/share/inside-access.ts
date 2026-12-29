// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// Items inside a shared folder that have their own access document keep a copy of the folder's
// rules. Once the folder's access is removed or reduced, those copies are too: this walks the
// folder and reports what is left.
import {
  type AgentRef,
  type RemoveCopiedGrantsCursor,
  type RemoveCopiedGrantsOptions,
  removeCopiedGrants,
} from "@jeswr/pod-access/roles";
import { holdsProfile } from "../../apps/home/lib/permissions/profile-place";
import { wacView } from "../../lib/wac-view";

export type { AgentRef };
export interface InsideSession {
  fetch: typeof globalThis.fetch;
  webId: string;
  storageUrl: string;
}
export interface InsideAccess {
  /** Items inside whose copied access was removed or reduced. */
  changed: readonly string[];
  /** Items inside where the agent still has access of their own. */
  remaining: readonly string[];
  /** Items or folders inside that could not be read or saved. */
  unchecked: readonly string[];
  /** The walk stopped at its limit: go on from here. */
  next?: { folder: string; cursor: RemoveCopiedGrantsCursor };
}
export interface InsideOptions {
  signal?: AbortSignal;
  /** Items checked per call. */
  limit?: number;
  /** Change these items only, opening just the folders on the way to them. */
  places?: readonly string[];
  from?: InsideAccess["next"];
  checkSaved?: RemoveCopiedGrantsOptions["checkSaved"];
}
/** Items looked at before the walk stops and offers to go on (each costs a few requests). */
export const INSIDE_LIMIT = 400;

/** Take copies of `agent`'s earlier access off the items inside `folders`. */
export async function clearInside(
  folders: readonly string[],
  agent: AgentRef,
  session: InsideSession,
  { signal, limit = INSIDE_LIMIT, places, from, checkSaved }: InsideOptions = {},
): Promise<InsideAccess> {
  const changed = new Set<string>();
  const remaining = new Set<string>();
  const unchecked = new Set<string>();
  // On a pod that uses ACP the walk reads the same view of its rules that the share dialogs change.
  const http = wacView(session.fetch, session.storageUrl);
  const pending = folders.filter((url) => url.endsWith("/"));
  // The profile's public access can be such a copy, and signing in needs it.
  if (agent.type === "public" && pending.some((folder) => holdsProfile(folder, session.webId))) {
    const { keepProfileReadable } = await import("../../apps/home/lib/permissions/public-profile");
    await keepProfileReadable(session);
  }
  for (const folder of from ? pending.slice(pending.indexOf(from.folder)) : pending) {
    const result = await removeCopiedGrants(folder, agent, {
      fetch: http,
      webId: session.webId,
      root: session.storageUrl,
      maxResources: limit,
      ...(signal ? { signal } : {}),
      ...(places ? { places } : {}),
      ...(checkSaved ? { checkSaved } : {}),
      ...(from?.folder === folder ? { resumeFrom: from.cursor } : {}),
    });
    for (const url of result.removed) changed.add(url);
    for (const url of result.remaining) if (url !== folder) remaining.add(url);
    for (const { url } of result.failed) unchecked.add(url);
    for (const url of result.unchecked) unchecked.add(url);
    // Rules that the view can't show are not walked, so nothing is known about what is inside.
    if (result.model === "acp") unchecked.add(folder);
    if (result.next)
      return {
        changed: [...changed],
        remaining: [...remaining],
        unchecked: [...unchecked],
        next: { folder, cursor: result.next },
      };
  }
  return { changed: [...changed], remaining: [...remaining], unchecked: [...unchecked] };
}

/** Add a resumed call's result to the earlier one. */
export function mergeInside(before: InsideAccess | undefined, now: InsideAccess): InsideAccess {
  if (!before) return now;
  const both = (key: "changed" | "remaining" | "unchecked") => [
    ...new Set([...before[key], ...now[key]]),
  ];
  return {
    changed: both("changed"),
    remaining: both("remaining"),
    unchecked: both("unchecked"),
    ...(now.next ? { next: now.next } : {}),
  };
}

const sentence = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);
const items = (count: number) => `${count} ${count === 1 ? "item" : "items"}`;
function itemName(url: string): string {
  const name = new URL(url).pathname.split("/").filter(Boolean).at(-1) ?? url;
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

export interface InsideNotice {
  text: string;
  /** Access may be left inside, so the notice must reach the person. */
  attention: boolean;
}
/**
 * What the walk did and what is left, in plain words; undefined when there is nothing to say.
 * `reduced`: the folder still gives `name` some access, so access inside is expected.
 */
export function insideNotice(
  name: string,
  result: InsideAccess,
  reduced = false,
): InsideNotice | undefined {
  const parts: string[] = [];
  const { changed, remaining, unchecked, next } = result;
  if (changed.length)
    parts.push(
      `Access for ${name} was also ${reduced ? "reduced on" : "removed from"} ${items(changed.length)} inside.`,
    );
  const left = reduced ? [] : remaining;
  if (left.length) {
    const names = left.slice(0, 3).map(itemName).join(", ");
    const more = left.length > 3 ? ` and ${left.length - 3} more` : "";
    parts.push(
      `${sentence(name)} still has access to ${items(left.length)} inside: ${names}${more}. Open ${left.length === 1 ? "its" : "each item's"} sharing to change it.`,
    );
  }
  if (unchecked.length)
    parts.push(
      // A folder that couldn't be read stands for everything in it, so there is no count to give.
      `${unchecked.some((url) => url.endsWith("/")) ? "Some items" : items(unchecked.length)} inside couldn't be checked, so ${name} may still have access there. Check Permissions.`,
    );
  if (next) parts.push(`There are more items inside to check for ${name}.`);
  if (!parts.length) return undefined;
  return { text: parts.join(" "), attention: !!(left.length || unchecked.length || next) };
}

export const checkingInside = (name: string) => `Checking items inside for ${name}'s access…`;
export const insideNotRestored = (name: string) =>
  `${sentence(name)} has access again. Items inside with their own sharing may still be closed to them: share those again if you need to.`;
export const insideFailed = (name: string) =>
  `Items inside couldn't be checked, so ${name} may still have access to some of them. Check Permissions.`;
