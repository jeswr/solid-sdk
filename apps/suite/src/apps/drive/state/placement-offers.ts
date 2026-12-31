// AUTHORED-BY Codex GPT-6
/**
 * A document can finish saving after its editor has closed. Keep the choice with the
 * signed-in account, so either Drive or Docs can show it. No credentials are kept here.
 */
import type { PodSession } from "@/lib/session/types";
import { bounded, SAVE_RELOAD_TIMEOUT_MS } from "../../../shell/share/bounded";
import { type AudienceChange, audienceChange } from "../lib/documents/audience";
import type { FolderDocument, PersonChange } from "../lib/documents/document-access";
import type { DocumentBatch } from "../lib/documents/folder-sharing";

export interface Audience {
  people: PersonChange[];
  choices: AudienceChange[];
  groupWarning?: string;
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
  remaining?: string[];
  preflightError?: string | undefined;
}
type Queued = { account: string; offer: Placement; done: () => void };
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
    const people: PersonChange[] = [];
    const choices: AudienceChange[] = [];
    const asked = new Map<string, Set<string>>();
    const notified = new Set<string>();
    for (const { change, documents } of retry) {
      if (change.kind) {
        choices.push(change);
        continue;
      }
      people.push(change);
      const { webId } = change;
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
        audience: { people, choices, others: false },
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
  const [{ loadSharing, groupAccess }, { folderPeople, sharingSession }] = await Promise.all([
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
  const choices: AudienceChange[] = [];
  let groupWarning: string | undefined;
  const editable = snapshot.canManage && !contentsDiffer;
  if (editable && state.link !== "none" && (state.general.explicit || state.general.inherited))
    choices.push(audienceChange({ kind: "public" }, null, state.link));
  if (editable && state.groups?.length) {
    try {
      const { groupDirectory } = await import("../../../shell/groups/client");
      const { groups, unreadable } = await bounded(
        async (signal) => (await groupDirectory(sharingSession(session, signal))).listing(),
        SAVE_RELOAD_TIMEOUT_MS,
        "Folder groups",
      );
      const unavailable: string[] = [];
      for (const { id, role } of groupAccess(snapshot.grants.grants)) {
        const group = groups.find((g) => g.id === id);
        if (group && (role === "viewer" || role === "editor"))
          choices.push(audienceChange({ kind: "group", id, name: group.name }, null, role));
        else unavailable.push(group?.name ?? unreadable.find((g) => g.id === id)?.name ?? id);
      }
      if (unavailable.length)
        groupWarning = `Couldn't verify who can open the folder through ${unavailable.join(", ")}. Their access won't change.`;
    } catch {
      groupWarning = "Couldn't read the folder’s groups. Group access won't change.";
    }
  }
  const others =
    contentsDiffer ||
    (state.link !== "none" && !choices.some((choice) => choice.kind === "public")) ||
    (!editable && !!state.groups?.length) ||
    state.people.some(
      (person) => person.webId !== session.webId && !people.some((p) => p.webId === person.webId),
    );
  return { people, choices, others, ...(groupWarning && { groupWarning }) };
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
  const audience = await readAudience(saving, folder).catch(() => undefined);
  if (
    saving.active?.() === false ||
    (audience &&
      !audience.people.length &&
      !audience.choices.length &&
      !audience.groupWarning &&
      !audience.others)
  )
    return;
  return new Promise((resolve) => {
    queue.push({
      account: account(session),
      offer: {
        id: ++next,
        folder,
        // Two source folders can both hold the same document.
        documents: uniqueDocuments(documents),
        moved,
        audience,
        inviting: new Map(),
        told: new Set(),
        missed: [],
      },
      done: resolve,
    });
    // A background save may run between the two apps. It never needs to hold up navigation.
    if (!listeners.size) resolve();
    emit();
  });
}
