// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
"use client";
import { docContainerUrls } from "@jeswr/solid-docs/layout";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
} from "@jeswr/suite-ui";
import { DecorationSet } from "@tiptap/pm/view";
import { type Editor, EditorContent, type JSONContent, useEditor } from "@tiptap/react";
import { ySyncPluginKey, yUndoPluginKey, yXmlFragmentToProsemirrorJSON } from "@tiptap/y-tiptap";
import Link from "next/link";
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { useDisplayNames } from "@/lib/profile/use-display-names";
import { copyDocument } from "../editor/copy";
import {
  documentImageConsent,
  documentScopedFetch,
  type ImageConsent,
} from "../editor/document-fetch";
import { baseExtensions } from "../editor/extensions";
import type { DocumentPersistence } from "../editor/persistence";
import { useDialogFocus } from "../hooks/use-dialog-focus";
import type { DocumentNode } from "../lib/diff";
import {
  footnotesAsList,
  footnotesOf,
  withFootnotes,
  writeFootnotes,
} from "../lib/editor/footnotes";
import { type PageSetup, pageMap, readPageSetup, writePageSetup } from "../lib/editor/page-setup";
import { suggestionAction } from "../lib/editor/suggestions";
import { versionDiffDecorations, versionDiffMarks } from "../lib/editor/version-diff";
import { groupVersions } from "../lib/editor/version-groups";
import { versionDisabledReason } from "../lib/editor/versions";
import { type DocumentVersion, DocumentVersionStore, versionError } from "../lib/model/versions";
import { PageCanvas } from "./page-canvas";
import { PageSetupStyle } from "./page-setup";
import { VersionAction } from "./version-action";

export { VersionAction };

const PREVIEW_ATTRIBUTES = {
  role: "textbox",
  "aria-label": "Version preview",
  "aria-readonly": "true",
  tabindex: "0",
};

/** With `compare`, marks what changed from this version to that (current) document. */
export function VersionPreview({
  json: version,
  http,
  images,
  compare,
}: {
  json: JSONContent;
  http: typeof fetch;
  images: ImageConsent;
  compare?: JSONContent | undefined;
}) {
  // Notes are compared like the rest of the text, so they are part of it here.
  const json = useMemo(() => footnotesAsList(version), [version]);
  const preview = useEditor(
    {
      immediatelyRender: false,
      extensions: baseExtensions(http, images),
      content: json,
      editable: false,
      editorProps: { attributes: PREVIEW_ATTRIBUTES },
    },
    [json, http, images],
  );
  const [summary, setSummary] = useState<string>();
  useEffect(() => {
    if (!preview) return;
    let decorations = DecorationSet.empty;
    let message: string | undefined;
    if (compare) {
      try {
        const marks = versionDiffMarks(preview.state.doc, footnotesAsList(compare) as DocumentNode);
        decorations = versionDiffDecorations(preview.state.doc, marks);
        message =
          marks.length === 0
            ? "No changes since this version"
            : marks.length === 1
              ? "1 change since this version"
              : `${marks.length} changes since this version`;
      } catch {
        // The diff library bounds its work; very large rewrites are not compared.
        message = "These versions are too different to compare.";
      }
    }
    preview.setOptions({
      editorProps: { attributes: PREVIEW_ATTRIBUTES, decorations: () => decorations },
    });
    setSummary(message);
  }, [preview, compare]);
  return (
    <>
      {summary && (
        <p role="status" className="docs-diff-summary">
          {summary}
        </p>
      )}
      <EditorContent editor={preview} />
    </>
  );
}

/** The preview owns an independent editor and never attaches a persistence provider. */
export function VersionHistory({
  runtime,
  editor,
  title,
  zoom,
  setup,
  pages = false,
  lightPage = false,
  open,
  close,
  naming,
  closeNaming,
  openCopy,
  pageHref,
  routed = false,
  initialVersion,
  onSelect,
  nameVersion,
  footnotes,
}: {
  runtime: DocumentPersistence;
  editor: Editor;
  /** The notes under the text of the current version. */
  footnotes?: ReactNode;
  title: string;
  zoom: number;
  /** The paper the document is on, and whether it shows as separate sheets. */
  setup?: PageSetup | undefined;
  pages?: boolean;
  /** Keep the page light where the suite is dark. */
  lightPage?: boolean;
  open: boolean;
  close: () => void;
  naming: boolean;
  closeNaming: () => void;
  /** Called with the new document's URL after "Make a copy" from a version. */
  openCopy?: ((url: string) => void) | undefined;
  /** The history page's address; the panel links to it when given. */
  pageHref?: string | undefined;
  /** Rendered as the `/docs/d/[ref]/history` page rather than a panel over the editor. */
  routed?: boolean | undefined;
  /** A version URL to select once the list loads (the page's `?version=` parameter). */
  initialVersion?: string | undefined;
  /** Called when the selection changes, with the version URL or undefined for the current one. */
  onSelect?: ((url: string | undefined) => void) | undefined;
  /** Opens the "Name current version" dialog from the history pane. */
  nameVersion?: (() => void) | undefined;
}) {
  const namingFocus = useDialogFocus();
  const restoreFocus = useDialogFocus();
  const resource = runtime.stored?.url;
  const http = useMemo(
    () => documentScopedFetch(runtime.session, () => resource),
    [runtime.session, resource],
  );
  const store = useMemo(
    () =>
      resource ? new DocumentVersionStore(docContainerUrls(resource).versions, http) : undefined,
    [resource, http],
  );
  const [versions, setVersions] = useState<DocumentVersion[]>([]);
  const displayName = useDisplayNames(
    versions.map((version) => version.creator),
    runtime.session,
  );
  const [selected, setSelected] = useState<DocumentVersion>();
  const [preview, setPreview] = useState<{ content: JSONContent; page: PageSetup }>();
  const displayedPage = open && preview ? preview.page : setup;
  const [error, setError] = useState<string>();
  const [nameError, setNameError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [showChanges, setShowChanges] = useState(false);
  // The current document as it was when the comparison was requested.
  const compare = useMemo(
    () => (showChanges && preview ? withFootnotes(editor.getJSON(), runtime.doc) : undefined),
    [showChanges, preview, editor, runtime.doc],
  );
  const groups = useMemo(() => groupVersions(versions, Date.now()), [versions]);
  const heading = useRef<HTMLHeadingElement>(null);
  const origin = useRef<HTMLElement | null>(null);
  const request = useRef(0);
  // Selected once, when the list first contains it; later list changes never reselect.
  const pending = useRef(initialVersion);
  const reason = versionDisabledReason(!!resource, runtime.readOnly, runtime.online);
  const headingId = useId();
  const nameId = useId();
  useEffect(() => {
    if (!open) return;
    origin.current = document.activeElement as HTMLElement;
    heading.current?.focus();
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        close();
      }
    };
    addEventListener("keydown", onEscape);
    return () => {
      removeEventListener("keydown", onEscape);
      origin.current?.focus();
    };
  }, [open, close]);
  useEffect(() => {
    if (!open) {
      request.current++;
      setSelected(undefined);
      setPreview(undefined);
      setConfirm(false);
      return;
    }
    let active = true;
    setError(undefined);
    if (!store) {
      setError("Save this document to your pod to see its version history.");
      return;
    }
    setLoading(true);
    void store
      .list()
      .then(
        (entries) => {
          if (active) setVersions(entries);
        },
        (cause: unknown) => {
          if (active) setError(versionError(cause));
        },
      )
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [store, open]);
  // Hide editing controls' target while history is open, including the current-version view.
  useEffect(() => {
    editor.setEditable(!runtime.readOnly && !open, false);
    return () => {
      if (!editor.isDestroyed) editor.setEditable(!runtime.readOnly, false);
    };
  }, [editor, open, runtime.readOnly]);
  const choose = async (version: DocumentVersion) => {
    const sequence = ++request.current;
    pending.current = undefined;
    onSelect?.(version.url);
    setSelected(version);
    setPreview(undefined);
    setError(undefined);
    setLoading(true);
    try {
      if (!store || !runtime.stored?.data.instanceId)
        throw new Error(
          "This document's identity is unavailable. Reopen it before previewing versions.",
        );
      const snapshot = await store.load(version, runtime.stored.data.instanceId);
      try {
        const json = withFootnotes(
          yXmlFragmentToProsemirrorJSON(snapshot.getXmlFragment("prosemirror")) as JSONContent,
          snapshot,
        );
        editor.schema.nodeFromJSON(json).check();
        if (sequence === request.current)
          setPreview({ content: json, page: readPageSetup(snapshot) });
      } finally {
        snapshot.destroy();
      }
    } catch (cause) {
      if (sequence === request.current) setError(versionError(cause));
    } finally {
      if (sequence === request.current) setLoading(false);
    }
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: choose is recreated each render; the selection request is driven by the loaded list.
  useEffect(() => {
    const match = versions.find((version) => version.url === pending.current);
    if (open && match) void choose(match);
  }, [versions, open]);
  const nameCurrent = async () => {
    if (reason || busy || !store || !name.trim()) return;
    setBusy(true);
    setNameError(undefined);
    try {
      const version = await store.create(runtime.doc, {
        kind: "named",
        name: name.trim(),
        creator: runtime.session.webId,
      });
      setVersions((prior) => [version, ...prior]);
      setName("");
      closeNaming();
    } catch (cause) {
      setNameError(versionError(cause));
    } finally {
      setBusy(false);
    }
  };
  const copyVersion = async (
    source: NonNullable<typeof runtime.stored>,
    { content, page }: NonNullable<typeof preview>,
  ) => {
    setBusy(true);
    setError(undefined);
    try {
      const copy = await copyDocument(runtime.store, source, runtime.session, content, { page });
      openCopy?.(copy.url);
    } catch {
      setError("We couldn't copy this version. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  const restore = async (
    versions: DocumentVersionStore,
    { content, page }: NonNullable<typeof preview>,
  ) => {
    setBusy(true);
    setError(undefined);
    try {
      // A failed safety snapshot aborts restore without changing the live document.
      await versions.create(runtime.doc, {
        kind: "automatic",
        name: "Before restore",
        creator: runtime.session.webId,
      });
      // Recheck permissions/connectivity after the asynchronous write.
      if (versionDisabledReason(!!runtime.stored, runtime.readOnly, runtime.online))
        throw new Error("Reconnect with edit access before restoring this version.");
      // One Yjs transaction, so collaborators receive the restore atomically. It
      // carries ySyncPluginKey, the origin Collaboration's undo manager tracks
      // (an untagged outer transaction would retag the edit and leave it out of
      // the undo stack). stopCapturing keeps the restore its own undo step.
      const history = yUndoPluginKey.getState(editor.state)?.undoManager;
      history?.addToScope(pageMap(runtime.doc));
      history?.stopCapturing();
      // Tagged so suggesting mode neither blocks nor rewrites a restore.
      runtime.doc.transact(() => {
        writePageSetup(runtime.doc, page);
        writeFootnotes(runtime.doc, footnotesOf(content));
        editor.chain().setMeta(suggestionAction, true).setContent(content).run();
      }, ySyncPluginKey);
      history?.stopCapturing();
      await runtime.flush();
      setConfirm(false);
      close();
    } catch (cause) {
      setConfirm(false);
      setError(versionError(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {displayedPage && <PageSetupStyle setup={displayedPage} />}
      <PageCanvas
        zoom={zoom}
        title={title}
        light={lightPage}
        pages={pages}
        {...(displayedPage ? { setup: displayedPage } : {})}
      >
        <div hidden={open && !!selected}>
          <EditorContent editor={editor} />
          {footnotes}
        </div>
        {open &&
          selected &&
          (preview ? (
            <VersionPreview
              json={preview.content}
              http={http}
              images={documentImageConsent(runtime)}
              compare={compare}
            />
          ) : (
            <p role="status">
              {loading ? "Loading version…" : "This version couldn't be previewed."}
            </p>
          ))}
      </PageCanvas>
      {open && (
        <aside
          className="docs-version-history"
          data-routed={routed || undefined}
          aria-labelledby={headingId}
        >
          <h2 id={headingId} ref={heading} tabIndex={-1}>
            Version history
          </h2>
          <Button variant="outline" onClick={close}>
            {routed ? "Back to document" : "Back to editing"}
          </Button>
          {!routed && pageHref && <Link href={pageHref}>Open version history as a page</Link>}
          {nameVersion && (
            <VersionAction reason={reason} run={nameVersion}>
              Name current version
            </VersionAction>
          )}
          {error && <p role="alert">{error}</p>}
          {loading && <p role="status">Loading versions…</p>}
          <ul aria-label="Document versions">
            <li>
              <button
                type="button"
                aria-current={!selected ? "true" : undefined}
                onClick={() => {
                  request.current++;
                  pending.current = undefined;
                  onSelect?.(undefined);
                  setSelected(undefined);
                  setPreview(undefined);
                  setLoading(false);
                  setError(undefined);
                }}
              >
                Current version
              </button>
            </li>
          </ul>
          {groups.map((group) => (
            <section key={group.key} aria-label={group.label}>
              <h3>{group.label}</h3>
              <ul>
                {group.versions.map((version) => (
                  <li key={version.url}>
                    <button
                      type="button"
                      aria-current={selected?.url === version.url ? "true" : undefined}
                      onClick={() => void choose(version)}
                    >
                      {/* A space after each part keeps the accessible name from running together. */}
                      <span>{version.name ?? "Autosaved"}</span>{" "}
                      <time dateTime={version.created}>
                        {group.key === "named"
                          ? new Date(version.created).toLocaleString(undefined, {
                              dateStyle: "medium",
                              timeStyle: "short",
                            })
                          : new Date(version.created).toLocaleTimeString([], {
                              timeStyle: "short",
                            })}
                      </time>{" "}
                      <small title={version.creator} aria-description={version.creator}>
                        {displayName(version.creator)}
                      </small>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {selected && (
            <div className="docs-version-actions">
              <Button
                variant="outline"
                aria-pressed={showChanges}
                aria-disabled={!preview}
                onClick={() => {
                  if (preview) setShowChanges((shown) => !shown);
                }}
              >
                Show changes
              </Button>
              <VersionAction reason={reason} busy={busy || !preview} run={() => setConfirm(true)}>
                Restore this version
              </VersionAction>
              {runtime.stored && preview && (
                <VersionAction
                  reason={runtime.online ? undefined : "Reconnect to make a copy"}
                  busy={busy}
                  run={() =>
                    void copyVersion(runtime.stored as NonNullable<typeof runtime.stored>, preview)
                  }
                >
                  Make a copy
                </VersionAction>
              )}
            </div>
          )}
        </aside>
      )}
      <Dialog
        open={naming}
        onOpenChange={() => {
          setNameError(undefined);
          closeNaming();
        }}
      >
        <DialogContent {...namingFocus}>
          <DialogTitle>Name current version</DialogTitle>
          <DialogDescription>Save a named snapshot of this document.</DialogDescription>
          <label htmlFor={nameId}>Version name</label>
          <Input
            id={nameId}
            value={name}
            maxLength={200}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void nameCurrent();
            }}
          />
          {nameError && <p role="alert">{nameError}</p>}
          <VersionAction reason={reason} busy={busy || !name.trim()} run={() => void nameCurrent()}>
            Save version
          </VersionAction>
          <Button
            variant="outline"
            onClick={() => {
              setNameError(undefined);
              closeNaming();
            }}
          >
            Cancel
          </Button>
        </DialogContent>
      </Dialog>
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent {...restoreFocus}>
          <DialogTitle>Restore this version?</DialogTitle>
          <DialogDescription>
            This replaces the current content for everyone. A “Before restore” version will save
            your current content first.
          </DialogDescription>
          {store && preview && (
            <VersionAction reason={reason} busy={busy} run={() => void restore(store, preview)}>
              Restore
            </VersionAction>
          )}
          <Button variant="outline" onClick={() => setConfirm(false)}>
            Cancel
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}
