// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
import { safeHttpIri } from "@jeswr/rdf-serialize";
import { isDirectChild } from "@jeswr/suite-sdk/shared";
import type { PodSession } from "@/lib/session/pod-session";
import { isStrongEtag } from "@/lib/strong-etag";
import type { DocumentChoice } from "../../docs/lib/sharing/identity";
import type { DocumentApp } from "../lib/client/client";
import { isOwnStorage } from "../lib/client/ownership";
import { isCheckedTag } from "../lib/client/server-gaps";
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

function recordedIdentity(app: DocumentApp, value: unknown): DocumentChoice | undefined {
  if (!value || typeof value !== "object") return;
  if ("instanceId" in value && (app === "docs" || app === "notes")) {
    const { instanceId } = value;
    const creator = "creator" in value ? value.creator : undefined;
    if (
      typeof instanceId === "string" &&
      instanceId &&
      (creator === undefined || (typeof creator === "string" && safeHttpIri(creator) === creator))
    )
      return { instanceId, creator };
  } else if (
    app !== "docs" &&
    "etag" in value &&
    typeof value.etag === "string" &&
    isStrongEtag(value.etag) &&
    !isCheckedTag(value.etag)
  )
    return { etag: value.etag };
}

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
      const { webId, role, narrowOnly, files } = entry;
      if (
        typeof webId !== "string" ||
        webId === session.webId ||
        safeHttpIri(webId) !== webId ||
        (role !== "viewer" && role !== "editor" && role !== null) ||
        typeof narrowOnly !== "boolean" ||
        (!role && !narrowOnly) ||
        !Array.isArray(files)
      )
        continue;
      const documents: FolderDocument[] = [];
      for (const file of files) {
        if (!Array.isArray(file)) continue;
        const [shortcut, url, choice] = file;
        if (
          typeof shortcut !== "string" ||
          typeof url !== "string" ||
          !isDirectChild(shortcut, folder) ||
          !isShortcut(shortcut)
        )
          continue;
        const app = appOfDocument(url, session.storageUrl);
        if (app) {
          const identity = recordedIdentity(app, choice);
          documents.push({
            shortcut,
            url,
            app,
            name: shortcutName(shortcut) || nameOf(url),
            ...(identity && { identity }),
          });
        }
      }
      if (documents.length)
        reports.set(webId, {
          change: { webId, role, narrowOnly },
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
  if (batch.documents.length || batch.remaining.length) reports.set(batch.change.webId, batch);
  else reports.delete(batch.change.webId);
  write(session, folder, reports);
}

/** A reload may cut off even the answer to the first write. Keep the full
 * selection in tab storage until we know which documents still need a retry.
 * The open dialog should show only actual failures, never this provisional list. */
export function pendingReport(session: PodSession, folder: string, batch: FolderReport) {
  const reports = reportsFor(session, folder);
  write(session, folder, new Map(reports).set(batch.change.webId, batch));
  return () => write(session, folder, reports);
}

/** Keep the selection's identity with its addresses. No display names or messages. */
export function retryEntries(batches: readonly DocumentBatch[]) {
  return batches
    .filter(({ documents }) => documents.length)
    .map(({ change, documents }) => ({
      ...change,
      files: documents.map(({ shortcut, url, identity }) => [shortcut, url, identity] as const),
    }));
}

/** A placement can only add named viewers or editors. It can never remove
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
    ({ change }) => change.role && !change.narrowOnly,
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
