// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6.1-Sol
"use client";

import { imageBlobUrl, mediaBlobUrl, pdfBlobUrl } from "@jeswr/suite-ui/blob-url";
/**
 * File preview (04-drive §2.7, §4.6): the full-screen preview dialog over a
 * listing (←/→ step through the folder's files) and the same viewer as a page
 * on a direct load of `/drive/p/[ref]`. The body picks a renderer by content
 * type; typed RDF shows a readable summary until DS-12 `TypedView` lands.
 */

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  IconButton,
  Skeleton,
} from "@jeswr/suite-ui";
import type { Quad } from "@rdfjs/types";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Info,
  Star,
  Table2,
  X,
} from "lucide-react";
import Link from "next/link";
import {
  type MouseEventHandler,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { encodeRef } from "@/lib/refs";
import { AppHeading } from "@/shell/app-frame";
import type { DriveClient, DriveItem } from "../lib/client/client";
import { resolveContentType } from "../lib/files/resolve-content-type";
import { decodePreviewText } from "../lib/files/text";
import { parseCsvPreview, previewKind } from "../lib/view/view";
import { useDrive } from "../state/drive-context";
import { useOpenWithDocs } from "../state/open-with-docs";
import { useOpenWithSheets } from "../state/open-with-sheets";
import { useLiveResource, useResourceVersion } from "../state/resource";
import { useRecordSharedOpen } from "../state/shared";
import { captureDriveFocusRemoval, useDriveActions, useDriveUi } from "../state/ui";
import { DetailsPane } from "./details";
import { ItemIcon } from "./item-icon";
import { NativePdfHandoff } from "./native-pdf";
import { OpenWithButton } from "./open-with-button";
import { ProtectionBanner } from "./protection-banner";
import { type PreviewText, TextPreview } from "./text-preview";

const TEXT_LIMIT = 1024 * 1024;
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";

type Loaded =
  | { status: "office"; text: string; format: string }
  | { status: "loading" }
  | { status: "error" }
  | { status: "blob"; url: string }
  | ({ status: "text" } & PreviewText)
  | { status: "rdf"; quads: Quad[] }
  // The native shell hands PDFs to the platform viewer instead of reading them here (E5).
  | { status: "handoff" };

const LABELS: Record<string, string> = {
  fn: "Name",
  hasEmail: "Email",
  hasTelephone: "Phone",
  "organization-name": "Organization",
  hasAddress: "Address",
  note: "Note",
  title: "Title",
  name: "Name",
};

/** A readable label for a vocabulary term (types and properties). */
function termLabel(iri: string): string {
  const tail = iri.split(/[#/]/).filter(Boolean).pop() ?? iri;
  return (
    (Object.hasOwn(LABELS, tail) ? LABELS[tail] : undefined) ??
    tail
      .replace(/[-_]/g, " ")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/^./, (c) => c.toUpperCase())
  );
}

function filePreviewKind(item: DriveItem) {
  // SVG is safe in an image element, which does not execute its scripts.
  return resolveContentType(item.name, item.contentType) === "image/svg+xml"
    ? "image"
    : previewKind(item.contentType, item.name);
}

/** A readable value for an object IRI: contact schemes lose their prefix. */
function valueLabel(iri: string): string {
  const contact = /^(?:mailto|tel):(.+)$/i.exec(iri);
  if (contact?.[1]) {
    try {
      return decodeURIComponent(contact[1]);
    } catch {
      return iri;
    }
  }
  return termLabel(iri);
}

function useLoadedFile(
  client: DriveClient,
  item: DriveItem,
  metadataStatus: "loading" | "ready" | "error" | undefined,
): { state: Loaded; reload: () => void } {
  const kind = filePreviewKind(item);
  const handoff = kind === "pdf" && process.env.NEXT_PUBLIC_SUITE_TARGET === "native";
  const recordOpen = useRecordSharedOpen();
  // Strong metadata validators decide whether folder invalidation changed bytes.
  const version = useResourceVersion(
    item.etag && metadataStatus !== undefined ? undefined : item.url,
  );
  const [state, setState] = useState<Loaded>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => setAttempt((current) => current + 1), []);
  // The body is keyed by URL + activation. Metadata refreshes can reload bytes,
  // but only the first successful load in this opening writes the preference.
  const recorded = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: metadata and version invalidate the resource bytes
  useEffect(() => {
    let live = true;
    let objectUrl: string | undefined;
    setState({ status: "loading" });
    if (metadataStatus === "loading") return;
    if (item.protectionRequired) {
      setState({ status: "error" });
      return;
    }
    const recordOnce = (current: DriveItem) => {
      if (recorded.current) return;
      recorded.current = true;
      recordOpen(current);
    };
    if (kind === "none" || handoff) {
      setState(handoff ? { status: "handoff" } : { status: "error" });
      // Unsupported formats still count as opened when their metadata is accessible.
      if (metadataStatus === "ready") recordOnce(item);
      else if (metadataStatus === undefined)
        void client.stat(item.url).then(
          (current) => {
            if (live) recordOnce(current);
          },
          () => undefined,
        );
      return () => {
        live = false;
      };
    }
    const controller = new AbortController();
    const run = async (): Promise<Loaded> => {
      if (kind === "docx" || kind === "xlsx" || kind === "pptx") {
        const { OFFICE_LIMIT, officePreview } = await import("../lib/preview/office");
        controller.signal.throwIfAborted();
        const blob = await client.readLimited(item.url, OFFICE_LIMIT, {
          signal: controller.signal,
        });
        if (!blob) return { status: "error" };
        const text = await officePreview(kind, new Uint8Array(await blob.arrayBuffer()));
        return { status: "office", text, format: kind };
      }
      if (kind === "rdf") {
        const result = await client.readRdf(item.url);
        return result ? { status: "rdf", quads: [...result.dataset] } : { status: "error" };
      }
      const type = resolveContentType(item.name, item.contentType);
      const editableType = type === "text/plain" || type === "text/markdown";
      const versioned = editableType ? await client.readVersion(item.url) : undefined;
      const blob = versioned ? versioned.body : await client.read(item.url);
      if (kind === "text" || kind === "markdown" || kind === "csv") {
        const slice = blob.size > TEXT_LIMIT ? blob.slice(0, TEXT_LIMIT) : blob;
        return {
          status: "text",
          ...decodePreviewText(
            new Uint8Array(await slice.arrayBuffer()),
            versioned?.contentType ?? blob.type,
          ),
          truncated: blob.size > TEXT_LIMIT,
          etag: versioned?.etag,
          writable: versioned?.writable,
          verifyHeaders: versioned?.verifyHeaders,
          discovery: versioned?.discovery,
          contentType: (blob.type || type)?.split(";")[0]?.trim().toLowerCase(),
        } as const;
      }
      let url: string;
      if (kind === "pdf") {
        if ((await blob.slice(0, 5).text()) !== "%PDF-") return { status: "error" } as const;
        url = pdfBlobUrl(blob);
      } else {
        // The listing and GET may disagree; a file of another type rejects here and shows
        // "Can't preview this file".
        url = kind === "image" ? await imageBlobUrl(blob) : mediaBlobUrl(blob);
      }
      // An abandoned read must not keep a URL after its cleanup has run.
      if (!live) {
        URL.revokeObjectURL(url);
        return { status: "loading" } as const;
      }
      objectUrl = url;
      return { status: "blob", url } as const;
    };
    run().then(
      (loaded) => {
        if (!live) return;
        if (loaded.status !== "error" && loaded.status !== "loading") recordOnce(item);
        setState(loaded);
      },
      () => live && setState({ status: "error" }),
    );
    return () => {
      live = false;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [
    client,
    item.url,
    item.etag,
    item.size,
    item.contentType,
    kind,
    handoff,
    version,
    recordOpen,
    metadataStatus,
    item.protectionRequired,
    attempt,
  ]);
  return { state, reload };
}

function RdfSummary({ quads }: { quads: Quad[] }) {
  const subjects = useMemo(() => {
    const map = new Map<string, Quad[]>();
    for (const quad of quads) {
      const key = quad.subject.value;
      map.set(key, [...(map.get(key) ?? []), quad]);
    }
    return [...map.entries()];
  }, [quads]);
  if (subjects.length === 0) return <p className="drv-preview-note">This data file is empty.</p>;
  return (
    <div className="drv-rdf">
      {subjects.map(([subject, statements]) => {
        const types = statements
          .filter((q) => q.predicate.value === RDF_TYPE)
          .map((q) => termLabel(q.object.value));
        const rest = statements.filter((q) => q.predicate.value !== RDF_TYPE);
        return (
          <section key={subject} className="drv-rdf-card">
            <h2>{types.length > 0 ? types.join(", ") : "Item"}</h2>
            <dl>
              {rest.map((quad) => (
                <div key={`${quad.predicate.value}|${quad.object.value}`}>
                  <dt>{termLabel(quad.predicate.value)}</dt>
                  <dd>
                    {quad.object.termType === "Literal"
                      ? quad.object.value
                      : valueLabel(quad.object.value)}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        );
      })}
    </div>
  );
}

export function PreviewBody({
  item,
  metadataStatus,
}: {
  item: DriveItem;
  metadataStatus?: "loading" | "ready" | "error";
}) {
  const { client, session } = useDrive();
  const actions = useDriveActions();
  const { state: loaded, reload } = useLoadedFile(client, item, metadataStatus);
  const [textEditing, setTextEditing] = useState(false);
  const kind = filePreviewKind(item);
  if (item.protectionRequired) return <ProtectionBanner key={item.url} item={item} />;
  const type = resolveContentType(item.name, item.contentType);
  const textType = type === "text/plain" || type === "text/markdown";
  if (textType || textEditing)
    return (
      <TextPreview
        key={`${session.webId}:${item.url}`}
        item={item}
        value={loaded.status === "text" ? loaded : undefined}
        reload={reload}
        onEditingChange={setTextEditing}
        resourceChanged={!textType}
        fallback={
          loaded.status === "loading" ? (
            <Skeleton className="drv-preview-skeleton" aria-label="Loading preview" />
          ) : (
            <div className="drv-state">
              <h2>Can't preview this file</h2>
              <Button onClick={() => void actions.download(item)}>Download</Button>
            </div>
          )
        }
      />
    );
  if (loaded.status === "loading")
    return <Skeleton className="drv-preview-skeleton" aria-label="Loading preview" />;
  if (loaded.status === "error") {
    return (
      <div className="drv-state">
        <div className="drv-state-icon" aria-hidden="true">
          <ItemIcon item={item} size={48} />
        </div>
        <h2>Can't preview this file</h2>
        {/\.(docx?|xlsx?|pptx?|docm|xlsm|pptm)$/i.test(item.name) && (
          <p>
            Only readable DOCX, XLSX and PPTX files up to 8 MB support local preview. Download this
            file to open it in another app.
          </p>
        )}
        <Button onClick={() => void actions.download(item)}>
          <Download aria-hidden="true" size={16} /> Download
        </Button>
      </div>
    );
  }
  if (loaded.status === "office")
    return (
      <div className="drv-preview-scroll">
        <p className="drv-preview-note">
          Read-only text preview · Converted on this device · Up to 100,000 characters
          {loaded.format === "xlsx"
            ? " · First 5 sheets, 100 rows and 26 columns per sheet"
            : loaded.format === "pptx"
              ? " · First 30 slide files in number order"
              : ""}
        </p>
        <pre className="drv-preview-text">{loaded.text}</pre>
      </div>
    );
  if (loaded.status === "rdf") return <RdfSummary quads={loaded.quads} />;
  if (loaded.status === "handoff") return <NativePdfHandoff key={item.url} item={item} />;
  if (loaded.status === "text") {
    const note = loaded.truncated ? (
      <p className="drv-preview-note">Showing the first 1 MB.</p>
    ) : null;
    if (kind === "csv") {
      const parsed = parseCsvPreview(loaded.text);
      const [header, ...rows] = parsed.rows;
      return (
        <div className="drv-preview-scroll">
          <table className="drv-csv">
            {header ? (
              <thead>
                <tr>
                  {header.map((cell, index) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: columns are positional
                    <th key={index} scope="col">
                      {cell}
                    </th>
                  ))}
                </tr>
              </thead>
            ) : null}
            <tbody>
              {rows.map((row, r) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: rows are positional
                <tr key={r}>
                  {row.map((cell, c) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: cells are positional
                    <td key={c}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {note}
          {parsed.truncated ? (
            <p className="drv-preview-note">
              CSV preview truncated (up to 200 rows, 100 columns and 10,000 cells).
            </p>
          ) : null}
        </div>
      );
    }
    return (
      <div className="drv-preview-scroll">
        <pre className="drv-preview-text">{loaded.text}</pre>
        {note}
      </div>
    );
  }
  switch (kind) {
    case "image":
      // biome-ignore lint/performance/noImgElement: blob URLs bypass the Next image loader
      return <img className="drv-preview-image" src={loaded.url} alt={item.name} />;
    case "pdf":
      // Chromium blocks its native PDF viewer in sandboxed frames. The loader
      // verifies the PDF signature and forces application/pdf before creating this URL.
      return <iframe className="drv-preview-frame" src={loaded.url} title={item.name} />;
    case "audio":
      // biome-ignore lint/a11y/useMediaCaption: user files have no caption track
      return <audio controls src={loaded.url} />;
    default:
      // biome-ignore lint/a11y/useMediaCaption: user files have no caption track
      return <video className="drv-preview-image" controls src={loaded.url} />;
  }
}

function PreviewHeader({
  item,
  leading,
  trailing,
  onDetails,
  detailsOpen,
}: {
  item: DriveItem;
  leading?: ReactNode;
  trailing?: ReactNode;
  onDetails?: MouseEventHandler<HTMLButtonElement>;
  detailsOpen?: boolean;
}) {
  const actions = useDriveActions();
  const ui = useDriveUi();
  const starred = actions.starred.has(item.url);
  const docs = useOpenWithDocs(item);
  const sheets = useOpenWithSheets(item);
  return (
    <header className="drv-preview-header">
      {leading}
      <ItemIcon item={item} size={24} />
      <span className="drv-preview-title">{item.name}</span>
      <div className="drv-preview-actions">
        <OpenWithButton
          control={docs}
          name="Docs"
          icon={<FileText aria-hidden="true" size={16} />}
        />
        <OpenWithButton
          control={sheets}
          name="Sheets"
          icon={<Table2 aria-hidden="true" size={16} />}
        />
        <IconButton label="Download" variant="ghost" onClick={() => void actions.download(item)}>
          <Download aria-hidden="true" size={18} />
        </IconButton>
        <IconButton
          label={starred ? "Remove star" : "Star"}
          variant="ghost"
          aria-pressed={starred}
          onClick={() => actions.toggleStar([item])}
        >
          <Star aria-hidden="true" size={18} fill={starred ? "currentColor" : "none"} />
        </IconButton>
        <IconButton
          label="Details"
          variant="ghost"
          aria-expanded={detailsOpen}
          onClick={
            onDetails ??
            (() => {
              ui.setDetailsItems([item]);
              ui.setDetailsOpen((open) => !open);
            })
          }
        >
          <Info aria-hidden="true" size={18} />
        </IconButton>
        {trailing}
      </div>
    </header>
  );
}

/** Native and ARIA controls own their keys, including media controls in shadow trees. */
function isInteractiveKey(event: KeyboardEvent): boolean {
  return event
    .composedPath()
    .some(
      (target) =>
        target instanceof Element &&
        target.closest(
          'audio, video, input, select, textarea, button, a[href], [contenteditable]:not([contenteditable="false"]), [role="slider"], [role="spinbutton"], [role="combobox"], [role="textbox"], [role="listbox"], [role="menu"], [role="tree"]',
        ),
    );
}

/** Escape belongs only to editors, media controls and open native popups. */
function consumesEscape(event: KeyboardEvent): boolean {
  return event.composedPath().some((target) => {
    if (!(target instanceof Element)) return false;
    if (
      target.closest(
        'audio, video, input, select, textarea, [data-drive-text-editor], [contenteditable]:not([contenteditable="false"]), [role="combobox"], [role="listbox"], [role="menu"], dialog[open]',
      )
    )
      return true;
    // Older browsers may not support native popovers.
    try {
      return target.closest(":popover-open") !== null;
    } catch {
      return false;
    }
  });
}

/** The preview over a listing; ←/→ step through the listing's files. */
export function PreviewDialog() {
  const { preview, setPreview } = useDriveUi();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsTrigger = useRef<HTMLElement | null>(null);
  const restoreFocus = useRef<ReturnType<typeof captureDriveFocusRemoval> | undefined>(undefined);
  const { item, status } = useLiveResource(preview?.items[preview.index], preview?.activationId);
  useEffect(() => {
    if (!preview) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isInteractiveKey(event)) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      const delta = event.key === "ArrowLeft" ? -1 : 1;
      const index = preview.index + delta;
      if (index < 0 || index >= preview.items.length) return;
      event.preventDefault();
      setPreview({ ...preview, index });
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [preview, setPreview]);
  if (!preview || !item) return null;
  const step = (delta: number) => setPreview({ ...preview, index: preview.index + delta });
  return (
    <Dialog open onOpenChange={(open) => !open && setPreview(undefined)}>
      <DialogContent
        className="drv-preview-dialog"
        onEscapeKeyDown={(event) => {
          // Radix handles Escape during document capture, before React's key handlers.
          if (consumesEscape(event)) event.preventDefault();
        }}
        showCloseButton={false}
        onOpenAutoFocus={(event) => {
          restoreFocus.current = captureDriveFocusRemoval();
          // Focus the viewer, not the first toolbar button (its tooltip would cover the header).
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus();
        }}
        onCloseAutoFocus={(event) => {
          // Return focus to the previewed file's row so list shortcuts keep working.
          event.preventDefault();
          restoreFocus.current?.(item.url);
        }}
      >
        <DialogTitle className="sr-only">{item.name}</DialogTitle>
        <DialogDescription className="sr-only">
          File {preview.index + 1} of {preview.items.length}. Use the arrow keys for the previous or
          next file.
        </DialogDescription>
        <PreviewHeader
          item={item}
          detailsOpen={detailsOpen}
          onDetails={(event) => {
            detailsTrigger.current = event.currentTarget;
            setDetailsOpen((open) => !open);
          }}
          trailing={
            <IconButton label="Close" variant="ghost" onClick={() => setPreview(undefined)}>
              <X aria-hidden="true" size={18} />
            </IconButton>
          }
        />
        <div className="drv-preview-content">
          <div className="drv-preview-body">
            {preview.index > 0 ? (
              <IconButton
                label="Previous file"
                className="drv-preview-nav"
                data-side="prev"
                variant="secondary"
                onClick={() => step(-1)}
              >
                <ChevronLeft className="suite-rtl-mirror" aria-hidden="true" size={20} />
              </IconButton>
            ) : null}
            <PreviewBody
              key={`${preview.activationId ?? ""}:${item.url}`}
              item={item}
              metadataStatus={status}
            />
            {preview.index < preview.items.length - 1 ? (
              <IconButton
                label="Next file"
                className="drv-preview-nav"
                data-side="next"
                variant="secondary"
                onClick={() => step(1)}
              >
                <ChevronRight className="suite-rtl-mirror" aria-hidden="true" size={20} />
              </IconButton>
            ) : null}
          </div>
          {detailsOpen ? (
            <aside className="drv-preview-details" aria-label="Details">
              <DetailsPane
                items={[item]}
                onClose={() => {
                  setDetailsOpen(false);
                  detailsTrigger.current?.focus();
                }}
              />
            </aside>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Direct load of `/drive/p/[ref]`: the viewer as a page with a way back. */
export function PreviewPage({
  item: initial,
  parent,
}: {
  item: DriveItem;
  parent: string | undefined;
}) {
  const { driveRoot } = useDrive();
  const { mayLeavePreview } = useDriveUi();
  const { item = initial, status } = useLiveResource(initial);
  const back = !parent || parent === driveRoot ? "/drive/my" : `/drive/f/${encodeRef(parent)}`;
  return (
    <section
      className="drv-preview-page"
      data-drive-preview
      aria-label="File preview"
      tabIndex={-1}
    >
      <AppHeading className="sr-only">{item.name}</AppHeading>
      <PreviewHeader
        item={item}
        leading={
          <Link
            href={back}
            className="drv-back"
            aria-label="Back to folder"
            onClick={(event) => {
              if (!mayLeavePreview()) event.preventDefault();
            }}
          >
            <ArrowLeft className="suite-rtl-mirror" aria-hidden="true" size={18} />
          </Link>
        }
      />
      <div className="drv-preview-body">
        <PreviewBody key={item.url} item={item} metadataStatus={status} />
      </div>
    </section>
  );
}
