// AUTHORED-BY Codex GPT-6
import type { PodSession } from "@/lib/session/pod-session";

const fallback = new WeakMap<PodSession, Map<string, string | undefined>>();

function key({ storageUrl, webId }: PodSession, parent: string) {
  return `suite.drive.folder-draft.${JSON.stringify([storageUrl, webId])}.${parent}`;
}

/** Back can dismiss a dialog or leave the page. Keep exactly what was typed in this tab. */
export function folderDraft(session: PodSession, parent: string): string | undefined {
  const memory = fallback.get(session);
  if (memory?.has(parent)) return memory.get(parent);
  try {
    return sessionStorage.getItem(key(session, parent)) ?? undefined;
  } catch {
    return undefined;
  }
}

export function saveFolderDraft(session: PodSession, parent: string, name: string | undefined) {
  try {
    const address = key(session, parent);
    if (name) sessionStorage.setItem(address, name);
    else sessionStorage.removeItem(address);
    fallback.get(session)?.delete(parent);
  } catch {
    const memory = fallback.get(session) ?? new Map();
    memory.set(parent, name || undefined);
    fallback.set(session, memory);
  }
}

/** A slow Create may finish after someone has gone back and started another folder. */
export function finishFolderDraft(session: PodSession, parent: string, submitted: string) {
  if (folderDraft(session, parent) === submitted) saveFolderDraft(session, parent, undefined);
}
