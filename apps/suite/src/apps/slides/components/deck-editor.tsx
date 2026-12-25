// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
"use client";
import { safeHttpIri } from "@jeswr/rdf-serialize";
import {
  type Deck,
  duplicateSlides,
  insertSlide,
  moveSlides,
  newSlide,
  renumber,
  type Slide,
  type SlideObject,
  type StoredDeck,
} from "@jeswr/solid-slides";
import {
  AppIcon,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
  Input,
  Label,
  Textarea,
  toast,
} from "@jeswr/suite-ui";
import type { Editor } from "@tiptap/react";
import {
  ArrowLeft,
  Ellipsis,
  MessageSquareText,
  MonitorPlay,
  Play,
  Plus,
  Share2,
  Star,
} from "lucide-react";
import {
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { useMedia } from "@/apps/sheets/hooks/use-media";
import { AppFrame } from "@/shell/app-frame";
import { mayLeave } from "@/shell/lib/leave-warning";
import { chooseFiles } from "@/shell/pickers/pick";
import { setDocumentTitle } from "../../../shell/lib/document-title";
import { turnedAway } from "../lib/access-error";
import {
  type AddedPicture,
  newShape,
  newTextBox,
  pastedText,
  pictureSize,
  UNKNOWN_SIZE,
  withCropped,
  withPictures,
  withReplaced,
} from "../lib/adding";
import { copyPictures, picturesToCopy } from "../lib/copy";
import { choosePicture, loadPicture, picturePlace } from "../lib/data/pictures";
import { isPlaced, LAYOUT_LABELS } from "../lib/design";
import { downloadMarkdown, downloadPptx } from "../lib/export";
import type { Crop } from "../lib/import/crop";
import { restyled } from "../lib/look";
import { type Point, SHAPES, type Shape } from "../lib/objects";
import { type Picked, pick, slidesCalled, together } from "../lib/picking";
import { PICTURE_LIMIT, PICTURE_TYPES, pictureFiles, pictureProblem } from "../lib/picture-files";
import { shareNewPictures } from "../lib/sharing";
import { tableBox, tableOnClipboard } from "../lib/sheet-table";
import { blankDeck, UNTITLED } from "../lib/templates";
import { changedSlide, DECK_FIELD, historyShortcut } from "../state/history";
import { placeOf } from "../state/presentation";
import { useSlides } from "../state/slides-context";
import { ChartDialog } from "./chart-dialog";
import { CropDialog } from "./crop-dialog";
import { DeckHistory } from "./deck-history";
import { DeckPrint } from "./deck-print";
import { deleteWithUndo } from "./delete-deck";
import { EditorToolbar } from "./editor-toolbar";
import { Filmstrip, type SlideActions, slideName } from "./filmstrip";
import { useKeptCaret } from "./kept-caret";
import { Presenter } from "./presenter";
import { SaveState } from "./save-state";
import { ShareDeck } from "./share-deck";
import { shortcutKeys } from "./shortcut-keys";
import type { LookChange } from "./slide-choices";
import { SlideSessionContext } from "./slide-picture";
import { type SlideField, SlideStage, type UpdateSlide, ViewedSlide } from "./slide-stage";
import { useCopyDeck } from "./use-copy-deck";
import { useDeckRefresh } from "./use-deck-refresh";
import { useDeckStars } from "./use-deck-stars";
import { layoutPicture, readClipboard, useObjects, writeClipboard } from "./use-objects";
import { hasCommentDraft, useSlideComments } from "./use-slide-comments";

const CommentsPanel = lazy(() => import("./comments-panel"));

/** Marks a field whose text is the deck itself; see `historyShortcut` for what that changes. */
const deckField = { [DECK_FIELD]: "" };

/** Where pictures go: on which slide, at which point, and instead of which other one. */
interface PicturePlace {
  slide?: string | undefined;
  at?: Point | undefined;
  replace?: string | undefined;
  alt?: string;
}
const TEXTS = ["body", "secondBody"] as const;
function MarkdownDialog({
  slide,
  latest,
  onSave,
  onClose,
}: {
  /** As it was when the dialog opened. Someone else may change or delete it meanwhile. */
  slide: Slide;
  latest: () => Slide | undefined;
  onSave: (patch: Partial<Slide>) => void;
  onClose: () => void;
}) {
  const id = useId();
  /** What the text written here would replace. */
  const [started, setStarted] = useState(slide);
  const [problem, setProblem] = useState<"changed" | "gone">();
  const [body, setBody] = useState(slide.body ?? "");
  const [second, setSecond] = useState(slide.secondBody ?? "");
  const columns = slide.layout === "two-column";
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit as Markdown</DialogTitle>
          <DialogDescription>
            The text of slide {slide.position + 1}, with its formatting written as Markdown.
          </DialogDescription>
        </DialogHeader>
        <div className="sld-field">
          <Label htmlFor={`${id}-body`}>{columns ? "First column" : "Slide text"}</Label>
          <Textarea
            id={`${id}-body`}
            className="sld-code"
            rows={columns ? 6 : 10}
            value={body}
            onChange={(event) => setBody(event.target.value)}
          />
        </div>
        {columns && (
          <div className="sld-field">
            <Label htmlFor={`${id}-second`}>Second column</Label>
            <Textarea
              id={`${id}-second`}
              className="sld-code"
              rows={6}
              value={second}
              onChange={(event) => setSecond(event.target.value)}
            />
          </div>
        )}
        {problem && (
          <p role="alert">
            {problem === "gone"
              ? "This slide has been deleted. Copy your text if you want to use it on another one."
              : "Someone else changed this slide's text while you were writing. You can replace it with yours, or cancel to keep theirs."}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={problem === "gone"}
            onClick={() => {
              const written = { body, ...(columns ? { secondBody: second } : {}) };
              const now = latest();
              if (TEXTS.every((key) => (written[key] ?? slide[key] ?? "") === (slide[key] ?? "")))
                onClose();
              else if (!now) setProblem("gone");
              else if (TEXTS.some((key) => (now[key] ?? "") !== (started[key] ?? ""))) {
                setStarted(now);
                setProblem("changed");
              } else {
                onSave(written);
                onClose();
              }
            }}
          >
            {problem === "changed" ? "Replace their text" : "Update slide"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
function PictureAddressDialog({
  onChoose,
  onClose,
}: {
  onChoose: (url: string) => void;
  onClose: () => void;
}) {
  const id = useId();
  const [value, setValue] = useState("");
  const [wrong, setWrong] = useState(false);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form
          className="sld-rename"
          onSubmit={(event) => {
            event.preventDefault();
            const url = safeHttpIri(value.trim());
            if (url) onChoose(url);
            else setWrong(true);
          }}
        >
          <DialogHeader>
            <DialogTitle>Use a picture's web address</DialogTitle>
            <DialogDescription>
              The picture stays where it is. If it's on another website, that site can tell when the
              slide is shown.
            </DialogDescription>
          </DialogHeader>
          <Label htmlFor={id}>Picture address</Label>
          <Input
            id={id}
            inputMode="url"
            placeholder="https://example.org/picture.jpg"
            value={value}
            aria-invalid={wrong || undefined}
            aria-describedby={wrong ? `${id}-wrong` : undefined}
            onChange={(event) => {
              setValue(event.target.value);
              setWrong(false);
            }}
          />
          {wrong && (
            <p id={`${id}-wrong`} role="alert">
              Enter a full address that starts with https:// or http://.
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">Add picture</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function DeckEditor({
  item,
  notice,
  onBack,
  onOpen,
}: {
  item: StoredDeck;
  /** Shown above the slide: whose presentation this is, and what this account may do. */
  notice?: ReactNode;
  onBack: () => void;
  onOpen: (url: string) => void;
}) {
  const slides = useSlides();
  const { store, session, repository, versions } = slides;
  const { url, deck } = item;
  const own = repository.isOwn(url);
  const { copying, copy } = useCopyDeck();
  const readOnly = item.canWrite === false;
  useDeckRefresh(store, session, url);
  const stars = useDeckStars(url);
  const compact = useMedia("(max-width: 767px)");
  const starred = stars.starred.has(url);
  const starLabel = starred ? "Unstar presentation" : "Star presentation";
  const unreadable = slides.unreadable.includes(url);
  const refused = slides.refused.includes(url);
  const noBackup = slides.deviceError && store.hasEdits(url);
  const sessionForPictures = useContext(SlideSessionContext);
  const [picks, setPicks] = useState<Picked>({
    current: deck.slides[0]?.id,
    ids: new Set(deck.slides.slice(0, 1).map(({ id }) => id)),
  });
  const focusSlide = useCallback(
    (id: string | undefined) =>
      requestAnimationFrame(() =>
        root.current?.querySelector<HTMLElement>(`[data-slide="${CSS.escape(id ?? "")}"]`)?.focus(),
      ),
    [],
  );
  const focusStage = useCallback(
    (object?: string) =>
      requestAnimationFrame(() => {
        const stage = root.current?.querySelector<HTMLElement>(".sld-editing");
        const target =
          object && stage?.querySelector<HTMLElement>(`[data-object="${CSS.escape(object)}"]`);
        (target || stage)?.focus({ preventScroll: true });
      }),
    [],
  );
  /** Where a range of slides starts: the last one chosen by itself. */
  const anchor = useRef<string>(undefined);
  /** On a touch screen, where there is no Shift key to hold. */
  const [picking, setPicking] = useState(false);
  const setSelected = useCallback((id: string | undefined) => {
    anchor.current = id;
    setPicking(false);
    setPicks({ current: id, ids: new Set(id ? [id] : []) });
  }, []);
  const [presenting, setPresenting] = useState<string>();
  const [dialog, setDialog] = useState<"share" | "picture-address" | "chart" | "history">();
  const [printing, setPrinting] = useState<"ask" | "notes" | "browser">();
  const [exporting, setExporting] = useState(false);
  const exportingNow = useRef(false);
  const [adding, setAdding] = useState(0);
  const [besideOn, setBesideOn] = useState<string>();
  const [smallText, setSmallText] = useState(false);
  const [linking, setLinking] = useState(false);
  const [editor, setEditor] = useState<Editor | null>(null);
  const editors = useRef<Partial<Record<SlideField, Editor>>>({});
  const fileInput = useRef<HTMLInputElement>(null);
  const name = useRef<HTMLInputElement>(null);
  const commentsButton = useRef<HTMLButtonElement>(null);
  const fileButton = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const notesId = useId();
  const altId = useId();
  const [consented, setConsented] = useState(0);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const comments = useSlideComments(
    store.resolveUrl(url),
    deck,
    store.isSaved(url),
    consented,
    commentsOpen,
  );
  /** The slide a comment is being written about. */
  const [commenting, setCommenting] = useState<string>();
  const [keepComments, setKeepComments] = useState(false);
  const commentPanel = () => root.current?.querySelector(".sld-comments") ?? null;
  const closeComments = () => {
    const hold = hasCommentDraft(commentPanel());
    setKeepComments(hold);
    setCommentsOpen(false);
    if (!hold) setCommenting(undefined);
    if (compact) fileButton.current?.focus();
    else commentsButton.current?.focus();
  };
  const [linkedComment, setLinkedComment] = useState<string>();
  const shownLinked = useCallback(() => setLinkedComment(undefined), []);
  useEffect(() => {
    // A link to a comment opens on it.
    const read = () => {
      const id = new URLSearchParams(window.location.hash.slice(1)).get("comment");
      if (!id) return;
      setLinkedComment(id);
      setCommentsOpen(true);
    };
    read();
    addEventListener("hashchange", read);
    return () => removeEventListener("hashchange", read);
  }, []);
  const comment = () => {
    if (!slide) return;
    // Opening a new comment cannot silently move a draft to another slide.
    if (commenting === undefined || !hasCommentDraft(commentPanel())) setCommenting(slide.id);
    else commentPanel()?.querySelector("textarea")?.focus();
    setCommentsOpen(true);
  };
  // Undo, moving and deleting change the slides silently, so a polite live region says what
  // happened. Repeating a message toggles a trailing space so it is announced again.
  const [announcement, setAnnouncement] = useState("");
  const announce = useCallback(
    (text: string) => setAnnouncement((previous) => (previous === text ? `${text}\u00a0` : text)),
    [],
  );
  const order = deck.slides.map(({ id }) => id);
  /** The slides there were, to stay near the one being edited if someone else deletes it. */
  const known = useRef<readonly string[]>([]);
  const slide = deck.slides[placeOf(deck.slides, { id: picks.current, order: known.current })];
  const wasOn = picks.current;
  /** What last had the focus, which nothing says once it has been taken off the page. */
  const focused = useRef<Element>(undefined);
  useEffect(() => {
    known.current = deck.slides.map(({ id }) => id);
    if (!slide || wasOn === undefined || wasOn === slide.id) return;
    setSelected(slide.id);
    toast.info("The slide you were on has been deleted.");
    if (!focused.current || focused.current.isConnected) return;
    if (focused.current.matches("[data-slide]")) focusSlide(slide.id);
    else focusStage();
  }, [deck.slides, slide, wasOn, setSelected, focusSlide, focusStage]);
  /** Without slides that are gone, and always with the one being edited. */
  const picked = new Set(order.filter((id) => id === slide?.id || picks.ids.has(id)));
  const notesField = useRef<HTMLTextAreaElement>(null);
  useKeptCaret(notesField, slide?.notes ?? "");
  // How large the slide's own picture is by itself, so that it can be moved from where it is.
  const [size, setSize] = useState<{ image: string; width: number; height: number }>();
  const [describing, setDescribing] = useState(false);
  /** Where the next picture goes, and which one it replaces; a slide's own is called "". */
  const adds = useRef<PicturePlace>({});
  /** The slide whose text is open as Markdown, as it was then. */
  const [asMarkdown, setAsMarkdown] = useState<Slide>();
  /** The picture being cropped; a slide's own has no `object`. */
  const [cropping, setCropping] = useState<{ slide: string; object?: string; image: string }>();
  const latest = () =>
    store.getSnapshot().decks.find((entry) => entry.url === store.resolveUrl(url));
  /** Every edit starts from the store's deck, not this render's: a save may have landed since. */
  const edit = (change: (deck: Deck) => Partial<Deck>, typing?: string) => {
    const now = latest()?.deck;
    if (now && !readOnly) store.edit(url, { ...now, ...change(now) }, typing);
  };
  /** Dragging through the colours of the system's picker is one step to undo. */
  const look = (change: LookChange) => {
    const now = latest()?.deck;
    if (now && !readOnly)
      store.edit(url, restyled(now, change), "accent" in change ? "accent" : undefined);
  };
  /** The same for one slide, from what it is by then; giving back the same slide changes nothing. */
  const editSlide = (id: string, change: (slide: Slide) => Slide, typing?: string) => {
    const now = latest()?.deck.slides.find((entry) => entry.id === id);
    const next = now && change(now);
    if (!next || next === now) return;
    edit(
      ({ slides }) => ({ slides: slides.map((entry) => (entry.id === id ? next : entry)) }),
      typing && `${id}:${typing}`,
    );
  };
  // A presentation that hasn't been named takes the name of its first title.
  const following = useRef(deck.name === UNTITLED);
  const update: UpdateSlide = (patch, field) => {
    if (!slide) return;
    const { id, position } = slide;
    edit(
      ({ slides, name }) => ({
        slides: slides.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)),
        ...(following.current && position === 0 && patch.title !== undefined
          ? { name: patch.title.replace(/\s+/g, " ").trim().slice(0, 120) || UNTITLED }
          : { name }),
      }),
      field && `${id}:${field}`,
    );
  };
  const natural = size && size.image === slide?.image ? size : undefined;
  const editing = useObjects({
    slide: readOnly ? undefined : slide,
    deck,
    own:
      slide && !readOnly
        ? layoutPicture(slide, deck, natural, !!slide.body?.trim() || besideOn === slide.id)
        : undefined,
    sized: !!natural,
    onSize: ({ width, height }) => slide?.image && setSize({ image: slide.image, width, height }),
    editSlide,
    announce,
    focusStage,
  });
  const position = (id: string) =>
    latest()?.deck.slides.findIndex((entry) => entry.id === id) ?? -1;
  const add = (after: string | undefined, layout?: Slide["layout"], patch?: Partial<Slide>) => {
    const at = after === undefined ? deck.slides.length : position(after) + 1;
    const previous = deck.slides[at - 1]?.layout;
    const added = {
      ...newSlide(),
      layout:
        layout ??
        // Another of the same, except after an opening, where people start writing.
        (previous === "two-column" || previous === "image" ? previous : "title-and-body"),
      ...patch,
    };
    edit(({ slides }) => ({ slides: insertSlide(slides, Math.min(at, slides.length), added) }));
    setSelected(added.id);
    announce(`Added slide ${at + 1}, ${LAYOUT_LABELS[added.layout].toLowerCase()}`);
    return added.id;
  };
  // On a phone the page may have scrolled past the slide, and focusing its title alone would
  // bring only that line back.
  const showSlide = (focusTitle: boolean) =>
    requestAnimationFrame(() => {
      const stage = root.current?.querySelector<HTMLElement>(".sld-editing");
      if (focusTitle) stage?.querySelector("textarea")?.focus({ preventScroll: true });
      stage?.scrollIntoView?.({ block: "nearest" });
    });
  const newSlideHere = (layout?: Slide["layout"]) => {
    add(slide?.id, layout);
    showSlide(true);
  };
  const told = (ids: ReadonlySet<string>) => slidesCalled(order, ids);
  const actions: SlideActions = {
    pick: (id, how) => {
      if (how === "only") {
        setSelected(id);
        return;
      }
      const next = pick(order, { current: slide?.id, ids: picked }, id, how, anchor.current);
      if (how === "toggle") anchor.current = id;
      setPicks(next);
      announce(next.ids.size === 1 ? "1 slide chosen" : `${next.ids.size} slides chosen`);
    },
    pickSeveral: setPicking,
    add: (after) => {
      add(after);
      showSlide(true);
    },
    duplicate: (id) => {
      const ids = together(picked, id);
      const copies = new Map([...ids].map((original) => [original, crypto.randomUUID()]));
      edit(({ slides }) => ({
        slides: duplicateSlides(slides, ids, (original) => copies.get(original) as string),
      }));
      const current = copies.get(id);
      anchor.current = current;
      setPicks({ current, ids: new Set(copies.values()) });
      announce(`Duplicated ${told(ids)}`);
      focusSlide(current);
    },
    remove: (id) => {
      const ids = together(picked, id);
      const last = order.findLastIndex((entry) => ids.has(entry));
      const next = order[last + 1] ?? order.findLast((entry) => !ids.has(entry));
      edit(({ slides }) => ({ slides: renumber(slides.filter((entry) => !ids.has(entry.id))) }));
      setSelected(next);
      announce(`Deleted ${told(ids)}`);
      focusSlide(next);
    },
    move: (id, to) => {
      const ids = together(picked, id);
      const moved = moveSlides(deck.slides, ids, to);
      if (moved.every((entry, at) => entry.id === order[at])) return false;
      edit(({ slides }) => ({ slides: moveSlides(slides, ids, to) }));
      if (!picked.has(id)) setSelected(id);
      const first = moved.findIndex((entry) => ids.has(entry.id)) + 1;
      announce(
        ids.size === 1
          ? `Moved to position ${first} of ${order.length}`
          : `Moved ${ids.size} slides to positions ${first} to ${first + ids.size - 1} of ${order.length}`,
      );
      focusSlide(id);
      return moved.findIndex((entry) => entry.id === id) !== order.indexOf(id);
    },
    nudge: (id, by) => {
      const ids = together(picked, id);
      const edge = (by < 0 ? order.find : order.findLast).call(order, (entry) => ids.has(entry));
      const to = order.indexOf(edge as string) + by;
      return to >= 0 && to < order.length && actions.move(id, to);
    },
    skip: (id, hidden) => {
      const ids = together(picked, id);
      edit(({ slides }) => ({
        slides: slides.map((entry) => (ids.has(entry.id) ? { ...entry, hidden } : entry)),
      }));
      announce(hidden ? "Skipped when presenting" : "Shown when presenting");
    },
  };
  const step = (direction: "undo" | "redo") => {
    const change = direction === "undo" ? store.undoEdit(url) : store.redoEdit(url);
    if (!change) {
      announce(direction === "undo" ? "Nothing to undo" : "Nothing to redo");
      return;
    }
    const { slides } = change.after;
    const shown = changedSlide(change.before, change.after);
    if (shown) setSelected(shown);
    else if (slide && !slides.some(({ id }) => id === slide.id))
      // Undoing a new slide takes it away; its neighbour is next.
      setSelected(slides[placeOf(slides, { id: slide.id, order })]?.id);
    const at = change.after.slides.findIndex((entry) => entry.id === shown);
    const done = direction === "undo" ? "Undid" : "Redid";
    announce(at < 0 ? `${done} change to the presentation` : `${done} change on slide ${at + 1}`);
  };

  const placeAdded = (
    target: string | undefined,
    pictures: readonly AddedPicture[],
    { at, replace }: { at?: Point | undefined; replace?: string | undefined } = {},
  ) => {
    const [first] = pictures;
    if (!first) return;
    const now = latest()?.deck.slides.find((entry) => entry.id === target);
    if (!now) {
      // Its slide has been deleted meanwhile, but the picture is not lost.
      const added = newSlide();
      add(slide?.id, "blank", { ...withPictures(added, pictures, deck.aspectRatio) });
      showSlide(false);
      return;
    }
    const gone = !!replace && !now.objects?.some(({ id }) => id === replace);
    const next =
      replace === undefined || gone
        ? withPictures(now, pictures, deck.aspectRatio, at)
        : withReplaced(now, replace, first);
    editSlide(now.id, () => next);
    const before = new Set(now.objects?.map(({ id }) => id));
    const placed = next.objects?.filter(({ id }) => !before.has(id)) ?? [];
    if (placed.length && now.id === slide?.id) {
      editing.choose(placed.map(({ id }) => id));
      focusStage(placed[0]?.id);
    }
    announce(
      pictures.length > 1
        ? `Added ${pictures.length} pictures`
        : first.alt !== undefined
          ? "Chart added"
          : replace === undefined
            ? "Picture added. You can give it a description."
            : "Picture replaced",
    );
  };
  /** Only give readers access once the presentation containing the picture has saved. */
  const shareNew = (pictures: readonly string[]) =>
    void store
      .savedPictures(url, pictures)
      .then(async (saved) => {
        if (!saved) throw new Error("The presentation is not saved yet");
        if (saved.length) await shareNewPictures(session, store.resolveUrl(url), saved);
      })
      .catch(() =>
        toast.warning(
          "If you've shared this presentation, others may not see the new picture yet. Open Share and choose Share pictures.",
        ),
      );
  const addPictures = async (
    files: File[],
    { at, slide: target = slide?.id, replace, alt }: PicturePlace = {},
  ) => {
    if (!files.length) return false;
    if (!own) {
      toast.error(
        "Pictures can only be uploaded to your own presentations. Use a picture's web address, or make a copy first.",
      );
      return false;
    }
    const good = files.filter((file) => {
      const problem = pictureProblem(file);
      if (problem) toast.error(problem);
      return !problem;
    });
    if (!good.length) return false;
    setAdding((count) => count + 1);
    const pictures: AddedPicture[] = [];
    try {
      // A picture's file is named after its presentation, so that needs its own address first.
      const saved = await store.whenSaved(url);
      if (!saved) throw new Error("The presentation is not saved yet");
      for (const file of replace === undefined ? good : good.slice(0, 1))
        pictures.push({
          url: await repository.uploadImage(file, file.name, saved),
          ...(alt !== undefined ? { alt } : {}),
          ...(await pictureSize(file)),
        });
    } catch (error) {
      if (alt !== undefined) throw error; // The chart dialog keeps its own preview and error.
      toast.error(
        turnedAway(error)
          ? "You don’t have permission to upload pictures here. Check access and try again."
          : pictures.length
            ? `${good.length - pictures.length} of ${good.length} pictures couldn't be uploaded. Check your connection and try again.`
            : "The picture couldn't be uploaded. Check your connection and try again.",
      );
    } finally {
      setAdding((count) => count - 1);
    }
    if (!pictures.length) return false;
    // A refresh may have removed write access during an upload.
    const current = latest();
    if (!current || current.canWrite === false) {
      toast.error("The presentation can’t be changed. The pictures haven’t been shared.");
      return false;
    }
    placeAdded(target, pictures, { at, replace });
    shareNew(pictures.map(({ url }) => url));
    return pictures.length === good.length;
  };
  const linkPicture = async (image: string) => {
    const { slide: target } = adds.current;
    // Whoever adds the address has agreed to load it.
    if (sessionForPictures) choosePicture(sessionForPictures, image);
    let measured: { width: number; height: number } = UNKNOWN_SIZE;
    setAdding((count) => count + 1);
    try {
      const place = picturePlace(session, undefined, "image", image);
      measured = await pictureSize((await loadPicture(session, place, "image", image)).picture);
    } catch {
      // The slide itself says that the picture can't be shown.
    } finally {
      setAdding((count) => count - 1);
    }
    placeAdded(target, [{ url: image, ...measured }]);
  };
  const choosePictureFile = (replace?: string) => {
    adds.current = { slide: slide?.id, replace };
    if (fileInput.current) fileInput.current.multiple = replace === undefined;
    chooseFiles(fileInput.current, { maxBytes: PICTURE_LIMIT });
  };
  const addTextBox = () => slide && editing.start(newTextBox(slide, deck.aspectRatio));
  const addShape = (shape: Shape) =>
    slide && editing.add([newShape(slide, deck.aspectRatio, shape)]);
  const openPicture = (kind: "chart" | "picture-address") => {
    adds.current = { slide: slide?.id };
    setDialog(kind);
  };
  const addChart = own ? () => openPicture("chart") : undefined;
  const linkByAddress = () => openPicture("picture-address");
  const addTable = () => {
    if (!slide) return;
    const table = tableBox(slide, deck.aspectRatio);
    editing.add([table]);
    editing.write(table.id);
  };
  const pasteOnSlide = async (data: DataTransfer) => {
    if (!slide) return;
    const copied = readClipboard(data);
    if (!copied) {
      const rows = tableOnClipboard(data);
      if (rows) {
        editing.add([tableBox(slide, deck.aspectRatio, rows)]);
        return;
      }
      const files = pictureFiles(data);
      const text = pastedText(data.getData("text/plain"));
      if (text) editing.add([newTextBox(slide, deck.aspectRatio, text)]);
      else if (files.length) await addPictures(files);
      return;
    }
    const { from, objects } = copied;
    editing.paste(objects);
    // Pictures uploaded to another presentation belong to it, so this one gets its own.
    if (from === store.resolveUrl(url) || !repository.isOwn(from)) return;
    const pictures = picturesToCopy(
      session,
      from,
      objects.map(({ image }) => image),
    );
    if (!pictures.length) return;
    const left = own
      ? await copyPictures(slides, from, store.resolveUrl(url), pictures, shareNew)
      : pictures.length;
    if (left)
      toast.warning(
        `${left === 1 ? "1 picture still belongs" : `${left} pictures still belong`} to the presentation you copied from, so other people may not see ${left === 1 ? "it" : "them"} here.`,
      );
  };
  /** The cropped picture is a file of its own, so undoing brings the whole one back. */
  const cropPicture = async (
    { slide: id, object, image }: NonNullable<typeof cropping>,
    file: File,
    crop: Crop,
  ) => {
    const saved = await store.whenSaved(url);
    if (!saved) throw new Error("The presentation is not saved yet");
    const cropped = await repository.uploadImage(file, file.name, saved);
    const now = latest()?.deck.slides.find((entry) => entry.id === id);
    const next = now && withCropped(now, object, image, cropped, crop);
    if (!next) {
      void repository.discardImage(saved, cropped).catch(() => {});
      toast.info("The picture was changed or removed meanwhile, so it wasn't cropped.");
      return;
    }
    editSlide(id, () => next);
    shareNew([cropped]);
    announce("Picture cropped");
  };
  const print = () => setPrinting("ask");
  // The listeners are attached once; the ref lets them reach the latest deck and selection.
  const shortcuts = useRef({
    step,
    idle: true,
    newSlide: () => {},
    print,
    comment,
    editing,
    paste: pasteOnSlide,
  });
  shortcuts.current = {
    step,
    idle: !presenting && !dialog && !cropping && !asMarkdown,
    newSlide: newSlideHere,
    print,
    comment,
    editing,
    paste: pasteOnSlide,
  };
  useEffect(() => {
    if (readOnly) return;
    /** Not while someone is writing, and not from a dialog or a menu. */
    const onSlide = (also = "") => {
      const { activeElement: focus } = document;
      return (
        shortcuts.current.idle &&
        (!focus || focus === document.body || focus.matches(`.sld-object-hit, .sld-editing${also}`))
      );
    };
    const onCopy = (event: ClipboardEvent) => {
      const { editing } = shortcuts.current;
      if (!event.clipboardData || !editing.chosen.length || !onSlide()) return;
      event.preventDefault();
      if (!writeClipboard(event.clipboardData, store.resolveUrl(url), editing.chosen)) {
        toast.warning("This selection is too large to copy. Choose fewer objects.");
        return;
      }
      if (event.type === "cut") editing.remove(editing.chosen.map(({ id }) => id));
    };
    const onPaste = (event: ClipboardEvent) => {
      if (event.defaultPrevented || !event.clipboardData) return;
      // Choosing another slide in the list and pasting there is how things are copied across.
      if (!onSlide(", [data-slide]")) return;
      event.preventDefault();
      void shortcuts.current.paste(event.clipboardData);
    };
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCopy);
    document.addEventListener("paste", onPaste);
    return () => {
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCopy);
      document.removeEventListener("paste", onPaste);
    };
  }, [readOnly, store, url]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const { idle, step, newSlide, print, comment } = shortcuts.current;
      if (!idle || event.defaultPrevented) return;
      const action = readOnly ? null : historyShortcut(event);
      const command = (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey;
      if (action) step(action);
      // The physical key: Option changes the letter on a Mac.
      else if ((event.metaKey || event.ctrlKey) && event.altKey && event.code === "KeyM") comment();
      else if (command && event.key === "p") print();
      else if (event.ctrlKey && command && event.key === "m" && !readOnly) newSlide();
      else return;
      event.preventDefault();
    };
    // Shaking a phone, or the Edit menu, asks the page to undo without a key press.
    const onInput = (event: InputEvent) => {
      if (event.inputType !== "historyUndo" && event.inputType !== "historyRedo") return;
      if (!(event.target instanceof Element) || !event.target.closest(`[${DECK_FIELD}]`)) return;
      event.preventDefault();
      shortcuts.current.step(event.inputType === "historyUndo" ? "undo" : "redo");
    };
    const onPrint = () => flushSync(() => setPrinting((now) => now ?? "browser"));
    document.addEventListener("keydown", onKey);
    document.addEventListener("beforeinput", onInput);
    addEventListener("beforeprint", onPrint);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("beforeinput", onInput);
      removeEventListener("beforeprint", onPrint);
    };
  }, [readOnly]);
  useEffect(() => {
    setDocumentTitle(`${deck.name.trim() || UNTITLED} · Slides · Solid Suite`);
  }, [deck.name]);
  const onEditor = useCallback((field: SlideField, next: Editor | null, focused: boolean) => {
    if (next) editors.current[field] = next;
    else delete editors.current[field];
    // Before anything has the focus the toolbar works on the slide's main text.
    if (focused) setEditor(next);
    else setEditor(editors.current.body ?? null);
  }, []);
  const saved = store.isSaved(url);
  const present = (notes: boolean) => {
    const id = crypto.randomUUID();
    if (notes) {
      if (typeof BroadcastChannel === "undefined") {
        toast.error("This browser doesn't support presenter view.");
        return;
      }
      const destination = new URL(location.href);
      destination.search = "";
      destination.searchParams.set("presenter", id);
      const opened = window.open(destination.href, "_blank", "popup,width=1100,height=780");
      if (!opened) {
        toast.error("Allow pop-ups to open presenter view.");
        return;
      }
      opened.opener = null;
    }
    setPresenting(id);
    void document.documentElement.requestFullscreen?.()?.catch(() => {
      // Presenting fills the window instead.
    });
  };
  const stopPresenting = useCallback(
    (shown: string | undefined) => {
      setPresenting(undefined);
      if (shown) setSelected(shown);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    },
    [setSelected],
  );
  const exportPptx = () => {
    // The ref stops a second click that lands before the disabled state renders.
    if (exportingNow.current) return;
    exportingNow.current = true;
    setExporting(true);
    downloadPptx(deck, session, url)
      .then(
        (warning) => warning && toast.warning(warning),
        () => toast.error("Couldn't make the PowerPoint file. Try again."),
      )
      .finally(() => {
        exportingNow.current = false;
        setExporting(false);
      });
  };
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  const openCopy = async (from = deck) => {
    const copied = await copy(url, from);
    // Copying pictures takes a while: don't take someone away from where they went meanwhile.
    if (copied && here.current && mayLeave()) onOpen(copied);
  };
  // A menu gives the focus back to its button before a dialog or field takes it.
  const later = useRef<(() => void) | undefined>(undefined);
  const afterMenu = (event: Event) => {
    const run = later.current;
    later.current = undefined;
    if (!run) return;
    event.preventDefault();
    run();
  };
  const choose = (run: () => void) => () => {
    later.current = run;
  };
  const share = () => {
    if (saved) setDialog("share");
    else toast.info("You can share this presentation in a moment, once it has saved.");
  };
  const picture = slide?.layout === "image" && slide.image ? slide.image : undefined;
  // The row below a picture slide is about the picture that is chosen, or else the slide's own.
  const [first, ...more] = editing.chosen;
  const described =
    first?.image && !more.length
      ? first
      : slide && isPlaced(slide)
        ? slide.objects?.find(({ image }) => image === slide.image)
        : undefined;
  /** Another website's picture may not be ours to copy, and only the owner can add files. */
  const cropTool = (object: SlideObject | undefined) => {
    const image = object?.image ?? picture;
    if (!own || !slide || !image || picturePlace(session, undefined, "image", image) !== "own")
      return undefined;
    // The slide's own picture is chosen under a name that isn't in the file.
    const placed = object && object.id !== editing.own?.id ? { object: object.id } : {};
    return () => setCropping({ slide: slide.id, image, ...placed });
  };
  const cropDescribed = cropTool(described);

  // The phone's File menu and the desktop Insert menu use the same commands as the toolbar.
  const insert = (
    <>
      <DropdownMenuItem onSelect={choose(newSlideHere)}>
        New slide
        <DropdownMenuShortcut>Ctrl M</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem disabled={!slide} onSelect={choose(addTextBox)}>
        Text box
      </DropdownMenuItem>
      <DropdownMenuItem disabled={!slide} onSelect={choose(addTable)}>
        Table
      </DropdownMenuItem>
      {addChart && (
        <DropdownMenuItem onSelect={choose(addChart)}>Chart from Sheets</DropdownMenuItem>
      )}
      {own && (
        <DropdownMenuItem onSelect={choose(() => choosePictureFile())}>
          Choose a picture
        </DropdownMenuItem>
      )}
      <DropdownMenuItem onSelect={choose(linkByAddress)}>
        Use a picture’s web address
      </DropdownMenuItem>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger disabled={!slide}>Shape</DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          {(Object.keys(SHAPES) as Shape[]).map((shape) => (
            <DropdownMenuItem key={shape} onSelect={choose(() => addShape(shape))}>
              {SHAPES[shape].label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </>
  );

  return (
    <AppFrame
      app="slides"
      editor
      sidebar={null}
      context={
        <div className="sld-name" data-undo-scope="native">
          <IconButton
            label="All presentations"
            variant="ghost"
            size="icon-sm"
            onClick={() => {
              if (mayLeave()) onBack();
            }}
          >
            <ArrowLeft aria-hidden="true" size={20} />
          </IconButton>
          <span className="sld-title-icon">
            <AppIcon app="slides" size={32} decorative />
          </span>
          <Input
            ref={name}
            aria-label="Presentation name"
            {...deckField}
            readOnly={readOnly}
            maxLength={200}
            placeholder={UNTITLED}
            title={deck.name}
            value={deck.name}
            onFocus={(event) => {
              if (deck.name === UNTITLED) event.target.select();
            }}
            onChange={(event) => {
              const { value } = event.target;
              following.current = false;
              edit(() => ({ name: value }), "name");
            }}
            onBlur={() => {
              if (!deck.name.trim()) edit(() => ({ name: UNTITLED }));
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
          />
          {own && (
            <IconButton
              variant="ghost"
              size="icon-sm"
              label={starLabel}
              className="sld-star sld-wide"
              aria-pressed={starred}
              disabled={!saved}
              onClick={() => stars.toggle(url)}
            >
              <Star size={18} aria-hidden="true" fill={starred ? "currentColor" : "none"} />
            </IconButton>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                ref={fileButton}
                variant="ghost"
                size="sm"
                className="sld-file"
                aria-label="File"
              >
                <span>File</span>
                <Ellipsis aria-hidden="true" size={20} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" onCloseAutoFocus={afterMenu}>
              <DropdownMenuItem
                onSelect={() => {
                  if (mayLeave()) onOpen(store.add(blankDeck()));
                }}
              >
                New presentation
              </DropdownMenuItem>
              {compact && !readOnly && (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>Insert</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>{insert}</DropdownMenuSubContent>
                </DropdownMenuSub>
              )}
              <DropdownMenuItem disabled={copying} onSelect={() => void openCopy()}>
                Make a copy
              </DropdownMenuItem>
              {own && (
                <DropdownMenuItem disabled={!saved} onSelect={() => stars.toggle(url)}>
                  {starLabel}
                </DropdownMenuItem>
              )}
              {!readOnly && (
                <DropdownMenuItem
                  onSelect={choose(() => {
                    name.current?.focus();
                    name.current?.select();
                  })}
                >
                  Rename
                </DropdownMenuItem>
              )}
              {versions.covers(store.resolveUrl(url)) && (
                <DropdownMenuItem onSelect={choose(() => setDialog("history"))}>
                  Version history
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={choose(comment)}>
                Comment on this slide
                <DropdownMenuShortcut>{shortcutKeys("Ctrl Alt M")}</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setCommentsOpen(true)}>
                Show comments{comments.open > 0 && ` (${comments.open})`}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => present(true)}>Presenter view</DropdownMenuItem>
              {own && <DropdownMenuItem onSelect={choose(share)}>Share</DropdownMenuItem>}
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>Download</DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  <DropdownMenuItem disabled={exporting} onSelect={exportPptx}>
                    PowerPoint (.pptx)
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={!deck.slides.length}
                    onSelect={() => {
                      const left = downloadMarkdown(deck);
                      if (left) toast.info(left);
                    }}
                  >
                    Markdown (.md)
                  </DropdownMenuItem>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuItem onSelect={choose(print)}>
                Print or save as PDF
                <DropdownMenuShortcut>{shortcutKeys("Ctrl P")}</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={choose(() => setPrinting("notes"))}>
                Print with speaker notes
              </DropdownMenuItem>
              {url.startsWith(repository.container) && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => {
                      if (!mayLeave()) return;
                      deleteWithUndo(store, store.resolveUrl(url), deck.name.trim() || UNTITLED);
                      onBack();
                    }}
                  >
                    Delete presentation
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          {!compact && !readOnly && (
            <>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm">
                    Edit
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" onCloseAutoFocus={afterMenu}>
                  <DropdownMenuItem
                    disabled={!store.canUndoEdit(url)}
                    onSelect={() => step("undo")}
                  >
                    Undo
                    <DropdownMenuShortcut>{shortcutKeys("Ctrl Z")}</DropdownMenuShortcut>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={!store.canRedoEdit(url)}
                    onSelect={() => step("redo")}
                  >
                    Redo
                    <DropdownMenuShortcut>{shortcutKeys("Ctrl Shift Z")}</DropdownMenuShortcut>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    disabled={!editing.objects.length}
                    onSelect={choose(() => {
                      editing.choose(editing.objects.map(({ id }) => id));
                      editing.focus(editing.objects[0]?.id);
                    })}
                  >
                    Select all objects
                  </DropdownMenuItem>
                  <DropdownMenuItem disabled={!slide} onSelect={choose(() => setAsMarkdown(slide))}>
                    Edit as Markdown
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm">
                    Insert
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" onCloseAutoFocus={afterMenu}>
                  {insert}
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}
        </div>
      }
      actions={
        <div className="sld-actions" data-undo-scope="native">
          {!readOnly && (
            <SaveState
              url={url}
              modified={deck.modified}
              place={
                session.mode === "demo" ? "on this device" : own ? "to your pod" : "to their pod"
              }
            />
          )}
          <Button
            ref={commentsButton}
            variant="ghost"
            size="sm"
            className="sld-wide"
            aria-expanded={commentsOpen}
            aria-label={`Comments, ${comments.open} open`}
            title="Comments"
            onClick={() => (commentsOpen ? closeComments() : setCommentsOpen(true))}
          >
            <MessageSquareText aria-hidden="true" size={18} />
            {comments.open > 0 && <span>{comments.open}</span>}
          </Button>
          {own && (
            <Button size="sm" onClick={share}>
              <Share2 aria-hidden="true" size={16} />
              <span className="sld-action-label">Share</span>
            </Button>
          )}
          <IconButton
            label="Presenter view"
            variant="outline"
            size="icon-sm"
            className="sld-wide"
            onClick={() => present(true)}
          >
            <MonitorPlay aria-hidden="true" size={18} />
          </IconButton>
          <Button variant={own ? "outline" : "default"} size="sm" onClick={() => present(false)}>
            <Play aria-hidden="true" size={16} />
            <span className="sld-action-label">Present</span>
          </Button>
        </div>
      }
    >
      <div
        ref={root}
        data-undo-scope="native"
        onFocusCapture={(event) => {
          focused.current = event.target;
        }}
        className="sld-editor"
        data-read-only={readOnly || undefined}
        data-comments={commentsOpen || undefined}
      >
        {(notice || unreadable || noBackup || refused) && (
          <div className="sld-notices">
            {notice}
            {(unreadable || noBackup || (own && refused)) && (
              <div className="sld-shared-notice">
                <p role="status">
                  {noBackup
                    ? "Keep this page open. Your changes are not backed up."
                    : refused
                      ? "You don’t have permission to save here. Your changes are on this device."
                      : "You don’t have permission to check for changes to this presentation."}
                </p>
                {unreadable && !store.hasEdits(url) && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      void store
                        .refresh(url, true)
                        .catch(() =>
                          toast.error("Couldn’t check for changes. Try again when connected."),
                        )
                    }
                  >
                    Try again
                  </Button>
                )}
                {(refused || noBackup) && deck.slides.length > 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const left = downloadMarkdown(deck);
                      if (left) toast.info(left);
                    }}
                  >
                    Download Markdown
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
        {!readOnly && (
          <EditorToolbar
            deck={deck}
            slide={slide}
            editor={editor}
            canUndo={store.canUndoEdit(url)}
            canRedo={store.canRedoEdit(url)}
            linking={linking}
            setLinking={setLinking}
            onStep={step}
            onNewSlide={newSlideHere}
            onLayout={(layout) => update({ layout })}
            onLook={look}
            onAspectRatio={(aspectRatio) => edit(() => ({ aspectRatio }))}
            onUploadPicture={() => choosePictureFile()}
            onLinkPicture={linkByAddress}
            onMarkdown={() => setAsMarkdown(slide)}
            actions={actions}
            picked={picked}
            onTextBox={addTextBox}
            onTable={addTable}
            onChart={addChart}
            onShape={addShape}
            onPointByPoint={(on) =>
              slide &&
              editSlide(slide.id, ({ pointByPoint: _, ...rest }) =>
                on ? { ...rest, pointByPoint: true } : rest,
              )
            }
            editing={editing}
            describing={describing}
            setDescribing={setDescribing}
            onCropPicture={first?.image && !more.length ? cropTool(first) : undefined}
            onReplacePicture={() =>
              choosePictureFile(first?.id === editing.own?.id ? "" : first?.id)
            }
          />
        )}
        <Filmstrip
          deck={deck}
          selected={slide?.id}
          picked={picked}
          picking={picking}
          readOnly={readOnly}
          actions={actions}
          comments={comments.counts}
        />
        {slide ? (
          <section className="sld-work" aria-label={slideName(slide)} data-ratio={deck.aspectRatio}>
            <div className="sld-stage">
              {readOnly ? (
                <ViewedSlide slide={slide} deck={deck} />
              ) : (
                <SlideStage
                  key={slide.id}
                  slide={slide}
                  deck={deck}
                  textBeside={besideOn === slide.id}
                  update={update}
                  editing={editing}
                  onEditor={onEditor}
                  onLink={() => setLinking(true)}
                  onAddPicture={() => choosePictureFile()}
                  onPictures={(files, at) => void addPictures(files, { at })}
                  onDescribe={() => setDescribing(true)}
                  onSmallText={setSmallText}
                  busy={adding > 0}
                />
              )}
            </div>
            {!readOnly && (picture || smallText) && (
              <div className="sld-extras">
                {smallText && (
                  <p>
                    There's a lot of text on this slide, so it is shown small. Two slides may read
                    better.
                  </p>
                )}
                {picture && (
                  <>
                    <Label htmlFor={altId}>Picture description</Label>
                    <Input
                      key={slide.id}
                      id={altId}
                      {...deckField}
                      placeholder="Describe it for people who can't see it"
                      value={(described ? described.alt : slide.imageAlt) ?? ""}
                      onChange={({ target: { value } }) => {
                        if (described)
                          editing.change([described.id], { alt: value }, { typing: "alt" });
                        else update({ imageAlt: value }, "imageAlt");
                      }}
                    />
                    {!slide.body?.trim() && besideOn !== slide.id && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setBesideOn(slide.id);
                          setTimeout(() => editors.current.body?.commands.focus(), 60);
                        }}
                      >
                        <Plus aria-hidden="true" size={16} />
                        Add text
                      </Button>
                    )}
                    {cropDescribed && (
                      <Button variant="ghost" size="sm" onClick={cropDescribed}>
                        Crop
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        choosePictureFile(
                          described && described.id !== editing.own?.id ? described.id : "",
                        )
                      }
                    >
                      Replace
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        if (described) editing.remove([described.id]);
                        else editSlide(slide.id, (now) => ({ ...now, image: "", imageAlt: "" }));
                      }}
                    >
                      Remove picture
                    </Button>
                  </>
                )}
              </div>
            )}
            <div className="sld-notes">
              <Label htmlFor={notesId}>Speaker notes</Label>
              {/* A field of its own for each slide, so that what is typed never lands on another. */}
              <Textarea
                key={slide.id}
                ref={notesField}
                id={notesId}
                rows={3}
                readOnly={readOnly}
                placeholder={
                  readOnly
                    ? "No notes"
                    : "What you want to say. Only you see this while presenting."
                }
                value={slide.notes ?? ""}
                {...deckField}
                onChange={(event) => update({ notes: event.target.value }, "notes")}
              />
            </div>
          </section>
        ) : (
          <section className="sld-work" aria-label="Slides">
            <EmptyState
              title="No slides yet"
              body={readOnly ? "This presentation is empty." : "Add a slide to get started."}
              primaryAction={
                readOnly ? undefined : <Button onClick={() => add(undefined)}>Add slide</Button>
              }
            />
          </section>
        )}
        {(commentsOpen || keepComments) && (
          <Suspense
            fallback={
              <div className="sld-comments">
                <p role="status">Opening comments…</p>
              </div>
            }
          >
            <CommentsPanel
              url={store.resolveUrl(url)}
              deck={deck}
              slide={slide}
              comments={comments}
              open={commentsOpen}
              linked={linkedComment}
              onLinked={shownLinked}
              writing={commenting}
              setWriting={setCommenting}
              onSelect={setSelected}
              onConsent={() => setConsented((count) => count + 1)}
              onClose={closeComments}
            />
          </Suspense>
        )}
        <p className="sr-only" role="status" aria-live="polite">
          {announcement}
        </p>
        <input
          ref={fileInput}
          type="file"
          hidden
          multiple
          accept={PICTURE_TYPES.join(",")}
          aria-label="Upload pictures"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            void addPictures(files, adds.current);
          }}
        />
      </div>
      {printing && (
        <DeckPrint
          deck={deck}
          print={printing !== "browser"}
          notes={printing === "notes"}
          onDone={() => setPrinting(undefined)}
        />
      )}
      {presenting && (
        <Presenter
          deck={deck}
          url={url}
          from={slide?.id}
          channelId={presenting}
          onClose={stopPresenting}
        />
      )}
      {dialog === "share" && (
        <ShareDeck url={url} deck={deck} onClose={() => setDialog(undefined)} />
      )}
      {dialog === "history" && (
        <DeckHistory
          url={url}
          deck={deck}
          copying={copying}
          onCopy={(version) => void openCopy(version)}
          onClose={() => setDialog(undefined)}
        />
      )}
      {cropping && (
        <CropDialog
          session={session}
          url={cropping.image}
          onCrop={(file, crop) => cropPicture(cropping, file, crop)}
          onClose={() => setCropping(undefined)}
        />
      )}
      {asMarkdown && (
        <MarkdownDialog
          slide={asMarkdown}
          latest={() => latest()?.deck.slides.find(({ id }) => id === asMarkdown.id)}
          onSave={(patch) => editSlide(asMarkdown.id, (now) => ({ ...now, ...patch }))}
          onClose={() => setAsMarkdown(undefined)}
        />
      )}
      {dialog === "chart" && (
        <ChartDialog
          onClose={() => setDialog(undefined)}
          onAdd={(picture, alt) => addPictures([picture], { slide: adds.current.slide, alt })}
        />
      )}
      {dialog === "picture-address" && (
        <PictureAddressDialog
          onChoose={(image) => {
            setDialog(undefined);
            void linkPicture(image);
          }}
          onClose={() => setDialog(undefined)}
        />
      )}
    </AppFrame>
  );
}
