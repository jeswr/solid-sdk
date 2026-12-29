// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// An item inside a shared folder that has its own access document keeps a copy of the folder's
// rules. When the folder stopped giving that access and the copy stayed, this finds it in what the
// permissions check has already read, and takes it off when the owner asks.
import type { Grant, Mode, Subject } from "@jeswr/pod-access";
import { type AgentRef, MATERIALIZED_FROM } from "@jeswr/pod-access/roles";
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory } from "n3";
import {
  clearInside,
  type InsideAccess,
  type InsideSession,
  mergeInside,
} from "../../../../shell/share/inside-access";
import { copyUndo, type RestoreDelta } from "./revoke";
import type { AgentRow, PermissionLine, WalkedAccess } from "./types";
import { AccessNode } from "./vocab";

/** The kinds of principal whose copies can be taken off. */
function principal(subject: Subject): string | undefined {
  if (subject.kind === "agent") return `agent ${subject.webId}`;
  if (subject.kind === "group") return `group ${subject.group}`;
  return subject.kind === "public" ? "public" : undefined;
}
const above = (url: string) => new URL(url.endsWith("/") ? ".." : ".", url).href;
const widened = (modes: Iterable<Mode>) => {
  const held = new Set(modes);
  return held.has("write") ? held.add("append") : held;
};

/**
 * Says which folder a rule on an item was copied from, when it gives access that neither the
 * folders it came from nor the item's own folder give any more. Undefined for every other rule, and
 * whenever a folder's rules are not known.
 */
export function leftOverCopies(
  nodes: readonly WalkedAccess[],
): (node: WalkedAccess, grant: Grant, subject: Subject) => string | undefined {
  const places = new Map(nodes.map((node) => [node.url, node]));
  const documents = new Map(nodes.map((node) => [node.document, node.url]));

  /** The folders a copied rule came from, outermost first; undefined unless all are known. */
  const sources = (node: WalkedAccess, grant: Grant): string[] | undefined => {
    const id = grant.source.node;
    const rule = new AccessNode(
      id.includes(":") ? DataFactory.namedNode(id) : DataFactory.blankNode(id),
      node.dataset as DatasetCore,
      DataFactory,
    );
    const folders: string[] = [];
    for (const document of rule.iris(MATERIALIZED_FROM)) {
      const folder = documents.get(document);
      if (!folder?.endsWith("/") || folder === node.url || !node.url.startsWith(folder))
        return undefined;
      folders.push(folder);
    }
    return folders.length ? folders.sort((a, b) => a.length - b.length) : undefined;
  };

  /**
   * What a folder passes down to `who`, leaving out copies that are left over themselves.
   * Undefined when that can't be told.
   */
  const passes = (folder: string, who: string): Set<Mode> | undefined => {
    const place = places.get(folder);
    const holder = place?.inheritedFrom ? places.get(place.inheritedFrom) : place;
    if (holder?.system !== "wac" || !holder.dataset) return undefined;
    const held = new Set<Mode>();
    for (const grant of holder.policy.grants) {
      if (grant.appliesTo === "resource") continue;
      for (const clause of grant.who) {
        if (!clause.some((subject) => principal(subject) === who)) continue;
        // Whether a conditional rule gives the access can't be told.
        if (clause.length !== 1 || grant.except.length) return undefined;
        const kept = sources(holder, grant) && passes(above(holder.url), who);
        for (const mode of widened(grant.modes)) if (!kept || kept.has(mode)) held.add(mode);
      }
    }
    return held;
  };

  return (node, grant, subject) => {
    const who = principal(subject);
    if (!who || node.inherited || node.system !== "wac" || !node.dataset) return undefined;
    // A rule with a condition is left for the person to change by its switch.
    if (!grant.who.some((clause) => clause.length === 1 && principal(clause[0] as Subject) === who))
      return undefined;
    const folders = sources(node, grant);
    if (!folders) return undefined;
    const now = passes(above(node.url), who);
    const extra = now && [...grant.modes].filter((mode) => !now.has(mode));
    if (!extra?.length) return undefined;
    // A folder it came from may still give it, with a nearer folder keeping it out.
    const given = folders.map((folder) => passes(folder, who));
    return given.every((modes) => modes && !extra.some((mode) => modes.has(mode)))
      ? folders[0]
      : undefined;
  };
}

/** The items where these lines hold left-over access, by the folder it came from. */
export function leftOverPlaces(lines: readonly PermissionLine[]): Map<string, string[]> {
  const found = new Map<string, Set<string>>();
  for (const { leftOver, url } of lines.flatMap((line) => line.resources))
    if (leftOver) found.set(leftOver, (found.get(leftOver) ?? new Set()).add(url));
  // Outer folders first: what is left inside depends on what they pass down.
  return new Map(
    [...found]
      .sort(([a], [b]) => a.length - b.length)
      .map(([folder, urls]) => [folder, [...urls].sort()]),
  );
}

/** What a clean-up did to each item it was asked about. */
export interface LeftOverResult {
  /** The left-over access was taken off. */
  removed: string[];
  /** Those of `removed` where the person still has other access. */
  held: string[];
  /** Couldn't be read or saved: the access may still be there. */
  failed: string[];
  /** Nothing was left over by the time it was looked at. */
  unchanged: string[];
}

/** Take a row's left-over copies off these items, and nothing else. */
export async function removeLeftOver(
  row: Pick<AgentRow, "kind" | "id">,
  places: ReadonlyMap<string, readonly string[]>,
  session: InsideSession,
  limit?: number,
  remember?: (delta: RestoreDelta) => void,
): Promise<LeftOverResult> {
  const agent: AgentRef =
    row.kind === "public"
      ? { type: "public" }
      : { type: row.kind === "group" ? "group" : "webid", id: row.id };
  const result: LeftOverResult = { removed: [], held: [], failed: [], unchanged: [] };
  for (const [folder, urls] of places) {
    let done: InsideAccess | undefined;
    let unread = false;
    try {
      do {
        done = mergeInside(
          done,
          await clearInside([folder], agent, session, {
            places: urls,
            checkSaved: async (change) => {
              const delta = await copyUndo(change, session);
              remember?.(delta);
            },
            ...(limit ? { limit } : {}),
            ...(done?.next ? { from: done.next } : {}),
          }),
        );
      } while (done.next);
    } catch {
      // The folder itself couldn't be read, so nothing more was looked at.
      unread = true;
    }
    for (const url of urls) {
      if (done?.changed.includes(url)) {
        result.removed.push(url);
        if (done.remaining.includes(url)) result.held.push(url);
      } else if (
        unread ||
        done?.unchecked.some((at) => at === url || (at.endsWith("/") && url.startsWith(at)))
      )
        result.failed.push(url);
      else result.unchanged.push(url);
    }
  }
  return result;
}
