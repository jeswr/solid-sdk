// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  ErrorState,
  FileTypeIcon,
  formatBytes,
  LoadingSkeleton,
  PreviewPane,
  toast,
} from "@jeswr/suite-ui";
import { downloadBlobUrl, rasterBlobUrl } from "@jeswr/suite-ui/blob-url";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { encodeRef } from "@/lib/refs";
import { type AttachmentView, isForbidden, mailErrorMessage } from "../lib/client";
import { MailError } from "../lib/model";
import { attachmentBlob, saveToDrive } from "../state/files";
import { useFileAction } from "./file-action";

/** Pictures up to this size show themselves beside their name. */
const THUMBNAIL_BYTES = 5 * 1024 * 1024;
const hasThumbnail = ({ contentType, size }: AttachmentView) =>
  size <= THUMBNAIL_BYTES && /^image\/(png|jpeg|gif|webp|avif)\s*(;|$)/i.test(contentType);

export function MailAttachment({ attachment }: { attachment: AttachmentView }) {
  const { client, session, run, progress, setProgress, pending } = useFileAction();
  const [open, setOpen] = useState(false);
  const [blob, setBlob] = useState<Blob>();
  const [error, setError] = useState<"forbidden" | "unreachable" | MailError>();
  const [download, setDownload] = useState<string>();
  const button = useRef<HTMLButtonElement>(null);
  /** The button came near the screen, so its picture is worth loading. */
  const [near, setNear] = useState(false);
  const [thumbnail, setThumbnail] = useState<string>();
  const pictured = hasThumbnail(attachment);
  useEffect(() => {
    if (!pictured || !button.current || typeof IntersectionObserver === "undefined") return;
    const watcher = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        watcher.disconnect();
        setNear(true);
      },
      { rootMargin: "200px" },
    );
    watcher.observe(button.current);
    return () => watcher.disconnect();
  }, [pictured]);
  useEffect(() => {
    if (!pictured || !blob || blob.size > THUMBNAIL_BYTES) return;
    let url: string;
    try {
      url = rasterBlobUrl(blob);
    } catch {
      // The storage says it is something else: the file icon stays.
      return;
    }
    setThumbnail(url);
    return () => URL.revokeObjectURL(url);
  }, [pictured, blob]);
  const wanted = open || near;
  useEffect(() => {
    // The picture beside the name may have brought the file already.
    if (!wanted || blob || error) return;
    const controller = new AbortController();
    const { signal } = controller;
    attachmentBlob(client, attachment, signal).then(
      (value) => {
        if (!signal.aborted && session.active?.() !== false) setBlob(value);
      },
      (failure: unknown) => {
        if (signal.aborted || session.active?.() === false) return;
        if (
          failure instanceof MailError &&
          ["conflict", "no-validator", "not-found"].includes(failure.code)
        )
          setError(failure);
        else setError(isForbidden(failure) ? "forbidden" : "unreachable");
      },
    );
    return () => controller.abort();
  }, [attachment, client, session, wanted, blob, error]);
  useEffect(() => {
    if (!blob) return;
    const url = downloadBlobUrl(blob);
    setDownload(url);
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  const save = () =>
    run(async (signal, check) => {
      if (!blob) return;
      setProgress("Saving…");
      const { folder, failed } = await saveToDrive(session, [attachment], async () => blob, {
        signal,
        pending,
      });
      check();
      if (failed[0]) throw failed[0].error;
      toast.success("Attachment saved", {
        action: <Link href={`/drive/f/${encodeRef(folder)}`}>Open in Drive</Link>,
      });
    });
  // PreviewPane handles images as images, PDF in its isolated viewer, and text
  // as text. HTML attachments must never become active same-origin documents.
  const previewType = attachment.contentType.split(";")[0]?.toLowerCase() ?? "";
  const safePreview =
    /^(image\/(png|jpeg|gif|webp|avif|bmp)|application\/pdf|text\/plain|text\/csv)$/.test(
      previewType,
    );
  return (
    <>
      <Button
        ref={button}
        variant="outline"
        className="mail-attachment"
        onClick={() => {
          // A picture that failed to load gets another try.
          setError(undefined);
          setOpen(true);
        }}
      >
        {thumbnail ? (
          // biome-ignore lint/performance/noImgElement: blob URLs bypass the Next image loader
          <img
            className="mail-thumbnail"
            src={thumbnail}
            alt=""
            decoding="async"
            onError={() => setThumbnail(undefined)}
          />
        ) : (
          <FileTypeIcon contentType={attachment.contentType} name={attachment.name} decorative />
        )}
        <span dir="auto">{attachment.name}</span>
        <small>{formatBytes(attachment.size)}</small>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="mail-preview">
          <DialogTitle>{attachment.name}</DialogTitle>
          <DialogDescription>
            {formatBytes(attachment.size)} · {attachment.contentType}
          </DialogDescription>
          {error instanceof MailError ? (
            <p role="alert">{mailErrorMessage(error)}</p>
          ) : error ? (
            <ErrorState error={error} actions={{ retry: () => setError(undefined) }}>
              {error === "unreachable" && <p>Couldn't load the attachment.</p>}
            </ErrorState>
          ) : !blob ? (
            <LoadingSkeleton preset="detail" />
          ) : safePreview ? (
            <PreviewPane
              source={{ name: attachment.name, blob, contentType: attachment.contentType }}
            />
          ) : (
            <p>Download this attachment to open it in a suitable application.</p>
          )}
          <div className="mail-actions">
            {download && (
              <a className="mail-action-link" href={download} download={attachment.name}>
                Download
              </a>
            )}
            <Button disabled={!blob || !!progress} onClick={() => void save()}>
              {progress || "Save to Drive"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
