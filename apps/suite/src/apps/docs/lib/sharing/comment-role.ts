// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
import { refuseRedirects } from "@jeswr/guarded-fetch";
import { readScopedGrants } from "@jeswr/pod-access/roles";
import { safeHttpIri } from "@jeswr/rdf-serialize";
import { Store } from "n3";
import type { GroupPart } from "../../../../shell/groups/group-sharing";
import { applyWacChange } from "../../../../shell/share/wac-rules";
import {
  isPartialScope,
  loadSharing,
  type SharingSession,
  type SharingSnapshot,
  toSharingState,
} from "../../../drive/lib/sharing/adapter";
import { SharingError } from "../../../drive/lib/sharing/rdf";
import {
  type AccessCapture,
  CAPTURE_LIMIT,
  recordAccess,
  verifyCommentAccess,
} from "../../../drive/lib/sharing/verify";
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
async function loadPart(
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
export function commentGroupPart(session: SharingSession, resource: string): GroupPart {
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
    async change(id, role, signal, expected) {
      if (safeHttpIri(id) !== id) throw new SharingError(UNAVAILABLE);
      const { transport, current } = await read(signal);
      const rows = (snapshot: SharingSnapshot) =>
        snapshot.grants.grants.filter(({ agent }) => agent.type === "group" && agent.id === id);
      const before = rows(current);
      if (before.some((row) => row.inherited || row.role === "manager"))
        throw new SharingError(UNAVAILABLE);
      if (expected !== undefined && (before[0]?.role ?? null) !== expected)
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
