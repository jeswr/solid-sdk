// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/** New notes still being written, as the box for them keeps them on this device: one per tab. */
import { z } from "zod";
import { NoteColour } from "../model/prefs";
import type { StoredNote } from "../model/store";
import { recoveredNote } from "../ui/capture";
import { CAPTURE_DRAFT_PREFIX } from "./keys";
import { splitImages } from "./pictures";

export const captureDraft = z.object({
  webId: z.string(),
  /**
   * The storage the note was being written for. Absent from text kept before Notes recorded it,
   * which is never saved without asking.
   */
  podRoot: z.string().optional(),
  title: z.string(),
  body: z.string(),
  items: z
    .array(
      z.object({
        text: z.string(),
        checked: z.boolean(),
        indent: z.number().int().positive().optional(),
      }),
    )
    .optional(),
  /** `picture` names one that only this device has (`pictures.ts`); its `src` is empty. */
  images: z
    .array(
      z.object({
        src: z.string(),
        alt: z.string(),
        picture: z.string().optional(),
        voice: z.literal(true).optional(),
      }),
    )
    .optional(),
  labels: z.array(z.string()),
  pinned: z.boolean(),
  colour: NoteColour,
  error: z.string().optional(),
  tabId: z.string().optional(),
  updatedAt: z.number().finite().optional(),
  submitting: z.boolean().optional(),
  /** Its create may have reached the pod before the page closed: never save it without asking. */
  maybeSaved: z.boolean().optional(),
  /** The identity its create gives the note, once it was sent with these very words. */
  noteId: z.string().optional(),
});
export type CaptureDraft = z.infer<typeof captureDraft>;
export interface KeptCaptureDraft {
  key: string;
  text: string;
  saved: CaptureDraft;
}

/** The drafts, by key, that this page is saving as notes right now. */
export const submittingDrafts = new Set<string>();
/** Told to this page, which gets no `storage` event of its own, with the draft's key. */
export const DRAFT_SETTLED = "notes-capture-settled";
/** A draft was saved, could not be saved, or has another key now. */
export const draftSettled = (key: string) =>
  window.dispatchEvent(new CustomEvent(DRAFT_SETTLED, { detail: key }));

/** This account's drafts, whatever storage they are for. Damaged and foreign ones are left alone. */
export function listCaptureDrafts(
  storage: Pick<Storage, "key" | "length" | "getItem">,
  webId: string,
): KeptCaptureDraft[] {
  const drafts: KeptCaptureDraft[] = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (!key?.startsWith(`${CAPTURE_DRAFT_PREFIX}:`)) continue;
    try {
      const text = storage.getItem(key) as string;
      const saved = captureDraft.parse(JSON.parse(text));
      if (saved.webId === webId && key === `${CAPTURE_DRAFT_PREFIX}:${saved.tabId}`)
        drafts.push({ key, text, saved });
    } catch {
      /* A damaged draft cannot hide valid ones. */
    }
  }
  return drafts;
}

/** Written for a storage other than this one. Text of no known storage is not. */
export const forOtherStorage = ({ saved }: KeptCaptureDraft, podRoot: string): boolean =>
  saved.podRoot !== undefined && saved.podRoot !== podRoot;

/** What a person wrote in the box, without how it is kept. */
const wordsOf = ({ title, body, items, images, labels }: DraftWords) =>
  JSON.stringify([title, body, items ?? null, images ?? [], labels]);
type DraftWords = Pick<CaptureDraft, "title" | "body" | "labels"> & {
  items?: readonly unknown[] | undefined;
  images?: readonly unknown[] | undefined;
};
export const sameWords = (a: DraftWords, b: DraftWords): boolean => wordsOf(a) === wordsOf(b);

/**
 * Only the note with the draft's identity can settle it. Older drafts without an identity
 * can match by their exact words, labels and pictures outside Trash, provided every file
 * has already reached storage.
 */
export function noteOfDraft(
  draft: CaptureDraft,
  notes: readonly StoredNote[],
): StoredNote | undefined {
  if (draft.noteId !== undefined) {
    const matches = notes.filter(({ instanceId }) => instanceId === draft.noteId);
    return matches.length === 1 ? matches[0] : undefined;
  }
  const { sent, kept } = splitImages(draft.images ?? []);
  const written = recoveredNote(draft.title, draft.body, draft.items, sent);
  if (kept.length || !written) return undefined;
  const labels = JSON.stringify([...new Set(draft.labels)].sort());
  return notes.find(
    (note) =>
      note.location !== "trashed" &&
      note.title === written.title &&
      note.body === written.body &&
      JSON.stringify([...note.labels].sort()) === labels,
  );
}
