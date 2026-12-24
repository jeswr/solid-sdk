// AUTHORED-BY Claude Opus 5.6
import type { AgentRow, PermissionLine, PermissionResource } from "./types";

/**
 * Whether a grant is set by the account's own `groups/` folder. Servers read group membership
 * there without signing in, so taking its public access away ends every share made with a group.
 * A grant the folder only inherits is set elsewhere, and is not its own. Groups exist on Web
 * Access Control pods only: on any other system the folder is like the rest.
 */
export function isGroupsFolderGrant(
  resource: Pick<PermissionResource, "url" | "inheritedFrom" | "system">,
  storage: string,
): boolean {
  return (
    resource.system === "wac" &&
    (resource.inheritedFrom ?? resource.url).startsWith(new URL("groups/", storage).href)
  );
}

/**
 * A public or signed-in row without its access to the groups folder, which group sharing needs,
 * and that access. Any other row is returned whole: a person's access there can be removed.
 */
export function splitGroupsFolder(
  row: AgentRow,
  storage: string,
): { row: AgentRow; groups: PermissionLine[] } {
  if (row.kind !== "public" && row.kind !== "authenticated") return { row, groups: [] };
  const groups = row.lines.filter((line) =>
    line.resources.every((resource) => isGroupsFolderGrant(resource, storage)),
  );
  return groups.length
    ? { row: { ...row, lines: row.lines.filter((line) => !groups.includes(line)) }, groups }
    : { row, groups };
}
