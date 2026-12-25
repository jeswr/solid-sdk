// AUTHORED-BY Codex GPT-6.2-Astra
// AUTHORED-BY Claude Opus 5.5
/**
 * The Requests inbox view model (03-home-permissions §2.5): requester names, the ConsentSheet
 * headline rule, one card per Home data type, the pending/decided split and plain-language copy.
 * Requests are requester-authored and untrusted: the only IRIs ever shown are the account that
 * would get access and an unsorted class's own IRI, as secondary text under each name, so the
 * owner can see exactly who is asking and for what.
 */

import {
  type AccessRequestEntry,
  DecisionPreviewConflictError,
  type DecisionResult,
  type DecisionTarget,
  RequestConflictError,
  type RequestMode,
  UnsupportedAccessModelError,
} from "@jeswr/pod-access/requests-solid";
import { isRoleError } from "@jeswr/pod-access/roles";
import { dpvPurposeLabel } from "@/shell/lib/dpv-labels";
import { classificationForClass } from "../model/domains";
import { httpUrl } from "../model/rdf";

export type ReadableRequest = Exclude<AccessRequestEntry, { status: "unreadable" }>;
export type UnreadableRequest = Extract<AccessRequestEntry, { status: "unreadable" }>;

const DAY = 86_400_000;
/** Decided requests stay in the history this long (§2.5). */
export const DECIDED_WINDOW_DAYS = 30;
const MAX_NAME = 80;
const MAX_CLASS_NAME = 60;
const MAX_PURPOSE = 200;

/** Format characters (bidi overrides, zero-width joiners) can disguise requester-written text. */
function plainText(value: string): string {
  return value
    .replace(/\p{Cf}/gu, "")
    .replace(/\s+/g, " ")
    .replace(/\p{Cc}/gu, "")
    .replace(/ {2,}/g, " ")
    .trim();
}

/** Cap by code points, so an emoji or other astral character is never cut in half. */
function capped(value: string, max: number): string {
  const points = Array.from(value);
  return points.length > max ? `${points.slice(0, max - 1).join("")}…` : value;
}

export function isReadable(entry: AccessRequestEntry): entry is ReadableRequest {
  return entry.status !== "unreadable";
}

/** The requester's host, shown beside a requester-chosen name (which proves nothing). */
export function requesterHost(entry: Pick<ReadableRequest, "requester">): string | undefined {
  return httpUrl(entry.requester)?.host;
}

/**
 * The account a share would reach, in full: many people can have one host, and the name is the
 * requester's own choice. Percent-encoded by the URL parser, so nothing in it can hide or reorder.
 */
export function requesterId(entry: Pick<ReadableRequest, "requester">): string {
  return httpUrl(entry.requester)?.href ?? entry.requester;
}

/** The notification's own name, else the requester's host, else "Someone". */
export function requesterName(entry: Pick<ReadableRequest, "requester" | "requesterName">): string {
  const named = entry.requesterName === undefined ? "" : plainText(entry.requesterName);
  if (named) return capped(named, MAX_NAME);
  return requesterHost(entry) ?? "Someone";
}

/** Up to two initials for the avatar fallback. */
export function initials(name: string): string {
  return (
    name
      .split(/[\s.\-_]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => (Array.from(word)[0] as string).toLocaleUpperCase())
      .join("") || "?"
  );
}

/**
 * A purpose as words: a known DPV purpose's label, or the requester's own text, cleaned of
 * disguising characters and capped. Unknown IRIs have no words to show, so they are omitted
 * rather than displayed raw.
 */
export function purposeText(purpose: string | undefined): string | undefined {
  const value = purpose === undefined ? "" : plainText(purpose);
  if (!value) return undefined;
  if (httpUrl(value)) return dpvPurposeLabel(value);
  return /^[a-z][\w+.-]*:\S*$/i.test(value) ? undefined : capped(value, MAX_PURPOSE);
}

const MAX_MESSAGE = 300;

/**
 * The requester's own note to the owner, as words: cleaned of disguising characters and capped.
 * It is requester-written and proves nothing, so it is shown quoted, as their words.
 */
export function messageText(message: string | undefined): string | undefined {
  const value = message === undefined ? "" : plainText(message);
  return value ? capped(value, MAX_MESSAGE) : undefined;
}

/** Lower-case a sentence-case label for use mid-sentence, leaving acronyms ("GPS data") alone. */
function midSentence(text: string): string {
  const [first, second] = Array.from(text) as [string, string | undefined];
  return second !== undefined && /\p{Lu}/u.test(second)
    ? text
    : first.toLocaleLowerCase() + text.slice(first.length);
}

/** §2.5: "To {purpose}, {name} requests access to:" or "{name} requests access to:". */
export function headline(name: string, purpose: string | undefined): string {
  const text = purposeText(purpose);
  return text
    ? `To ${midSentence(text)}, ${name} requests access to:`
    : `${name} requests access to:`;
}

/** The purpose line under a row: the purpose as a sentence, when it has words. */
export function purposeLine(purpose: string | undefined): string | undefined {
  const text = purposeText(purpose);
  if (!text) return undefined;
  const first = Array.from(text)[0] as string;
  return first.toLocaleUpperCase() + text.slice(first.length);
}

/**
 * The one file or folder a request asks for, and nothing else. Undefined for every other request,
 * including one that names a file beside a kind of data.
 */
export function askedResource(
  entry: Pick<ReadableRequest, "dataTypes" | "resources">,
): string | undefined {
  return entry.dataTypes.length === 1 && entry.resources?.length === 1
    ? entry.resources[0]
    : undefined;
}

/** Files and kinds of data in one request that doesn't say which it means: it can only be denied. */
export function isMixed(entry: Pick<ReadableRequest, "dataTypes" | "resources">): boolean {
  const files = entry.resources?.length ?? 0;
  return files > 0 && files < entry.dataTypes.length;
}

export const MIXED_REQUEST =
  "This request asks for files and kinds of data together, so it can't be approved. You can only deny it.";

export interface RequestCard {
  /** The Home data type id, or the requested IRI when the Home model has no data type for it. */
  id: string;
  label: string;
  description: string;
  /** For a class the Home model doesn't sort: its full IRI, shown under the label. */
  classIri?: string;
  /** The file or folder in the owner's storage this card stands for, instead of a data type. */
  resource?: string;
  /** Home domain id, for item counts from the Home model. */
  domainId?: string;
  /** The request's data type IRIs this card stands for. */
  dataTypes: string[];
  /**
   * The data types a sharing role can grant (read or change was asked for); only these are sent
   * to decide. Append-only and mode-less types have no role, so the SDK would refuse them.
   */
  shareableTypes: string[];
  modes: RequestMode[];
}

const FILE_DESCRIPTION = "A file in your storage.";
const FOLDER_DESCRIPTION = "A folder in your storage, with everything in it now and later.";
const OTHER_DESCRIPTION = "Data this request names that isn't sorted into your usual data types.";
/** Shown instead of a role for cards no sharing role can grant. */
export const ADD_ONLY_TEXT = "Can only add — can't be shared yet";

/** A class's own name: its fragment or last path segment, cleaned for display. */
export function classLocalName(iri: string): string {
  let raw = "";
  try {
    const url = new URL(iri);
    raw = url.hash.slice(1) || (url.pathname.split("/").filter(Boolean).at(-1) ?? "");
  } catch {
    raw = iri.split(/[#/]/).filter(Boolean).at(-1) ?? "";
  }
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    /* Keep the encoded form. */
  }
  return capped(plainText(decoded), MAX_CLASS_NAME) || "Other data";
}

function shareable(modes: readonly RequestMode[] | undefined): boolean {
  return modes?.includes("read") === true || modes?.includes("write") === true;
}

/**
 * One card per Home data type; requested IRIs of the same data type share a card. Each class the
 * Home model doesn't sort gets its own card, named after the class. Each file or folder asked for
 * by its address gets one too, under the name in that address, never one the requester wrote.
 */
export function requestCards(
  entry: Pick<ReadableRequest, "dataTypes" | "modesByType" | "resources">,
): RequestCard[] {
  const cards = new Map<string, RequestCard>();
  for (const iri of entry.dataTypes) {
    if (entry.resources?.includes(iri)) {
      const modes = entry.modesByType[iri] ?? [];
      cards.set(iri, {
        id: iri,
        label: classLocalName(iri),
        description: iri.endsWith("/") ? FOLDER_DESCRIPTION : FILE_DESCRIPTION,
        resource: iri,
        dataTypes: [iri],
        shareableTypes: shareable(modes) ? [iri] : [],
        modes: [...modes],
      });
      continue;
    }
    const { domain, dataType } = classificationForClass(iri);
    const id = dataType?.id ?? iri;
    const card: RequestCard = cards.get(id) ?? {
      id,
      ...(dataType
        ? { label: dataType.label, description: dataType.description, domainId: domain.id }
        : {
            label: classLocalName(iri),
            description: OTHER_DESCRIPTION,
            classIri: plainText(iri),
          }),
      dataTypes: [],
      shareableTypes: [],
      modes: [],
    };
    const modes = entry.modesByType[iri];
    card.dataTypes.push(iri);
    if (shareable(modes)) card.shareableTypes.push(iri);
    card.modes = [...new Set([...card.modes, ...(modes ?? [])])];
    cards.set(id, card);
  }
  return [...cards.values()];
}

export function isShareable(card: RequestCard): boolean {
  return card.shareableTypes.length > 0;
}

/** Sorted data types start checked; unsorted classes and add-only cards wait for the owner. */
export function initialSelection(cards: readonly RequestCard[]): string[] {
  return cards.filter((card) => !card.classIri && isShareable(card)).map((card) => card.id);
}

/** The plain role a card's modes amount to (§7 role labels). */
export function accessText(modes: readonly RequestMode[]): string {
  if (modes.includes("write")) return "Can change";
  if (modes.includes("read")) return "Can see";
  return "Can add";
}

/** What the checked cards share: only data types a role can grant. */
export function selectedDataTypes(
  cards: readonly RequestCard[],
  selected: readonly string[],
): string[] {
  return [
    ...new Set(
      cards.filter((card) => selected.includes(card.id)).flatMap((card) => card.shareableTypes),
    ),
  ];
}

/** "Activity", "Activity and Sleep", "Activity, Sleep and Steps". */
export function listText(items: readonly string[]): string {
  return new Intl.ListFormat("en", { style: "long", type: "conjunction" }).format(items);
}

/** One label per card: distinct classes that share a name are still listed separately. */
export function cardLabels(cards: readonly RequestCard[], selected?: readonly string[]): string[] {
  return cards
    .filter((card) => selected === undefined || selected.includes(card.id))
    .map((card) => card.label);
}

export type AskedRole = "viewer" | "editor";
/** The most that a request about one file or folder asks for. */
export function askedRole(entry: Pick<ReadableRequest, "modesByType">): AskedRole {
  return Object.values(entry.modesByType).some((modes) => modes.includes("write"))
    ? "editor"
    : "viewer";
}
const VERB: Record<AskedRole, string> = { viewer: "view", editor: "edit" };
/** "Bob would like to view Trip plan". `item` is the owner's name for it, never the request's. */
export function askedHeadline(name: string, role: AskedRole, item: string): string {
  return `${name} would like to ${VERB[role]} ${item}`;
}

const NOT_TOLD = (name: string) =>
  ` We couldn't tell ${name}; they'll see it next time they check.`;

export function approvedMessage(
  name: string,
  cards: readonly RequestCard[],
  selected: readonly string[],
  notified: boolean,
): string {
  const chosen = cards.filter((card) => selected.includes(card.id) && isShareable(card));
  const verb = chosen.some((card) => card.modes.includes("write")) ? "see and change" : "see";
  return `${name} can now ${verb} your ${listText(cardLabels(chosen))}.${notified ? "" : NOT_TOLD(name)}`;
}

/** What approving a request about one file or folder did. */
export function sharedMessage(
  name: string,
  role: AskedRole,
  item: string,
  notified: boolean,
): string {
  return `${name} can now ${VERB[role]} ${item}.${notified ? "" : NOT_TOLD(name)}`;
}

export function deniedMessage(name: string, notified: boolean, recorded = true): string {
  const gone = recorded
    ? ""
    : " It was deleted, because this storage can't keep a list of decisions.";
  return `You denied ${name}'s request.${gone}${notified ? "" : NOT_TOLD(name)}`;
}

/**
 * Finishing an interrupted approval resumes the choices pinned when it started, which may be a
 * subset of what was asked for: the message names no data types, only what the result says.
 */
export function finishedMessage(name: string, notified: boolean): string {
  return `You finished approving ${name}'s request.${notified ? "" : NOT_TOLD(name)}`;
}

/** The choices an approval's result reports it applied. */
export type AppliedChoices = NonNullable<DecisionResult["choices"]>;

/**
 * What an approval actually applied, from the choices the SDK reports (`DecisionResult.choices`).
 * Another tab may have approved first. Name a whole card only when all its shareable classes
 * were granted, and call it editable only when every target for each class received Editor.
 */
export function recordedMessage(
  name: string,
  cards: readonly RequestCard[],
  applied: AppliedChoices,
  notified: boolean,
): string {
  const granted = new Set(applied.dataTypes);
  const editableByType = new Map<string, boolean>();
  for (const [target, types] of Object.entries(applied.targetDataTypes ?? {})) {
    for (const type of types)
      editableByType.set(
        type,
        editableByType.get(type) !== false && applied.targetRoles[target] === "editor",
      );
  }
  // Without class provenance, only a uniform grant can establish edit access for a whole card.
  const roles = Object.values(applied.targetRoles);
  const allEditable = roles.length > 0 && roles.every((role) => role === "editor");
  const see: string[] = [];
  const edit: string[] = [];
  for (const card of cards) {
    if (!isShareable(card) || !card.shareableTypes.every((type) => granted.has(type))) continue;
    const labels = card.shareableTypes.every((type) => editableByType.get(type) ?? allEditable)
      ? edit
      : see;
    labels.push(card.label);
  }
  const actions: string[] = [];
  if (see.length) actions.push(`see your ${listText(see)}`);
  if (edit.length) actions.push(`${see.length ? "edit" : "see and change"} your ${listText(edit)}`);
  if (!actions.length) return finishedMessage(name, notified);
  return `${name} can now ${listText(actions)}.${notified ? "" : NOT_TOLD(name)}`;
}

/** Added to a confirmation when an expiry was sent but the storage won't enforce it. */
export const EXPIRY_NOT_ENFORCED =
  "Access won't end automatically on this storage; remove it from Permissions when you're done.";

function time(value: string | undefined): number {
  const parsed = value === undefined ? Number.NaN : Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export interface RequestLists {
  /** Pending (and interrupted approving) requests, newest first. */
  pending: ReadableRequest[];
  /** Approved and denied within the last 30 days, most recently decided first. */
  decided: ReadableRequest[];
  /**
   * Inbox notifications that aren't access requests or couldn't be read, other than recognised
   * notifications such as shares. Nothing can answer them, so they are never counted as waiting.
   */
  unreadable: UnreadableRequest[];
}

/**
 * Split the inbox. `answered` holds requests decided in this session: they leave the waiting lists
 * at once, before (or even without) a fresh listing showing their new status. `notifications`
 * holds unreadable entries recognised as other notifications (share Announces): they were read
 * fine, so they are left out of the unreadable note.
 */
export function splitRequests(
  entries: readonly AccessRequestEntry[],
  now: Date,
  answered: ReadonlySet<string> = new Set(),
  notifications: ReadonlySet<string> = new Set(),
): RequestLists {
  const readable = entries.filter(isReadable);
  const since = now.getTime() - DECIDED_WINDOW_DAYS * DAY;
  return {
    pending: readable
      .filter(
        (entry) =>
          (entry.status === "pending" || entry.status === "approving") && !answered.has(entry.id),
      )
      .sort((a, b) => time(b.created) - time(a.created) || a.id.localeCompare(b.id)),
    decided: readable
      .filter(
        (entry) =>
          (entry.status === "approved" || entry.status === "denied") &&
          time(entry.decidedAt) >= since,
      )
      .sort((a, b) => time(b.decidedAt) - time(a.decidedAt) || a.id.localeCompare(b.id)),
    unreadable: entries.filter(
      (entry): entry is UnreadableRequest =>
        !isReadable(entry) && !answered.has(entry.id) && !notifications.has(entry.id),
    ),
  };
}

export function decidedText(entry: ReadableRequest, formatDate: (value: string) => string): string {
  const when = entry.decidedAt ? ` ${formatDate(entry.decidedAt)}` : "";
  return `${entry.status === "approved" ? "Approved" : "Denied"}${when}`;
}

export type ReviewError =
  | { kind: "conflict" }
  /** What the approval would grant changed after the owner saw it: nothing was written. */
  | { kind: "preview-changed" }
  | {
      kind: "error";
      category: "unsupported" | "unreachable" | "unknown";
      message: string;
      /** Whether running the same decision again can succeed. */
      retry: boolean;
      /** An approval is pinned with other choices. Finish must match that pin. */
      finish?: true;
      /** Approving can't work, but denying can: offer Deny first. */
      deny?: true;
      /** The reason alone, where a smaller choice than this one can still be approved. */
      less?: string;
    };

/** Shown for any failure without a known plain-language cause; the raw error goes to the console. */
export const NOT_SAVED = "Your answer wasn't saved. Try again.";

/** Plain copy for the SDK's known refusals, matched on its messages. */
const CHANGED = "Something else changed this request at the same time. Try again.";
const KNOWN_ERRORS: readonly {
  match: RegExp;
  message: string;
  /** Set when only editing was refused: the reason alone, for an owner who can still allow less. */
  less?: string;
  retry: boolean;
  finish?: true;
  deny?: true;
}[] = [
  { match: /^Conditional write failed \(412\)|kept changing/, message: CHANGED, retry: true },
  {
    match: /needs an owner registration|Registered container is missing/,
    message: "Some of this data isn't registered in your pod, so it can't be shared from here.",
    retry: false,
  },
  {
    match: /claims an approval that was never recorded/,
    message:
      "This request says it was already approved, but your pod has no record of that. You can still deny it.",
    retry: false,
    deny: true,
  },
  {
    match: /only asks to add data|grants no requested modes/,
    message: "This request only asks to add data, which can't be shared yet.",
    retry: false,
  },
  {
    match: /^Cannot deny an approval/,
    message:
      "Approving this request has already started, so it can't be denied now. Finish approving it, then remove access from Permissions if you change your mind.",
    retry: false,
    finish: true,
  },
  {
    match: /^This approval was revoked after it was recorded/,
    message:
      "You removed this access after approving, so it won't be finished. Deny the request to clear it, then ask for a new one if you want to share again.",
    retry: false,
    deny: true,
  },
  {
    match: /^Cannot approve a denial/,
    message: "You already denied this request, so it can't be approved.",
    retry: false,
  },
  {
    match: /^An earlier approval of this request is still finishing with different choices/,
    message:
      "An earlier approval of this request, with different choices, is still finishing. Choose Finish approving to complete it as it was first chosen, or deny it.",
    retry: false,
    finish: true,
  },
  {
    match: /no longer exists, so it can't be shared$/,
    message: "This isn't in your storage any more, so it can't be shared. You can still deny it.",
    retry: false,
    deny: true,
  },
  {
    match: /can't be shared through an access request$/,
    message:
      "This request asks for something that can't be shared from a request, such as your settings, your profile, your groups or your whole storage. You can only deny it.",
    retry: false,
    deny: true,
  },
  {
    match: /controls who has access, so editing it can't be approved from a request$/,
    less: "This would let them change who can open your things, such as a group or your profile.",
    message:
      "This would let them change who can open your things, such as a group or your profile, so it can't be approved. You can only deny it.",
    retry: false,
    deny: true,
  },
  {
    match: /^This request asks for files and kinds of data/,
    message: MIXED_REQUEST,
    retry: false,
    deny: true,
  },
  {
    match: /^Checking what would be shared failed/,
    message: "We couldn't check everything this would share. Try again.",
    retry: true,
  },
  {
    match: /^Too many files to share$/,
    less: "This has too many files to check before letting someone edit them.",
    message:
      "This has too many files to share from here. Open it and choose Share there. You can then deny this request to clear it.",
    retry: false,
    deny: true,
  },
  {
    match: /^The parts of this item couldn't be checked$/,
    message:
      "We couldn't check everything needed to open this. Try again, or open it and choose Share there.",
    retry: true,
  },
  {
    match: /^Request no longer exists/,
    message: "This request isn't in your inbox any more.",
    retry: false,
  },
];

/**
 * What the sheet shows for a failed decision: plain copy for the SDK's known refusals and fixed
 * copy otherwise (SDK messages can name URLs and internals, so they only reach the console). A
 * race with another decision is not an error for the user, and ACP storage gets its own copy.
 */
export function reviewError(error: unknown, approve: boolean, online = true): ReviewError {
  if (error instanceof RequestConflictError) return { kind: "conflict" };
  if (error instanceof DecisionPreviewConflictError) return { kind: "preview-changed" };
  if (error instanceof UnsupportedAccessModelError)
    return {
      kind: "error",
      category: "unsupported",
      message: approve
        ? "Requests can't be approved on this storage yet. You can still deny this one."
        : "Answering requests isn't available on this storage yet",
      retry: false,
      ...(approve && { deny: true as const }),
    };
  if (!online)
    return {
      kind: "error",
      category: "unreachable",
      message: "You're offline. Reconnect and try again.",
      retry: true,
    };
  // Sharing-layer refusals name the document they hit, so their own messages are never shown.
  if (isRoleError(error)) {
    if (error.code === "unsupported")
      return {
        kind: "error",
        category: "unsupported",
        message: "Sharing this data isn't available on this storage yet",
        retry: false,
      };
    if (error.code === "owner-lockout")
      return {
        kind: "error",
        category: "unknown",
        message: "Sharing this would lock you out of your own data, so nothing was changed.",
        retry: false,
      };
    // Answers are only recorded where nobody else can read them. A server that keeps several
    // people's storage may hide its own rules from them, so that can't be checked there.
    if (/^The server's (root|parent) access rules(?!.*try again\))/.test(error.message))
      return {
        kind: "error",
        category: "unsupported",
        message: approve
          ? "Requests can't be approved on this storage. Open the item and choose Share to give this person access. You can then deny this request to clear it."
          : "Requests can't be answered on this storage.",
        retry: false,
        ...(approve && { deny: true as const }),
      };
    if (error.code !== "conflict") console.error("Access request decision failed", error);
    return {
      kind: "error",
      category: "unknown",
      message: error.code === "conflict" ? CHANGED : NOT_SAVED,
      retry: true,
    };
  }
  const message = error instanceof Error ? error.message.trim() : "";
  const known = KNOWN_ERRORS.find((candidate) => candidate.match.test(message));
  if (known)
    return {
      kind: "error",
      category: "unknown",
      message: known.message,
      retry: known.retry,
      ...(known.finish && { finish: true as const }),
      ...(known.deny && { deny: true as const }),
      ...(known.less && { less: known.less }),
    };
  console.error("Access request decision failed", error);
  return { kind: "error", category: "unknown", message: NOT_SAVED, retry: true };
}

/** The role a previewed target gets, in the cards' words. */
export function targetRoleText(role: DecisionTarget["role"]): string {
  return role === "editor" ? "Can change" : "Can see";
}

/** Shown above the old and new target lists after `decide` refused a stale preview. */
export const PREVIEW_CHANGED =
  "What this would share changed after you reviewed it, so nothing was shared. Compare the lists, then share again if it still looks right.";
