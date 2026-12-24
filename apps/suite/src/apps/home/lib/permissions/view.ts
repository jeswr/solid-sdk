// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
import { dateLocale } from "@/lib/dates";
import { decodeRef, encodeRef } from "../../../../lib/refs";
import type { HomeCaps } from "./caps";
import type { AgentRow, PermissionLine } from "./types";

export type PermissionsView = "overview" | "advanced";

export function agentName(row: AgentRow): string {
  if (row.kind === "public") return "Anyone with the link";
  if (row.kind === "authenticated") return "Anyone signed in";
  if (row.name?.trim()) return row.name;
  try {
    return new URL(row.id).host || "Unknown account";
  } catch {
    return "Unknown account";
  }
}

export function permissionDate(value?: string): string {
  return value && Number.isFinite(Date.parse(value))
    ? new Intl.DateTimeFormat(dateLocale(), { dateStyle: "medium", timeZone: "UTC" }).format(
        new Date(value),
      )
    : "Date unknown";
}

export function dataTypeLabel(line: PermissionLine, storage: string): string {
  if (line.dataType) return line.dataType.label;
  // Binary files have no primary subject. Drive is the suite's known Files location,
  // relative to the pod root wherever the pod is mounted.
  if (
    line.resources.length &&
    line.resources.every((r) => relativePath(r.url, storage).startsWith("drive/"))
  )
    return "Files";
  return "Other data";
}

/** Label caps: a known-false flag hides what the storage can't attach to a grant (§6). */
export type LabelCaps = Pick<HomeCaps, "grantExpiry" | "grantPurpose"> | undefined;

/** The purpose text a line may show, or "" when it has none or the storage can't carry one. */
function purposeText(line: PermissionLine, caps: LabelCaps): string {
  return caps?.grantPurpose === false ? "" : line.purpose?.label || "";
}

/** The expiry a line may show; access on a storage without expiry lasts until revoked. */
export function shownExpiry(line: PermissionLine, caps: LabelCaps): string | undefined {
  return caps?.grantExpiry === false ? undefined : line.expiresAt;
}

export function featureLabel(line: PermissionLine, name: string, caps?: LabelCaps): string {
  return purposeText(line, caps) || `Used by ${name}`;
}

export function durationLabel(line: PermissionLine, caps?: LabelCaps): string {
  const expiresAt = shownExpiry(line, caps);
  return expiresAt ? `Until ${permissionDate(expiresAt)}` : "Until revoked";
}

export function consequenceText(
  line: PermissionLine,
  name: string,
  storage: string,
  caps?: LabelCaps,
): string {
  const purpose = purposeText(line, caps);
  return purpose
    ? `${purpose} will stop working in ${name}`
    : `${name} will lose access to your ${dataTypeLabel(line, storage)}`;
}

export function dataTypeLabels(row: AgentRow, storage: string): string[] {
  return [...new Set(row.lines.map((line) => dataTypeLabel(line, storage)))];
}

export function revokeCopy(row: AgentRow, storage: string): { title: string; description: string } {
  if (row.kind === "public" || row.kind === "authenticated")
    return {
      title: "Make private?",
      description:
        "Remove all public and signed-in access. People and apps you've shared with individually will keep their access. You can share again later.",
    };
  const name = agentName(row);
  return {
    title: `Remove all access for ${name}?`,
    description: `${name} will no longer be able to see or change ${dataTypeLabels(row, storage).join(", ") || "your data"}. You can share again later.`,
  };
}

export function visibleRows(
  rows: readonly AgentRow[],
  tab: "people" | "apps",
  search: string,
  storage: string,
): AgentRow[] {
  const query = search.trim().toLocaleLowerCase();
  const rank = (row: AgentRow) =>
    row.kind === "public" ? 0 : row.kind === "authenticated" ? 1 : 2;
  return rows
    .filter(
      (row) =>
        (tab === "apps" ? row.kind === "app" : row.kind !== "app") &&
        (!query ||
          [agentName(row), ...dataTypeLabels(row, storage)].some((text) =>
            text.toLocaleLowerCase().includes(query),
          )),
    )
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        (Date.parse(b.lastChanged || b.since || "") || 0) -
          (Date.parse(a.lastChanged || a.since || "") || 0) ||
        agentName(a).localeCompare(agentName(b)),
    );
}

export function relativePath(url: string, storage: string): string {
  const root = new URL(storage);
  const target = new URL(url);
  if (target.origin !== root.origin || !target.pathname.startsWith(root.pathname))
    return "Outside your pod";
  const path = target.pathname.slice(root.pathname.length);
  try {
    return decodeURIComponent(path) || "/";
  } catch {
    return path;
  }
}

/** A folder's own name: its last path segment, or "your pod" for the storage root. */
function folderName(value: string): string {
  const part = new URL(value).pathname.split("/").filter(Boolean).at(-1);
  if (!part) return "your pod";
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

export function parentNames(line: PermissionLine): string[] {
  return [
    ...new Set(
      line.resources.filter((r) => r.inherited).map((r) => folderName(r.inheritedFrom || r.url)),
    ),
  ];
}

/**
 * Which part of a folder a scoped line covers, naming the folder: a bare "everything in it" under
 * a data type heading reads as everything of that type.
 */
export function folderScopeLabel(line: PermissionLine): string | undefined {
  const [own] = line.resources;
  if (!line.folderScope || !own) return undefined;
  const name = folderName(own.url);
  if (line.folderScope === "members") return `Everything in ${name}`;
  return name === "your pod" ? "Your pod's top folder itself" : `The ${name} folder itself`;
}

/**
 * The scope of one container grant in the advanced view. A default inherited from a folder
 * higher up covers a sub-folder itself as well as its contents.
 */
export function resourceScopeLabel(
  resource: Pick<
    PermissionLine["resources"][number],
    "scope" | "inherited" | "inheritedFrom" | "url"
  >,
): string {
  if (resource.scope !== "members") return "This folder";
  return resource.inherited && resource.inheritedFrom !== resource.url
    ? "This folder and everything in it"
    : "Everything in it";
}

export function agentHref(row: AgentRow): string {
  if (row.kind === "public" || row.kind === "authenticated") return `/permissions/a/${row.kind}`;
  try {
    return `/permissions/a/${encodeRef(row.id)}`;
  } catch {
    return "/permissions/a/unknown";
  }
}

export function agentId(ref: string): string | undefined {
  if (ref === "public" || ref === "authenticated") return ref;
  try {
    return decodeRef(ref);
  } catch {
    return undefined;
  }
}

/**
 * Route refs carry the URL parser's href, so an origin-only app id
 * ("https://app.example") comes back with a trailing slash; compare by href.
 */
export function sameAgent(rowId: string, id: string | undefined): boolean {
  if (id === undefined) return false;
  if (rowId === id) return true;
  try {
    return new URL(rowId).href === id;
  } catch {
    return false;
  }
}

/** "1 item couldn't be checked", deduplicated by URL. */
export function failureNotice(failures: readonly { url: string }[]): string {
  const count = new Set(failures.map((failure) => failure.url)).size;
  return `${count} ${count === 1 ? "item" : "items"} couldn't be checked`;
}

export function accessRequestsEnabled(json?: string): boolean {
  try {
    return JSON.parse(json || "{}").accessRequests === true;
  } catch {
    return false;
  }
}
