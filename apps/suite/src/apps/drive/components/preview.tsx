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
  Music,
  Presentation,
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
import { UnplayableMedia } from "@/components/unplayable-media";
import { encodeRef } from "@/lib/refs";
import { AppHeading } from "@/shell/app-frame";
import { useOnline } from "@/shell/lib/use-online";
import type { PodSession } from "../../../lib/session/pod-session";
import type { DriveClient, DriveItem } from "../lib/client/client";
import { whenMade } from "../lib/client/source-operations";
import { resolveContentType } from "../lib/files/resolve-content-type";
import { decodePreviewText } from "../lib/files/text";
import { indentJson } from "../lib/preview/json";
import type { ZipEntry } from "../lib/preview/zip";
import { formatSize, type PreviewKind, parseCsvPreview, previewKind } from "../lib/view/view";
import { useDrive } from "../state/drive-context";
import { useOpenWithDocs } from "../state/open-with-docs";
import { useOpenWithMusic } from "../state/open-with-music";
import { useOpenWithSheets } from "../state/open-with-sheets";
import { useOpenWithSlides } from "../state/open-with-slides";
import { forgetPictures, readAhead, takePicture } from "../state/picture-cache";
import { savedFile } from "../state/pins";
import { useLiveResource, useResourceVersion } from "../state/resource";
import { isUnreachable } from "../state/saved-listings";
import { useRecordSharedOpen } from "../state/shared";
import { peekThumbnail } from "../state/thumbnails";
import { captureDriveFocusRemoval, useDriveActions, useDriveUi } from "../state/ui";
import { DetailsPane } from "./details";
import { ImageStage } from "./image-stage";
import { ItemIcon } from "./item-icon";
import { NativePdfHandoff } from "./native-pdf";
import { OpenWithButton } from "./open-with-button";
import { ProtectionBanner } from "./protection-banner";
import { type PreviewText, TextPreview } from "./text-preview";
import { Thumbnail } from "./thumbnail";

const TEXT_LIMIT = 1024 * 1024;
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";

type Loaded =
  | { status: "office"; text: string; format: string }
  | { status: "loading" }
  | { status: "error" }
  | { status: "blob"; url: string; blob: Blob }
  | ({ status: "text" } & PreviewText)
  | { status: "rdf"; quads: Quad[] }
  | { status: "zip"; entries: readonly ZipEntry[]; total: number }
  // The native shell hands PDFs to the platform viewer instead of reading them here (E5).
  | { status: "handoff" };

/** Safari and other WebKit browsers apply this site's ban on being framed to its own blob frames. */
const framesNoBlobs = () => navigator.vendor.startsWith("Apple");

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

function filePreviewKind(item: DriveItem): PreviewKind | "zip" {
  if (
    resolveContentType(item.name, item.contentType) === "application/zip" ||
    (/\.zip$/i.test(item.name) && previewKind(item.contentType, item.name) === "none")
  )
    return "zip";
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

/**
 * The same client, reading the copy a person saved on this device when there is no connection. The
 * copy is for looking at only: it says nothing about versions, so it can't be saved over the file.
 */
function readingSaved(client: DriveClient, session: PodSession): DriveClient {
  const orSaved = async <T,>(url: string, read: Promise<T>, use: (copy: Blob) => T): Promise<T> => {
    try {
      return await read;
    } catch (error) {
      if (!isUnreachable(error)) throw error;
      const copy = await savedFile(session, url).catch(() => undefined);
      if (!copy) throw error;
      return use(copy);
    }
  };
  return {
    ...client,
    read: (url) => orSaved(url, client.read(url), (copy) => copy),
    readLimited: (url, limit, options) =>
      orSaved(url, client.readLimited(url, limit, options), (copy) =>
        copy.size > limit ? undefined : copy,
      ),
  };
}

function useLoadedFile(
  pod: DriveClient,
  item: DriveItem,
  metadataStatus: "loading" | "ready" | "error" | undefined,
): { state: Loaded; reload: () => void } {
  const { session } = useDrive();
  const client = useMemo(() => readingSaved(pod, session), [pod, session]);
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
      await whenMade(item.url, controller.signal);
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
      if (kind === "zip") {
        const { ZIP_LIMIT, zipEntries } = await import("../lib/preview/zip");
        controller.signal.throwIfAborted();
        const blob = await client.readLimited(item.url, ZIP_LIMIT, {
          signal: controller.signal,
        });
        if (!blob) return { status: "error" };
        return { status: "zip", ...zipEntries(new Uint8Array(await blob.arrayBuffer())) };
      }
      if (kind === "rdf") {
        const result = await client.readRdf(item.url);
        return result ? { status: "rdf", quads: [...result.dataset] } : { status: "error" };
      }
      const type = resolveContentType(item.name, item.contentType);
      const editableType = type === "text/plain" || type === "text/markdown";
      const versioned = editableType
        ? await client.readVersion(item.url).catch((error: unknown) => {
            if (!isUnreachable(error)) throw error;
            return undefined;
          })
        : undefined;
      const ahead = kind === "image" ? await takePicture(pod, item.url, item.etag) : undefined;
      const blob = versioned ? versioned.body : (ahead ?? (await client.read(item.url)));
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
      return { status: "blob", url, blob } as const;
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
  onStep,
}: {
  item: DriveItem;
  metadataStatus?: "loading" | "ready" | "error";
  /** Go to the next or previous file, when there is one that way. */
  onStep?: (delta: 1 | -1) => void;
}) {
  const { client, session } = useDrive();
  const actions = useDriveActions();
  const online = useOnline();
  const { state: loaded, reload } = useLoadedFile(client, item, metadataStatus);
  const [textEditing, setTextEditing] = useState(false);
  const [undrawable, setUndrawable] = useState<string>();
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
        loading={loaded.status === "loading"}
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
  if (loaded.status === "loading" && kind === "image") {
    // The listing's small picture stands in, at the size the full one will have.
    const small = peekThumbnail(client, item);
    if (small?.kind === "image")
      return <ImageStage key="stage" loading src={small.url} name={item.name} onStep={onStep} />;
  }
  if (loaded.status === "loading")
    return <Skeleton className="drv-preview-skeleton" aria-label="Loading preview" />;
  // Some pictures, such as an iPhone's HEIC, only open in some browsers; a damaged one opens in none.
  if (loaded.status === "error" && !online)
    return (
      <div className="drv-state">
        <div className="drv-state-icon" aria-hidden="true">
          <ItemIcon item={item} size={48} />
        </div>
        <h2>You're offline</h2>
        <p>This file isn't saved on this device. It opens here once you're connected.</p>
      </div>
    );
  if (loaded.status === "error" || (loaded.status === "blob" && loaded.url === undrawable)) {
    return (
      <div className="drv-state">
        <div className="drv-state-icon" aria-hidden="true">
          <ItemIcon item={item} size={48} />
        </div>
        <h2>Can't preview this file</h2>
        {loaded.status === "blob" && (
          <p>
            {process.env.NEXT_PUBLIC_SUITE_TARGET === "native"
              ? "This device can't show the picture. The file may be damaged or in an unsupported format. Save it to try another app."
              : "This browser can't show the picture. It may be a kind this browser doesn't know, or the file may be damaged. Download it to open it in another app."}
          </p>
        )}
        {/\.(docx?|xlsx?|pptx?|docm|xlsm|pptm)$/i.test(item.name) && (
          <p>
            Only readable DOCX, XLSX and PPTX files up to 8 MB support local preview.{" "}
            {process.env.NEXT_PUBLIC_SUITE_TARGET === "native" ? "Save" : "Download"} this file to
            open it in another app.
          </p>
        )}
        <Button onClick={() => void actions.download(item)}>
          <Download aria-hidden="true" size={16} />{" "}
          {process.env.NEXT_PUBLIC_SUITE_TARGET === "native" ? "Save" : "Download"}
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
  if (loaded.status === "zip") return <ZipContents {...loaded} />;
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
        <div className="drv-preview-scroll drv-csv-scroll">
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
                    <td key={c} data-number={isNumber(cell) || undefined}>
                      {cell}
                    </td>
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
        <pre className="drv-preview-text drv-code">
          {loaded.contentType?.includes("json") ? indentJson(loaded.text) : loaded.text}
        </pre>
        {note}
      </div>
    );
  }
  switch (kind) {
    case "image":
      return (
        <ImageStage
          key="stage"
          src={loaded.url}
          name={item.name}
          onStep={onStep}
          onUndrawable={setUndrawable}
        />
      );
    case "pdf":
      // Chromium blocks its native PDF viewer in sandboxed frames. The loader
      // verifies the PDF signature and forces application/pdf before creating this URL.
      // Phones have no viewer for it to use, and would show an empty frame.
      return navigator.pdfViewerEnabled === false || framesNoBlobs() ? (
        <div className="drv-preview-card">
          <ItemIcon item={item} size={48} />
          <h2>{item.name}</h2>
          <Button asChild>
            <a href={loaded.url} target="_blank" rel="noopener">
              Open PDF
            </a>
          </Button>
        </div>
      ) : (
        <iframe className="drv-preview-frame" src={loaded.url} title={item.name} />
      );
    default:
      return (
        <MediaPreview
          key={loaded.url}
          item={item}
          kind={kind === "audio" ? "audio" : "video"}
          file={loaded}
        />
      );
  }
}

const isNumber = (cell: string) => /^[-+£$€]?\d[\d,. ]*%?$/.test(cell.trim());

function MediaPreview({
  item,
  kind,
  file,
}: {
  item: DriveItem;
  kind: "video" | "audio";
  file: Extract<Loaded, { status: "blob" }>;
}) {
  const { session } = useDrive();
  const [state, setState] = useState<"waiting" | "ready" | "failed" | "timeout">("waiting");
  // All the bytes are here. A silent decoder must not leave an empty player indefinitely.
  useEffect(() => {
    if (state !== "waiting") return;
    const timer = setTimeout(() => setState("timeout"), 15_000);
    return () => clearTimeout(timer);
  }, [state]);
  if (state === "failed" || state === "timeout") {
    return (
      <div className="drv-preview-card">
        <ItemIcon item={item} size={48} />
        <h2>{item.name}</h2>
        <UnplayableMedia
          app="Drive"
          kind={kind}
          original={{ name: item.name, active: session.active, blob: file.blob, url: file.url }}
        >
          {state === "timeout" && (
            <Button variant="outline" onClick={() => setState("waiting")}>
              Retry
            </Button>
          )}
        </UnplayableMedia>
      </div>
    );
  }
  const ready = () => setState((previous) => (previous === "waiting" ? "ready" : previous));
  const waiting = () => setState((previous) => (previous === "ready" ? "waiting" : previous));
  const controls = {
    controls: true,
    src: file.url,
    "aria-label": item.name,
    onError: () => setState("failed"),
    onLoadedMetadata: ready,
    onPlay: waiting,
    onWaiting: waiting,
    onPlaying: ready,
    onCanPlay: ready,
    onPause: ready,
  };
  if (kind === "video")
    return (
      <video
        className="drv-preview-video"
        playsInline
        {...controls}
        onLoadedData={({ currentTarget }) => {
          if (!currentTarget.videoWidth && !currentTarget.videoHeight) setState("failed");
        }}
      />
    );
  return (
    <div className="drv-preview-card">
      <Thumbnail item={item} place="card" />
      <h2>{item.name}</h2>
      <audio {...controls} />
    </div>
  );
}

function ZipContents({ entries, total }: { entries: readonly ZipEntry[]; total: number }) {
  return (
    <div className="drv-preview-scroll drv-preview-sheet">
      <p className="drv-preview-note">
        {total === 1 ? "1 file" : `${total} files`} in this ZIP. Download it to open them.
      </p>
      <ul className="drv-zip" aria-label="Files in this ZIP">
        {entries.map(({ path, size }) => {
          const name = path.split("/").pop() ?? path;
          const folder = path.slice(0, Math.max(0, path.length - name.length - 1));
          return (
            <li key={path}>
              <ItemIcon item={{ kind: "file", name }} size={24} />
              <span className="drv-zip-name">
                {name}
                {folder ? <span>{folder.replaceAll("/", " › ")}</span> : null}
              </span>
              <span className="drv-zip-size">{formatSize({ kind: "file", size })}</span>
            </li>
          );
        })}
      </ul>
      {total > entries.length ? (
        <p className="drv-preview-note">Showing the first {entries.length}.</p>
      ) : null}
    </div>
  );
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
  const starred = actions.isStarred(item);
  const docs = useOpenWithDocs(item);
  const sheets = useOpenWithSheets(item);
  const slides = useOpenWithSlides(item);
  const music = useOpenWithMusic(item);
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
        <OpenWithButton
          control={slides}
          name="Slides"
          icon={<Presentation aria-hidden="true" size={16} />}
        />
        <OpenWithButton
          control={music}
          name="Music"
          icon={<Music aria-hidden="true" size={16} />}
        />
        <IconButton label="Download" variant="ghost" onClick={() => void actions.download(item)}>
          <Download aria-hidden="true" size={18} />
        </IconButton>
        <IconButton
          label={starred ? "Remove star" : "Star"}
          variant="ghost"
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

/**
 * Controls that use the left and right arrows themselves keep them, including media controls in
 * shadow trees. A button or link has no use for them, so they still step from there.
 * Nothing in a dialog opened over the preview steps it.
 */
function isInteractiveKey(event: KeyboardEvent): boolean {
  return event
    .composedPath()
    .some(
      (target) =>
        target instanceof Element &&
        target.closest(
          'audio, video, input, select, textarea, [contenteditable]:not([contenteditable="false"]), [role="slider"], [role="spinbutton"], [role="combobox"], [role="textbox"], [role="listbox"], [role="menu"], [role="tree"], [role="alertdialog"], [role="dialog"]:not(.drv-preview-dialog)',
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
  /** The opening that has moved on from its first file, which its title already announced. */
  const [stepped, setStepped] = useState<string>();
  const detailsTrigger = useRef<HTMLElement | null>(null);
  const restoreFocus = useRef<ReturnType<typeof captureDriveFocusRemoval> | undefined>(undefined);
  const { item, status } = useLiveResource(preview?.items[preview.index], preview?.activationId);
  const { client } = useDrive();
  // The picture on show comes first; the ones beside it follow once it has its version.
  useEffect(() => {
    if (!preview || status !== "ready") return;
    const timer = setTimeout(() => {
      for (const delta of [1, -1]) readAhead(client, preview.items[preview.index + delta]);
    }, 300);
    return () => clearTimeout(timer);
  }, [client, preview, status]);
  const open = preview !== undefined;
  useEffect(() => {
    if (open) return () => forgetPictures(client);
  }, [client, open]);
  useEffect(() => {
    if (!preview) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isInteractiveKey(event)) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      const delta = event.key === "ArrowLeft" ? -1 : 1;
      const index = preview.index + delta;
      if (index < 0 || index >= preview.items.length) return;
      event.preventDefault();
      setStepped(preview.activationId ?? "");
      setPreview({ ...preview, index });
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [preview, setPreview]);
  if (!preview || !item) return null;
  const step = (delta: number) => {
    setStepped(preview.activationId ?? "");
    setPreview({ ...preview, index: preview.index + delta });
  };
  return (
    <Dialog open backLayer onOpenChange={(open) => !open && setPreview(undefined)}>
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
        <p className="sr-only" role="status">
          {stepped === (preview.activationId ?? "")
            ? `${item.name}, file ${preview.index + 1} of ${preview.items.length}`
            : null}
        </p>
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
              onStep={(delta) => {
                if (preview.items[preview.index + delta]) step(delta);
              }}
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
