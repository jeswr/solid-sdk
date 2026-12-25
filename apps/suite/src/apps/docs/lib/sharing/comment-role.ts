// AUTHORED-BY GPT-6.3 Astra
import { refuseRedirects } from "@jeswr/guarded-fetch";
import { readGrants, readScopedGrants, setGrants } from "@jeswr/pod-access/roles";
import { safeHttpIri } from "@jeswr/rdf-serialize";
import { Store } from "n3";
import type { GroupPart } from "../../../../shell/groups/group-sharing";
import { applyWacChange } from "../../../../shell/share/wac-rules";
import {
  applySharing,
  isPartialScope,
  loadSharing,
  type SharingSession,
  type SharingSnapshot,
  toGrants,
  toSharingState,
} from "../../../drive/lib/sharing/adapter";
import { SharingError } from "../../../drive/lib/sharing/rdf";
import type { SharingRole, SharingSelection } from "../../../drive/lib/sharing/types";
import {
  type AccessCapture,
  CAPTURE_LIMIT,
  recordAccess,
  verifyCommentAccess,
} from "../../../drive/lib/sharing/verify";
import { docContainerUrls } from "../model/layout";
import { serializeTurtle } from "../model/rdf-io";

const UNAVAILABLE = "Comment access couldn’t be confirmed. Check sharing and try again.";

interface SplitComments extends SharingSnapshot {
  appenders: ReadonlySet<string>;
  policy: AccessCapture;
  etag: string;
}

function split(part: SharingSnapshot): part is SplitComments {
  return "appenders" in part;
}

/** Only a verified permission to add to the document's own comments container
 * can account for a difference between folder and member access. */
export async function loadPart(
  session: SharingSession,
  url: string,
  comments: string,
): Promise<SharingSnapshot> {
  try {
    return await loadSharing(session, url);
  } catch (error) {
    if (url !== comments || !isPartialScope(error)) throw error;
  }
  const recorder = recordAccess(session.fetch);
  const scoped = await readScopedGrants(url, {
    root: session.storageUrl,
    fetch: recorder.fetch,
    kind: "folder",
    model: "wac",
  });
  const [policy, ...other] = await recorder.documents(url);
  if (!policy || other.length || policy.resource !== url) throw new SharingError(UNAVAILABLE);
  const etag = /^200 ("[^"]+")$/.exec(recorder.validators().get(policy.url) ?? "")?.[1];
  if (!etag) throw new SharingError(UNAVAILABLE);
  const appenders = verifyCommentAccess(url, policy, scoped.contents);
  const state = toSharingState(scoped.contents);
  const part: SplitComments = {
    resource: url,
    state,
    appenders,
    policy,
    etag,
    grants: { url, version: scoped.version, grants: scoped.contents },
    canManage: state.people.some((p) => p.webId === session.webId && p.role === "owner"),
    contentsDiffer: false,
  };
  return part;
}

const options = (session: SharingSession, resource: string) => ({
  fetch: session.fetch,
  root: session.storageUrl,
  webId: session.webId,
  kind: "document" as const,
  model: "wac" as const,
  commentsContainer: docContainerUrls(resource).comments,
});

/** Verify the SDK's combined view against the independently checked folder.
 * A person who may only read the document can never edit its log or attachments. */
export async function commentAccess(
  session: SharingSession,
  main: SharingSnapshot,
  part?: SharingSnapshot,
) {
  if (!part) return;
  // An orphaned Append after an interrupted save is a difference for the
  // owner to repair. Only an actual document reader can be a commenter.
  const expected = new Set(
    split(part)
      ? main.state.people
          .filter((person) => person.role === "viewer" && part.appenders.has(person.webId))
          .map((person) => person.webId)
      : [],
  );
  const snapshot = await readGrants(main.resource, options(session, main.resource)).catch(
    () => undefined,
  );
  if (!snapshot && !expected.size) return;
  if (!snapshot) throw new SharingError(UNAVAILABLE);
  const recognised = new Set<string>();
  for (const grant of snapshot.grants) {
    // Write on a mismatched folder also implies Append. Keep the original
    // document role and let the existing repair flow remove the extra rights.
    const { agent } = grant;
    if (grant.role === "commenter" && agent.type === "webid" && expected.has(agent.id))
      recognised.add(agent.id);
  }
  if (recognised.size !== expected.size) throw new SharingError(UNAVAILABLE);
  return recognised;
}

/** The SDK writes just the change to Append with the exact combined snapshot
 * as precondition. It materialises inherited WAC rules on first use. */
export async function setCommenters(
  session: SharingSession,
  resource: string,
  wanted: ReadonlySet<string>,
) {
  const opts = options(session, resource);
  const current = await readGrants(resource, opts);
  const remaining = new Set(wanted);
  let changed = false;
  const grants = current.grants.map((grant) => {
    if (grant.agent.type !== "webid") return grant;
    const wants = remaining.delete(grant.agent.id);
    if (!wants && grant.role !== "commenter") return grant;
    if (grant.inherited || (grant.role !== "viewer" && grant.role !== "commenter"))
      throw new SharingError(UNAVAILABLE);
    const role = wants ? ("commenter" as const) : ("viewer" as const);
    if (grant.role !== role) changed = true;
    return { ...grant, role };
  });
  if (remaining.size) throw new SharingError(UNAVAILABLE);
  if (!changed) return;
  const result = await setGrants([resource], grants, { ...opts, expected: current });
  if (result.failed.length || !result.applied.includes(resource))
    throw new SharingError(UNAVAILABLE);
}

/** A normal folder edit cannot express the different rights of existing
 * commenters. Keep their rules in place while changing other named grants.
 * As in the shell, split shared rules before changing a single principal. */
export async function applyPart(
  session: SharingSession,
  part: SharingSnapshot,
  selection: SharingSelection,
) {
  if (!split(part)) return applySharing(session, part, selection);
  if (!part.canManage) throw new SharingError(UNAVAILABLE);
  if (!toGrants(session, part, selection)) return part;
  const dataset = new Store([...part.policy.dataset]);
  const before = new Map(part.state.people.map((p) => [p.webId, p.role]));
  const after = new Map(selection.people.map((p) => [p.webId, p.role]));
  const change = (
    webId: string | undefined,
    from: SharingRole | undefined,
    to: SharingRole | undefined,
  ) => {
    if (from === to) return;
    if (from === "owner" || to === "owner" || to === "commenter")
      throw new SharingError(UNAVAILABLE);
    // Write includes Append. A reader never gets Append on a comment, even
    // when the grant it replaces explicitly included it.
    const add = to === "editor" ? ["Read", "Write"] : to === "viewer" ? ["Read"] : [];
    applyWacChange(
      dataset,
      part.resource,
      webId ? { kind: "webid", webId } : { kind: "public" },
      add,
      ["Read", "Write", "Append"],
      part.resource,
    );
  };
  for (const id of new Set([...before.keys(), ...after.keys()]))
    change(id, before.get(id), after.get(id));
  const general =
    selection.link === "none" && selection.public === "viewer" ? "viewer" : selection.link;
  change(
    undefined,
    part.state.link === "none" ? undefined : part.state.link,
    general === "none" ? undefined : general,
  );
  const fresh = await savePolicy(session, part, dataset);
  if (!fresh.canManage || toGrants(session, fresh, selection)) throw new SharingError(UNAVAILABLE);
  return fresh;
}

async function savePolicy(session: SharingSession, part: SplitComments, dataset: Store) {
  const body = await serializeTurtle(dataset);
  if (new TextEncoder().encode(body).length > CAPTURE_LIMIT) throw new SharingError(UNAVAILABLE);
  const written = await refuseRedirects(session.fetch)(part.policy.url, {
    method: "PUT",
    headers: { "if-match": part.etag, "content-type": "text/turtle" },
    body,
  });
  if (!written.ok) throw new SharingError(UNAVAILABLE);
  return loadPart(session, part.resource, part.resource);
}

/** The SDK rejects ordinary group changes to folders with differing rights.
 * Preserve the checked commenter rows when a group gains or loses access.
 * The directory verifies the group before it grants any access. */
export function commentGroupPart(
  session: SharingSession,
  part?: SharingSnapshot,
): GroupPart | undefined {
  if (!part || !split(part)) return;
  const { resource } = part;
  const read = async (signal?: AbortSignal) => {
    signal?.throwIfAborted();
    const transport: SharingSession = {
      ...session,
      fetch: (url, init) => {
        signal?.throwIfAborted();
        return session.fetch(url, signal ? { ...init, signal } : init);
      },
    };
    const current = await loadPart(transport, resource, resource);
    if (!split(current) || !current.canManage) throw new SharingError(UNAVAILABLE);
    return { transport, current };
  };
  return {
    resource,
    read: async (signal) => (await read(signal)).current.grants.grants,
    async change(id, role, signal) {
      if (safeHttpIri(id) !== id) throw new SharingError(UNAVAILABLE);
      const { transport, current } = await read(signal);
      const rows = (snapshot: SharingSnapshot) =>
        snapshot.grants.grants.filter(({ agent }) => agent.type === "group" && agent.id === id);
      const before = rows(current);
      if (before.some((row) => row.inherited || row.role === "manager"))
        throw new SharingError(UNAVAILABLE);
      if ((before[0]?.role ?? null) === role) return;
      const dataset = new Store([...current.policy.dataset]);
      applyWacChange(
        dataset,
        resource,
        { kind: "group", id },
        role === "editor" ? ["Read", "Write"] : role === "viewer" ? ["Read"] : [],
        ["Read", "Write", "Append"],
        resource,
      );
      const fresh = await savePolicy(transport, current, dataset);
      const after = rows(fresh);
      if (!fresh.canManage || !split(fresh) || (after[0]?.role ?? null) !== role)
        throw new SharingError(UNAVAILABLE);
    },
  };
}
