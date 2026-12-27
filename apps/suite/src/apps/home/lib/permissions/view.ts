// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
import { dateLocale } from "@/lib/dates";
import { cleanName } from "../../../../lib/profile/display-name";
import { decodeRef, encodeRef } from "../../../../lib/refs";
import { roleLabel } from "./aggregate";
import type { HomeCaps } from "./caps";
import { DEMO_APP_ROOT } from "./demo-app";
import { endsGroupSharing, splitGroupsFolder } from "./groups-folder";
import { type LeftOverResult, leftOverPlaces } from "./left-over";
import { PROFILE_PUBLIC } from "./profile-place";
import { PROFILE_STAYS_PUBLIC } from "./public-profile";
import { removalKey } from "./revoke";
import { showsProfile } from "./set-up";
import type { AgentRow, PermissionLine } from "./types";

export type PermissionsView = "overview" | "advanced";

export function agentName(row: AgentRow): string {
  if (row.kind === "public") return "Anyone with the link";
  if (row.kind === "authenticated") return "Anyone signed in";
  const named = cleanName(row.name ?? "");
  if (named) return named;
  try {
    return new URL(row.id).host || "Unknown account";
  } catch {
    return "Unknown account";
  }
}

/**
 * The full account behind a name. People choose their own names and can share a host, so two rows
 * can read the same without it.
 */
export function accountLine(row: AgentRow): string | undefined {
  if (row.kind === "public" || row.kind === "authenticated") return undefined;
  const label = { person: "Account ID", group: "Group ID", app: "Client ID" }[row.kind];
  let id = row.id;
  try {
    // Percent-encoded, so nothing in it can hide or reorder.
    id = new URL(row.id).href;
  } catch {
    // Shown as written.
  }
  return `${label}: ${id}`;
}

/** What removing a row's access leaves in place, or can't answer for. */
export interface AccessLeft {
  /** Groups with access that list this person, by name. */
  groups: readonly string[];
  /** Groups with access whose members couldn't be read, by name. */
  unread: readonly string[];
  /** Public and signed-in access to the same places, by name: it covers this row too. */
  everyone: readonly string[];
  /** Parts of the pod weren't checked. */
  incomplete: boolean;
  /** Chat rooms that still list this person as a member, by name. */
  rooms?: readonly string[];
}
type Place = Pick<PermissionLine["resources"][number], "url" | "scope">;
/**
 * Whether a grant on one of these places reaches the other. A grant on a folder's own resource
 * reaches its listing only, and one on its members leaves the listing out.
 */
function overlaps(a: Place, b: Place): boolean {
  if (a.url === b.url) return !a.scope || !b.scope || a.scope === b.scope;
  const holds = (folder: Place, item: Place) =>
    folder.scope !== "resource" && folder.url.endsWith("/") && item.url.startsWith(folder.url);
  return holds(a, b) || holds(b, a);
}
/**
 * `line`: only that line is removed, so only groups with access to the same places count. Public
 * and signed-in access counts where it covers something the removal does.
 */
export function accessLeft(
  row: AgentRow,
  state: {
    rows: readonly AgentRow[];
    removed: Readonly<Record<string, unknown>>;
    failures: readonly unknown[];
    truncated: boolean;
  },
  line?: PermissionLine,
): AccessLeft {
  const reaches = (other: AgentRow, lines?: readonly PermissionLine[]) =>
    other.lines.some(
      (held) =>
        !state.removed[held.key] &&
        (!lines ||
          held.resources.some((r) =>
            lines.some(({ resources }) => resources.some((s) => overlaps(r, s))),
          )),
    );
  const groups =
    row.kind === "person"
      ? state.rows.filter((other) => other.kind === "group" && reaches(other, line && [line]))
      : [];
  const pseudo = (kind: AgentRow["kind"]) => kind === "public" || kind === "authenticated";
  const everyone = pseudo(row.kind)
    ? []
    : state.rows.filter((other) => pseudo(other.kind) && reaches(other, line ? [line] : row.lines));
  const names = (rows: AgentRow[]) => [...new Set(rows.map(agentName))];
  const rooms = (line ? [] : row.lines).flatMap(({ key, item }) =>
    item?.inChat && !state.removed[key] ? [item.name ?? folderName(item.url)] : [],
  );
  return {
    groups: names(groups.filter((group) => group.members?.includes(row.id))),
    unread: names(groups.filter((group) => !group.members)),
    everyone: names(everyone),
    incomplete: state.truncated || state.failures.length > 0,
    ...(rooms.length ? { rooms } : {}),
  };
}
/** Where a line reaches, with the document or room its places belong to. */
const reach = ({ item, resources }: PermissionLine) => [
  ...(item ? [{ url: item.url }] : []),
  ...resources,
];
/**
 * The row's other access to what this line covers, which stays when only the line is removed. One
 * folder rule shows as several lines when the folder holds different kinds of data, and removing
 * any of them removes that rule, so what a line has through it isn't kept.
 */
export function keptLines(
  row: AgentRow,
  line: PermissionLine,
  removed: Readonly<Record<string, unknown>>,
): PermissionLine[] {
  const taken = new Set(line.resources.map((r) => removalKey(r)));
  return row.lines.flatMap((other) => {
    if (other.key === line.key || removed[other.key]) return [];
    const resources = other.resources.filter((r) => !taken.has(removalKey(r)));
    if (!resources.length) return [];
    const { item: _, ...part } = other;
    const kept = resources.length === other.resources.length ? other : { ...part, resources };
    return reach(kept).some((held) => reach(line).some((place) => overlaps(held, place)))
      ? [kept]
      : [];
  });
}
const listed = (names: readonly string[]) => new Intl.ListFormat("en").format(names);
/** What a removal doesn't cover, in plain words; "" when it covers everything found. */
export function leftText(name: string, left: AccessLeft | undefined): string {
  if (!left) return "";
  return [
    left.groups.length
      ? `${name} still has access through ${listed(left.groups)}. To end that, remove the group's access or take them out of the group.`
      : "",
    left.everyone.length
      ? `Some of this is also shared with ${listed(left.everyone.map((who) => who.replace(/^A/, "a")))}, so ${name} still has access to it. To end that, remove that access too.`
      : "",
    left.unread.length
      ? `${name} may also be in ${listed(left.unread)}: the members couldn't be read.`
      : "",
    left.rooms?.length
      ? `${name} stays on the member list of ${listed(left.rooms)}, so a later change to its members can give this access back. To stop that, remove them from it in Chat.`
      : "",
    left.incomplete
      ? "Some of your pod couldn't be checked, so there may be access this doesn't remove."
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function permissionDate(value?: string): string {
  return value && Number.isFinite(Date.parse(value))
    ? new Intl.DateTimeFormat(dateLocale(), { dateStyle: "medium", timeZone: "UTC" }).format(
        new Date(value),
      )
    : "Date unknown";
}

/** Folders the suite's apps keep untyped or not yet classified data in, by name on screen. */
const APP_FOLDERS: Readonly<Record<string, string>> = {
  drive: "Files",
  chat: "Chat",
  contacts: "Contacts",
  docs: "Docs",
  events: "Events",
  forms: "Forms",
  mail: "Mail",
  notes: "Notes",
  photos: "Photos",
  publish: "Publish",
  sheets: "Sheets",
  slides: "Slides",
  wallet: "Wallet",
  whiteboards: "Whiteboard",
};

/** The top folder is no kind of data, whatever happens to be in it. */
function topFolder({ folderScope, resources }: PermissionLine, storage: string) {
  if (!resources.length || resources.some(({ url }) => url !== storage)) return undefined;
  return folderScope === "resource" || resources.every(({ scope }) => scope === "resource")
    ? "Top folder"
    : "Whole pod";
}

export function dataTypeLabel(line: PermissionLine, storage: string): string {
  const top = topFolder(line, storage);
  if (top) return top;
  if (line.dataType) return line.dataType.label;
  // Binary files and app folders can have no primary subject to classify. The folder says which
  // app they belong to, relative to the pod root wherever the pod is mounted.
  const folders = new Set(
    line.resources.map((r) => {
      const [top, ...rest] = relativePath(r.url, storage).split("/");
      return rest.length ? top : undefined;
    }),
  );
  const [folder] = folders;
  if (folders.size === 1 && folder && Object.hasOwn(APP_FOLDERS, folder))
    return APP_FOLDERS[folder] as string;
  return "Other data";
}

/** Names listed before the rest are only counted. */
const MAX_PLACES = 3;
/** A generated ID (or a file name every app uses), which says nothing to a person. */
const ID = /^(?:[0-9a-f]{8}-[0-9a-f-]{27}|(?=\D*\d)[a-z0-9]{20,}|[0-9a-f]{12,}|index|card)$/i;

/**
 * What someone would call this file or folder: its own title, then the name in its address.
 * Undefined when there is no title and the address is only an ID.
 */
function placeName(url: string, storage: string, title?: string): string | undefined {
  if (url === storage) return "your whole pod";
  const own = cleanName(title ?? "");
  if (own) return own;
  const file = folderName(url);
  if (/^dm-[0-9a-f]{16}$/.test(file)) return "Direct messages";
  if (ID.test(file.replace(/\.[a-z0-9]{1,6}$/i, ""))) return undefined;
  // Records are named "<title>-<random>.ttl"; the title is the part to show.
  return cleanName(file.replace(/\.(?:ttl|jsonld)$/i, "").replace(/-[0-9a-f]{12}$/i, ""));
}

/**
 * The files and folders these lines give access to, by name: a data type alone doesn't say what
 * would be lost. Items known only by an ID are counted, and one name in two folders says which.
 */
export function placesText(lines: readonly PermissionLine[], storage: string): string {
  const places = new Map(
    lines.flatMap((line): [string, string | undefined][] =>
      line.item ? [[line.item.url, line.item.name]] : line.resources.map((r) => [r.url, r.name]),
    ),
  );
  // A document's folder can be shared without the document itself: say so.
  const partly = new Set(lines.flatMap(({ item }) => (item?.kind === "parts" ? [item.url] : [])));
  for (const { item, resources } of lines)
    if (item?.kind !== "parts") for (const { url } of resources) partly.delete(url);
  const urls = [...places.keys()];
  const roots = lines.flatMap(({ resources }) => resources.filter(({ url }) => url === storage));
  const listing = roots.length > 0 && roots.every(({ scope }) => scope === "resource");
  const found = urls.flatMap((url) => {
    const name =
      url === storage && listing ? "your top folder" : placeName(url, storage, places.get(url));
    return name
      ? [{ url, name: partly.has(url) ? `the edits, pictures and comments of ${name}` : name }]
      : [];
  });
  const shown = found
    .map(({ url, name }) =>
      found.filter((other) => other.name === name).length > 1
        ? `${name} in ${folderName(new URL(url.endsWith("/") ? ".." : ".", url).href)}`
        : name,
    )
    .slice(0, MAX_PLACES);
  const rest = urls.length - shown.length;
  if (!rest) return listed(shown);
  return shown.length
    ? listed([...shown, `${rest} more`])
    : `${rest} ${rest === 1 ? "item" : "items"}`;
}

/** "Left over from sharing Plans": access copied from folders that no longer give it. */
export function leftOverText(lines: readonly PermissionLine[]): string {
  const folders = [...leftOverPlaces(lines).keys()].map(folderName);
  return folders.length ? `Left over from sharing ${shortList([...new Set(folders)])}` : "";
}

/** The lines cut down to the left-over access in them. */
export function leftOverLines(lines: readonly PermissionLine[]): PermissionLine[] {
  return lines
    .map(({ item, ...line }) => {
      const resources = line.resources.filter((r) => r.leftOver);
      // Named as a whole only when all of it is left over.
      const whole = item && resources.length === line.resources.length;
      return { ...line, resources, ...(whole ? { item } : {}) };
    })
    .filter((line) => line.resources.length);
}

/** What a clean-up of left-over access did, in plain words, failures first. */
export function cleanUpText(
  row: AgentRow,
  { removed, held, failed, unchanged }: LeftOverResult,
  storage: string,
): string {
  const items = (urls: readonly string[]) =>
    shortList(urls.map((url) => placeName(url, storage, nameIn(row, url)) ?? "an item"));
  const who = agentName(row);
  return [
    failed.length
      ? `Left-over access to ${items(failed)} couldn't be removed, so ${who.replace(/^A/, "a")} may still have it.`
      : "",
    removed.length ? `Left-over access to ${items(removed)} was removed.` : "",
    held.length ? `${who} still has other access to ${items(held)}.` : "",
    unchanged.length
      ? `Nothing was removed from ${items(unchanged)}, because the sharing there has changed.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}
const nameIn = (row: AgentRow, url: string) =>
  row.lines.flatMap((line) => line.resources).find((r) => r.url === url)?.name;

/** Every data type in these lines with what it covers, such as "Files (Lisbon and Work)". */
function dataText(lines: readonly PermissionLine[], storage: string): string {
  const types = new Map<string, PermissionLine[]>();
  for (const line of lines) {
    // "Whole pod" says all there is to say.
    const label = topFolder(line, storage)?.toLowerCase() ?? dataTypeLabel(line, storage);
    types.set(label, [...(types.get(label) ?? []), line]);
  }
  return [...types]
    .map(([label, held]) => {
      if (held.every((line) => topFolder(line, storage))) return label;
      // One half of a folder's access: the rest of it stays, so say which half.
      const [only] = held;
      const scope = held.length === 1 && only ? folderScopeLabel(only, storage) : undefined;
      const places = scope
        ? scope.replace(/^[TEY]/, (letter) => letter.toLowerCase())
        : placesText(held, storage);
      return places && places.toLowerCase() !== label.toLowerCase()
        ? `${label} (${places})`
        : label;
    })
    .join(", ");
}

/**
 * A name for each line's controls, different for every line: the data type and scope, then the
 * places where those repeat, then the full paths where even the places do.
 */
export function lineLabels(lines: readonly PermissionLine[], storage: string): string[] {
  const paths = (line: PermissionLine) => [
    ...new Set(line.resources.map((r) => relativePath(r.url, storage))),
  ];
  const parts = [
    (line: PermissionLine) => folderScopeLabel(line, storage) ?? "",
    (line: PermissionLine) => (line.folderScope ? "" : placesText([line], storage)),
    (line: PermissionLine) => listed(paths(line)),
  ];
  let labels = lines.map((line) => dataTypeLabel(line, storage));
  parts.forEach((part, index) => {
    const before = labels;
    labels = lines.map((line, at) => {
      const label = before[at] as string;
      const extra = part(line);
      const needed = index === 0 || before.filter((other) => other === label).length > 1;
      return needed && extra ? `${label} · ${extra}` : label;
    });
  });
  return labels;
}

/** Label caps: a known-false flag hides what the storage can't attach to a grant (§6). */
export type LabelCaps = Pick<HomeCaps, "grantExpiry" | "grantPurpose"> | undefined;

/** The purpose text a line may show, or "" when it has none or the storage can't carry one. */
export function purposeText(line: PermissionLine, caps: LabelCaps): string {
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
  /** Other access to the same things (`keptLines`), which this leaves in place. */
  kept: readonly PermissionLine[] = [],
): string {
  const purpose = purposeText(line, caps);
  const data = dataText([line], storage);
  const photos = sharesPhotos(line)
    ? ". Photos in this album that you also shared on their own are included"
    : "";
  if (kept.length) {
    const ends = purpose
      ? `${purpose} will stop working in ${name}`
      : `This ends one way ${name} can open your ${data}`;
    return `${ends}${photos}. ${name} still has access to your ${dataText(kept, storage)}`;
  }
  return purpose
    ? `${purpose} will stop working in ${name}${photos}`
    : `${name} will lose access to your ${data}${photos}`;
}

/** An album's line has its photos too. A photo shared on its own has the same rule, so it goes too. */
export const sharesPhotos = ({ item, resources }: PermissionLine): boolean =>
  item?.kind === "album" && resources.some(({ url }) => url !== item.url);

/** What the access lets someone do, as the line says it. */
export function lineRole(line: PermissionLine): string {
  if (line.item?.kind === "form" && line.role === "commenter") return "Can answer";
  if (line.item?.unsure) return "Can read, and may be able to send messages";
  return line.item?.kind === "room" && line.role !== "viewer" && line.role !== "manager"
    ? "Can read and send messages"
    : roleLabel(line.role);
}

export function dataTypeLabels(row: AgentRow, storage: string): string[] {
  return [...new Set(row.lines.map((line) => dataTypeLabel(line, storage)))];
}

/** Said where the only public access is what the account came with (`isSetUpOnly`). */
export function setUpText(row: AgentRow, webId: string): string {
  const setUp = "This is how your account was set up.";
  return showsProfile(row, webId) ? `${setUp} ${PROFILE_PUBLIC}` : setUp;
}

/** Said wherever public access to the groups folder is left in place. */
export const GROUPS_STAY_PUBLIC =
  "Your groups folder stays public, because sharing with a group needs it: anyone can read your groups' names and members.";

/** Said when public access to the groups folder has to go because it lets others change it. */
export const GROUPS_STOP =
  "Anyone can change your groups folder now, so its public access goes too. Sharing with your groups then stops until you repair it in Settings, under Groups.";

/** Said once that has happened. */
export const GROUPS_STOPPED =
  "Anyone could change your groups folder, so its public access was removed too. To share with your groups again, repair it in Settings, under Groups.";

export function revokeCopy(
  row: AgentRow,
  storage: string,
  left?: AccessLeft,
  /** Everyone can read the account's profile, and still can afterwards. */
  keepsProfile = false,
): { title: string; description: string } {
  const name = agentName(row);
  const rest = leftText(name, left);
  const { groups } = splitGroupsFolder(row, storage);
  if (row.kind === "public" || row.kind === "authenticated")
    return {
      title: "Make private?",
      description: [
        `Remove ${left?.incomplete ? "the public and signed-in access found so far" : groups.length || keepsProfile ? "all other public and signed-in access" : "all public and signed-in access"}. People, groups and apps you've shared with will keep their access. You can share again later.`,
        keepsProfile ? PROFILE_STAYS_PUBLIC : "",
        groups.length ? GROUPS_STAY_PUBLIC : "",
        endsGroupSharing(row, storage) ? GROUPS_STOP : "",
        rest,
      ]
        .filter(Boolean)
        .join(" "),
    };
  const types = dataText(row.lines, storage) || "your data";
  return {
    title: `Remove all access for ${name}?`,
    description: [
      rest
        ? `This removes the access to ${types} that was given to ${name}. ${rest} You can share again later.`
        : `${name} will no longer be able to see or change ${types}. You can share again later.`,
      accountLine(row),
    ].join(" "),
  };
}

/** The files and folders a row can reach, by name, so search can answer who sees one. */
function itemNames(row: AgentRow, storage: string): string[] {
  return row.lines.flatMap((line) =>
    line.resources.map((r) => placeName(r.url, storage, r.name) ?? ""),
  );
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
          [agentName(row), ...dataTypeLabels(row, storage), ...itemNames(row, storage)].some(
            (text) => text.toLocaleLowerCase().includes(query),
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
  if (value === DEMO_APP_ROOT) return "NoteNest";
  const part = new URL(value).pathname.split("/").filter(Boolean).at(-1);
  if (!part) return "your pod";
  try {
    return cleanName(decodeURIComponent(part)) ?? part;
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
export function folderScopeLabel(line: PermissionLine, storage: string): string | undefined {
  const [own] = line.resources;
  if (!line.folderScope || !own) return undefined;
  const name = own.url === storage ? "your pod" : folderName(own.url);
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

/** At most `MAX_PLACES` of these names, then how many more. */
function shortList(names: readonly string[]): string {
  const rest = names.length - MAX_PLACES;
  return listed(rest > 0 ? [...names.slice(0, MAX_PLACES), `${rest} more`] : names);
}

/** "1 item couldn't be checked: notes/list.ttl", deduplicated by URL. */
export function failureNotice(failures: readonly { url: string }[], storage: string): string {
  const urls = [...new Set(failures.map((failure) => failure.url))];
  const names = urls
    .map((url) => relativePath(url, storage))
    .map((path) => (path === "/" ? "your whole pod" : path));
  return `${urls.length} ${urls.length === 1 ? "item" : "items"} couldn't be checked: ${shortList(names)}`;
}

/** What a check that stopped early left out, by top folder: single files would say too much. */
export function uncheckedNotice(unchecked: readonly string[] | undefined, storage: string): string {
  const folders = [
    ...new Set((unchecked ?? []).map((url) => relativePath(url, storage).split("/")[0] as string)),
  ];
  return `${folders.length ? `Not everything in ${shortList(folders)} was checked` : "Your pod is large, so not everything in it was checked"}. More people or apps may have access there.`;
}
