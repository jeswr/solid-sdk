// AUTHORED-BY Claude Opus 5.6
// What a new account already has open to everyone: its profile, so people and apps can find it, and
// a few files that say what the address is. The person shared none of it, so it is no warning.

import type { AgentRow, PermissionResource } from "./types";

const ROOT_FILES = /^(?:README(?:\.\w+)?|favicon\.ico|robots\.txt)$/i;
const TYPE_INDEX = /^settings\/public-?type-?index(?:\.ttl)?$/i;

/** Whether this public access comes with an account. */
export function isSetUpPlace(
  { url, modes, scope }: Pick<PermissionResource, "url" | "modes" | "scope">,
  storage: string,
  webId: string,
): boolean {
  if (!url.startsWith(storage)) return false;
  const path = url.slice(storage.length);
  // People and apps leave messages in the inbox, and can't read what is there.
  if (path === "inbox/") return modes.every((mode) => mode === "append");
  if (modes.some((mode) => mode !== "read")) return false;
  const profile = webId.split("#")[0];
  return (
    url === profile ||
    // The top folder's own listing, never what is in it.
    (path === "" && scope !== "members") ||
    (path === "profile/" && profile === `${url}card`) ||
    ROOT_FILES.test(path) ||
    TYPE_INDEX.test(path)
  );
}

/**
 * Whether all of a public row's access comes with an account. Leave out its access to the groups
 * folder first (`splitGroupsFolder`), which says for itself what is public.
 */
export function isSetUpOnly(row: AgentRow, storage: string, webId: string): boolean {
  return (
    row.kind === "public" &&
    row.lines.every((line) =>
      line.resources.every((resource) => isSetUpPlace(resource, storage, webId)),
    )
  );
}

/** Whether a public row lets people read the account's profile. */
export function showsProfile(row: AgentRow, webId: string): boolean {
  const profile = webId.split("#")[0] as string;
  return row.lines.some(({ resources }) =>
    resources.some(
      ({ url, modes, scope }) =>
        modes.includes("read") &&
        // What is in a folder is listed under the folder.
        (url === profile || (scope === "members" && profile.startsWith(url))),
    ),
  );
}
