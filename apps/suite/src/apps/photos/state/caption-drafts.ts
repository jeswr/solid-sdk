// AUTHORED-BY Claude Opus 5.6
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";

export interface CaptionDraft {
  readonly text: string;
  readonly state: "typing" | "saving" | "failed";
}
/** Captions that are not in the pod yet. They outlive the viewer, so a failed save loses nothing. */
const drafts = new Map<string, CaptionDraft>();
const listeners = new Set<() => void>();
let release: (() => void) | undefined;

export const captionKey = (webId: string, ref: string) => `${webId} ${ref}`;
export const captionDraft = (key: string) => drafts.get(key);
export function subscribeCaptions(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function set(key: string, draft: CaptionDraft | undefined) {
  if (draft) drafts.set(key, draft);
  else drafts.delete(key);
  if (drafts.size) {
    release ??= warnBeforeLeaving(() => drafts.size > 0, { within: "/photos" });
  } else {
    release?.();
    release = undefined;
  }
  for (const listener of listeners) listener();
}
export function typeCaption(key: string, text: string) {
  set(key, { text, state: "typing" });
}
/** Saves a draft and forgets it once it is in the pod. Resolves false when it is still only here. */
export async function saveCaption(
  key: string,
  stored: string,
  save: (text: string) => Promise<boolean>,
): Promise<boolean> {
  const draft = drafts.get(key);
  if (!draft || draft.state === "saving") return true;
  if (draft.text.trim() === stored) {
    set(key, undefined);
    return true;
  }
  const saving: CaptionDraft = { text: draft.text, state: "saving" };
  set(key, saving);
  const ok = await save(draft.text.trim()).catch(() => false);
  // Typed on meanwhile: the newer text has its own save.
  if (drafts.get(key) === saving) set(key, ok ? undefined : { ...saving, state: "failed" });
  return ok;
}
