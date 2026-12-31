// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  AppIcon,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  IconButton,
  Kbd,
  toast,
} from "@jeswr/suite-ui";
import { useCapabilities } from "@jeswr/suite-ui/sync";
import type { Slice } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { useEditor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import { ArrowLeft, ImagePlus, Star, TableOfContents, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type ComponentProps, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChipEditorTools, suiteChipExtension } from "@/components/chip-editor";
import { OpenSharedLink, sharedLinkGrant } from "@/components/open-shared-link";
import { linkPastedItems } from "@/components/paste-item";
import { SaveTemplateDialog } from "@/components/templates/save-template-dialog";
import { TemplatePicker } from "@/components/templates/template-picker";
import { toastFailure } from "@/lib/load-failure";
import { encodeRef } from "@/lib/refs";
import type { PodSession } from "@/lib/session/pod-session";
import { AppFrame } from "@/shell/app-frame";
import { mayLeave } from "@/shell/lib/leave-warning";
import { chooseFiles } from "@/shell/pickers/pick";
import { setDocumentTitle } from "../../../shell/lib/document-title";
import { RequestAccess } from "../../../shell/share/request-access";
import { accessRequestProps } from "../../../shell/share/request-props";
import { plainFileHref } from "../../drive/lib/files/urls";
import { addFootnote, editorActions, noteActions } from "../editor/actions";
import { CLEAR_OF_BAR } from "../editor/bar-cover";
import { copyDocument } from "../editor/copy";
import { prepareReplacement } from "../editor/document-edit";
import { documentImageConsent, documentScopedFetch } from "../editor/document-fetch";
import { DraftStorageError, UnassignedDraftError } from "../editor/drafts";
import type { DownloadFormat } from "../editor/export-document";
import { editorExtensions } from "../editor/extensions";
import { focusDocument } from "../editor/focus";
import { footnoteAtCaret, footnoteShortcut, footnoteStorage } from "../editor/footnotes";
import { imageTransfer, type RichImageTransfer } from "../editor/image-transfer";
import { insertPictures, type UndescribedPicture } from "../editor/insert-pictures";
import { pasteMarkdown } from "../editor/paste-text";
import type { DocumentPersistence } from "../editor/persistence";
import { printDocument } from "../editor/print-document";
import { useActiveNote } from "../hooks/use-active-note";
import { useAutoTitle } from "../hooks/use-auto-title";
import { useDialogFocus } from "../hooks/use-dialog-focus";
import { useDocument } from "../hooks/use-document";
import { useDocumentComments } from "../hooks/use-document-comments";
import { useDocumentLive } from "../hooks/use-document-live";
import { useDocumentSharing } from "../hooks/use-document-sharing";
import { formattingState, useStableHandlers } from "../hooks/use-editor-changes";
import { useLightPage } from "../hooks/use-light-page";
import { returnToList } from "../hooks/use-list-place";
import { useNow } from "../hooks/use-now";
import { usePageView } from "../hooks/use-page-view";
import { useStarred } from "../hooks/use-starred";
import { commentNavigationKey } from "../lib/editor/comment-navigation";
import { embedFootnotes, withFootnotes } from "../lib/editor/footnotes";
import {
  deviceSaveStatus,
  editorShortcut,
  keyboardLabel,
  saveStatus,
  shortcuts,
  slashQuery,
  validateImage,
} from "../lib/editor/logic";
import { embedPageSetup, readPageSetup, withFileSetup } from "../lib/editor/page-setup";
import { collabHint } from "../lib/editor/poll-merge";
import { suggestionKey } from "../lib/editor/suggestions";
import { versionDisabledReason } from "../lib/editor/versions";
import { docContainerUrls } from "../lib/model/layout";
import { DocsError, DocsSidebar, DocumentSkeleton } from "./common";
import { DocumentPresence } from "./document-presence";
import { EditorMenubar } from "./editor-menubar";
import { CountPopover, LinkPopover, WordPill } from "./editor-popovers";
import { BlockSelect, CommentButton, EditorToolbar, ToolButton } from "./editor-toolbar";
import { FindBar } from "./find-bar";
import { Footnotes, FootnoteToolbar } from "./footnotes";
import { ImageUpload } from "./image-upload";
import { ImportDialog } from "./import-dialog";
import { InlineTitle } from "./inline-title";
import { LinkBubble } from "./link-bubble";
import { OutlineDialog, OutlinePane } from "./outline-pane";
import { PageCount } from "./page-count";
import { PageSetupDialog, usePageSetup } from "./page-setup";
import { PictureDescription } from "./picture-description";
import { CollabNotice, SaveIndicator } from "./save-indicator";
import { SlashMenu, type SlashPosition } from "./slash-menu";
import {
  ResolveAllSuggestions,
  SuggestionModeSwitch,
  SuggestionPopover,
} from "./suggestion-controls";
import { trashDocumentsWithUndo } from "./trash-actions";
import { VersionHistory } from "./version-history";

const smallScreen = () => !!window.matchMedia?.("(max-width: 767px)").matches;
/** Beside an open outline, the page of an upright tablet would be a narrow column. */
const narrowScreen = () => !!window.matchMedia?.("(max-width: 1023px)").matches;
// The menu dispatches a transaction whenever these change identity, so they never do.
const BUBBLE_ABOVE = { placement: "top" } as const;
const BUBBLE_BELOW = { placement: "bottom" } as const;
/** Formatting is offered for selected words and images. A linked item alone shows its own card. */
function offerFormatting({ view, element }: { view: EditorView; element: HTMLElement }) {
  const { doc, selection } = view.state;
  const { from, to, $from, empty } = selection;
  if (empty || !view.editable) return false;
  if (!view.hasFocus() && !element.contains(document.activeElement)) return false;
  if (to - from === 1 && $from.nodeAfter?.type.name === "chip") return false;
  return !(selection instanceof TextSelection) || doc.textBetween(from, to).length > 0;
}
/** A reader allowed to comment gets one action on selected text. */
function offerComment({ view, element }: { view: EditorView; element: HTMLElement }) {
  const { from, to } = view.state.selection;
  return (
    (view.hasFocus() || element.contains(document.activeElement)) &&
    !!view.state.doc.textBetween(from, to).trim()
  );
}
/** Page-level shortcuts stand down for handled keys and keys typed in a dialog or menu. */
export function behindOverlay(event: KeyboardEvent): boolean {
  if (event.defaultPrevented) return true;
  const target = event.target;
  return (
    target instanceof Element &&
    !!target.closest('[role="dialog"],[role="alertdialog"],[role="menu"],[aria-modal="true"]')
  );
}
export function DocumentEditor({
  session,
  resource,
  historyRoute = false,
}: {
  session: PodSession;
  resource: string | undefined;
  /** True on `/docs/d/[ref]/history`: version history fills the page instead of a panel. */
  historyRoute?: boolean;
}) {
  const { runtime, error, recover, reopen } = useDocument(session, resource);
  const [, reopened] = useState(0);
  const withAccount = () => {
    if (resource) openedWithAccount(session).add(resource);
    reopened((count) => count + 1);
    recover();
  };
  // AUTHORED-BY Claude Opus 5.5: a 403 offers Request access only with the accessRequests
  // capability (sst-cfb6); one adapter per session and document keeps the form's state.
  const capabilities = useCapabilities();
  const request = useMemo(
    () => (resource ? accessRequestProps(session, resource, capabilities) : undefined),
    [session, resource, capabilities],
  );
  if (!resource && error instanceof UnassignedDraftError)
    return (
      <AppFrame app="docs" flush sidebar={<DocsSidebar />}>
        <DocsError title="Save this draft to your current pod?">
          <p>This older draft is on this device. It has no pod selected.</p>
          <p>Resuming will save it to {session.storageUrl} when you’re online.</p>
          <Button onClick={recover}>Resume and save here</Button>
          <Link href="/docs">Back to documents</Link>
        </DocsError>
      </AppFrame>
    );
  if (error) {
    const elsewhere = error instanceof DraftStorageError;
    const grant = resource && sharedLinkGrant(session, resource, error);
    const forbidden = error instanceof Error && "status" in error && error.status === 403;
    const missing =
      error instanceof Error &&
      (("status" in error && error.status === 404) || error.message === "not-found");
    return (
      <AppFrame app="docs" flush sidebar={<DocsSidebar />}>
        <DocsError
          title={
            elsewhere
              ? "This draft belongs to another pod"
              : missing
                ? "This document isn't here any more"
                : forbidden
                  ? "You don't have access to this"
                  : grant
                    ? "This document is private"
                    : "We couldn't open this document"
          }
        >
          {grant && (
            <OpenSharedLink
              grant={grant}
              addresses={[resource, docContainerUrls(resource).container]}
              kind="document"
              onGranted={withAccount}
            />
          )}
          {elsewhere && <p>Open the pod where you started it to carry on writing.</p>}
          {!elsewhere && !missing && !forbidden && !grant && (
            <Button onClick={recover}>Open last saved copy</Button>
          )}
          {resource && !missing && !forbidden && !grant && (
            // Something else may have the address of a document.
            <Button asChild variant="outline">
              <Link href={plainFileHref(resource)}>Open in Drive</Link>
            </Button>
          )}
          {forbidden && request?.caps.accessRequests && <RequestAccess {...request} />}
          <Button asChild variant="outline">
            <Link href="/docs">Go to Documents</Link>
          </Button>
        </DocsError>
      </AppFrame>
    );
  }
  if (!runtime || runtime.switchingLog)
    return (
      <AppFrame app="docs" editor sidebar={null} context="Opening document…">
        <DocumentSkeleton message="Syncing…" />
      </AppFrame>
    );
  if (runtime.accessConflict)
    return <AccessConflict key={runtime.doc.guid} runtime={runtime} reopen={reopen} />;
  const maybeEditor =
    runtime.readOnly &&
    session.mode === "solid" &&
    !!resource &&
    !resource.startsWith(session.storageUrl) &&
    !openedWithAccount(session).has(resource);
  return (
    <HydratedEditor
      key={runtime.doc.guid}
      runtime={runtime}
      historyRoute={historyRoute}
      openWithAccount={
        maybeEditor && session.mode === "solid" && session.grantResource
          ? { grant: session.grantResource, onGranted: withAccount }
          : undefined
      }
    />
  );
}
/** Shared documents opened with the account since sign-in: what they allow is known. */
const accountOpens = new WeakMap<PodSession, Set<string>>();
function openedWithAccount(session: PodSession): Set<string> {
  let opened = accountOpens.get(session);
  if (!opened) {
    opened = new Set();
    accountOpens.set(session, opened);
  }
  return opened;
}
function AccessConflict({ runtime, reopen }: { runtime: DocumentPersistence; reopen: () => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const { writableAgain, closedToReader } = runtime;
  useEffect(() => {
    // Its owner gave the access back: the changes go on being saved.
    if (writableAgain && !busy) reopen();
  }, [writableAgain, busy, reopen]);
  const resolve = async (copy: boolean) => {
    setBusy(true);
    setFailed(false);
    try {
      await runtime.resolveAccessConflict(copy);
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };
  return (
    <AppFrame app="docs" flush sidebar={<DocsSidebar />}>
      <DocsError title="Your changes haven’t synced">
        <p>
          {closedToReader
            ? `You can no longer open this document. Your changes to “${runtime.title}” are still on this device: save them in a new document on your pod.`
            : `You can no longer change this document. Save your changes to “${runtime.title}” in a new document on your pod, or view the original and keep your changes on this device.`}
        </p>
        {failed && <p>We couldn’t finish. Your changes are still on this device. Try again.</p>}
        {!runtime.online && <p>Reconnect to save a copy.</p>}
        <Button disabled={!runtime.online || busy} onClick={() => void resolve(true)}>
          Keep my changes as a copy
        </Button>
        {closedToReader ? (
          <Button asChild variant="outline">
            <Link href="/docs">Go to Documents</Link>
          </Button>
        ) : (
          <Button variant="outline" disabled={busy} onClick={() => void resolve(false)}>
            View original
          </Button>
        )}
      </DocsError>
    </AppFrame>
  );
}
function HydratedEditor({
  runtime,
  historyRoute,
  openWithAccount,
}: {
  runtime: DocumentPersistence;
  historyRoute: boolean;
  /** Present while a shared document was read as any visitor would, whatever the reader may do. */
  openWithAccount?: Pick<ComponentProps<typeof OpenSharedLink>, "grant" | "onGranted"> | undefined;
}) {
  const [askingAccount, setAskingAccount] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [fromTemplate, setFromTemplate] = useState(false);
  const [settingPage, setSettingPage] = useState(false);
  const conflictFocus = useDialogFocus();
  const saveErrorFocus = useDialogFocus();
  const router = useRouter();
  const params = useSearchParams();
  const printed = useRef(false);
  const printAbort = useRef<AbortController | null>(null);
  const [importing, setImporting] = useState(false);
  const [historyPanel, setHistory] = useState(false);
  // The history route always shows history; the panel is local state over the editor.
  const history = historyPanel || historyRoute;
  const documentPath = runtime.stored ? `/docs/d/${encodeRef(runtime.stored.url)}` : "/docs";
  // Local to this mounted document; never written to Yjs or shared preferences.
  const [suggesting, setSuggesting] = useState(false);
  const [resolveAll, setResolveAll] = useState<boolean | null>(null);
  const [namingVersion, setNamingVersion] = useState(false);
  const closeHistory = useCallback(() => {
    setHistory(false);
    if (historyRoute) router.push(documentPath);
  }, [historyRoute, router, documentPath]);
  const selectVersion = useCallback(
    (url: string | undefined) => {
      if (historyRoute)
        router.replace(
          `${documentPath}/history${url ? `?version=${encodeURIComponent(url)}` : ""}`,
        );
    },
    [historyRoute, router, documentPath],
  );
  const closeNamingVersion = useCallback(() => setNamingVersion(false), []);
  const titleRef = useRef<HTMLInputElement>(null);
  const topRef = useRef<HTMLAnchorElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const userEdited = useRef(false);
  const [title, setTitle] = useState(runtime.title);
  const sharing = useDocumentSharing(
    runtime.session,
    runtime.stored?.url,
    title,
    runtime.online,
    runtime.readOnly,
    runtime.collaboration?.mode === "live",
  );
  // What the controls show. An unchanged value leaves them, and this component, alone.
  const [formatting, setFormatting] = useState("");
  const [mac, setMac] = useState(false);
  const [find, setFind] = useState(false);
  const findRef = useRef<HTMLInputElement>(null);
  const openFind = () => {
    setFind(true);
    findRef.current?.focus();
  };
  const [link, setLink] = useState(false);
  const [count, setCount] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [help, setHelp] = useState(false);
  const [why, setWhy] = useState(false);
  const [sideOutline, setSideOutline] = useState(true);
  const [outlineDialog, setOutlineDialog] = useState(false);
  const [roomForBoth, setRoomForBoth] = useState(false);
  const headingSearch = useRef<HTMLInputElement>(null);
  const showOutline = useRef<HTMLButtonElement>(null);
  const returnToOutline = useRef(false);
  useEffect(() => {
    // The pane's own button has just gone away: land on the one that replaces it.
    if (!sideOutline && returnToOutline.current) showOutline.current?.focus();
    returnToOutline.current = false;
  }, [sideOutline]);
  const [zoom, setZoom] = useState(100);
  const page = useLightPage();
  const storedPage = usePageSetup(runtime.doc);
  const setup = runtime.blankPaper ?? storedPage;
  const pageView = usePageView(!!setup.paper);
  const [slash, setSlash] = useState<SlashPosition | null>(null);
  const [imageDetails, setImageDetails] = useState(false);
  const [undescribed, setUndescribed] = useState<readonly UndescribedPicture[]>([]);
  const describedAll = useCallback(() => setUndescribed([]), []);
  const [busy, setBusy] = useState(false);
  const [moving, setMoving] = useState(false);
  const handlers = useRef({
    image: (_file: File, _transfer?: RichImageTransfer): boolean => false,
    transfer: (_transfer: DataTransfer | null, _position?: number): boolean => false,
    key: (_event: KeyboardEvent): boolean => false,
  });
  const editor = useEditor(
    {
      immediatelyRender: false,
      extensions: editorExtensions(
        runtime.doc,
        documentScopedFetch(runtime.session, () => runtime.stored?.url),
        documentImageConsent(runtime),
      ).map((extension) => (extension.name === "chip" ? suiteChipExtension() : extension)),
      editable: !runtime.readOnly,
      autofocus: runtime.stored ? false : "start",
      editorProps: {
        ...CLEAR_OF_BAR,
        attributes: {
          tabindex: "0",
          role: "textbox",
          "aria-label": "Document body",
          "aria-multiline": "true",
          ...(runtime.readOnly && { "aria-readonly": "true" }),
          spellcheck: "true",
        },
        // ProseMirror skips handleKeyDown when editable is false.
        handleDOMEvents: {
          keydown: (view, event) => !view.editable && handlers.current.key(event),
        },
        handleKeyDown: (_view, event) => {
          if (
            !event.ctrlKey &&
            !event.metaKey &&
            (event.key.length === 1 || ["Enter", "Backspace", "Delete"].includes(event.key))
          )
            userEdited.current = true;
          return handlers.current.key(event);
        },
        handleTextInput: () => {
          userEdited.current = true;
          return false;
        },
        clipboardTextParser: (text, _context, plain, view) =>
          // ProseMirror falls back to its own plain text handling when this returns nothing.
          pasteMarkdown(text, plain, view) as Slice,
        handlePaste: (_view, event) => {
          userEdited.current = true;
          if (!handlers.current.transfer(event.clipboardData)) return false;
          event.preventDefault();
          return true;
        },
        handleDrop: (view, event, _slice, moved) => {
          if (moved) return false;
          const position = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
          if (!handlers.current.transfer(event.dataTransfer, position)) return false;
          event.preventDefault();
          return true;
        },
      },
      onCreate: ({ editor }) => {
        runtime.capture(editor.getHTML(), editor.getJSON());
        void runtime.flush();
      },
      onUpdate: ({ editor, transaction }) => {
        if (runtime.readOnly) return;
        runtime.draw(
          editor.state.doc,
          !transaction.getMeta(ySyncPluginKey)?.isChangeOrigin &&
            !transaction.getMeta("suiteChipImport") &&
            transaction.getMeta("uiEvent") !== "paste",
        );
        setFormatting(formattingState(editor));
        if (!transaction.getMeta("docsSlashClosed")) {
          const { $from } = editor.state.selection;
          if (editor.state.selection.empty && $from.parent.isTextblock) {
            const query = slashQuery($from.parent.textBetween(0, $from.parentOffset));
            if (query) {
              const coords = editor.view.coordsAtPos($from.pos);
              setSlash({
                from: $from.pos - query.length,
                to: $from.pos,
                left: Math.min(coords.left, window.innerWidth - 300),
                top: coords.bottom,
                query: query.query,
              });
            } else setSlash(null);
          }
        }
      },
      onSelectionUpdate: ({ editor }) => setFormatting(formattingState(editor)),
      onTransaction: ({ editor, transaction }) => {
        if (transaction.storedMarksSet) setFormatting(formattingState(editor));
      },
      onBlur: () => {
        void runtime.flush();
      },
    },
    [runtime],
  );
  const { note, setNote, noteFormatting } = useActiveNote(editor, history || runtime.readOnly);
  const nameByHand = useAutoTitle(runtime, editor);
  const comments = useDocumentComments(runtime, editor);
  const separateOutline = pageView.phone || (!!comments.sidebar && !roomForBoth);
  const outline = separateOutline ? outlineDialog : sideOutline;
  const setOutline = separateOutline ? setOutlineDialog : setSideOutline;
  useEffect(() => {
    if (!separateOutline) setOutlineDialog(false);
  }, [separateOutline]);
  // Window-level shortcuts read the latest comment controls and history state.
  const commentKeys = useRef({ toggle: comments.toggle, step: comments.step, history });
  commentKeys.current = { toggle: comments.toggle, step: comments.step, history };
  const changeSuggesting = (enabled: boolean) => {
    if (!editor?.isEditable || runtime.readOnly || history) return;
    editor.view.dispatch(
      editor.state.tr.setMeta(suggestionKey, { enabled, author: runtime.session.webId }),
    );
    setSuggesting(enabled);
    focusDocument(editor);
  };
  useEffect(() => {
    setMac(/Mac|iPhone|iPad/.test(navigator.platform));
    // On phones and upright tablets the page needs the room; the outline is one tap away.
    if (narrowScreen()) setSideOutline(false);
    const room = window.matchMedia?.("(min-width: 1481px)");
    if (!room) return;
    const resized = () => setRoomForBoth(room.matches);
    resized();
    room.addEventListener("change", resized);
    return () => room.removeEventListener("change", resized);
  }, []);
  useEffect(() => {
    setTitle(runtime.title);
  }, [runtime.title]);
  useEffect(() => {
    setDocumentTitle(`${title || "Untitled document"} · Docs · Solid Suite`);
  }, [title]);
  useEffect(() => {
    const viewport = window.visualViewport;
    const adjust = () => {
      document.documentElement.dataset.docsKeyboard =
        window.innerHeight - (viewport?.height ?? window.innerHeight) > 100 ? "open" : "closed";
      document.documentElement.style.setProperty(
        "--docs-keyboard-inset",
        `${Math.max(0, window.innerHeight - (viewport?.height ?? window.innerHeight) - (viewport?.offsetTop ?? 0))}px`,
      );
    };
    viewport?.addEventListener("resize", adjust);
    viewport?.addEventListener("scroll", adjust);
    adjust();
    return () => {
      viewport?.removeEventListener("resize", adjust);
      viewport?.removeEventListener("scroll", adjust);
      document.documentElement.style.removeProperty("--docs-keyboard-inset");
      delete document.documentElement.dataset.docsKeyboard;
    };
  }, []);
  useEffect(() => {
    const outsideKeys = (event: KeyboardEvent) => {
      // An open dialog or menu owns the keyboard: nothing moves behind it.
      if (moving || behindOverlay(event)) return;
      if (
        (event.ctrlKey || event.metaKey) &&
        event.altKey &&
        event.shiftKey &&
        event.code === "KeyH"
      ) {
        event.preventDefault();
        setHistory(true);
      }
      const comment = commentKeys.current;
      if (
        !comment.history &&
        (event.ctrlKey || event.metaKey) &&
        event.altKey &&
        !event.shiftKey &&
        event.code === "KeyO" &&
        !event.isComposing &&
        !event.getModifierState("AltGraph")
      ) {
        event.preventDefault();
        setOutline(true);
        requestAnimationFrame(() => {
          headingSearch.current?.focus({ preventScroll: true });
          headingSearch.current?.select();
        });
      }
      const direction = commentNavigationKey(event);
      if (direction && !comment.history) {
        // Next / previous comment works from the document and from the comments pane.
        event.preventDefault();
        comment.step(direction);
      }
      if (
        event.key === "]" &&
        !comment.history &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !(event.target as HTMLElement).closest("input,textarea,select,[contenteditable=true]")
      ) {
        event.preventDefault();
        comment.toggle();
      }
      if (
        event.key === "[" &&
        !comment.history &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !(event.target as HTMLElement).closest("input,textarea,select,[contenteditable=true]")
      ) {
        event.preventDefault();
        setOutline((value) => !value);
      }
    };
    addEventListener("keydown", outsideKeys);
    return () => removeEventListener("keydown", outsideKeys);
  }, [moving, setOutline]);
  useEffect(() => {
    if (!editor) return;
    // A keyboard that comes up shortens the page: keep the line it is for in view.
    const viewport = window.visualViewport;
    let height = viewport?.height ?? 0;
    let frame = 0;
    const resized = () => {
      const next = viewport?.height ?? 0;
      const shorter = next < height;
      height = next;
      if (!shorter || !smallScreen()) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!editor.isDestroyed && editor.isFocused) editor.commands.scrollIntoView();
      });
    };
    viewport?.addEventListener("resize", resized);
    return () => {
      cancelAnimationFrame(frame);
      viewport?.removeEventListener("resize", resized);
    };
  }, [editor]);
  const print = useCallback(() => {
    if (!editor) return;
    printAbort.current?.abort();
    const abort = new AbortController();
    printAbort.current = abort;
    void printDocument(editor.view.dom, abort.signal);
  }, [editor]);
  useEffect(() => {
    let frame: number | undefined;
    if (editor && params.get("print") === "1" && !printed.current) {
      printed.current = true;
      frame = requestAnimationFrame(print);
    }
    // Both entry points belong to this editor, including repeated menu actions.
    return () => {
      printAbort.current?.abort();
      if (frame !== undefined) cancelAnimationFrame(frame);
      printed.current = false;
    };
  }, [editor, params, print]);
  handlers.current.image = (file, transfer) => {
    if (!runtime.online) {
      toast.error("Reconnect to add images");
      return false;
    }
    const message = (transfer?.images.map((image) => image.file) ?? [file])
      .map(validateImage)
      .find(Boolean);
    if (message) {
      toast.error(message);
      return false;
    }
    if (!editor) return false;
    setUndescribed([]);
    void insertPictures(editor, runtime, file, transfer).then((pictures) => {
      if (pictures) setUndescribed(pictures);
      else
        toast.error(
          "We couldn't add the picture, because this document isn't saved yet. Try again.",
        );
    });
    return true;
  };
  handlers.current.transfer = (transfer, position) => {
    try {
      const image = imageTransfer(transfer);
      if (!image) return false;
      if (position !== undefined) editor?.commands.setTextSelection(position);
      return handlers.current.image(image.file, image.rich);
    } catch {
      toast.error("Couldn't read an embedded image. Copy it again or add it as a file.");
      return false;
    }
  };
  handlers.current.key = (event) => {
    if (moving) return false;
    if (
      (event.ctrlKey || event.metaKey) &&
      event.altKey &&
      event.code === "KeyM" &&
      // Windows reports AltGr as Ctrl+Alt; AltGr+M types a character (µ).
      !event.getModifierState("AltGraph") &&
      !history
    ) {
      event.preventDefault();
      comments.add();
      return true;
    }
    if (history) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeHistory();
        return true;
      }
      return false;
    }
    const footnote = footnoteShortcut(event);
    if (footnote && editor) {
      event.preventDefault();
      const beside = footnoteAtCaret(editor);
      if (footnote === "insert" && !runtime.readOnly) addFootnote(editor);
      if (footnote === "go" && beside)
        footnoteStorage(editor).open?.(beside, { type: !runtime.readOnly });
      return true;
    }
    const action = editorShortcut(
      event.key,
      event.ctrlKey || event.metaKey,
      event.shiftKey,
      event.altKey,
    );
    if (runtime.readOnly && action === "link") return false;
    if (action) {
      event.preventDefault();
      if (action === "save") void runtime.forceSave();
      if (action === "find") openFind();
      if (action === "link") setLink(true);
      if (action === "count") setCount(true);
      if (action === "help") setHelp(true);
      return true;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      titleRef.current?.focus();
      return true;
    }
    return false;
  };
  /** In a note Escape goes back to its sign, and comments have no place. */
  const noteKeys = useCallback(
    (event: KeyboardEvent) =>
      !!editorShortcut(event.key, event.ctrlKey || event.metaKey, event.shiftKey, event.altKey) &&
      handlers.current.key(event),
    [],
  );
  const wholeJson = () => (editor ? withFootnotes(editor.getJSON(), runtime.doc) : undefined);
  const { starred, toggle } = useStarred();
  const now = useNow();
  const status = saveStatus(
    runtime.state,
    runtime.localState,
    runtime.online,
    runtime.lastSaved,
    now ?? runtime.lastSaved,
    runtime.readOnly,
    runtime.refused,
  );
  const commitTitle = (value: string) => {
    const committed = value.trim() || "Untitled document";
    if (committed !== runtime.title) runtime.rename(committed);
    else void runtime.flush();
    setTitle(runtime.title);
  };
  const act = async (task: () => Promise<void>) => {
    setBusy(true);
    try {
      await task();
    } catch (cause) {
      toastFailure(cause, "We couldn't complete that action. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  // A copy matters most when the connection is gone, so have what makes one before that.
  useEffect(() => {
    if (editor) void import("../editor/export-document").catch(() => {});
  }, [editor]);
  const opens = {
    link: () => setLink(true),
    image: () => chooseFiles(fileRef.current, { maxBytes: 20 * 1024 * 1024 }),
    find: openFind,
    count: () => setCount(true),
  };
  const controls = useStableHandlers({
    ...opens,
    print,
    comment: comments.add,
    suggest: changeSuggesting,
    details: () => setImageDetails(true),
    saveTemplate: () => setSavingTemplate(true),
    fromTemplate: () => setFromTemplate(true),
    pageSetup: () => setSettingPage(true),
    download: (format: DownloadFormat) =>
      void act(async () => {
        const json = wholeJson();
        if (!json) return;
        const page = runtime.blankPaper ?? readPageSetup(runtime.doc);
        const images = documentImageConsent(runtime);
        const resource = runtime.stored?.url;
        const { downloadDocument } = await import("../editor/export-document");
        const message = await downloadDocument(
          json,
          title,
          format,
          runtime.session,
          resource,
          images,
          page,
        );
        toast.success(message);
      }),
    importFile: () => setImporting(true),
    showHistory: () => setHistory(true),
    nameVersion: () => setNamingVersion(true),
    resolveSuggestions: (accept: boolean) => setResolveAll(accept),
    share: sharing.open,
    copy: () =>
      void act(async () => {
        if (!mayLeave()) return;
        await runtime.flush();
        if (!runtime.stored) return;
        const copy = await copyDocument(
          runtime.store,
          runtime.stored,
          runtime.session,
          wholeJson(),
          { page: runtime.blankPaper ?? readPageSetup(runtime.doc) },
        );
        router.push(`/docs/d/${encodeRef(copy.url)}`);
      }),
    keepCopy: () => {
      if (!mayLeave()) return;
      setBusy(true);
      void runtime
        .keepChangesAsCopy()
        .then(
          (copy) => copy && router.push(`/docs/d/${encodeRef(copy)}`),
          () => toast.error("Couldn't make the copy. Your changes are still on this device."),
        )
        .finally(() => setBusy(false));
    },
    rename: () => {
      titleRef.current?.focus();
      titleRef.current?.select();
    },
    remove: () => {
      if (busy || !mayLeave()) return;
      void act(async () => {
        if (!runtime.stored || !editor) return;
        const { url, data } = runtime.stored;
        setMoving(true);
        try {
          // A flush can leave a retry queued. Never move the last save away
          // from an outstanding edit, or follow a replacement to a new file.
          await runtime.flush();
          if (editor.isDestroyed || runtime.session.active?.() === false) return;
          if (
            !runtime.online ||
            runtime.readOnly ||
            runtime.trashed ||
            runtime.state !== "saved" ||
            runtime.hasUnsentChanges ||
            runtime.conflict ||
            runtime.accessConflict ||
            runtime.refused ||
            runtime.stored?.url !== url ||
            runtime.stored.data?.instanceId !== data?.instanceId
          ) {
            toast.error("Check that your changes are saved before deleting this document.");
            return;
          }
          const document = {
            url,
            title: runtime.title,
            instanceId: data?.instanceId,
            etag: runtime.stored.etag ?? null,
          };
          const moved = await trashDocumentsWithUndo([document], runtime.session, (restored) => {
            const back = restored.get(url);
            if (back) router.push(`/docs/d/${encodeRef(back)}`);
          });
          if (!moved.length) return;
          if (starred.includes(url)) toggle(url);
          if (!editor.isDestroyed) router.push("/docs");
        } finally {
          setMoving(false);
        }
      });
    },
    help: () => setHelp(true),
    setLightPage: page.choose,
    setPageView: pageView.choose,
  });
  // Rendering every menu and button for each letter typed made long documents lag, so the
  // controls are built again only when something they show has changed.
  // biome-ignore lint/correctness/useExhaustiveDependencies: formatting stands for the editor's state
  const actions = useMemo(() => {
    if (editor && note) return noteActions(note, editor, controls);
    const list = editor ? editorActions(editor, controls) : [];
    if (editor?.isActive("image"))
      list.push({
        label: "Alt text and caption",
        icon: ImagePlus,
        keys: "",
        opensControl: true,
        run: controls.details,
      });
    return list;
  }, [editor, note, controls, formatting, noteFormatting]);
  const selectionTool = (label: string) => {
    const action = actions.find((candidate) => candidate.label === label);
    return action && <ToolButton key={label} action={action} mac={mac} />;
  };
  const { online } = runtime;
  const readOnly = runtime.readOnly || moving;
  const draft = !runtime.stored;
  const versionReason = versionDisabledReason(!draft, readOnly, online);
  const menubar = useMemo(
    () =>
      editor && (
        <EditorMenubar
          editor={editor}
          note={note}
          actions={actions}
          mac={mac}
          online={online}
          outline={outline}
          setOutline={setOutline}
          zoom={zoom}
          setZoom={setZoom}
          draft={draft}
          readOnly={readOnly || history}
          versionReason={versionReason}
          suggesting={suggesting}
          lightPage={page.light}
          commentReason={comments.reason}
          shareDisabledReason={sharing.disabledReason}
          setSuggesting={controls.suggest}
          addComment={controls.comment}
          {...controls}
          setLightPage={page.dark ? controls.setLightPage : undefined}
          pageView={{ view: pageView.view, supported: pageView.supported }}
        />
      ),
    [
      editor,
      note,
      actions,
      mac,
      online,
      outline,
      setOutline,
      zoom,
      draft,
      readOnly,
      history,
      versionReason,
      suggesting,
      comments.reason,
      sharing.disabledReason,
      controls,
      page.light,
      page.dark,
      pageView.view,
      pageView.supported,
    ],
  );
  const toolbar = useMemo(
    () =>
      editor &&
      (note ? (
        <FootnoteToolbar
          actions={actions}
          mac={mac}
          back={() => note.commands.keyboardShortcut("Escape")}
        />
      ) : (
        <EditorToolbar
          editor={editor}
          actions={actions}
          mac={mac}
          online={online}
          print={controls.print}
          zoom={zoom}
          setZoom={setZoom}
          comment={{ run: controls.comment, reason: comments.reason }}
          modeControl={
            <SuggestionModeSwitch
              suggesting={suggesting}
              change={controls.suggest}
              done={() => focusDocument(editor)}
            />
          }
        />
      )),
    [editor, note, actions, mac, online, zoom, comments.reason, suggesting, controls],
  );
  const collaboration = runtime.collaboration?.mode ?? "poll";
  const live = useDocumentLive(runtime);
  const connected = !!runtime.stored && online && !readOnly && !runtime.trashed;
  return (
    <div className="docs-editor-shell" data-outline={outline ? "open" : "closed"}>
      <ChipEditorTools editor={editor} session={runtime.session} linkPasted={linkPastedItems} />
      <TemplatePicker
        session={runtime.session}
        app="docs"
        open={fromTemplate}
        onOpenChange={setFromTemplate}
      />
      {settingPage && (
        <PageSetupDialog
          doc={runtime.doc}
          initial={setup}
          save={(next, before) => runtime.setPage(next, before, editor)}
          close={() => setSettingPage(false)}
          done={() => {
            if (editor) focusDocument(editor, { scrollIntoView: false });
          }}
        />
      )}
      {savingTemplate && (
        <SaveTemplateDialog
          session={runtime.session}
          app="docs"
          title={title}
          open
          onOpenChange={setSavingTemplate}
          // Only this document's own assets are copied into the template.
          imagesFrom={runtime.stored ? docContainerUrls(runtime.stored.url).assets : undefined}
          content={async (resource) => {
            const { buildDocument, serializeTurtle } = await import("../lib/model");
            return {
              body: await serializeTurtle(
                buildDocument(resource, {
                  title,
                  body: embedPageSetup(
                    embedFootnotes(editor?.getHTML() ?? "", runtime.doc),
                    runtime.blankPaper ?? readPageSetup(runtime.doc),
                  ),
                  creator: runtime.session.webId,
                }),
              ),
              contentType: "text/turtle",
            };
          }}
        />
      )}

      <AppFrame
        app="docs"
        editor
        sidebar={null}
        context={
          <div className="docs-title-context">
            <Link
              ref={topRef}
              href="/docs"
              className="docs-back"
              aria-label="Back to documents"
              onClick={returnToList}
              onNavigate={(event) => {
                if (!mayLeave()) event.preventDefault();
              }}
            >
              <ArrowLeft className="suite-rtl-mirror" aria-hidden="true" size={20} />
            </Link>
            <span className="docs-title-icon">
              <AppIcon app="docs" size={32} decorative />
            </span>
            <InlineTitle
              title={title}
              readOnly={readOnly || history}
              inputRef={titleRef}
              stage={(value) => {
                setTitle(value);
                nameByHand(value);
                runtime.stageTitle(value);
              }}
              commit={commitTitle}
              done={() => {
                if (editor) focusDocument(editor);
              }}
              cancel={() => topRef.current?.focus()}
            />
            <IconButton
              label={
                runtime.stored && starred.includes(runtime.stored.url)
                  ? "Unstar document"
                  : "Star document"
              }
              variant="ghost"
              className="docs-star"
              aria-pressed={!!runtime.stored && starred.includes(runtime.stored.url)}
              disabled={!runtime.stored}
              onClick={() => runtime.stored && toggle(runtime.stored.url)}
            >
              <Star aria-hidden="true" />
            </IconButton>
          </div>
        }
        actions={
          <>
            <SaveIndicator
              offline={!runtime.online}
              state={
                runtime.trashed || !runtime.online || runtime.localState !== "saved"
                  ? runtime.localState
                  : runtime.state
              }
              status={
                runtime.trashed ? `Moved to trash. ${deviceSaveStatus(runtime.localState)}` : status
              }
              detail={connected ? collabHint(collaboration) : undefined}
            />
            {connected && <CollabNotice mode={collaboration} />}
            <DocumentPresence editor={editor} session={runtime.session} awareness={live} />
            {runtime.state === "failed" && !runtime.conflict && !runtime.refused && (
              <Button variant="link" onClick={() => setWhy(true)}>
                Why?
              </Button>
            )}
            <div className="docs-editing-controls" inert={moving}>
              {!history && comments.controls}
              {sharing.button}
            </div>
          </>
        }
      >
        <div className="docs-editing-controls" inert={moving}>
          <div className="docs-menu-row">
            {menubar}
            {pageView.phone && !history && (
              <IconButton
                label="Show outline"
                variant="ghost"
                aria-haspopup="dialog"
                aria-expanded={outline}
                onClick={() => setOutline(true)}
              >
                <TableOfContents aria-hidden="true" size={18} />
              </IconButton>
            )}
          </div>
        </div>
        {sharing.dialog}
        {importing && editor && (
          <ImportDialog
            replace
            close={() => setImporting(false)}
            run={async (file, progress) => {
              const replace = prepareReplacement(runtime, editor);
              const { convertImport, uploadImportImage } = await import(
                "../editor/import-document"
              );
              const imported = await convertImport(
                file,
                runtime.session,
                async (data, type) => {
                  if (!runtime.online) throw new Error("Reconnect to import images");
                  if (!runtime.stored) {
                    runtime.change(editor.getHTML(), editor.getJSON());
                    await runtime.flush();
                  }
                  if (!runtime.stored)
                    throw new Error("Save this document before importing images");
                  return uploadImportImage(runtime.session, runtime.stored.url, data, type);
                },
                progress,
              );
              const page = runtime.blankPaper ?? readPageSetup(runtime.doc);
              replace(imported.json, imported.page && withFileSetup(page, imported.page));
              return { skipped: imported.skipped, done: () => focusDocument(editor) };
            }}
          />
        )}
        {!runtime.online && <p className="docs-view-only">{status}</p>}
        {runtime.online && runtime.refused && (
          <div className="docs-view-only" role="alert">
            <p>
              You can no longer change this document. What you write is kept on this device, and is
              saved here if you are allowed to change it again.
            </p>
            {runtime.hasUnsentChanges && (
              <Button size="sm" disabled={busy} onClick={controls.keepCopy}>
                Keep my changes as a copy
              </Button>
            )}
          </div>
        )}
        {runtime.readOnly && (
          <div className="docs-view-only">
            <p>
              {openWithAccount
                ? "View only. If its owner made you an editor or a commenter, open it with your account."
                : comments.canPost
                  ? "You can comment. Select some text to add a comment."
                  : comments.offerPost
                    ? "You can read this document. Select text to try adding a comment."
                    : runtime.stored?.url.startsWith(runtime.session.storageUrl)
                      ? "View only. This document was made in an older version of Docs. Make a copy to edit it."
                      : "View only. You can read, copy and download it. Ask its owner if you need to edit."}
            </p>
            {openWithAccount && (
              <Button size="sm" onClick={() => setAskingAccount(true)}>
                Open with your account
              </Button>
            )}
            <Button size="sm" variant="outline" disabled={busy || !online} onClick={controls.copy}>
              Make a copy
            </Button>
          </div>
        )}
        {openWithAccount && runtime.stored && (
          <Dialog open={askingAccount} onOpenChange={setAskingAccount}>
            <DialogContent>
              <DialogTitle>Open with your account</DialogTitle>
              <DialogDescription>
                You can edit or comment if the owner gave you access.
              </DialogDescription>
              <OpenSharedLink
                {...openWithAccount}
                addresses={[runtime.stored.url, docContainerUrls(runtime.stored.url).container]}
                kind="document"
              />
            </DialogContent>
          </Dialog>
        )}
        <div className="docs-editing-controls" inert={moving}>
          {!runtime.readOnly && !history && toolbar}
          {find && editor && !history && (
            <FindBar
              editor={editor}
              documentSearch
              close={() => setFind(false)}
              inputRef={findRef}
            />
          )}
        </div>
        <div className="docs-writing-area" inert={moving}>
          {separateOutline && !history && (
            <OutlineDialog
              open={outline}
              editor={editor}
              inputRef={headingSearch}
              pages={pageView.pages}
              close={() => setOutline(false)}
            />
          )}
          {!separateOutline && outline && !history && (
            <aside className="docs-outline-pane" aria-label="Document outline pane">
              <OutlinePane
                editor={editor}
                inputRef={headingSearch}
                pages={pageView.pages}
                close={() => {
                  setOutline(false);
                  returnToOutline.current = true;
                }}
              />
            </aside>
          )}
          {!pageView.phone && !outline && !history && (
            <div className="docs-outline-show">
              <IconButton
                variant="ghost"
                label="Show outline"
                ref={showOutline}
                onClick={() => setOutline(true)}
              >
                <TableOfContents aria-hidden="true" size={18} />
              </IconButton>
            </div>
          )}
          {editor ? (
            <VersionHistory
              runtime={runtime}
              editor={editor}
              title={title}
              zoom={zoom}
              lightPage={page.light}
              setup={setup}
              pages={pageView.pages}
              open={history}
              moving={moving}
              close={closeHistory}
              naming={namingVersion}
              closeNaming={closeNamingVersion}
              openCopy={(copy) => router.push(`/docs/d/${encodeRef(copy)}`)}
              routed={historyRoute}
              pageHref={runtime.stored ? `${documentPath}/history` : undefined}
              initialVersion={historyRoute ? (params.get("version") ?? undefined) : undefined}
              onSelect={selectVersion}
              nameVersion={() => setNamingVersion(true)}
              footnotes={
                <Footnotes
                  editor={editor}
                  document={runtime.doc}
                  editable={!readOnly && !history}
                  suggesting={suggesting}
                  keys={noteKeys}
                  active={setNote}
                />
              }
            />
          ) : (
            <DocumentSkeleton message="Syncing…" />
          )}
          {!history && comments.sidebar}
        </div>
        {editor && (!readOnly || comments.offerPost) && !history && (
          <BubbleMenu
            editor={editor}
            updateDelay={160}
            className="docs-bubble"
            shouldShow={runtime.readOnly ? offerComment : offerFormatting}
            options={smallScreen() ? BUBBLE_BELOW : BUBBLE_ABOVE}
          >
            <div role="toolbar" aria-label="Selection formatting">
              {runtime.readOnly ? (
                <CommentButton label="Comment" run={controls.comment} reason={comments.reason} />
              ) : editor.isActive("image") ? (
                <>
                  {["Align left", "Align centre", "Align right"].map(selectionTool)}
                  {selectionTool("Link")}
                  <Button variant="ghost" size="sm" onClick={controls.details}>
                    Alt text
                  </Button>
                  <IconButton
                    variant="ghost"
                    size="icon-sm"
                    label="Remove image"
                    onClick={() => editor.chain().focus().deleteSelection().run()}
                  >
                    <Trash2 aria-hidden="true" size={18} />
                  </IconButton>
                </>
              ) : (
                <>
                  <div className="docs-bubble-format">
                    {["Bold", "Italic", "Underline", "Strikethrough", "Highlight"].map(
                      selectionTool,
                    )}
                    <BlockSelect editor={editor} label="Turn into" />
                  </div>
                  {selectionTool("Link")}
                  <CommentButton label="Comment" run={controls.comment} reason={comments.reason} />
                </>
              )}
            </div>
          </BubbleMenu>
        )}
        {editor && !readOnly && !history && !link && (
          <LinkBubble editor={editor} edit={controls.link} />
        )}
        {slash && editor && !history && (
          <SlashMenu
            editor={editor}
            position={slash}
            close={() => setSlash(null)}
            image={opens.image}
          />
        )}
        {editor && !readOnly && !history && (
          <SuggestionPopover editor={editor} session={runtime.session} />
        )}
        {editor && resolveAll !== null && !readOnly && !history && (
          <ResolveAllSuggestions
            editor={editor}
            accept={resolveAll}
            close={() => setResolveAll(null)}
          />
        )}
        {link && editor && (
          <LinkPopover
            editor={note ?? editor}
            session={runtime.session}
            close={() => setLink(false)}
          />
        )}
        {count && editor && (
          <CountPopover
            editor={editor}
            close={() => setCount(false)}
            pinned={pinned}
            setPinned={setPinned}
          />
        )}
        {imageDetails && editor && (
          <ImageUpload
            editor={editor}
            runtime={runtime}
            file={null}
            figure
            close={() => setImageDetails(false)}
          />
        )}
        {!!undescribed.length && editor && !readOnly && !history && (
          <PictureDescription editor={editor} pictures={undescribed} close={describedAll} />
        )}
        {pageView.pages && editor && !history && <PageCount editor={editor} />}
        {pinned && editor && <WordPill editor={editor} open={() => setCount(true)} />}
        <input
          ref={fileRef}
          type="file"
          className="sr-only"
          tabIndex={-1}
          aria-label="Upload image"
          accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml"
          onChange={(event) => {
            const file = event.target.files?.[0];
            // A file picker can leave focus on this hidden control. Return
            // to the writing position now so Tab reaches the description.
            if (file && handlers.current.image(file) && editor) focusDocument(editor);
            event.target.value = "";
          }}
        />
        <Dialog open={help} onOpenChange={setHelp}>
          <DialogContent
            className="docs-shortcuts"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (editor) focusDocument(editor, { scrollIntoView: false });
            }}
          >
            <DialogTitle>Keyboard shortcuts</DialogTitle>
            <DialogDescription>These shortcuts work while you are writing.</DialogDescription>
            <dl>
              {shortcuts.map(([keys, action]) => (
                <div key={keys}>
                  <dt>{action}</dt>
                  <dd>
                    <Kbd>{keyboardLabel(keys, mac)}</Kbd>
                  </dd>
                </div>
              ))}
            </dl>
          </DialogContent>
        </Dialog>
        {runtime.recoveredCopy && (
          <p role="status">
            Your pending edits were saved in{" "}
            <Link href={`/docs/d/${encodeRef(runtime.recoveredCopy)}`}>a separate copy</Link>.
          </p>
        )}
        <Dialog open={!!runtime.conflict} onOpenChange={() => {}}>
          <DialogContent {...conflictFocus}>
            <DialogTitle>This title changed somewhere else</DialogTitle>
            <DialogDescription>
              Choose the title to keep. {deviceSaveStatus(runtime.localState)}.
            </DialogDescription>
            <p>Yours: {runtime.conflict?.localTitle}</p>
            <p>Theirs: {runtime.conflict?.remoteTitle}</p>
            <Button onClick={() => void runtime.resolveTitle(true)}>Keep mine</Button>
            <Button variant="outline" onClick={() => void runtime.resolveTitle(false)}>
              Keep theirs
            </Button>
          </DialogContent>
        </Dialog>
        <Dialog open={why} onOpenChange={setWhy}>
          <DialogContent {...saveErrorFocus}>
            <DialogTitle>Couldn't save</DialogTitle>
            <DialogDescription>
              {deviceSaveStatus(runtime.localState)}. Check your device storage, pod storage and
              edit access, then try again.
            </DialogDescription>
            <Button
              onClick={() => {
                setWhy(false);
                void runtime.flush();
              }}
            >
              Retry
            </Button>
          </DialogContent>
        </Dialog>
      </AppFrame>
    </div>
  );
}
