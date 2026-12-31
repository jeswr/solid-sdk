// AUTHORED-BY Codex GPT-6
import { GROUP_UNSUPPORTED } from "@jeswr/suite-groups";
import { isDirectChild } from "@jeswr/suite-sdk/shared";
import { shareRoleRank } from "@jeswr/suite-ui/sharing";
import { mapConcurrent } from "@/lib/parallel";
import type { PodSession } from "@/lib/session/pod-session";
import { ShareError } from "@/shell/share/types";
import type { DriveClient } from "../client/client";
import { isOwnStorage } from "../client/ownership";
import { isShortcut } from "../files/paths";
import { loadSharing, type SharingSnapshot } from "../sharing/adapter";
import type { SharingSelection } from "../sharing/types";
import { type AudienceChange, audienceChange, type DocumentChange } from "./audience";
import { changeDocumentAccess, type FolderDocument, type PersonChange } from "./document-access";
import { prepareAudienceDocument, SeparateAccess } from "./document-audience";
import { readDocumentText } from "./documents";
import { checkGroup, groupRole } from "./group-access";
import { appOfDocument, findPlaced, readShortcut } from "./shortcuts";

/** The app adapters also have reads and writes of their own, including pictures
 * and comments. Once a timed-out request is offered for retry it must not start
 * another change, even when its adapter hasn't yet seen the cancellation. */
export function sharingSession(session: PodSession, signal: AbortSignal): PodSession {
  const bound =
    (fetch: typeof globalThis.fetch): typeof globalThis.fetch =>
    (input, init) => {
      signal.throwIfAborted();
      if (session.active?.() === false) throw new Error("This account is no longer active.");
      const other = init?.signal ?? (input instanceof Request ? input.signal : undefined);
      return fetch(input, { ...init, signal: other ? AbortSignal.any([other, signal]) : signal });
    };
  const fetch = bound(session.fetch);
  return session.mode === "demo"
    ? { ...session, fetch }
    : { ...session, fetch, publicFetch: bound(session.publicFetch) };
}

/** Freeze the list when the choice is shown. Another editor can add or replace a bookmark. */
export async function folderDocuments(
  client: DriveClient,
  folder: string,
  signal?: AbortSignal,
): Promise<FolderDocument[]> {
  if (!folder.endsWith("/") || !isOwnStorage(folder, client.storageUrl))
    throw new Error("This isn't your folder.");
  const links = (await client.list(folder, signal ? { signal } : undefined)).filter(
    (item) => isShortcut(item.url) && isDirectChild(item.url, folder),
  );
  const { documents } = await findPlaced(client, links, { strict: true, signal });
  const seen = new Set<string>();
  return mapConcurrent(
    [...documents].filter(([, item]) => {
      if (seen.has(item.url)) return false;
      seen.add(item.url);
      return true;
    }),
    async ([shortcut, item]) => {
      signal?.throwIfAborted();
      const app = appOfDocument(item.url, client.storageUrl);
      if (!app) throw new Error("Unknown document.");
      const title = !item.workbook && (await readDocumentText(client, item)).title;
      return { shortcut, url: item.url, app, name: title || item.name };
    },
  );
}

/** Identify the single named person being edited. */
export function personChange(
  before: SharingSnapshot,
  selection: SharingSelection,
): PersonChange | undefined {
  const old = new Map(before.state.people.map((person) => [person.webId, person.role]));
  const next = new Map(selection.people.map((person) => [person.webId, person.role]));
  const changed = [...new Set([...old.keys(), ...next.keys()])].filter(
    (id) => old.get(id) !== next.get(id),
  );
  const [webId] = changed;
  if (!webId || changed.length !== 1) return;
  const was = old.get(webId);
  const role = next.get(webId) ?? null;
  if (role === "owner" || role === "commenter" || was === "owner") return;
  return {
    webId,
    role,
    narrowOnly: !role || (!!was && shareRoleRank[role] < shareRoleRank[was]),
  };
}

/** A link edit is a single choice. A combined change or a repair never fans out. */
export function linkChange(
  snapshot: SharingSnapshot,
  selection: SharingSelection,
): AudienceChange | undefined {
  const { state } = snapshot;
  if (state.link === selection.link) return;
  if (
    snapshot.contentsDiffer ||
    state.general.inherited ||
    selection.public !== (selection.link === "none" ? "none" : "viewer") ||
    selection.people.length !== state.people.length ||
    state.people.some(
      ({ webId, role }) => !selection.people.some((p) => p.webId === webId && p.role === role),
    )
  )
    throw new Error("Review the folder's separate access before changing its link.");
  return audienceChange(
    { kind: "public" },
    state.link === "none" ? null : state.link,
    selection.link === "none" ? null : selection.link,
  );
}

/** Named people to offer when a document is added. Group and public access are separate choices. */
export function folderPeople(snapshot: SharingSnapshot, self: string): PersonChange[] {
  if (snapshot.contentsDiffer) return [];
  return snapshot.state.people.flatMap(({ webId, role }) =>
    webId !== self && (role === "viewer" || role === "editor")
      ? [{ webId, role, narrowOnly: false }]
      : [],
  );
}

export interface DocumentBatch {
  readonly change: DocumentChange;
  readonly documents: readonly FolderDocument[];
}

export interface DocumentOutcome {
  readonly failed: FolderDocument[];
  readonly added: FolderDocument[];
  readonly remaining: string[];
}

export function stillChosen(
  snapshot: SharingSnapshot,
  change: DocumentChange,
  placement = false,
): boolean {
  if (change.kind) {
    if (!snapshot.canManage || snapshot.contentsDiffer) return false;
    // A placement can copy the effective role the owner selected, including a role
    // inherited from a parent. A folder mutation must confirm its own rule.
    const allowInherited = placement && !change.before && !!change.role;
    if (change.kind === "public")
      return (
        (allowInherited || !snapshot.state.general.inherited) &&
        snapshot.state.link === (change.role ?? "none")
      );
    try {
      return groupRole(snapshot, change.id, allowInherited) === change.role;
    } catch {
      return false;
    }
  }
  const actual = snapshot.state.people.find((person) => person.webId === change.webId);
  return !snapshot.contentsDiffer && (actual?.role ?? null) === change.role;
}

async function verifyPointer(client: DriveClient, folder: string, document: FolderDocument) {
  const { shortcut, url, app } = document;
  if (
    !isShortcut(shortcut) ||
    !isDirectChild(shortcut, folder) ||
    (await readShortcut(client, shortcut)) !== url ||
    // An empty folder left behind after a workbook was removed is not a spreadsheet.
    (app === "sheets" && !(await client.stat(url)).workbook)
  )
    throw new Error("The document changed.");
}

/** A preflight never creates a policy. Unsupported servers must be detected before the
 * folder changes. A document with its own choice is named and left out of the batch. */
export async function checkAudienceDocuments(
  session: PodSession,
  client: DriveClient,
  folder: string,
  change: AudienceChange,
  documents: readonly FolderDocument[],
  signal: AbortSignal,
) {
  const account = sharingSession(session, signal);
  if (change.kind === "group") await checkGroup(account, change);
  const remaining: string[] = [];
  const checked = await mapConcurrent(
    documents,
    async (document) => {
      try {
        await verifyPointer(client, folder, document);
        await prepareAudienceDocument(account, document, change, signal, async () => {
          throw new Error("Document checks must be read-only.");
        });
        return [document];
      } catch (error) {
        if (error instanceof SeparateAccess) {
          remaining.push(`${document.name} — ${error.message}`);
          return [];
        }
        const unsupported =
          (error instanceof ShareError && error.code === "unsupported") ||
          (error instanceof Error && error.message === GROUP_UNSUPPORTED);
        const why = unsupported
          ? `Drive can't change ${change.kind === "group" ? "group" : "public"} access to ${document.name} with this pod's sharing rules.`
          : `Couldn't check access to ${document.name}.`;
        throw new Error(`${why} Nothing was changed. Check sharing in the document.`, {
          cause: error,
        });
      }
    },
    3,
  );
  signal.throwIfAborted();
  return { change, documents: checked.flat(), remaining };
}

/**
 * Recheck the exact pair of addresses shown, then the person's current folder role, after
 * opening each document. Retry only failed pairs, with the same checks and no folder write.
 */
export async function applyToDocuments(
  session: PodSession,
  client: DriveClient,
  folder: string,
  { change, documents }: DocumentBatch,
  signal: AbortSignal,
  inviting?: Set<string>,
  { retry = false, placement = false }: { retry?: boolean; placement?: boolean } = {},
): Promise<DocumentOutcome> {
  const failed: FolderDocument[] = [];
  const added: FolderDocument[] = [];
  const remaining: string[] = [];
  const account = sharingSession(session, signal);
  await mapConcurrent(
    documents,
    async (document) => {
      let writing = false;
      try {
        const { name } = document;
        if (
          session.active?.() === false ||
          session.storageUrl !== client.storageUrl ||
          !isOwnStorage(folder, session.storageUrl)
        )
          throw new Error("The folder changed.");
        const confirm = async () => {
          signal.throwIfAborted();
          await verifyPointer(client, folder, document);
          if (
            !stillChosen(await loadSharing(account, folder), change, placement) ||
            session.active?.() === false
          )
            throw new Error("The document or folder access changed.");
        };
        if (change.kind) {
          await confirm();
          if (change.kind === "group") await checkGroup(account, change);
          const apply = await prepareAudienceDocument(
            account,
            document,
            change,
            signal,
            confirm,
            retry,
          );
          writing = true;
          const result = await apply();
          await confirm();
          if (result.remaining) remaining.push(`${name} — ${result.remaining}`);
          return;
        }
        const result = await changeDocumentAccess(account, document, change, signal, confirm, {
          inviting,
        });
        if (result.added) added.push(document);
        if (result.remaining) remaining.push(`${name} — ${result.remaining}`);
      } catch (error) {
        if (!writing && error instanceof SeparateAccess)
          remaining.push(`${document.name} — ${error.message}`);
        else failed.push(document);
      }
    },
    3,
  );
  return { failed, added, remaining };
}
