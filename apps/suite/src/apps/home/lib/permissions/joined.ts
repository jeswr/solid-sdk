// AUTHORED-BY Claude Opus 5.6
// One share can write rules in several places: a document has a folder of edits, pictures and
// comments beside it, and a chat room has a folder for each member. This joins what one row holds
// there into one line for each document or room, so that one switch covers all of it.
import { chatRoomOf } from "../../../../lib/chat-link";
import { classificationForType } from "../model/classify";
import type { Classification } from "../model/domains";
import { roleForModes, unionModes } from "./roles";
import type { AgentRow, ModeId, PermissionLine, WalkedAccess } from "./types";
import { clauseSignature } from "./vocab";

/** What Docs keeps in a document's folder (`docContainerUrls`). A folder with more isn't one. */
const DOCUMENT_PARTS = /^(?:updates(?:-[^/]*)?|assets|comments|versions)\/$/;
const parentOf = (url: string) => new URL(url.endsWith("/") ? ".." : ".", url).href;

/** Each document's own folder in what was walked, with the document it belongs to. */
export function documentFolders(
  nodes: readonly WalkedAccess[],
  classify: (url: string) => Classification | undefined,
): Map<string, string> {
  const urls = new Set(nodes.map((node) => node.url));
  const folders = new Map<string, string>();
  for (const url of urls) {
    const document = `${url.slice(0, -1)}.ttl`;
    if (
      url.endsWith("/") &&
      urls.has(document) &&
      // A note is a document too: Docs can open it.
      ["docs", "notes"].includes(classify(document)?.dataType?.id ?? "")
    )
      folders.set(url, document);
  }
  for (const url of urls) {
    const folder = parentOf(url);
    if (folders.has(folder) && !DOCUMENT_PARTS.test(url.slice(folder.length)))
      folders.delete(folder);
  }
  return folders;
}

interface Item {
  kind: "document" | "room";
  url: string;
}
function itemOf(url: string, folders: ReadonlyMap<string, string>): Item | undefined {
  const room = chatRoomOf(url);
  if (room) return { kind: "room", url: room };
  if (folders.has(`${url.slice(0, -4)}/`) && url.endsWith(".ttl")) return { kind: "document", url };
  const folder = [...folders.keys()].find((folder) => url.startsWith(folder));
  return folder ? { kind: "document", url: folders.get(folder) as string } : undefined;
}

/**
 * Whether Chat gave this access and takes it away again: it follows the room's member list, so
 * access removed only here would come back with the next change to the members. Rooms without
 * member folders and direct messages have no Remove in Chat, so their switch works here.
 */
function followsMembers(line: PermissionLine, room: string, urls: readonly string[]): boolean {
  return (
    !/\/dm-[a-f\d]{16}\/$/.test(room) &&
    urls.some((url) => url.startsWith(`${room}members/`)) &&
    line.resources.some(({ node, source }) =>
      [`${source}#members`, `${source}#writer`].includes(node),
    )
  );
}

/** The document's own role: a comment its author may change doesn't open the document to change. */
function roleIn(line: PermissionLine, folder: string) {
  const own: ModeId[] = [];
  const comments: ModeId[] = [];
  for (const resource of line.resources)
    (resource.url.startsWith(`${folder}comments/`) ? comments : own).push(...resource.modes);
  const role = roleForModes(own);
  return role === "viewer" && roleForModes(comments) !== "viewer" ? "commenter" : role;
}

/** Join a row's lines that cover one document with its folder, or one chat room. */
export function joinItems(
  row: AgentRow,
  nodes: readonly WalkedAccess[],
  folders: ReadonlyMap<string, string>,
  ctx: {
    classify(url: string): Classification | undefined;
    nameOf?(url: string): string | undefined;
  },
): void {
  const urls = nodes.map((node) => node.url);
  const groups = new Map<string, { item: Item; inChat: boolean; lines: PermissionLine[] }>();
  for (const line of row.lines) {
    // Access given by a folder further up covers more than this item, so it stays apart.
    const items = line.resources.map((r) => itemOf(r.inheritedFrom ?? r.url, folders));
    const [item] = items;
    if (!item || items.some((other) => other?.url !== item.url)) continue;
    const inChat = item.kind === "room" && followsMembers(line, item.url, urls);
    const key = JSON.stringify([
      row.key,
      item.url,
      inChat,
      line.expiresAt,
      clauseSignature(line.conditions ?? []),
      line.conditionEnforcement,
    ]);
    const group = groups.get(key) ?? { item, inChat, lines: [] };
    group.lines.push(line);
    groups.set(key, group);
  }
  for (const [key, { item, inChat, lines }] of groups) {
    const purposes = new Set(
      lines.flatMap(({ purpose }) => (purpose ? [JSON.stringify(purpose)] : [])),
    );
    const covers = (line: PermissionLine) => line.resources.some((r) => r.url === item.url);
    // Two stated purposes are two shares. A document's line on its own already says it all.
    if (purposes.size > 1 || (item.kind === "document" && lines.length === 1 && lines.some(covers)))
      continue;
    // The document or room itself first: it is what the rest is part of, and it is closed first.
    const [first, ...rest] = [...lines].sort((a, b) => Number(covers(b)) - Number(covers(a))) as [
      PermissionLine,
      ...PermissionLine[],
    ];
    const name = ctx.nameOf?.(item.url);
    const { folderScope: _, ...base } = first;
    const purpose = lines.find((line) => line.purpose)?.purpose;
    const { domain, dataType } =
      item.kind === "room"
        ? classificationForType("conversations")
        : (ctx.classify(item.url) as Classification);
    const joined: PermissionLine = {
      ...base,
      key,
      ...(purpose ? { purpose } : {}),
      domainId: domain.id,
      dataType: {
        id: dataType?.id as string,
        label: item.kind === "room" ? "Chat" : (dataType?.label as string),
      },
      resources: lines
        .flatMap((line) => line.resources)
        .sort((a, b) => Number(b.url === item.url) - Number(a.url === item.url)),
      item: {
        ...item,
        ...(name ? { name } : {}),
        ...(item.kind === "document" && !lines.some(covers) ? { kind: "parts" as const } : {}),
        ...(inChat ? { inChat: true as const } : {}),
      },
      inherited: lines.every((line) => line.inherited),
      modes: unionModes(lines.flatMap((line) => line.modes)),
    };
    joined.role =
      item.kind === "room"
        ? roleForModes(joined.modes)
        : roleIn(joined, `${item.url.slice(0, -4)}/`);
    row.lines = row.lines
      .map((line) => (line === first ? joined : line))
      .filter((line) => !rest.includes(line));
  }
}
