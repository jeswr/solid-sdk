// AUTHORED-BY Claude Opus 5.6
import type { AgentRow, PermissionLine, PermissionResource } from "./types";

/**
 * Whether a grant is the public Read that the account's own `groups/` folder sets. Servers read
 * group membership there without signing in, so taking it away ends every share made with a group.
 * Nothing wider is needed, and none of it is kept: whoever can write there can join any group. A
 * document with access rules of its own isn't used as a group, and a grant the folder only
 * inherits is set elsewhere. Groups exist on Web Access Control pods only: on any other system
 * the folder is like the rest.
 */
export function isGroupsFolderGrant(
  resource: Pick<PermissionResource, "url" | "inheritedFrom" | "system" | "modes" | "subject">,
  storage: string,
): boolean {
  return (
    resource.system === "wac" &&
    resource.subject?.kind === "public" &&
    resource.modes.every((mode) => mode === "read") &&
    (resource.inheritedFrom ?? resource.url) === new URL("groups/", storage).href
  );
}

/**
 * The public row without its access to the groups folder, which group sharing needs,
 * and that access. Any other row is returned whole: its access there can be removed.
 */
export function splitGroupsFolder(
  row: AgentRow,
  storage: string,
): { row: AgentRow; groups: PermissionLine[] } {
  if (row.kind !== "public") return { row, groups: [] };
  const groups = row.lines.filter((line) =>
    line.resources.every((resource) => isGroupsFolderGrant(resource, storage)),
  );
  return groups.length
    ? { row: { ...row, lines: row.lines.filter((line) => !groups.includes(line)) }, groups }
    : { row, groups };
}
