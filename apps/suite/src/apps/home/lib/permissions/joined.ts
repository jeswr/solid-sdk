// AUTHORED-BY Claude Opus 5.6
// One share can write rules in several places: a document has a folder of edits, pictures and
// comments beside it, a chat room has a folder for each member, and an album has its photos. This
// joins what one row holds there into one line for each item, so that one switch covers all of it.
import { chatRoomOf } from "../../../../lib/chat-link";
import { classificationForType } from "../model/classify";
import type { Classification } from "../model/domains";
import { type KeptItem, keptItem } from "./kept-items";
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
  kind: "document" | "room" | KeptItem["kind"];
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
 *
 * In a room with member folders, `#members` never holds Append (`buildRoomAcl`), so the rule says
 * which kind of room it is even when the check stopped before it reached those folders.
 */
function followsMembers(line: PermissionLine, room: string, urls: readonly string[]): boolean {
  const folders = urls.some((url) => url.startsWith(`${room}members/`));
  return (
    !/\/dm-[a-f\d]{16}\/$/.test(room) &&
    line.resources.some(
      ({ node, source, modes }) =>
        (node === `${source}#members` && (folders || !modes.includes("append"))) ||
        (node === `${source}#writer` && folders),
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

/** The type and the heading of a line that joins an item, other than a document's own. */
const LINE_TYPES = {
  room: { id: "conversations", label: "Chat" },
  form: { id: "form", label: "Forms" },
  site: { id: "site", label: "Publish" },
  album: { id: "photos", label: "Photos" },
  photo: { id: "photos", label: "Photos" },
};

interface Group {
  item: Item;
  inChat: boolean;
  lines: PermissionLine[];
}
const covers = (line: PermissionLine, item: Item) => line.resources.some((r) => r.url === item.url);

/**
 * Two purposes are two shares, and so are two rules on the item itself of which one states a
 * purpose: one switch must not take both. Only the parts beside an item that state none go with it.
 */
function byPurpose([key, group]: [string, Group]): [string, Group][] {
  const stated = ({ purpose }: PermissionLine) => (purpose ? JSON.stringify(purpose) : "");
  const purposes = new Set(group.lines.map(stated).filter(Boolean));
  const direct = new Set(group.lines.filter((line) => covers(line, group.item)).map(stated));
  if (purposes.size < 2 && direct.size < 2) return [[key, group]];
  return [...new Set(group.lines.map(stated))].map((purpose) => [
    JSON.stringify([key, purpose]),
    { ...group, lines: group.lines.filter((line) => stated(line) === purpose) },
  ]);
}

/**
 * What each address is part of. A photo goes with the album it was shared in. One in two of the
 * row's albums stays apart, because taking one album away must not close it in the other.
 */
function keptBy(
  row: AgentRow,
  urls: ReadonlySet<string>,
  ctx: { storage?: string; photosOf?(album: string): readonly string[] | undefined },
): (url: string) => Item | undefined {
  const { storage } = ctx;
  if (!storage) return () => undefined;
  const find = (url: string) => keptItem(url, storage, (other) => urls.has(other));
  const albums = new Map<string, string[]>();
  const shared = new Set(
    row.lines.flatMap(({ resources }) =>
      resources.flatMap(({ url, inherited }) =>
        !inherited && find(url)?.kind === "album" ? [url] : [],
      ),
    ),
  );
  for (const album of shared)
    for (const photo of ctx.photosOf?.(album) ?? [])
      albums.set(photo, [...(albums.get(photo) ?? []), album]);
  return (url) => {
    const item = find(url);
    const [album, other] = (item && albums.get(item.url)) || [];
    return album && !other ? { kind: "album", url: album } : item;
  };
}

/** Join a row's lines that cover one item, such as a document with its folder. */
export function joinItems(
  row: AgentRow,
  nodes: readonly WalkedAccess[],
  folders: ReadonlyMap<string, string>,
  ctx: {
    classify(url: string): Classification | undefined;
    nameOf?(url: string): string | undefined;
    truncated?: boolean;
    unread?: ReadonlySet<string>;
    storage?: string;
    photosOf?(album: string): readonly string[] | undefined;
  },
): void {
  const urls = nodes.map((node) => node.url);
  const kept = keptBy(row, new Set(urls), ctx);
  const groups = new Map<string, Group>();
  for (const line of row.lines) {
    // Access given by a folder further up covers more than this item, so it stays apart.
    const items = line.resources.map((r) => {
      const url = r.inheritedFrom ?? r.url;
      return itemOf(url, folders) ?? kept(url);
    });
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
  for (const [key, { item, inChat, lines }] of [...groups].flatMap(byPurpose)) {
    // A document's line on its own already says it all.
    if (item.kind === "document" && lines.length === 1 && covers(lines[0] as PermissionLine, item))
      continue;
    // Photos given in another way than the album itself are not the album.
    if (item.kind === "album" && !lines.some((line) => covers(line, item))) continue;
    // The document or room itself first: it is what the rest is part of, and it is closed first.
    const [first, ...rest] = [...lines].sort(
      (a, b) => Number(covers(b, item)) - Number(covers(a, item)),
    ) as [PermissionLine, ...PermissionLine[]];
    const name = ctx.nameOf?.(item.url);
    const { folderScope: _, ...base } = first;
    const purpose = lines.find((line) => line.purpose)?.purpose;
    const own = item.kind === "document" ? undefined : LINE_TYPES[item.kind];
    const { domain, dataType } = own
      ? { domain: classificationForType(own.id).domain, dataType: own }
      : (ctx.classify(item.url) as Classification);
    const joined: PermissionLine = {
      ...base,
      key,
      ...(purpose ? { purpose } : {}),
      domainId: domain.id,
      dataType: { id: dataType?.id as string, label: dataType?.label as string },
      resources: lines
        .flatMap((line) => line.resources)
        .sort((a, b) => Number(b.url === item.url) - Number(a.url === item.url)),
      item: {
        ...item,
        ...(name ? { name } : {}),
        ...(item.kind === "document" && !lines.some((line) => covers(line, item))
          ? { kind: "parts" as const }
          : {}),
        ...(inChat ? { inChat: true as const } : {}),
      },
      inherited: lines.every((line) => line.inherited),
      modes: unionModes(lines.flatMap((line) => line.modes)),
    };
    joined.role =
      item.kind === "document"
        ? roleIn(joined, `${item.url.slice(0, -4)}/`)
        : roleForModes(joined.modes);
    // Each member writes in a folder of their own, which the check may not have reached or read.
    const missed =
      ctx.truncated ||
      [...(ctx.unread ?? [])].some(
        (url) => url === item.url || url.startsWith(`${item.url}members/`),
      );
    if (inChat && missed && joined.role === "viewer" && joined.item) joined.item.unsure = true;
    row.lines = row.lines
      .map((line) => (line === first ? joined : line))
      .filter((line) => !rest.includes(line));
  }
}
