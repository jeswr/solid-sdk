// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Button, IconButton, Input, toast, useBackLayer } from "@jeswr/suite-ui";
import { Camera, ImagePlus, Images, ListTodo, Mic, Pin, PinOff, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { validateImage } from "@/apps/docs/lib/editor/logic";
import { useDiscardQuestion } from "@/components/discard-question";
import { useConnectionState } from "@/shell/sync/connection-state";
import type { ChecklistItem } from "../lib/capture";
import { noteImageSource } from "../lib/images";
import { accessDenied, isCopyReview, NoteCaptureUncertainError } from "../lib/model/errors";
import type { NoteColour } from "../lib/model/prefs";
import {
  type CaptureDraft,
  captureDraft,
  DRAFT_SETTLED,
  draftSettled,
  forOtherStorage,
  type KeptCaptureDraft,
  listCaptureDrafts,
  noteOfDraft,
  sameWords,
  submittingDrafts as submitting,
} from "../lib/offline/capture-drafts";
import { CAPTURE_DRAFT_PREFIX } from "../lib/offline/keys";
import { splitImages } from "../lib/offline/pictures";
import { isNetworkFailure } from "../lib/offline/snapshot";
import { readLabel, recordingLabel } from "../lib/recordings";
import { type CaptureImage, captureToNote, recoveredNote } from "../lib/ui/capture";
import { continueList, itemsToText, textToItems } from "../lib/ui/capture-text";
import { downloadBlob } from "../lib/ui/download";
import { getPendingDrafts, heartbeatLive, openCaptures } from "../state/draft-registry";
import { OPEN_CAPTURE } from "../state/focus-capture";
import { useNotesContext } from "../state/notes-context";
import { CaptureList } from "./capture-list";
import { ColourPicker, LabelChips, LabelPicker } from "./controls";
import { CapturedDrawing, DrawButton, DrawingDialog, type OpenDrawing } from "./drawing";
import { RecordingPlayer } from "./recording-player";
import { useNoteImages } from "./use-note-images";
import { type RecordingControl, useCanRecord, VoiceRecorderPanel } from "./voice-recorder";

const capturePrefix = CAPTURE_DRAFT_PREFIX;
const MAYBE_SAVED =
  "This note may already have been saved before the page closed. Check your notes before adding it again.";
const UNKNOWN_STORAGE =
  "This text was kept without the storage it was for. Save it to the storage you have open, or discard it.";
const CHECKING = "Checking whether this note was already saved…";
const createProblem = (error: unknown) =>
  error instanceof NoteCaptureUncertainError
    ? error.message
    : accessDenied(error)
      ? "You don't have access. Your note has been kept."
      : "Couldn't create your note. Your text has been kept.";
const captureRetry = "notes-capture-retry";
interface CaptureUploads {
  pending: Set<Promise<void>>;
  receive?: (image: CaptureImage, old?: CaptureImage) => void;
  discarded?: boolean;
}
// A recovered draft can leave the screen without being submitted. Keep its uploads
// available to the next box in this tab, but only if it opens the exact saved draft.
const waitingForFiles = new Map<
  string,
  { version: { current: string | null }; uploads: CaptureUploads }
>();
/** Whether the kept draft is still the text a failed save stored; unreadable storage counts as unchanged. */
function keptUnchanged(key: string, kept: string | null) {
  try {
    return localStorage.getItem(key) === kept;
  } catch {
    return true;
  }
}

export function CaptureBar({ label }: { label?: string }) {
  const context = useNotesContext();
  const { create, session, store, pictures: onDevice, updatePrefs } = context;
  const connection = useConnectionState();
  const createNote = useRef(create);
  createNote.current = create;
  const { tabId, unsavedCaptures } = getPendingDrafts(session.webId);
  const pod = session.storageUrl;
  const [onlyHere, setOnlyHere] = useState(false);
  const captureKey = `${capturePrefix}:${tabId}`;
  const [expanded, setExpanded] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [items, setItems] = useState<ChecklistItem[] | undefined>();
  const [images, setImages] = useState<readonly CaptureImage[]>([]);
  const removalNotice = useId();
  // Uploads finish outside a redraw, even after this box has gone; they add to the latest list.
  const latestImages = useRef(images);
  const keepImages = useCallback((next: readonly CaptureImage[]) => {
    latestImages.current = next;
    setImages(next);
  }, []);
  const uploads = useRef<CaptureUploads>({ pending: new Set() });
  const [uploading, setUploading] = useState(0);
  const canRecord = useCanRecord();
  const [recording, setRecording] = useState(false);
  const recorder = useRef<RecordingControl | null>(null);
  const nameRecording = useRef(false);
  const [dropping, setDropping] = useState(false);
  /** The drawing being made, or the one of these images being changed. */
  const [drawing, setDrawing] = useState<OpenDrawing<CaptureImage>>();
  const picker = useNoteImages();
  const cameraInput = useRef<HTMLInputElement>(null);
  /** Shows a picture that is on this device only, by the id it has there. */
  const readKept = useCallback(
    async (input: RequestInfo | URL) =>
      new Response((await onDevice.read(String(input))) ?? null, { status: 200 }),
    [onDevice],
  );
  // A restored draft is input too. Only the account's own media may be read with its session.
  const readMedia = useCallback<typeof fetch>(
    (input, init) => {
      const src = noteImageSource(String(input), session.storageUrl);
      return src ? session.fetch(src, init) : Promise.resolve(new Response(null, { status: 403 }));
    },
    [session.fetch, session.storageUrl],
  );
  const textInput = useRef<HTMLTextAreaElement>(null);
  /** The same content as text and as items, so that switching and switching back loses nothing. */
  const switched = useRef<{ text: string; items: ChecklistItem[] } | undefined>(undefined);
  const [labels, setLabels] = useState<string[]>(label ? [label] : []);
  const [pinned, setPinned] = useState(false);
  const [colour, setColour] = useState<NoteColour>("default");
  const [busy, setBusy] = useState(() => submitting.has(captureKey));
  const [error, setError] = useState<string>();
  const [maybeSaved, setMaybeSaved] = useState(false);
  /** The draft whose create was cut off, as it came back: it may be in the pod already. */
  const cutOff = useRef<CaptureDraft | undefined>(undefined);
  /** The identity of the note being created from this box. */
  const creating = useRef<string | undefined>(undefined);
  const recovery = useRef<string | null>(null);
  const captureSnapshot = useRef<string | null>(null);
  const persistTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mounted = useRef(false);
  const captureText = expanded
    ? JSON.stringify({
        webId: session.webId,
        podRoot: session.storageUrl,
        title,
        body,
        items,
        ...(images.length ? { images } : {}),
        labels,
        pinned,
        colour,
        error,
        tabId,
        submitting: busy,
        maybeSaved,
      })
    : null;
  captureSnapshot.current = captureText;
  useLayoutEffect(() => {
    const read = () => (captureSnapshot.current ?? "") + JSON.stringify(latestImages.current);
    openCaptures.add(read);
    return () => {
      openCaptures.delete(read);
    };
  }, []);
  const keepDraft = useCallback(
    (saved: CaptureDraft) => {
      try {
        const previous = localStorage.getItem(captureKey);
        if (!mounted.current && previous !== recovery.current) return false;
        // A switch of storage may have left another draft in this tab's slot.
        // If it couldn't be set aside, keep the new words separately in memory.
        if (previous === null || previous === recovery.current) {
          const record = JSON.stringify(saved);
          localStorage.setItem(captureKey, record);
          recovery.current = record;
          unsavedCaptures.delete(pod);
          setOnlyHere(false);
          return true;
        }
      } catch {
        // Browser storage may be full or blocked.
      }
      if (
        session.active?.() !== false &&
        (saved.title.trim() ||
          saved.body.trim() ||
          saved.items?.some((item) => item.text.trim()) ||
          saved.images?.length)
      ) {
        unsavedCaptures.set(pod, { saved, version: recovery });
        setOnlyHere(true);
      }
      return false;
    },
    [captureKey, pod, session, unsavedCaptures],
  );
  const persistCapture = useCallback(() => {
    clearTimeout(persistTimer.current);
    const text = captureSnapshot.current;
    if (text === null) return false;
    // An upload may finish during Close, before React has painted its result.
    const written = {
      ...JSON.parse(text),
      images: latestImages.current.length ? latestImages.current : undefined,
    };
    const last = cutOff.current;
    return keepDraft({
      ...written,
      updatedAt: Date.now(),
      submitting: submitting.has(captureKey),
      // Other words than those sent are not in the note that has this identity.
      noteId: creating.current ?? (last && sameWords(last, written) ? last.noteId : undefined),
    });
  }, [captureKey, keepDraft]);
  const receiveFile = useCallback(
    (image: CaptureImage, old?: CaptureImage) => {
      const current = latestImages.current;
      const replace =
        old &&
        (current.includes(old)
          ? old
          : current.find((item) =>
              old.picture ? item.picture === old.picture : item.src === old.src,
            ));
      keepImages(
        replace ? current.map((item) => (item === replace ? image : item)) : [...current, image],
      );
      // Copy first. An older persisted drawing may still be the only durable version.
      if (persistCapture() && old?.picture) void onDevice.tidy([old.picture]);
    },
    [keepImages, onDevice, persistCapture],
  );
  const submitted = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const opening = useRef<HTMLInputElement>(null);
  /** Closed with the keyboard, which goes back to the closed box once the pod has the note. */
  const byKey = useRef(false);
  const latestClose = useRef(() => {});
  const reset = () => {
    unsavedCaptures.delete(pod);
    setOnlyHere(false);
    nameRecording.current = false;
    uploads.current.discarded = true;
    uploads.current = { pending: new Set() };
    setUploading(0);
    cutOff.current = undefined;
    setExpanded(false);
    setTitle("");
    setBody("");
    setItems(undefined);
    keepImages([]);
    setRecording(false);
    setLabels(label ? [label] : []);
    setPinned(false);
    setColour("default");
    setError(undefined);
    setMaybeSaved(false);
  };
  const finish = async (confirmed = false) => {
    if (submitted.current || submitting.has(captureKey)) return;
    if (maybeSaved && !confirmed) {
      // Closing must not create a capture that may already exist: keep it
      // stored and the bar open (a collapsed bar never holds text) until the
      // user picks Save anyway or Discard.
      persistCapture();
      if (!mounted.current) {
        const group = uploads.current;
        const recordingDone = recording && recorder.current?.settle();
        if (recordingDone) group.pending.add(recordingDone);
        if (group.pending.size) {
          const leaving = { version: recovery, uploads: group };
          waitingForFiles.set(captureKey, leaving);
          void Promise.allSettled(group.pending).then(() => {
            if (recordingDone) group.pending.delete(recordingDone);
            if (waitingForFiles.get(captureKey) === leaving) waitingForFiles.delete(captureKey);
          });
        }
      }
      return;
    }
    // What was recorded until now belongs to this note, whether or not it was listened to.
    const recorded = recording && recorder.current?.settle();
    const { pending } = uploads.current;
    if (recorded) pending.add(recorded);
    const waited = pending.size > 0;
    if (waited) {
      // An image on its way belongs to this note: wait for it, holding the text here meanwhile.
      submitted.current = true;
      submitting.add(captureKey);
      persistCapture();
      if (mounted.current) setBusy(true);
      const results = await Promise.allSettled(pending);
      if (recorded) pending.delete(recorded);
      submitting.delete(captureKey);
      submitted.current = false;
      if (mounted.current) setBusy(false);
      if (session.active?.() === false) {
        // Leave the words and any file we could keep for the account that made them.
        persistCapture();
        draftSettled(captureKey);
        return;
      }
      if (recorded && results.some((result) => result.status === "rejected")) {
        // The microphone or the save failed. Leave the problem and text here for another try.
        persistCapture();
        if (mounted.current) return;
      }
    }
    const pictures = latestImages.current;
    const { sent, kept } = splitImages(pictures);
    const onlyKept = kept.length ? { title: "", body: "" } : undefined;
    let input: ReturnType<typeof captureToNote>;
    let settled = false;
    try {
      input = captureToNote(title, body, items, sent) ?? onlyKept;
    } catch {
      if (mounted.current) {
        toast.error("Couldn't capture this text. Check the checklist markers and try again.");
        return;
      }
      // Navigation has removed the form, so nobody can be asked to correct the text.
      input = recoveredNote(title, body, items, sent) ?? onlyKept;
    }
    if (input) {
      const saved = { ...input, labels };
      const last = cutOff.current;
      const previous =
        last && sameWords(last, { title, body, items, images: pictures, labels })
          ? last.noteId
          : undefined;
      creating.current = previous || crypto.randomUUID();
      submitted.current = true;
      submitting.add(captureKey);
      persistCapture();
      if (mounted.current) setBusy(true);
      try {
        if (previous) await create(saved, pinned, colour, kept, previous);
        else await create(saved, pinned, colour, kept, creating.current, "first");
      } catch (error) {
        // A gateway can report a failure after storage accepted the note.
        // Retrying the same words must still name the original note.
        const message = createProblem(error);
        const attempt: CaptureDraft = {
          webId: session.webId,
          podRoot: session.storageUrl,
          title,
          body,
          items,
          ...(pictures.length ? { images: [...pictures] } : {}),
          labels,
          pinned,
          colour,
          error: message,
          ...(error instanceof NoteCaptureUncertainError && { maybeSaved: true }),
          tabId,
          updatedAt: Date.now(),
          submitting: false,
          noteId: creating.current,
        };
        cutOff.current = attempt;
        creating.current = undefined;
        const durable = keepDraft(attempt);
        submitted.current = false;
        submitting.delete(captureKey);
        if (session.active?.() === false) {
          draftSettled(captureKey);
          return;
        }
        if (mounted.current) {
          setBusy(false);
          setError(message);
        }
        if (error instanceof NoteCaptureUncertainError) {
          if (mounted.current) setMaybeSaved(true);
          toast.error(message);
          draftSettled(captureKey);
          return;
        }
        toast.error(message, {
          action: {
            label: "Retry",
            onClick: () => {
              if (session.active?.() === false) return;
              const detail = {
                key: captureKey,
                webId: session.webId,
                podRoot: session.storageUrl,
                handled: false,
              };
              window.dispatchEvent(new CustomEvent(captureRetry, { detail }));
              // No capture bar is mounted for this key: retry from this closure, but
              // only while the kept text is still the one this failure stored
              // (a later bar may already have saved or replaced it).
              if (
                !detail.handled &&
                (durable
                  ? keptUnchanged(captureKey, recovery.current)
                  : unsavedCaptures.get(pod)?.saved === attempt)
              )
                void finish(confirmed);
            },
          },
        });
        draftSettled(captureKey);
        return;
      }
      creating.current = undefined;
      captureSnapshot.current = null;
      unsavedCaptures.delete(pod);
      clearTimeout(persistTimer.current);
      try {
        if (recovery.current !== null && localStorage.getItem(captureKey) === recovery.current)
          localStorage.removeItem(captureKey);
      } catch {
        // A successful pod write does not depend on browser storage cleanup.
      }
      submitting.delete(captureKey);
      settled = true;
    } else if (expanded) {
      // An emptied capture: nothing to create, nothing to keep.
      unsavedCaptures.delete(pod);
      clearTimeout(persistTimer.current);
      captureSnapshot.current = null;
      try {
        if (localStorage.getItem(captureKey) === recovery.current)
          localStorage.removeItem(captureKey);
      } catch {
        // Nothing stored to remove.
      }
      // A box opened during the wait for an image is still disabled until it hears from this one.
      settled = waited;
    }
    // Announce settlement only after this form has reset, so a capture that
    // restore() recovers into the bar is not wiped by the reset below.
    const announce = () => {
      if (settled) draftSettled(captureKey);
    };
    if (!mounted.current) {
      announce();
      return;
    }
    reset();
    setBusy(false);
    submitted.current = false;
    announce();
  };
  latestClose.current = finish;
  // Back keeps the note, as a press outside the box does.
  useBackLayer(expanded, () => void latestClose.current());
  useEffect(() => {
    const removeExact = (key: string, text: string) => {
      if (localStorage.getItem(key) === text) localStorage.removeItem(key);
    };
    const restore = () => {
      if (session.active?.() === false) return;
      const inFlight = submitting.has(captureKey);
      setBusy(inFlight);
      // A failed save also announces settlement. An older device copy must
      // never replace words in a box that is already open.
      if (inFlight || captureSnapshot.current !== null) return;
      const open = (saved: CaptureDraft, version: string | null, flagged: boolean) => {
        const unknown = saved.podRoot !== session.storageUrl;
        cutOff.current = (flagged || saved.noteId) && !unknown ? saved : undefined;
        recovery.current = version;
        setTitle(saved.title);
        setBody(saved.body);
        setItems(saved.items);
        latestImages.current = saved.images ?? [];
        setImages(latestImages.current);
        setLabels(saved.labels);
        setPinned(saved.pinned);
        setColour(saved.colour);
        // The page closed while this capture's create was in flight; it may exist already.
        setMaybeSaved(flagged || unknown);
        setError(
          flagged && !isCopyReview(saved.error)
            ? MAYBE_SAVED
            : unknown
              ? UNKNOWN_STORAGE
              : saved.error,
        );
        setExpanded(true);
      };
      const takeUploads = (key: string, version: string | typeof recovery) => {
        const waiting = waitingForFiles.get(key);
        // When the device is full, the last written text can be stale or
        // absent. Only the box that kept this exact draft owns the upload.
        if (
          waiting &&
          (typeof version === "string"
            ? waiting.version.current === version
            : waiting.version === version)
        ) {
          uploads.current = waiting.uploads;
          uploads.current.receive = receiveFile;
          waitingForFiles.delete(key);
        }
      };
      const memory = unsavedCaptures.get(pod);
      if (memory) {
        setOnlyHere(true);
        takeUploads(captureKey, memory.version);
        open(
          memory.saved,
          memory.version.current,
          !!memory.saved.maybeSaved || !!memory.saved.submitting,
        );
        return;
      }
      try {
        // Migrate once to a durable orphan slot without overwriting this tab's draft.
        const legacy = localStorage.getItem(capturePrefix);
        let legacyDraft = captureDraft.safeParse(undefined);
        try {
          legacyDraft = captureDraft.safeParse(JSON.parse(legacy ?? "null"));
        } catch {
          // Invalid legacy text must not hide per-tab drafts.
        }
        if (legacyDraft.success && legacyDraft.data.webId === session.webId) {
          const id = crypto.randomUUID();
          localStorage.setItem(
            `${capturePrefix}:${id}`,
            JSON.stringify({
              ...legacyDraft.data,
              tabId: id,
              updatedAt: 0,
            }),
          );
          removeExact(capturePrefix, legacy as string);
        }
        // Free this tab's slot only after its older text has a durable home.
        const setAside = (draft: KeptCaptureDraft) => {
          const id = crypto.randomUUID();
          const key = `${capturePrefix}:${id}`;
          const text = JSON.stringify({ ...draft.saved, tabId: id });
          localStorage.setItem(key, text);
          removeExact(draft.key, draft.text);
          draft.key = key;
          draft.text = text;
        };
        const drafts = listCaptureDrafts(localStorage, session.webId).filter((draft) => {
          const { key, saved } = draft;
          if (submitting.has(key)) return false;
          if (key !== captureKey && heartbeatLive(localStorage, saved.tabId as string, Date.now()))
            return false;
          if (!forOtherStorage(draft, session.storageUrl)) return true;
          // It waits for its own storage (`waiting-elsewhere.ts`), out of this box's way.
          if (key === captureKey) {
            setAside(draft);
            draftSettled(draft.key);
          }
          return false;
        });
        const unknown = ({ podRoot }: KeptCaptureDraft["saved"]) => podRoot !== session.storageUrl;
        drafts.sort((a, b) => (b.saved.updatedAt ?? 0) - (a.saved.updatedAt ?? 0));
        const newest = drafts.shift();
        if (newest) {
          const { saved } = newest;
          const own = drafts.find((draft) => draft.key === captureKey);
          if (own) setAside(own);
          // Copy before removing an orphan so the restored form remains durable.
          const flagged = Boolean(
            saved.submitting || saved.maybeSaved || (saved.noteId && !saved.error),
          );
          const text = JSON.stringify({ ...saved, tabId, submitting: false, maybeSaved: flagged });
          try {
            localStorage.setItem(captureKey, text);
          } catch {
            // Reading this tab's own draft needs no extra space. An orphan
            // still needs a durable copy before it can change hands.
            if (newest.key === captureKey) {
              takeUploads(newest.key, newest.text);
              open(saved, newest.text, flagged);
            } else toast.error("Free some space on this device to reopen a draft.");
            return;
          }
          takeUploads(newest.key, newest.text);
          if (newest.key !== captureKey) removeExact(newest.key, newest.text);
          open(saved, text, flagged);
        }
        for (const orphan of drafts) {
          // Never auto-create a capture that may already have been saved; it
          // waits to be offered in the bar with a warning.
          if (orphan.saved.submitting || orphan.saved.maybeSaved || unknown(orphan.saved)) continue;
          const { title, body, items, images, labels, pinned, colour } = orphan.saved;
          const { sent, kept } = splitImages(images ?? []);
          const input =
            recoveredNote(title, body, items, sent) ??
            (kept.length ? { title: "", body: "" } : undefined);
          if (!input) {
            removeExact(orphan.key, orphan.text);
            continue;
          }
          // Cut off as well, it is sent under the same name the next time, and never twice.
          const noteId = orphan.saved.noteId ?? crypto.randomUUID();
          try {
            const text = JSON.stringify({ ...orphan.saved, noteId });
            localStorage.setItem(orphan.key, text);
            orphan.text = text;
          } catch {
            // Without a durable id a lost reply could turn into a second note.
            // Leave the words to be offered when the current box is closed.
            if (!orphan.saved.noteId) continue;
          }
          submitting.add(orphan.key);
          void createNote
            .current({ ...input, labels }, pinned, colour, kept, noteId)
            .then(() => removeExact(orphan.key, orphan.text))
            .catch((error) => {
              if (localStorage.getItem(orphan.key) === orphan.text)
                localStorage.setItem(
                  orphan.key,
                  JSON.stringify({
                    ...orphan.saved,
                    noteId,
                    error: createProblem(error),
                    ...(error instanceof NoteCaptureUncertainError && { maybeSaved: true }),
                  }),
                );
            })
            .catch(() => {})
            .finally(() => {
              submitting.delete(orphan.key);
              draftSettled(orphan.key);
            });
        }
      } catch {
        // Empty, invalid or unavailable storage leaves a fresh capture form.
      }
    };
    restore();
    const settled = (event: Event) => {
      if ((event as CustomEvent<string>).detail === captureKey) restore();
    };
    const retry = (event: Event) => {
      const detail = (
        event as CustomEvent<{ key: string; webId: string; podRoot: string; handled: boolean }>
      ).detail;
      if (
        detail.key !== captureKey ||
        detail.webId !== session.webId ||
        detail.podRoot !== session.storageUrl
      )
        return;
      detail.handled = true;
      void latestClose.current();
    };
    window.addEventListener(DRAFT_SETTLED, settled);
    window.addEventListener(captureRetry, retry);
    return () => {
      window.removeEventListener(DRAFT_SETTLED, settled);
      window.removeEventListener(captureRetry, retry);
    };
  }, [session, captureKey, tabId, receiveFile, pod, unsavedCaptures]);
  useEffect(() => {
    if (captureText === null) return;
    persistTimer.current = setTimeout(persistCapture, 200);
    return () => clearTimeout(persistTimer.current);
  }, [captureText, persistCapture]);
  const latestPersist = useRef(persistCapture);
  latestPersist.current = persistCapture;
  useEffect(() => {
    const flush = () => latestPersist.current();
    const leaving = (event: BeforeUnloadEvent) => {
      // There may still be a keystroke waiting for the draft timer.
      flush();
      if (unsavedCaptures.has(pod)) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    const hidden = () => {
      if (document.visibilityState === "hidden") flush();
    };
    addEventListener("pagehide", flush);
    addEventListener("beforeunload", leaving);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      flush();
      removeEventListener("pagehide", flush);
      removeEventListener("beforeunload", leaving);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [pod, unsavedCaptures]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      void latestClose.current();
    };
  }, []);
  const { active, archived, trashed } = context;
  const reading = [active, archived, trashed].some((list) => list.loading && !list.data);
  // Use the latest words when a list arrives. Typing must never itself trigger a match.
  const checkDrafts = useEffectEvent((inPod: NonNullable<typeof active.data>) => {
    if (!inPod.length || session.active?.() === false) return;
    const settle = (draft: CaptureDraft, pin = draft.pinned, tint = draft.colour) => {
      // A partial refresh can show just one of the two copies needing review.
      if (isCopyReview(draft.error)) return false;
      const note = noteOfDraft(draft, inPod);
      // Fill in missing preferences. Only explicit edits during the check
      // replace choices already made on another device.
      if (
        note &&
        draft.noteId &&
        (pin || tint !== "default" || pin !== draft.pinned || tint !== draft.colour)
      )
        updatePrefs((prefs) => ({
          ...prefs,
          pinned:
            pin && !prefs.pinned.includes(note.url)
              ? [...prefs.pinned, note.url]
              : !pin && draft.pinned
                ? prefs.pinned.filter((url) => url !== note.url)
                : prefs.pinned,
          colours:
            tint === draft.colour
              ? { [note.url]: tint, ...prefs.colours }
              : { ...prefs.colours, [note.url]: tint },
        }));
      return !!note;
    };
    try {
      for (const { key, text, saved } of listCaptureDrafts(localStorage, session.webId))
        if (
          key !== captureKey &&
          (saved.submitting || saved.maybeSaved) &&
          saved.podRoot === session.storageUrl &&
          !submitting.has(key) &&
          !heartbeatLive(localStorage, saved.tabId as string, Date.now()) &&
          settle(saved) &&
          localStorage.getItem(key) === text
        )
          localStorage.removeItem(key);
      const last = cutOff.current;
      if (
        !maybeSaved ||
        !last ||
        uploads.current.pending.size ||
        recording ||
        drawing ||
        !sameWords(last, { title, body, items, images: latestImages.current, labels }) ||
        localStorage.getItem(captureKey) !== recovery.current ||
        !settle(last, pinned, colour)
      )
        return;
      localStorage.removeItem(captureKey);
    } catch {
      return;
    }
    captureSnapshot.current = null;
    clearTimeout(persistTimer.current);
    // The keyboard goes back to the closed box, if it was in the open one.
    byKey.current = !!root.current?.contains(document.activeElement);
    reset();
    toast.success("Your last note was already saved");
    // Another one may wait behind it.
    draftSettled(captureKey);
  });
  // Device copies cannot tell us whether this save reached the pod.
  const current = active.fromDevice ? undefined : active.data;
  const archive = archived.fromDevice ? undefined : archived.data;
  const trash = trashed.fromDevice ? undefined : trashed.data;
  useEffect(() => {
    if (!busy && (maybeSaved || current || archive || trash))
      checkDrafts([...(current ?? []), ...(archive ?? []), ...(trash ?? [])]);
  }, [current, archive, trash, maybeSaved, busy]);
  useEffect(() => {
    if (!expanded || root.current?.querySelector(".notes-voice")) return;
    const field = root.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      '[aria-label="List item 1"], textarea',
    );
    field?.focus();
    field?.setSelectionRange(field.value.length, field.value.length);
  }, [expanded]);
  useLayoutEffect(() => {
    if (recording || !nameRecording.current) return;
    nameRecording.current = false;
    // An upload may take long enough for the person to have moved on to the text.
    if (busy || document.activeElement !== document.body) return;
    const fields = root.current?.querySelectorAll<HTMLInputElement>(
      ".notes-capture-recording input",
    );
    const name = fields?.[fields.length - 1];
    name?.focus();
    name?.select();
  }, [recording, busy]);
  useEffect(() => {
    if (expanded || busy || !byKey.current) return;
    byKey.current = false;
    const { activeElement } = document;
    if (!activeElement || activeElement === document.body) opening.current?.focus();
  }, [expanded, busy]);
  useEffect(() => {
    const box = root.current;
    const open = () => setExpanded(true);
    box?.addEventListener(OPEN_CAPTURE, open);
    return () => box?.removeEventListener(OPEN_CAPTURE, open);
  }, []);
  /** Opens the box with what was entered in the closed one. */
  const carryOn = (text: string) => {
    if (!text) return;
    setBody(text);
    setExpanded(true);
  };
  const contains = useCallback(
    (target: EventTarget | null) =>
      target instanceof Element &&
      (root.current?.contains(target) ||
        // A dialog can only have been opened from the box, as the one for choosing a picture is.
        target.closest(
          '[data-slot="dialog-content"], [data-slot="dialog-overlay"], [data-slot^="alert-dialog-"], [data-slot="popover-content"], [data-slot="tooltip-content"], [data-sonner-toaster]',
        )),
    [],
  );
  useEffect(() => {
    if (!expanded) return;
    // Closing moves the cards up, so it waits for the click: a press that closed the box at once
    // would pull the card away from under the pointer and open nothing. A press that began in
    // the box, such as selecting its text, does not close it.
    let pressedOutside = false;
    const press = (event: PointerEvent) => {
      pressedOutside = !contains(event.target);
    };
    const outside = (event: MouseEvent) => {
      if (pressedOutside && !contains(event.target)) {
        byKey.current = false;
        latestClose.current();
      }
      pressedOutside = false;
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !drawing && !event.isComposing) {
        event.preventDefault();
        byKey.current = true;
        latestClose.current();
        (
          opening.current ??
          root.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>("textarea, input")
        )?.focus();
      }
    };
    document.addEventListener("pointerdown", press);
    document.addEventListener("click", outside);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", press);
      document.removeEventListener("click", outside);
      document.removeEventListener("keydown", key);
    };
  }, [expanded, contains, drawing]);
  // The text field grows with what is typed instead of scrolling inside a small box.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the height follows the text
  useLayoutEffect(() => {
    const element = textInput.current;
    if (!element) return;
    element.style.height = "auto";
    if (element.scrollHeight) element.style.height = `${element.scrollHeight}px`;
  }, [body, expanded, items]);
  /** Only attach the file once it is safe in storage or on this device. */
  const addFile = (
    file: File,
    about: Pick<CaptureImage, "alt" | "voice">,
    old?: CaptureImage,
    uploadId: string = crypto.randomUUID(),
  ): Promise<boolean> => {
    // The next note gets its own set. A late upload from a discarded draft
    // must never add a file, start a local copy or close a new recorder.
    const group = uploads.current;
    if (group.discarded) return Promise.resolve(false);
    setExpanded(true);
    if (!about.voice) setUploading((count) => count + 1);
    const add = (entry: Pick<CaptureImage, "src" | "picture">) => {
      if (group.discarded) {
        if (entry.picture) void onDevice.tidy([entry.picture]);
        return false;
      }
      (group.receive ?? receiveFile)({ ...entry, ...about }, old);
      return true;
    };
    const keep = async () => {
      try {
        return add({ src: "", picture: await onDevice.keep(file, uploadId) });
      } catch (error) {
        if (group.discarded) return false;
        if (session.active?.() === false) throw error;
        if (about.voice) {
          // A recording cannot be chosen again. Keep a way to save it even after navigation.
          toast.error(
            "Couldn't keep the recording. Save it as a file before you leave this page.",
            {
              duration: Number.POSITIVE_INFINITY,
              action: {
                label: "Save file",
                onClick: () => downloadBlob(file.name, file, session),
              },
            },
          );
          throw error;
        }
        toast.error("This device can't keep the image. Add it when you're back online.");
        return false;
      }
    };
    // Without an answer from the pod the image stays on this device and goes with the note.
    const added =
      connection === "online"
        ? store.uploadImage(file, uploadId).then(
            (src) => add({ src }),
            (error) => {
              if (group.discarded) return false;
              if (isNetworkFailure(error)) return keep();
              if (about.voice) {
                if (error?.status === 403 && session.active?.() !== false)
                  toast.error("You don't have access. The recording hasn't been uploaded.");
                return keep();
              }
              if (drawing) throw error;
              if (session.active?.() === false) return false;
              toast.error(
                error?.status === 403
                  ? "You don't have access."
                  : "Couldn't add this image. Try again.",
              );
              return false;
            },
          )
        : keep();
    const finished = () => {
      group.pending.delete(upload);
      if (!about.voice && !group.discarded) setUploading((count) => count - 1);
    };
    const upload = added.then(finished, finished);
    group.pending.add(upload);
    return added;
  };
  const addImages = (files: Iterable<File>) => {
    for (const file of files) {
      const invalid = validateImage(file);
      if (invalid) {
        toast.error(invalid);
        continue;
      }
      void addFile(file, { alt: "" });
    }
  };
  const removeImage = (image: CaptureImage) => {
    keepImages(images.filter((other) => other !== image));
    if (persistCapture() && image.picture) void onDevice.tidy([image.picture]);
  };
  const record = () => {
    setExpanded(true);
    setRecording(true);
  };
  const imageFiles = (data: DataTransfer) =>
    [...data.files].filter((file) => file.type.startsWith("image/"));
  const focusField = () =>
    (
      textInput.current ??
      root.current?.querySelector<HTMLElement>('.notes-capture-list input:not([type="checkbox"])')
    )?.focus();
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: pasting and dropping images also have a button
    <div
      ref={root}
      data-drop={dropping || undefined}
      onPaste={(event) => {
        // Copied text can carry a picture of itself; the text is what was meant.
        if (busy || event.clipboardData.getData("text/plain")) return;
        const files = imageFiles(event.clipboardData);
        if (!files.length) return;
        event.preventDefault();
        addImages(files);
      }}
      onDragOver={(event) => {
        if (busy || !event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDropping(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false);
      }}
      onDrop={(event) => {
        setDropping(false);
        if (busy || !event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        const files = imageFiles(event.dataTransfer);
        if (files.length) addImages(files);
        else toast.error("Only images can be added to a note.");
      }}
      className="notes-capture"
      data-note-colour={colour}
      data-expanded={expanded || undefined}
    >
      {/* `capture` opens the phone's own camera, which asks for no permission. */}
      <input
        ref={cameraInput}
        type="file"
        hidden
        capture="environment"
        aria-label="Photo from the camera"
        accept="image/png,image/jpeg,image/webp"
        onChange={(event) => {
          addImages(event.target.files ?? []);
          event.target.value = "";
        }}
      />
      <input
        ref={picker.input}
        type="file"
        hidden
        multiple
        aria-label="Choose images"
        accept={picker.accept}
        onChange={(event) => {
          addImages(event.target.files ?? []);
          event.target.value = "";
        }}
      />
      {!expanded ? (
        <div className="notes-capture-collapsed">
          <Input
            dir="auto"
            disabled={busy}
            ref={opening}
            aria-label="Take a note"
            placeholder="Take a note…"
            onPaste={(event) => {
              // An input would silently join all the lines before onChange.
              const text = event.clipboardData.getData("text/plain");
              if (busy || !/[\r\n]/.test(text)) return;
              event.preventDefault();
              carryOn(text.replace(/\r\n?/g, "\n"));
            }}
            // Focus alone does not open it: closing the box leads back here, and so does coming
            // back from another window.
            onClick={() => setExpanded(true)}
            onKeyDown={(event) => {
              // Out of the box, so that the next letter is a shortcut and not the start of a note.
              if (event.key === "Escape" && !event.nativeEvent.isComposing)
                return event.currentTarget.blur();
              const altGr = event.getModifierState("AltGraph");
              if (!altGr && (event.ctrlKey || event.metaKey || event.altKey)) return;
              // What is typed goes on into the box, which takes the focus at once.
              if (event.key === "Enter" && !event.nativeEvent.isComposing) event.preventDefault();
              else if (event.key.length !== 1) return;
              setExpanded(true);
            }}
            // Pasted, dictated, or put together from several keys.
            onChange={(event) => {
              if (!(event.nativeEvent as InputEvent).isComposing) carryOn(event.target.value);
            }}
            onCompositionEnd={(event) => carryOn(event.currentTarget.value)}
          />
          <IconButton
            disabled={busy}
            label="New list"
            variant="ghost"
            onClick={() => {
              setItems([{ text: "", checked: false }]);
              setExpanded(true);
            }}
          >
            <ListTodo size={22} aria-hidden="true" />
          </IconButton>
          {picker.other && (
            <IconButton label="Add image" variant="ghost" disabled={busy} onClick={picker.choose}>
              <ImagePlus size={22} aria-hidden="true" />
            </IconButton>
          )}
          <DrawButton disabled={busy} size={22} onClick={() => setDrawing({})} />
          <IconButton
            disabled={busy}
            className="notes-camera"
            label="Take a photo"
            variant="ghost"
            onClick={() => cameraInput.current?.click()}
          >
            <Camera size={22} aria-hidden="true" />
          </IconButton>
          {canRecord && (
            <IconButton disabled={busy} label="Record" variant="ghost" onClick={record}>
              <Mic size={22} aria-hidden="true" />
            </IconButton>
          )}
        </div>
      ) : (
        <>
          {error === MAYBE_SAVED && reading ? (
            <p role="status">{CHECKING}</p>
          ) : (
            error && <p role="alert">{error}</p>
          )}
          {onlyHere && (
            <p role="status">
              This device can't keep your draft. Keep this tab open until it saves.
            </p>
          )}
          <Input
            dir="auto"
            disabled={busy}
            className="notes-title-input"
            aria-label="Note title"
            placeholder="Title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              focusField();
            }}
          />
          {items ? (
            <CaptureList items={items} onChange={setItems} disabled={busy} />
          ) : (
            <textarea
              dir="auto"
              ref={textInput}
              rows={2}
              disabled={busy}
              className="notes-capture-body"
              aria-label="Note text"
              placeholder="Take a note…"
              value={body}
              onChange={(event) => setBody(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing)
                  return;
                const field = event.currentTarget;
                const edit = continueList(field.value, field.selectionStart, field.selectionEnd);
                if (!edit) return;
                event.preventDefault();
                field.setSelectionRange(edit.from, edit.to);
                // Typing it for the person keeps the browser's own undo working.
                const typed =
                  typeof document.execCommand === "function" &&
                  document.execCommand(edit.insert ? "insertText" : "delete", false, edit.insert);
                if (typed) return;
                field.setRangeText(edit.insert, edit.from, edit.to, "end");
                setBody(field.value);
              }}
            />
          )}
          {recording && (
            <VoiceRecorderPanel
              key={`${session.webId} ${session.storageUrl}`}
              onKeep={async ({ file, label, id }) => {
                if (await addFile(file, { alt: label, voice: true }, undefined, id)) {
                  nameRecording.current = !submitted.current;
                  setRecording(false);
                }
              }}
              onClose={() => setRecording(false)}
              control={recorder}
              keepOnLeave
              disabled={busy}
            />
          )}
          {(images.length > 0 || uploading > 0) && (
            <ul className="notes-capture-images">
              {images.map((image, index) =>
                image.voice ? (
                  <CapturedRecording
                    key={image.picture ?? image.src}
                    image={image}
                    fetchImpl={image.picture ? readKept : readMedia}
                    disabled={busy}
                    onRename={(alt) =>
                      keepImages(images.map((item, at) => (at === index ? { ...item, alt } : item)))
                    }
                    onRemove={() => removeImage(image)}
                  />
                ) : (
                  <li key={image.picture ?? image.src}>
                    <CapturedDrawing
                      image={image}
                      number={index + 1}
                      disabled={busy}
                      fetchImpl={image.picture ? readKept : readMedia}
                      onOpen={setDrawing}
                    />
                    <Input
                      dir="auto"
                      disabled={busy}
                      aria-label={`Description of image ${index + 1}`}
                      placeholder="Describe this image"
                      value={image.alt}
                      onChange={(event) =>
                        keepImages(
                          images.map((item, at) =>
                            at === index ? { ...item, alt: event.target.value } : item,
                          ),
                        )
                      }
                    />
                    <IconButton
                      label={`Remove image ${index + 1}`}
                      aria-describedby={removalNotice}
                      variant="ghost"
                      disabled={busy}
                      onClick={() => removeImage(image)}
                    >
                      <X size={16} aria-hidden="true" />
                    </IconButton>
                  </li>
                ),
              )}
              {uploading > 0 && (
                <li role="status">
                  {uploading === 1 ? "Adding image…" : `Adding ${uploading} images…`}
                </li>
              )}
            </ul>
          )}
          {images.some((image) => !image.voice) && (
            <p id={removalNotice} className="notes-discard-warning">
              Removing a picture from this draft can't be undone.
            </p>
          )}
          <LabelChips links={false} labels={labels} />
          <div className="notes-capture-footer">
            <div className="notes-capture-tools">
              <IconButton
                disabled={busy}
                label="Checklist"
                variant="ghost"
                aria-pressed={!!items}
                onClick={() => {
                  const last = switched.current;
                  const next = items
                    ? last?.items === items
                      ? last
                      : { text: itemsToText(items), items }
                    : last?.text === body
                      ? last
                      : { text: body, items: textToItems(body) };
                  switched.current = next;
                  flushSync(() => {
                    setBody(items ? next.text : "");
                    setItems(items ? undefined : next.items);
                  });
                  focusField();
                }}
              >
                <ListTodo size={18} aria-hidden="true" />
              </IconButton>
              <IconButton disabled={busy} label="Add image" variant="ghost" onClick={picker.choose}>
                <ImagePlus size={18} aria-hidden="true" />
              </IconButton>
              <DrawButton disabled={busy} size={18} onClick={() => setDrawing({})} />
              <IconButton
                disabled={busy}
                className="notes-camera"
                label="Take a photo"
                variant="ghost"
                onClick={() => cameraInput.current?.click()}
              >
                <Camera size={18} aria-hidden="true" />
              </IconButton>
              {canRecord && (
                <IconButton
                  disabled={busy || recording}
                  label="Record"
                  variant="ghost"
                  onClick={record}
                >
                  <Mic size={18} aria-hidden="true" />
                </IconButton>
              )}
              {picker.other && (
                <IconButton
                  disabled={busy}
                  label="Photos or Drive"
                  variant="ghost"
                  onClick={picker.other}
                >
                  <Images size={18} aria-hidden="true" />
                </IconButton>
              )}
            </div>
            <div className="notes-capture-save" data-form-actions="">
              <IconButton
                disabled={busy}
                label={pinned ? "Unpin note" : "Pin note"}
                variant="ghost"
                aria-pressed={pinned}
                onClick={() => setPinned(!pinned)}
              >
                {pinned ? (
                  <PinOff size={18} aria-hidden="true" />
                ) : (
                  <Pin size={18} aria-hidden="true" />
                )}
              </IconButton>
              <ColourPicker value={colour} onChange={setColour} disabled={busy} />
              <LabelPicker value={labels} onChange={setLabels} disabled={busy} />
              {maybeSaved && (
                <>
                  <span className="notes-discard-warning">
                    Discarding this draft can't be undone.
                  </span>
                  <Button
                    variant="ghost"
                    disabled={busy}
                    onClick={() => {
                      if (recording) recorder.current?.cancel();
                      try {
                        if (localStorage.getItem(captureKey) === recovery.current)
                          localStorage.removeItem(captureKey);
                      } catch {
                        // Nothing stored to discard.
                      }
                      const { kept } = splitImages(latestImages.current);
                      if (kept.length) void onDevice.tidy(kept.map(({ id }) => id));
                      captureSnapshot.current = null;
                      clearTimeout(persistTimer.current);
                      reset();
                    }}
                  >
                    Discard
                  </Button>
                  <Button variant="ghost" disabled={busy} onClick={() => void finish(true)}>
                    Save anyway
                  </Button>
                </>
              )}
              <span className="notes-close-capture" role="status">
                {busy ? "Saving…" : ""}
              </span>
              {!busy && (
                <Button
                  variant="ghost"
                  onMouseDown={(event) => {
                    // Keep the keyboard from moving this button between the press and the click.
                    if (document.documentElement.hasAttribute("data-phone-keyboard"))
                      event.preventDefault();
                  }}
                  onClick={(event) => {
                    byKey.current = event.detail === 0;
                    void finish();
                  }}
                >
                  Close
                </Button>
              )}
            </div>
          </div>
        </>
      )}
      {drawing && (
        <DrawingDialog
          drawing={drawing.drawing}
          alt={drawing.of?.alt}
          onSave={async (file, alt) => {
            const { of } = drawing;
            if (file) {
              if (!(await addFile(file, { alt }, of))) throw new Error("Not added");
            } else keepImages(images.map((item) => (item === of ? { ...item, alt } : item)));
          }}
          onClose={() => setDrawing(undefined)}
        />
      )}
    </div>
  );
}

/** A recording in the box: listen to it, name it, or take it out. */
function CapturedRecording({
  image,
  fetchImpl,
  disabled,
  onRename,
  onRemove,
}: {
  image: CaptureImage;
  fetchImpl: typeof fetch;
  disabled: boolean;
  onRename: (alt: string) => void;
  onRemove: () => void;
}) {
  const { name, seconds } = readLabel(image.alt);
  const [typed, setTyped] = useState(name);
  const { close, question } = useDiscardQuestion(
    true,
    "Remove this recording? This can't be undone.",
    onRemove,
  );
  return (
    <li className="notes-capture-recording">
      {question}
      <RecordingPlayer src={image.picture ?? image.src} label={image.alt} fetchImpl={fetchImpl}>
        <IconButton label={`Remove ${name}`} variant="ghost" disabled={disabled} onClick={close}>
          <X size={16} aria-hidden="true" />
        </IconButton>
      </RecordingPlayer>
      <Input
        disabled={disabled}
        aria-label="Name of the recording"
        maxLength={120}
        value={typed}
        onChange={(event) => {
          setTyped(event.target.value);
          onRename(recordingLabel(event.target.value, seconds));
        }}
      />
    </li>
  );
}
