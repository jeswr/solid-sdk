// AUTHORED-BY Codex GPT-6
import {
  isGrantableTarget,
  isRoleError,
  readAccessModes,
  removeGrant,
  setGrants,
} from "@jeswr/pod-access/roles";
import { GROUP_UNSUPPORTED } from "@jeswr/suite-groups";
import type { PodSession } from "@/lib/session/types";
import { groupDirectory } from "@/shell/groups/client";
import {
  groupAccess,
  loadSharing,
  SharingConflictError,
  SharingIncompleteError,
  SharingRefreshError,
  type SharingSnapshot,
  saveError,
} from "../sharing/adapter";
import { pinFetch, recordAccess } from "../sharing/verify";
import type { AudienceChange } from "./audience";

export type GroupChange = Extract<AudienceChange, { kind: "group" }>;

export function groupRole(snapshot: SharingSnapshot, id: string, allowInherited = false) {
  const group = groupAccess(snapshot.grants.grants).find((group) => group.id === id);
  if (!group) return null;
  if ((!allowInherited && group.inherited) || (group.role !== "editor" && group.role !== "viewer"))
    throw new Error("This group has separate or inherited access. Change it at its source.");
  return group.role;
}

/** Only a verified group from this account may receive access. Never turn its members into
 * individual grants. A lost or unreadable group can still be removed by its exact identifier. */
export async function checkGroup(session: PodSession, change: GroupChange) {
  const directory = await groupDirectory(session);
  if (!change.role) return;
  const { groups } = await directory.listing().catch((cause) => {
    throw new Error("Couldn't read groups. Check Groups & family before trying again.", { cause });
  });
  if (!groups.some(({ id }) => id === change.id))
    throw new Error("This group couldn't be read. Check it in Groups & family.");
}

export async function checkGroupTarget(session: PodSession, url: string) {
  if (!isGrantableTarget(url, session.storageUrl, ["groups"]))
    throw new Error("This item can't be shared with groups.");
  try {
    await readAccessModes(url, {
      fetch: session.fetch,
      root: session.storageUrl,
      model: "wac",
      kind: url.endsWith("/") ? "folder" : "resource",
    });
  } catch (error) {
    if (isRoleError(error) && error.code === "unsupported") throw new Error(GROUP_UNSUPPORTED);
    throw error;
  }
}

/** Apply exactly one symbolic grant. An additive grant cannot lower an editor to a viewer.
 * Bind replacements to the verified read, and removals (which lack an expected option) to
 * the same policy validators. The SDK still conditions the write on its own read. */
export async function changeGroupAccess(
  session: PodSession,
  url: string,
  change: GroupChange,
  signal: AbortSignal,
): Promise<SharingSnapshot> {
  const { id, role, before } = change;
  if (role !== null && role !== "viewer" && role !== "editor")
    throw new Error("Choose Viewer or Editor for a group.");
  await checkGroupTarget(session, url);
  await checkGroup(session, change);
  const recorder = recordAccess(session.fetch);
  const current = await loadSharing({ ...session, fetch: recorder.fetch }, url);
  if (!current.canManage || current.contentsDiffer || groupRole(current, id) !== before)
    throw new SharingConflictError(current);
  signal.throwIfAborted();
  const agent = { type: "group" as const, id };
  const options = {
    fetch: session.fetch,
    webId: session.webId,
    root: session.storageUrl,
    model: "wac" as const,
    kind: url.endsWith("/") ? ("folder" as const) : ("resource" as const),
  };
  const others = current.grants.grants.filter(
    (row) => row.agent.type !== "group" || row.agent.id !== id,
  );
  let failure: unknown;
  try {
    const result = role
      ? await setGrants([url], [...others, { agent, role, inherited: false, source: "" }], {
          ...options,
          expected: current.grants,
        })
      : await removeGrant([url], agent, {
          ...options,
          fetch: pinFetch(session.fetch, recorder.validators()),
        });
    failure = result.failed[0]?.error;
  } catch (error) {
    failure = error;
  }
  const fresh = await loadSharing(session, url).catch((error) => {
    throw new SharingRefreshError(error, false);
  });
  if (!fresh.canManage || fresh.contentsDiffer)
    throw new SharingIncompleteError(fresh, [change.name ?? id], { cause: failure });
  const actual = groupRole(fresh, id);
  if (failure && actual === before) {
    if (isRoleError(failure) && failure.code === "conflict") throw new SharingConflictError(fresh);
    throw saveError(failure, true);
  }
  if (actual !== role)
    throw new SharingIncompleteError(fresh, [change.name ?? id], { cause: failure });
  return fresh;
}
