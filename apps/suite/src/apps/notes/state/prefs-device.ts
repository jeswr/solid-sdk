// AUTHORED-BY Claude Opus 5.6
import { type NotesPreferences, notesPreferencesSchema } from "../lib/model/prefs";
import { adoptChanges, type LookChanges, parseChanges, writeChanges } from "../lib/prefs/changes";

export const defaults = notesPreferencesSchema.parse({});
export const listeners = new Set<() => void>();
const unsaved = new Map<string, NotesPreferences>();
const unsavedChanges = new Map<string, LookChanges>();
export const keyFor = (webId: string) => `suite.notes.prefs.${webId}`;
/** What the pod at `root` has not been given yet. Its absence means it was given nothing so far. */
const changesKey = (webId: string, root: string) => `${keyFor(webId)}:unsent:${root}`;

export function loadPreferences(webId: string): NotesPreferences {
  const memory = unsaved.get(webId);
  if (memory) return memory;
  try {
    const raw = localStorage.getItem(keyFor(webId));
    return raw ? notesPreferencesSchema.parse(JSON.parse(raw)) : defaults;
  } catch {
    return defaults;
  }
}

/** Keep preferences on this device and show them, without counting them as a person's change. */
export function savePreferences(webId: string, prefs: NotesPreferences): void {
  try {
    localStorage.setItem(keyFor(webId), JSON.stringify(prefs));
    unsaved.delete(webId);
  } catch {
    unsaved.set(webId, prefs);
  }
  for (const listener of listeners) listener();
}

export function loadChanges(webId: string, root: string): LookChanges {
  const key = changesKey(webId, root);
  const memory = unsavedChanges.get(key);
  if (memory) return memory;
  try {
    const raw = localStorage.getItem(key);
    if (raw !== null) return parseChanges(raw);
  } catch {
    /* Without a readable record, everything kept here is offered to the pod again. */
  }
  // The first time, what this device kept before Notes stored it in the pod goes there.
  const changes = adoptChanges(loadPreferences(webId), root);
  saveChanges(webId, root, changes);
  return changes;
}

export function saveChanges(webId: string, root: string, changes: LookChanges): void {
  const key = changesKey(webId, root);
  try {
    localStorage.setItem(key, writeChanges(changes));
    unsavedChanges.delete(key);
  } catch {
    unsavedChanges.set(key, changes);
  }
}
