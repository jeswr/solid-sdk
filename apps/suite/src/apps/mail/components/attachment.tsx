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
import { attachmentBlob, saveToDrive } from "../state/files";
import { useMail } from "../state/mail-context";

/** Pictures up to this size show themselves beside their name. */
const THUMBNAIL_BYTES = 5 * 1024 * 1024;
const hasThumbnail = ({ contentType, size }: AttachmentView) =>
  size <= THUMBNAIL_BYTES && /^image\/(png|jpeg|gif|webp|avif)\s*(;|$)/i.test(contentType);

export function MailAttachment({ attachment }: { attachment: AttachmentView }) {
  const { client, session } = useMail();
  const [open, setOpen] = useState(false);
  const [blob, setBlob] = useState<Blob>();
  const [error, setError] = useState<"forbidden" | "unreachable">();
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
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
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt retries attachment I/O
  useEffect(() => {
    // The picture beside the name may have brought the file already.
    if (!(open || near) || blob) return;
    let live = true;
    setError(undefined);
    attachmentBlob(client, attachment).then(
      (value) => {
        if (live) setBlob(value);
      },
      (failure: unknown) => {
        if (live) setError(isForbidden(failure) ? "forbidden" : "unreachable");
      },
    );
    return () => {
      live = false;
    };
  }, [attachment.url, client, open, near, blob, attempt]);
  useEffect(() => {
    if (!blob) return;
    const url = downloadBlobUrl(blob);
    setDownload(url);
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  const save = async () => {
    if (!blob) return;
    setSaving(true);
    try {
      const { folder, failed } = await saveToDrive(session, [attachment], async () => blob);
      if (failed[0]) throw failed[0].error;
      toast.success("Attachment saved", {
        action: <Link href={`/drive/f/${encodeRef(folder)}`}>Open in Drive</Link>,
      });
    } catch (error) {
      toast.error(mailErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };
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
          if (error) setAttempt((n) => n + 1);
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
        <span>{attachment.name}</span>
        <small>{formatBytes(attachment.size)}</small>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="mail-preview">
          <DialogTitle>{attachment.name}</DialogTitle>
          <DialogDescription>
            {formatBytes(attachment.size)} · {attachment.contentType}
          </DialogDescription>
          {error ? (
            <ErrorState error={error} actions={{ retry: () => setAttempt((n) => n + 1) }}>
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
            <Button disabled={!blob || saving} onClick={() => void save()}>
              {saving ? "Saving…" : "Save to Drive"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
