// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
// Aggregation ported from apps/access-manager/src/lib/grants.ts (byAgent / shareLines).
import type { Subject } from "@jeswr/pod-access";
import { DataFactory } from "n3";
import type { Classification } from "../model/domains";
import { httpUrl } from "../model/rdf";
import { documentFolders, joinItems } from "./joined";
import { leftOverCopies } from "./left-over";
import { mergeRecord, recordForGrant } from "./records";
import { roleForModes, unionModes } from "./roles";
import { isSetUpPlace } from "./set-up";
import type {
  AgentRow,
  GrantRecordIndex,
  ModeId,
  PermissionLine,
  PermissionsSnapshot,
  RoleId,
  WalkedAccess,
} from "./types";
import { authorizationTurtle, clauseSignature, grantSignature, isExposureCondition } from "./vocab";

export function classifyAgent(subject: Subject): Pick<AgentRow, "kind" | "key" | "id"> | undefined {
  switch (subject.kind) {
    case "group":
      if (!httpUrl(subject.group)) return undefined;
      return { kind: "group", key: `group:${subject.group}`, id: subject.group };
    case "public":
    case "authenticated":
      return { kind: subject.kind, key: subject.kind, id: subject.kind };
    case "origin":
      return { kind: "app", key: subject.origin, id: subject.origin };
    case "client":
      return { kind: "app", key: subject.clientId, id: subject.clientId };
    case "agent": {
      const url = httpUrl(subject.webId);
      const app =
        url?.protocol === "https:" &&
        !url.hash &&
        (/\.json(?:ld)?$/i.test(url.pathname) ||
          /(?:^|\/)client[_-]?id(?:\/|$)/i.test(url.pathname));
      return { kind: app ? "app" : "person", key: subject.webId, id: subject.webId };
    }
    default:
      return undefined;
  }
}
export function modeLabel(mode: ModeId): string {
  return { read: "Read", write: "Change", append: "Add", control: "Manage access" }[mode];
}
export function roleLabel(role: RoleId): string {
  return {
    viewer: "Can see",
    commenter: "Can comment",
    editor: "Can change",
    manager: "Can manage access",
  }[role];
}
export function aggregateHoldings(
  nodes: readonly WalkedAccess[],
  ctx: {
    webId: string;
    classify(url: string): Classification | undefined;
    records?: GrantRecordIndex;
    nameOf?(url: string): string | undefined;
    /** The check stopped before the end of the pod. */
    truncated?: boolean;
    /** Places whose contents or access couldn't be read. */
    unread?: ReadonlySet<string>;
    storage?: string;
    /** The photos in an album, by the addresses of their documents. */
    photosOf?(album: string): readonly string[] | undefined;
  },
): Omit<PermissionsSnapshot, "failures" | "truncated" | "warnings"> {
  nodes = nodes.map((node) => ({
    ...node,
    policy: {
      ...node.policy,
      grants: node.policy.grants.flatMap((grant) =>
        !node.inherited && node.isContainer && grant.appliesTo === "both"
          ? [
              { ...grant, appliesTo: "resource" as const },
              { ...grant, appliesTo: "members" as const },
            ]
          : [grant],
      ),
    },
  }));
  const leftOver = leftOverCopies(nodes);
  const rows = new Map<string, AgentRow>();
  const ownScopes = new Map<
    string,
    { row: AgentRow; url: string; resource?: PermissionLine; members?: PermissionLine }
  >();
  const publicItems = new Set<string>();
  /** Those whose contents are public as well, not only the folder's own listing. */
  const publicFolders = new Set<string>();
  /** All that anyone may do at each place, whichever rule says so. */
  const publicModes = new Map<string, Set<ModeId>>();
  for (const node of nodes) {
    const classification = ctx.classify(node.url);
    for (const grant of node.policy.grants) {
      // Unmodelled restrictions must not turn into unconditional display rows.
      if (grant.except.length || node.policy.denials.length || !grant.modes.size) continue;
      const applies = node.inherited
        ? grant.appliesTo !== "resource"
        : grant.appliesTo !== "members";
      for (const clause of grant.who) {
        if (clause.some((subject) => !classifyAgent(subject) && !isExposureCondition(subject)))
          continue;
        for (const subject of clause) {
          const agent = classifyAgent(subject);
          if (!agent || agent.id === ctx.webId) continue;
          if (
            agent.kind === "public" &&
            clause.every((atom) => atom.kind === "public" || isExposureCondition(atom))
          ) {
            publicModes.set(
              node.url,
              new Set([...(publicModes.get(node.url) ?? []), ...grant.modes]),
            );
            if (grant.modes.has("read")) {
              if (applies) publicItems.add(node.url);
              if (grant.appliesTo !== "resource") publicFolders.add(node.url);
            }
          }
          // Compact only descendants of the same data type. Other types still point
          // at the governing parent when revoked, but must remain visible.
          if (
            node.inherited &&
            nodes.some(
              (ancestor) =>
                ancestor.isContainer &&
                ancestor.url !== node.url &&
                node.url.startsWith(ancestor.url) &&
                (!classification?.dataType ||
                  ctx.classify(ancestor.url)?.dataType?.id === classification.dataType.id) &&
                ancestor.policy.grants.some(
                  (other) =>
                    other.source.url === grant.source.url &&
                    other.source.node === grant.source.node &&
                    other.appliesTo !== "resource",
                ),
            )
          )
            continue;
          const inherited = node.inherited || grant.appliesTo === "members";
          const scope = inherited ? "members" : "resource";
          const inheritedFrom = inherited ? (node.inheritedFrom ?? node.url) : undefined;
          const record = mergeRecord(
            node.records?.get(grant.source.node) ?? {},
            recordForGrant(
              ctx.records,
              grant.source.node,
              agent.id,
              node.inheritedFrom ?? node.url,
              grant.modes,
            ),
          );
          const conditions = clause.filter((atom) => atom !== subject);
          const restrictions = conditions.filter(isExposureCondition);
          const conditionEnforcement = restrictions.length
            ? node.system === "wac" &&
              node.implementation === "css" &&
              restrictions.every((atom) => atom.kind === "origin")
              ? ("ignored" as const)
              : ("unknown" as const)
            : undefined;
          let row = rows.get(agent.key);
          if (!row) {
            row = { ...agent, lines: [] };
            rows.set(agent.key, row);
          }
          if (record.created && (!row.since || record.created < row.since))
            row.since = record.created;
          const changed = record.modified ?? record.created;
          if (changed && (!row.lastChanged || changed > row.lastChanged)) row.lastChanged = changed;
          const identity = [
            agent.key,
            classification?.dataType?.id,
            grant.source.url,
            record.purpose?.iri,
            record.purpose?.label,
            record.expiresAt,
            clauseSignature(conditions),
            conditionEnforcement,
          ];
          const key = JSON.stringify([
            ...identity.slice(0, 3),
            inheritedFrom,
            ...identity.slice(3),
          ]);
          let line = row.lines.find((line) => line.key === key);
          if (!line) {
            line = {
              key,
              dataType: classification?.dataType
                ? { id: classification.dataType.id, label: classification.dataType.label }
                : undefined,
              domainId: classification?.domain.id ?? "other",
              resources: [],
              role: "viewer",
              modes: [],
              inherited,
              ...(conditions.length ? { conditions } : {}),
              ...(conditionEnforcement ? { conditionEnforcement } : {}),
              ...(record.purpose ? { purpose: record.purpose } : {}),
              ...(record.expiresAt ? { expiresAt: record.expiresAt } : {}),
            };
            row.lines.push(line);
          }
          if (!node.inherited && node.isContainer) {
            const folderKey = JSON.stringify([node.url, ...identity]);
            const pair = ownScopes.get(folderKey) ?? { row, url: node.url };
            pair[scope] = line;
            ownScopes.set(folderKey, pair);
          }
          const existing = line.resources.find(
            (r) =>
              r.url === node.url &&
              r.node === grant.source.node &&
              r.scope === scope &&
              JSON.stringify(r.subject) === JSON.stringify(subject),
          );
          if (existing) {
            existing.modes = unionModes([...existing.modes, ...grant.modes]);
            existing.signature = grantSignature({ ...grant, modes: new Set(existing.modes) });
          } else {
            const name = ctx.nameOf?.(node.url);
            // The profile stays public on purpose, whatever its folder does.
            const from =
              subject.kind === "public" && node.url === ctx.webId.split("#")[0]
                ? undefined
                : leftOver(node, grant, subject);
            line.resources.push({
              url: node.url,
              ...(name ? { name } : {}),
              isContainer: node.isContainer,
              modes: unionModes(grant.modes),
              inherited,
              ...(inheritedFrom ? { inheritedFrom } : {}),
              source: grant.source.url,
              node: grant.source.node,
              subject,
              clause,
              signature: grantSignature(grant),
              ...(node.dataset
                ? {
                    authorization: authorizationTurtle(
                      node.dataset,
                      grant.source.node.includes(":")
                        ? DataFactory.namedNode(grant.source.node)
                        : DataFactory.blankNode(grant.source.node),
                    ),
                  }
                : {}),
              system: node.system,
              ...(node.implementation ? { implementation: node.implementation } : {}),
              scope,
              ...(from ? { leftOver: from } : {}),
            });
          }
          line.modes = unionModes([...line.modes, ...grant.modes]);
          line.role = roleForModes(line.modes);
          line.inherited = line.resources.every((r) => r.inherited);
        }
      }
    }
  }
  for (const { row, url, resource, members } of ownScopes.values()) {
    // A shared ACL may also govern other resources. Only compact this folder's
    // own two scopes, never an ancestor's defaults or an unrelated target.
    if (
      resource?.resources.some((r) => r.url !== url) ||
      members?.resources.some((r) => r.url !== url || r.inheritedFrom !== url)
    )
      continue;
    if (members) members.folderScope = "members";
    if (!resource) continue;
    if (members && JSON.stringify(resource.modes) === JSON.stringify(members.modes)) {
      resource.resources.push(...members.resources);
      row.lines = row.lines.filter((line) => line !== members);
    } else {
      // Unmerged, this line covers the folder alone, whether or not a members line sits beside
      // it: unlabelled it would read as broader than "Everything in …".
      resource.folderScope = "resource";
    }
  }
  const folders = documentFolders(nodes, ctx.classify);
  for (const row of rows.values()) joinItems(row, nodes, folders, ctx);
  const rank = (row: AgentRow) =>
    row.kind === "public" ? 0 : row.kind === "authenticated" ? 1 : 2;
  const sorted = [...rows.values()].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (Date.parse(b.lastChanged ?? "") || 0) - (Date.parse(a.lastChanged ?? "") || 0) ||
      (a.name ?? a.id).localeCompare(b.name ?? b.id),
  );
  const publicPlaces = topPlaces(publicItems, publicFolders, folders);
  const { storage } = ctx;
  /** At a place, and at what is counted with it: a public folder's contents have no count. */
  const modesAt = (url: string) =>
    unionModes(
      [...publicModes].flatMap(([at, modes]) =>
        at === url || (publicFolders.has(url) && at.startsWith(url)) ? [...modes] : [],
      ),
    );
  const publicSetUp = storage
    ? publicPlaces.filter((url) =>
        isSetUpPlace(
          { url, modes: modesAt(url), scope: publicFolders.has(url) ? "members" : "resource" },
          storage,
          ctx.webId,
        ),
      ).length
    : 0;
  const publicProfile = publicItems.has(ctx.webId.split("#")[0] as string);
  return {
    rows: sorted,
    summary: {
      apps: sorted.filter((r) => r.kind === "app").length,
      people: sorted.filter((r) => r.kind === "person").length,
      publicItems: publicPlaces.length,
      ...(publicSetUp ? { publicSetUp } : {}),
      ...(publicProfile ? { publicProfile } : {}),
    },
  };
}

/**
 * Public places, not scopes (sst-5zxj): a public folder counts once, with everything inside it
 * that is public through it or on its own, and so does a public document with its own folder;
 * only places outside those add to the count.
 */
function topPlaces(
  urls: ReadonlySet<string>,
  open: ReadonlySet<string>,
  documents: ReadonlyMap<string, string>,
): string[] {
  const folders = [...open].filter((url) => url.endsWith("/") && urls.has(url));
  const parts = [...documents].flatMap(([folder, document]) =>
    urls.has(document) ? [folder] : [],
  );
  return [...urls].filter(
    (url) =>
      !folders.some((folder) => folder !== url && url.startsWith(folder)) &&
      !parts.some((folder) => url.startsWith(folder)),
  );
}
