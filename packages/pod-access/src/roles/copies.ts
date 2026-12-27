// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { type DatasetCore, parseRdf } from "@jeswr/fetch-rdf";
import { parseContainerMembers } from "@jeswr/ldp-container";
import { DataFactory, Store } from "n3";
import { serialize } from "../rdf.js";
import type { Mode } from "../types.js";
import { validators } from "./client.js";
import { roleError } from "./errors.js";
import { type Document, load, request, requireOk, type Snapshot, scoped } from "./http.js";
import { agentKey, pruneCopiedPrincipal, readPolicy, subjectAgent } from "./rdf.js";
import type { AgentRef, GrantMutationOptions } from "./types.js";

const LDP_CONTAINS = "http://www.w3.org/ns/ldp#contains";
const MAX_LISTING_BYTES = 4 * 1024 * 1024;

export interface RemoveCopiedGrantsOptions extends GrantMutationOptions {
  /** Most resources looked at below the folder in one call: a positive integer, default 1000. */
  maxResources?: number;
  /**
   * Most folder levels listed in one call, below the first folder it lists: an integer of at
   * least 0, default 16. Other values of either limit throw a `RangeError` before any request.
   */
  maxDepth?: number;
  signal?: AbortSignal;
  /**
   * Take copies off these places only (URLs below the folder). The walk opens just the folders on
   * the way to them, changes nothing else, and reports on them and on folders it could not read
   * on the way. Pass the same places again with `resumeFrom`.
   */
  places?: readonly string[];
  /**
   * Check a successful replacement before counting the item as removed. The caller can
   * verify the new document and keep the change for Undo. Throw to report an unconfirmed
   * change in `failed`. The previous graph is an isolated copy.
   */
  checkSaved?: (change: {
    resource: string;
    source: string;
    before: DatasetCore;
    body: string;
  }) => Promise<void>;
  /**
   * Go on from where an earlier call for the same folder and agent stopped: pass its `next`.
   * The cursor is checked against `folder`, the agent and `root` before any request, and its
   * `sources` against the folder's own access document once that is read. Its `reaches` are a
   * snapshot from the earlier call and are not re-read: after changing a folder's sharing,
   * start a new walk instead of resuming.
   */
  resumeFrom?: RemoveCopiedGrantsCursor;
}

/**
 * Where an unfinished walk stopped (JSON-safe; keep it as returned). It holds the folders still
 * to list, what each one's members inherit for the agent, and the access documents whose copies
 * count as made inside the folder.
 */
export interface RemoveCopiedGrantsCursor {
  readonly folder: string;
  /** The person's WebID or the group's IRI; empty for the public. */
  readonly agent: string;
  /** Set when the walk is for a group or the public; absent for a person. */
  readonly agentType?: "group" | "public";
  readonly pending: readonly {
    readonly url: string;
    readonly depth: number;
    /** The modes the folder's members inherit for the agent; null when unknown. */
    readonly reaches: readonly Mode[] | null;
    /** Members up to and including this URL (in URL order) were already handled. */
    readonly after?: string;
  }[];
  readonly sources: readonly string[];
  /** Set once an earlier call had failures or unchecked folders, so the final status stays `partial`. */
  readonly partial?: true;
}

export interface RemoveCopiedGrantsResult {
  /** The folder's access model. ACP never copies rules, so an ACP folder is not walked. */
  model: "wac" | "acp";
  /** Places whose own access document had the agent's copied rules taken off. */
  removed: string[];
  /**
   * Places (the folder itself included) whose own access document still gives the agent some
   * access afterwards: rules they hold there directly, copies from outside the folder, or copies
   * whose source still grants them.
   */
  remaining: string[];
  /** Places that could not be read, or whose change could not be saved (in this call). */
  failed: { url: string; error: unknown }[];
  /**
   * The walk did not reach everything: a limit was hit, or a folder listing could not be read in
   * full. Places beyond that point were not checked.
   */
  incomplete: boolean;
  /**
   * Folders whose listing could not be read, or not in full: what they hold was not all checked
   * (in this call).
   */
  unchecked: string[];
  /** Present when a limit stopped the walk: call again with it as `resumeFrom` to go on. */
  next?: RemoveCopiedGrantsCursor;
  /**
   * `done`: everything was reached and nothing failed, in this call or in any earlier call of a
   * resumed walk (`remaining` may still list access the agent holds). `more`: a limit stopped the walk; resume with `next`. `partial`: the walk is
   * over but some places failed or could not be checked; trying again may not help, so finish
   * those in Permissions (or remove the agent's access to them directly).
   */
  status: "done" | "more" | "partial";
}

const MODES: readonly Mode[] = ["read", "append", "write", "control"];

/** The agent an earlier call's cursor belongs to. */
function cursorAgent({ agent: id, agentType }: RemoveCopiedGrantsCursor): AgentRef {
  return agentType === "public" ? { type: "public" } : { type: agentType ?? "webid", id };
}

/** Check a cursor's shape and binding before any request; it is caller-held state. */
function validCursor(
  cursor: RemoveCopiedGrantsCursor,
  folder: string,
  key: string,
  root: string,
): RemoveCopiedGrantsCursor {
  const bad = () => roleError("unsupported", folder, "This cursor is for another walk");
  const urls = (values: unknown, check: (url: string) => boolean) =>
    Array.isArray(values) && values.every((url) => typeof url === "string" && check(url));
  try {
    if (
      cursor.folder !== folder ||
      agentKey(cursorAgent(cursor)) !== key ||
      !Array.isArray(cursor.pending) ||
      !cursor.pending.length ||
      !urls(
        cursor.pending.map((entry) => entry.url),
        (url) => url.startsWith(folder) && url.endsWith("/") && scoped(url, root) === url,
      ) ||
      !cursor.pending.every(
        (entry) =>
          Number.isSafeInteger(entry.depth) &&
          entry.depth >= 0 &&
          (entry.reaches === null ||
            (Array.isArray(entry.reaches) &&
              entry.reaches.every((mode: unknown) => MODES.includes(mode as Mode)))) &&
          (entry.after === undefined ||
            (typeof entry.after === "string" && entry.after.startsWith(entry.url))),
      ) ||
      !urls(cursor.sources, (url) => scoped(url, root, true) === url) ||
      (cursor.partial !== undefined && cursor.partial !== true)
    )
      throw bad();
  } catch {
    throw bad();
  }
  return cursor;
}

/**
 * The modes `documents` give the agent (`key`) on the resource (`members`: on its members).
 * Only rules naming the agent are read, so another principal's conditional rule (`acl:origin`,
 * say) never makes the answer unknown; a conditional rule naming the agent is refused, because
 * whether it still grants them cannot be told.
 */
function holds(snapshot: Snapshot, documents: Document[], key: string, members: boolean) {
  const held = new Set<Mode>();
  for (const document of documents) {
    const scope = !members && document.resource === snapshot.resource ? "resource" : "members";
    for (const grant of document.policy.grants) {
      if (!grant.modes.size || (grant.appliesTo !== scope && grant.appliesTo !== "both")) continue;
      for (const clause of grant.who) {
        const named = clause.some((subject) => {
          try {
            return agentKey(subjectAgent(subject)) === key;
          } catch {
            return false;
          }
        });
        if (!named) continue;
        if (grant.except.length || clause.length !== 1)
          throw roleError("unsupported", document.url, "This access is conditional");
        for (const mode of grant.modes) held.add(mode);
      }
    }
  }
  return held;
}

/**
 * List a container's direct members, saying whether the listing was usable in full: every
 * listed member accepted, each a direct child, and the container described at all (an empty
 * 200 body proves nothing about what the folder holds).
 */
async function members(url: string, options: RemoveCopiedGrantsOptions, root: string) {
  const response = await request(url, options, {
    headers: { accept: "text/turtle, application/ld+json;q=0.9" },
    ...(options.signal ? { signal: options.signal } : {}),
  });
  requireOk(response, url);
  const dataset = await parseRdf(response.body ?? "", response.headers.get("content-type"), {
    baseIRI: url,
    maxBytes: MAX_LISTING_BYTES,
    ...(options.signal ? { signal: options.signal } : {}),
  });
  const subject = DataFactory.namedNode(url);
  const listed = new Set(
    [...dataset.match(subject, DataFactory.namedNode(LDP_CONTAINS))].map(
      (quad) => `${quad.object.termType} ${quad.object.value}`,
    ),
  );
  const found = parseContainerMembers(dataset, url, { scope: root }).filter(
    (member) => parent(member.url) === url,
  );
  return {
    found,
    complete:
      found.length === listed.size &&
      found.every((member) => listed.has(`NamedNode ${member.url}`)) &&
      dataset.match(subject).size > 0,
  };
}
function parent(url: string): string {
  return new URL(url.endsWith("/") ? ".." : ".", url).href;
}

/**
 * Remove the rules the roles layer copied into descendants' own WAC documents for `agent`, once
 * the folder no longer grants them. When a child of a shared folder first gets its own access
 * document, every inherited rule is copied into it (marked `materializedFrom`), so taking the
 * agent off the folder alone leaves them their access to that child. Call this after removing the
 * agent's role on the folder itself.
 *
 * The walk lists the folder breadth first, within `maxResources` and `maxDepth`. In each
 * descendant's own document it takes the agent off only rules copied from the folder's document
 * or from a document of a folder inside it, to what the place would inherit now with no document
 * of its own (which may come from a folder ACL added after the copy was made): a copy that no
 * longer grants is removed, one giving more is narrowed to what is still inherited, and one it
 * fully covers stays. Copies below a folder whose access could not be read are kept. Rules the
 * agent holds directly, and copies naming a document outside the folder, are never touched;
 * places where any access remains are listed in `remaining`. Each change is planned from the
 * document read, re-read before writing, and saved with `If-Match`; a lost race or an unreadable
 * place is listed in `failed` and the walk goes on. A folder with no ACL of its own passes its
 * parent's answer down. The agent is a person (never the caller), a group or the public. A change
 * for a group or the public is saved only where the caller holds Control in their own name, so
 * they keep managing the place; elsewhere it is listed in `failed`.
 */
export async function removeCopiedGrants(
  folder: string,
  agent: AgentRef,
  options: RemoveCopiedGrantsOptions,
): Promise<RemoveCopiedGrantsResult> {
  const root = options.root ?? `${new URL(folder).origin}/`;
  scoped(folder, root);
  if (!folder.endsWith("/"))
    throw roleError("unsupported", folder, "Copied rules are removed below a folder");
  if (agent.type !== "webid" && agent.type !== "group" && agent.type !== "public")
    throw roleError(
      "unsupported",
      folder,
      "Copied rules are removed for a person, a group or the public",
    );
  const key = agentKey(agent);
  const me = agentKey({ type: "webid", id: options.webId });
  if (key === me) throw roleError("owner-lockout", folder, "Cannot remove your own access");
  const maxResources = options.maxResources ?? 1000;
  const maxDepth = options.maxDepth ?? 16;
  // 0 would never progress (the same cursor every call) and NaN would remove the limit.
  if (!Number.isSafeInteger(maxResources) || maxResources < 1)
    throw new RangeError(`maxResources must be a positive integer, got ${maxResources}`);
  if (!Number.isSafeInteger(maxDepth) || maxDepth < 0)
    throw new RangeError(`maxDepth must be an integer of at least 0, got ${maxDepth}`);
  const resume = options.resumeFrom && validCursor(options.resumeFrom, folder, key, root);
  const result: RemoveCopiedGrantsResult = {
    model: "wac",
    removed: [],
    remaining: [],
    failed: [],
    incomplete: false,
    unchecked: [],
    status: "done",
  };
  // Failures of earlier calls in a resumed walk, carried by the cursor so the end is never `done`.
  const earlier = resume?.partial === true;
  const finish = (next?: RemoveCopiedGrantsCursor): RemoveCopiedGrantsResult => {
    if (next) result.next = next;
    if (next || result.unchecked.length) result.incomplete = true;
    result.status = next
      ? "more"
      : earlier || result.failed.length || result.incomplete
        ? "partial"
        : "done";
    return result;
  };
  const implementation = options.implementation ?? "css";
  const top = await load(folder, { ...options, root, kind: "folder" });
  if (top.model === "acp") return { ...finish(), model: "acp" };
  // The ACLs inside the walk whose answer is known (a folder with no ACL of its own stands in for
  // the ACL it would have). Copies naming any other document are kept.
  // Copies count as made inside the folder only when their source document is in it or is the
  // folder's own (each place's document is read within that place, so the walk adds no other);
  // a cursor naming any other document belongs to another walk.
  if (resume && !resume.sources.every((url) => url.startsWith(folder) || url === top.ownUrl))
    throw roleError("unsupported", folder, "This cursor is for another walk");
  const sources = new Set<string>(resume?.sources);
  // Folder URL → the modes its members' effective access gives the agent; null when unknown.
  const reaches = new Map<string, Set<Mode> | null>();
  sources.add(top.ownUrl);
  type Entry = { url: string; depth: number; after?: string };
  let queue: Entry[];
  if (resume) {
    queue = resume.pending.map(({ url, depth, after }) => ({
      url,
      depth,
      ...(after === undefined ? {} : { after }),
    }));
    for (const entry of resume.pending)
      reaches.set(entry.url, entry.reaches && new Set(entry.reaches));
  } else {
    const topReaches = holds(top, top.own ? [top.own] : top.documents, key, true);
    reaches.set(folder, topReaches);
    if (!options.places && top.own && (holds(top, [top.own], key, false).size || topReaches.size))
      result.remaining.push(folder);
    queue = [{ url: folder, depth: 0 }];
  }
  // Depth counts from the first folder this call lists, so a resumed walk can go deeper.
  const base = (queue[0] as Entry).depth;
  const deferred: Entry[] = [];
  const cursor = (pending: Entry[]): RemoveCopiedGrantsCursor => ({
    folder,
    agent: agent.type === "public" ? "" : agent.id,
    ...(agent.type === "webid" ? {} : { agentType: agent.type }),
    pending: pending.map((entry) => {
      const known = reaches.get(entry.url);
      return {
        ...entry,
        reaches: known ? MODES.filter((mode) => known.has(mode)) : null,
      };
    }),
    sources: [...sources],
    ...(earlier || result.failed.length || result.unchecked.length
      ? { partial: true as const }
      : {}),
  });
  // Each place is read on its own, without the model pin, so a place with no own document
  // reads as inheriting rather than as a model mismatch.
  const { model: _pinned, resumeFrom: _resume, ...unpinned } = options;
  const places = options.places && new Set(options.places);
  let visited = 0;
  for (let index = 0; index < queue.length; index++) {
    const container = queue[index] as Entry;
    options.signal?.throwIfAborted();
    let listing: Awaited<ReturnType<typeof members>>;
    try {
      listing = await members(container.url, options, root);
    } catch (error) {
      result.failed.push({ url: container.url, error });
      result.unchecked.push(container.url);
      continue;
    }
    if (!listing.complete) result.unchecked.push(container.url);
    // URL order, so that a later call can go on after the last member handled.
    const found = listing.found
      .filter((member) => container.after === undefined || member.url > container.after)
      .sort((a, b) => (a.url < b.url ? -1 : 1));
    let handled = container.after;
    for (const member of found) {
      options.signal?.throwIfAborted();
      if (/\.(?:acl|acr)$/i.test(new URL(member.url).pathname)) continue;
      const onTheWay =
        member.container &&
        [...(places ?? [])].some((p) => p !== member.url && p.startsWith(member.url));
      const wanted = !places || places.has(member.url);
      if (!wanted && !onTheWay) continue;
      if (++visited > maxResources)
        return finish(
          cursor([
            { ...container, ...(handled === undefined ? {} : { after: handled }) },
            ...queue.slice(index + 1),
            ...deferred,
          ]),
        );
      handled = member.url;
      const placeRoot = member.container ? member.url : container.url;
      const placeOptions = {
        ...unpinned,
        root: placeRoot,
        kind: member.container ? ("folder" as const) : ("resource" as const),
      };
      try {
        const snapshot = await load(member.url, placeOptions);
        const own = snapshot.own;
        if (!own) {
          // Inherits: its members see what the folder above passes down.
          const inherited = reaches.get(container.url) as Set<Mode> | null;
          if (member.container) {
            reaches.set(member.url, inherited);
            if (inherited) sources.add(snapshot.ownUrl);
          }
        } else {
          if (own.model !== "wac")
            throw roleError("unsupported", own.url, "A folder's places mix access models");
          const dataset = new Store([...own.dataset]);
          // Copies are judged by what the place would inherit now; when that is unknown (the
          // folder above could not be read) they are kept.
          const inherited = reaches.get(container.url);
          if (
            wanted &&
            inherited &&
            pruneCopiedPrincipal(dataset, member.url, agent, sources, inherited)
          ) {
            // The edited document must still read under the same strict role policy.
            const policy = readPolicy(dataset, member.url, own.url, "wac", implementation);
            // The caller may hold Control only through the group being taken off.
            if (agent.type !== "webid") {
              const kept: Document = { ...own, dataset, policy };
              const scopes = member.container ? [false, true] : [false];
              if (!scopes.every((inside) => holds(snapshot, [kept], me, inside).has("control")))
                throw roleError("owner-lockout", member.url, "You must keep Control in your name");
            }
            if (own.etag === null || !/^(?:W\/)?"[\x21\x23-\x7e\x80-\xff]*"$/.test(own.etag))
              throw roleError(
                "precondition-required",
                own.url,
                "An ETag is required for replacement",
              );
            const latest = await load(member.url, placeOptions);
            if (JSON.stringify(validators(latest)) !== JSON.stringify(validators(snapshot)))
              throw roleError("conflict", member.url, "Access changed before it could be removed");
            const body = await serialize(dataset);
            const response = await request(own.url, options, {
              method: "PUT",
              headers: { "content-type": "text/turtle", "if-match": own.etag },
              body,
              ...(options.signal ? { signal: options.signal } : {}),
            });
            requireOk(response, own.url);
            await options.checkSaved?.({
              resource: member.url,
              source: own.url,
              before: new Store([...own.dataset]),
              body,
            });
            result.removed.push(member.url);
          }
          // What is left there. A conditional rule naming the agent leaves it unknown: the place
          // is reported in `remaining` (never as cleared, and never as failed after a save that
          // succeeded), and copies below it are kept, as below a folder that could not be read.
          const after = readPolicy(dataset, member.url, own.url, "wac", implementation);
          const document = { ...own, dataset, policy: after, etag: null };
          let onMembers: Set<Mode> | null = null;
          let left = true;
          try {
            onMembers = holds(snapshot, [document], key, true);
            left = holds(snapshot, [document], key, false).size > 0 || onMembers.size > 0;
          } catch {
            // Conditional: unknown, so kept as remaining.
          }
          if (member.container) {
            reaches.set(member.url, onMembers);
            if (onMembers) sources.add(own.url);
          }
          if (left && wanted) result.remaining.push(member.url);
        }
      } catch (error) {
        result.failed.push({ url: member.url, error });
        // A folder whose own access is unknown is still walked: a place below it with an ACL of
        // its own passes a known answer further down. Copies it would judge are kept.
        if (member.container && !reaches.has(member.url)) reaches.set(member.url, null);
      }
      if (member.container && (!places || onTheWay)) {
        const entry = { url: member.url, depth: container.depth + 1 };
        if (entry.depth - base > maxDepth) deferred.push(entry);
        else queue.push(entry);
      }
    }
  }
  return finish(deferred.length ? cursor(deferred) : undefined);
}
