// AUTHORED-BY Codex GPT-6
import { safeHttpIri } from "@jeswr/rdf-serialize";
import { isDirectChild } from "@jeswr/suite-sdk/shared";
import type { PodSession } from "@/lib/session/pod-session";
import { isOwnStorage } from "../lib/client/ownership";
import { audienceChange, changeKey, type DocumentChange } from "../lib/documents/audience";
import type { FolderDocument } from "../lib/documents/document-access";
import type { DocumentBatch } from "../lib/documents/folder-sharing";
import { mayAddTo } from "../lib/documents/rules";
import { appOfDocument, shortcutName } from "../lib/documents/shortcuts";
import { isShortcut, nameOf } from "../lib/files/paths";

export interface FolderReport extends DocumentBatch {
  remaining: readonly string[];
  checkFolder?: boolean;
}
type Reports = Map<string, FolderReport>;
const unfinished = new WeakMap<PodSession, Map<string, Reports>>();
const key = ({ webId, storageUrl }: PodSession, folder: string) =>
  `suite.drive.share-retry.${JSON.stringify([storageUrl, webId])}.${folder}`;

/**
 * A tab can close the dialog or reload after the folder changed and before all
 * its documents did. Treat these reminders as untrusted. They never grant access
 * on load. A retry still checks the exact person, role and both addresses.
 */
function read(session: PodSession, folder: string, attempts?: unknown): Reports {
  const reports: Reports = new Map();
  try {
    const stored: unknown =
      attempts === undefined
        ? JSON.parse(sessionStorage.getItem(key(session, folder)) ?? "[]")
        : attempts;
    if (!Array.isArray(stored)) return reports;
    for (const entry of stored) {
      if (!entry || typeof entry !== "object") continue;
      const { webId, role, narrowOnly, files, kind, id, before } = entry;
      if (
        (role !== "viewer" && role !== "editor" && role !== null) ||
        typeof narrowOnly !== "boolean" ||
        (!role && !narrowOnly) ||
        !Array.isArray(files)
      )
        continue;
      let change: DocumentChange;
      if (kind === "group" || kind === "public") {
        if (
          webId !== undefined ||
          (before !== "viewer" && before !== "editor" && before !== null) ||
          before === role
        )
          continue;
        if (kind === "group") {
          if (typeof id !== "string" || id === session.webId || safeHttpIri(id) !== id) continue;
          change = audienceChange({ kind, id }, before, role);
        } else {
          if (id !== undefined) continue;
          change = audienceChange({ kind }, before, role);
        }
        if (narrowOnly !== change.narrowOnly) continue;
      } else {
        if (
          kind !== undefined ||
          id !== undefined ||
          before !== undefined ||
          typeof webId !== "string" ||
          webId === session.webId ||
          safeHttpIri(webId) !== webId
        )
          continue;
        change = { webId, role, narrowOnly };
      }
      const documents: FolderDocument[] = [];
      for (const file of files) {
        if (!Array.isArray(file)) continue;
        const [shortcut, url] = file;
        if (
          typeof shortcut !== "string" ||
          typeof url !== "string" ||
          !isDirectChild(shortcut, folder) ||
          !isShortcut(shortcut)
        )
          continue;
        const app = appOfDocument(url, session.storageUrl);
        if (app)
          documents.push({ shortcut, url, app, name: shortcutName(shortcut) || nameOf(url) });
      }
      if (documents.length)
        reports.set(changeKey(change), {
          change,
          documents,
          remaining: [],
          checkFolder: true,
        });
    }
  } catch {
    // The in-memory list also works when tab storage is unavailable.
  }
  return reports;
}

export function reportsFor(session: PodSession, folder: string): Reports {
  const folders = unfinished.get(session) ?? new Map<string, Reports>();
  unfinished.set(session, folders);
  const reports = folders.get(folder) ?? read(session, folder);
  folders.set(folder, reports);
  return reports;
}

export function rememberReport(session: PodSession, folder: string, batch: FolderReport) {
  // Sign-out may have cleared this account's information while a request was pending.
  if (session.active?.() === false) return;
  const reports = reportsFor(session, folder);
  if (batch.documents.length || batch.remaining.length) reports.set(changeKey(batch.change), batch);
  else reports.delete(changeKey(batch.change));
  write(session, folder, reports);
}

/** A reload may cut off even the answer to the first write. Keep the full
 * selection in tab storage until we know which documents still need a retry.
 * The open dialog should show only actual failures, never this provisional list. */
export function pendingReport(session: PodSession, folder: string, batch: FolderReport) {
  const reports = reportsFor(session, folder);
  write(session, folder, new Map(reports).set(changeKey(batch.change), batch));
  return () => write(session, folder, reports);
}

/** Store only the audience, roles and pair of addresses. No display names or messages. */
export function retryEntries(batches: readonly DocumentBatch[]) {
  return batches
    .filter(({ documents }) => documents.length)
    .map(({ change, documents }) => ({
      ...(change.kind === "group"
        ? audienceChange({ kind: "group", id: change.id }, change.before, change.role)
        : change),
      files: documents.map(({ shortcut, url }) => [shortcut, url]),
    }));
}

/** A placement can only add viewers or editors. It can never remove
 * someone, or reach outside the person's own ordinary folders. */
export function placementRetries(session: PodSession, folder: string, entries: unknown) {
  if (
    !Array.isArray(entries) ||
    typeof folder !== "string" ||
    !folder.endsWith("/") ||
    !isOwnStorage(folder, session.storageUrl) ||
    !mayAddTo(folder, session) ||
    new URL(folder).pathname.split("/").some((part) => decodeURIComponent(part).startsWith("."))
  )
    return [];
  return [...read(session, folder, entries).values()].filter(
    ({ change }) => change.role && !change.narrowOnly && (!change.kind || change.before === null),
  );
}

function write(session: PodSession, folder: string, reports: Reports) {
  if (session.active?.() === false) return;
  const pending = retryEntries([...reports.values()]);
  try {
    const address = key(session, folder);
    if (pending.length) sessionStorage.setItem(address, JSON.stringify(pending));
    else sessionStorage.removeItem(address);
  } catch {
    // The dialog can still retry, even after closing and reopening Share.
  }
}
