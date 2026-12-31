// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
import { isDirectChild } from "@jeswr/suite-sdk/shared";
import { shareRoleRank } from "@jeswr/suite-ui/sharing";
import { mapConcurrent } from "@/lib/parallel";
import type { PodSession } from "@/lib/session/pod-session";
import { sameChoice, UnconfirmedDocument } from "../../../docs/lib/sharing/identity";
import type { DriveClient } from "../client/client";
import { isOwnStorage } from "../client/ownership";
import { isShortcut } from "../files/paths";
import { loadSharing, type SharingSnapshot } from "../sharing/adapter";
import type { SharingSelection } from "../sharing/types";
import { changeDocumentAccess, type FolderDocument, type PersonChange } from "./document-access";
import { readSelection } from "./folder-selection";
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
      const { title, identity } = await readSelection(client, item.url, app);
      return {
        shortcut,
        url: item.url,
        app,
        name: title || item.name,
        ...(identity && { identity }),
      };
    },
  );
}

/** Only the one named person being edited. A link, group, or repair never fans out. */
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

/** People to offer when a document is added. Never expand groups or copy public links. */
export function folderPeople(snapshot: SharingSnapshot, self: string): PersonChange[] {
  if (snapshot.contentsDiffer) return [];
  return snapshot.state.people.flatMap(({ webId, role }) =>
    webId !== self && (role === "viewer" || role === "editor")
      ? [{ webId, role, narrowOnly: false }]
      : [],
  );
}

export interface DocumentBatch {
  readonly change: PersonChange;
  readonly documents: readonly FolderDocument[];
  readonly unconfirmed?: readonly string[];
}

export interface DocumentOutcome {
  readonly failed: FolderDocument[];
  readonly added: FolderDocument[];
  readonly remaining: string[];
  /** No change was sent because the selected item couldn't be identified. */
  readonly unconfirmed?: readonly string[];
}

export function stillChosen(snapshot: SharingSnapshot, change: PersonChange): boolean {
  const actual = snapshot.state.people.find((person) => person.webId === change.webId);
  return !snapshot.contentsDiffer && (actual?.role ?? null) === change.role;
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
): Promise<DocumentOutcome> {
  const failed: FolderDocument[] = [];
  const added: FolderDocument[] = [];
  const remaining: string[] = [];
  const unconfirmed: string[] = [];
  const account = sharingSession(session, signal);
  await mapConcurrent(
    documents,
    async (document) => {
      const { shortcut, name, url, app, identity } = document;
      let attempted = false;
      let unknown = false;
      try {
        if (
          session.active?.() === false ||
          session.storageUrl !== client.storageUrl ||
          !isOwnStorage(folder, session.storageUrl) ||
          !isShortcut(shortcut) ||
          !isDirectChild(shortcut, folder)
        )
          throw new Error("The folder changed.");
        const confirm = async () => {
          signal.throwIfAborted();
          if (!stillChosen(await loadSharing(account, folder), change))
            throw new Error("The document or folder access changed.");
          try {
            if (
              !identity ||
              (await readShortcut(client, shortcut)) !== url ||
              (app === "sheets" && !(await client.stat(url)).workbook)
            )
              throw new UnconfirmedDocument();
            const current = await readSelection(client, url, app);
            if (!current.identity || !sameChoice(identity, current.identity))
              throw new UnconfirmedDocument();
          } catch {
            unknown = true;
            throw new UnconfirmedDocument();
          }
          if (session.active?.() === false) throw new Error("This account is no longer active.");
          signal.throwIfAborted();
        };
        // An adapter can spend time reading policies and can write several of
        // them. Recheck the choice on the transport immediately before each.
        const guarded: PodSession = {
          ...account,
          fetch: async (input, init) => {
            const method = init?.method ?? (input instanceof Request ? input.method : "GET");
            if (!/^(GET|HEAD|OPTIONS)$/i.test(method)) {
              await confirm();
              attempted = true;
            }
            return account.fetch(input, init);
          },
        };
        const result = await changeDocumentAccess(guarded, document, change, signal, confirm, {
          inviting,
        });
        if (result.added) added.push(document);
        if (result.remaining) remaining.push(`${name} — ${result.remaining}`);
      } catch {
        if (!attempted && unknown) unconfirmed.push(url);
        failed.push(document);
      }
    },
    3,
  );
  return { failed, added, remaining, ...(unconfirmed.length && { unconfirmed }) };
}
