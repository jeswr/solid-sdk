// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
/**
 * A document can finish saving after its editor has closed. Keep the choice with the
 * signed-in account, so either Drive or Docs can show it. No credentials are kept here.
 */
import type { PodSession } from "@/lib/session/types";
import { bounded, SAVE_RELOAD_TIMEOUT_MS } from "../../../shell/share/bounded";
import type { FolderDocument, PersonChange } from "../lib/documents/document-access";
import type { DocumentBatch } from "../lib/documents/folder-sharing";

export interface Audience {
  people: PersonChange[];
  others: boolean;
}
export interface Placement {
  id: number;
  folder: string;
  documents: readonly FolderDocument[];
  moved?: boolean;
  audience?: Audience | undefined;
  busy?: boolean;
  // Once the person has confirmed, retries are limited to the chosen, unconfirmed pairs.
  retry?: DocumentBatch[];
  recovered?: boolean;
  notify?: boolean;
  /** Per person, documents for which this offer has actually tried to give new access. */
  inviting: Map<string, Set<string>>;
  told: Set<string>;
  missed: string[];
}
type Queued = { account: string; offer: Placement; done: () => void };
// An audience check may take longer than a second save. Keep the title current
// during the check, without publishing a question for a private folder.
const checking = new Set<Pick<Queued, "account" | "offer">>();
const queue: Queued[] = [];
const listeners = new Set<() => void>();
let next = 0;
const account = ({ webId, storageUrl }: PodSession) => JSON.stringify([storageUrl, webId]);
const placementKey = (account: string) => `suite.drive.share-retry.${account}.placement`;

export function savePlacementRetry(session: PodSession, progress?: object) {
  if (session.active?.() === false) return;
  try {
    const key = placementKey(account(session));
    if (progress) sessionStorage.setItem(key, JSON.stringify(progress));
    else sessionStorage.removeItem(key);
  } catch {
    // The open dialog still holds the exact choices and can retry.
  }
}
const emit = () => {
  for (const listener of listeners) listener();
};
export function subscribePlacement(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function currentPlacement(session: PodSession) {
  return queue.find((entry) => entry.account === account(session))?.offer;
}

export function updatePlacement(offer: Placement, changes: Partial<Placement>) {
  const entry = queue.find((entry) => entry.offer.id === offer.id);
  if (!entry) return;
  entry.offer = { ...entry.offer, ...changes };
  emit();
}

/** The save of the full first line can finish after the editor has closed.
 * Refresh only the label of an unanswered question in this account. */
export function updatePlacementTitle(
  session: PodSession,
  url: string,
  title: string,
  instanceId?: string,
) {
  if ((!queue.length && !checking.size) || (session.canFinishSave ?? session.active)?.() === false)
    return;
  const owner = account(session);
  const name = title || "Untitled document";
  let changed = false;
  for (const entry of [...checking, ...queue]) {
    const { offer } = entry;
    if (entry.account !== owner || offer.busy || offer.retry || offer.documents.length !== 1)
      continue;
    const [document] = offer.documents;
    if (
      document?.url === url &&
      instanceId === document.identity?.instanceId &&
      name !== document.name
    ) {
      entry.offer = { ...offer, documents: [{ ...document, name }] };
      if (!checking.has(entry)) changed = true;
    }
  }
  if (changed) emit();
}

export function closePlacement(offer: Placement) {
  const index = queue.findIndex((entry) => entry.offer.id === offer.id);
  const entry = queue[index];
  if (!entry || entry.offer.busy) return;
  if (entry.offer.retry) {
    try {
      sessionStorage.removeItem(placementKey(entry.account));
    } catch {
      // The in-memory offer can still be closed.
    }
  }
  queue.splice(index, 1);
  entry.done();
  emit();
}

/** A reload while sharing can interrupt the check after a write. Only restore
 * confirmed choices. Nobody gets access or a notice simply by opening Drive. */
export async function recoverPlacement(session: PodSession) {
  const key = placementKey(account(session));
  try {
    if (currentPlacement(session)) return;
    const saved = sessionStorage.getItem(key);
    if (!saved) return;
    const { placementRetries } = await import("./folder-retries");
    const { folder, entries, notify, told, inviting } = JSON.parse(saved);
    const retry = placementRetries(session, folder, entries);
    if (
      !retry.length ||
      session.active?.() === false ||
      currentPlacement(session) ||
      sessionStorage.getItem(key) !== saved
    )
      return;
    const people = retry.map(({ change }) => change);
    const asked = new Map<string, Set<string>>();
    const notified = new Set<string>();
    for (const {
      change: { webId },
      documents,
    } of retry) {
      if (Array.isArray(told) && told.includes(webId)) notified.add(webId);
      const urls: unknown = inviting?.[webId];
      if (Array.isArray(urls))
        asked.set(
          webId,
          new Set(documents.map((doc) => doc.url).filter((url) => urls.includes(url))),
        );
    }
    queue.push({
      account: account(session),
      offer: {
        id: ++next,
        folder,
        documents: uniqueDocuments(retry.flatMap((batch) => batch.documents)),
        audience: { people, others: false },
        recovered: true,
        retry,
        notify: notify === true,
        inviting: asked,
        told: notified,
        missed: [],
      },
      done: () => {},
    });
    emit();
  } catch {
    // A damaged record or blocked storage gives us no authority to act.
  }
}

function uniqueDocuments(documents: readonly FolderDocument[]) {
  return [...new Map(documents.map((document) => [document.url, document])).values()];
}

export async function readAudience(
  session: PodSession,
  folder: string,
): Promise<Audience | undefined> {
  const [{ loadSharing }, { folderPeople, sharingSession }] = await Promise.all([
    import("../lib/sharing/adapter"),
    import("../lib/documents/folder-sharing"),
  ]);
  const snapshot = await bounded(
    (signal) => loadSharing(sharingSession(session, signal), folder),
    SAVE_RELOAD_TIMEOUT_MS,
    "Folder access",
  ).catch(() => undefined);
  if (!snapshot) return;
  const people = folderPeople(snapshot, session.webId);
  const { state, contentsDiffer } = snapshot;
  const others =
    contentsDiffer ||
    state.link !== "none" ||
    !!state.groups?.length ||
    state.people.some(
      (person) => person.webId !== session.webId && !people.some((p) => p.webId === person.webId),
    );
  return { people, others };
}

export async function offerPlacement(
  session: PodSession,
  folder: string,
  documents: readonly FolderDocument[],
  { moved = false } = {},
): Promise<void> {
  // A first save can finish just after leaving Docs. Only this read may finish
  // with that save. Any later sharing needs a choice in the currently open app.
  const saving = session.canFinishSave ? { ...session, active: session.canFinishSave } : session;
  if (!documents.length || saving.active?.() === false) return;
  const entry: Pick<Queued, "account" | "offer"> = {
    account: account(session),
    offer: {
      id: ++next,
      folder,
      // Two source folders can both hold the same document.
      documents: uniqueDocuments(documents),
      moved,
      inviting: new Map(),
      told: new Set(),
      missed: [],
    },
  };
  checking.add(entry);
  const audience = await readAudience(saving, folder).catch(() => undefined);
  checking.delete(entry);
  if (saving.active?.() === false || (audience && !audience.people.length && !audience.others))
    return;
  return new Promise((resolve) => {
    entry.offer.audience = audience;
    queue.push({ ...entry, done: resolve });
    // A background save may run between the two apps. It never needs to hold up navigation.
    if (!listeners.size) resolve();
    emit();
  });
}
