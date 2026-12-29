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
 * The public row without its access to the groups folder, which group sharing needs, and that
 * access. One line can hold both, and is then in both answers under the same key. Any other row is
 * returned whole: its access there can be removed.
 */
export function splitGroupsFolder(
  row: AgentRow,
  storage: string,
): { row: AgentRow; groups: PermissionLine[] } {
  if (row.kind !== "public") return { row, groups: [] };
  const part = (held: boolean) =>
    row.lines.flatMap((line) => {
      const resources = line.resources.filter(
        (resource) => isGroupsFolderGrant(resource, storage) === held,
      );
      if (!resources.length) return [];
      return [resources.length === line.resources.length ? line : { ...line, resources }];
    });
  const groups = part(true);
  return groups.length ? { row: { ...row, lines: part(false) }, groups } : { row, groups };
}

/**
 * Whether taking away all of a public row but what `splitGroupsFolder` keeps ends group sharing:
 * one rule there gives more than Read, so Read goes with it. Settings > Groups can put it back.
 */
export function endsGroupSharing(row: AgentRow, storage: string): boolean {
  if (row.kind !== "public") return false;
  const { groups } = splitGroupsFolder(row, storage);
  const folder = new URL("groups/", storage).href;
  return (
    !groups.length &&
    row.lines.some((line) =>
      line.resources.some(
        ({ url, inheritedFrom, modes }) =>
          (inheritedFrom ?? url) === folder && modes.includes("read"),
      ),
    )
  );
}
