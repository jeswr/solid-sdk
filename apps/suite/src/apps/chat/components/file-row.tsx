// AUTHORED-BY Claude Opus 5.6
"use client";
import { FileTypeIcon } from "@jeswr/suite-ui";
import { downloadBlobUrl } from "@jeswr/suite-ui/blob-url";
import Link from "next/link";
import { useState } from "react";
import { boundedBlob } from "@/apps/drive/lib/preview/image-resolver";
import { encodeRef } from "@/lib/refs";
import { sessionToast } from "@/lib/session/session-toast";
import { attachmentLabel } from "../lib/text";
import { useChat } from "../state/chat-context";

/** The largest file saved from here in one go; it is held in memory until it is saved. */
const MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024;
/** Save a room's file to the device, under the name it was shared with. */
export function useDownload(url: string) {
  const { client, session } = useChat();
  const notify = sessionToast(session);
  const [state, setState] = useState<"ready" | "busy" | "gone">("ready");
  const name = attachmentLabel(url);
  const download = async () => {
    if (state !== "ready") return;
    setState("busy");
    try {
      const response = await client.openFile(url);
      if (response.status === 404 || response.status === 410) return setState("gone");
      if (!response.ok) throw new Error("Refused");
      const blob = await boundedBlob(response, MAX_DOWNLOAD_BYTES, new AbortController().signal);
      if (!blob) {
        notify.error(`${name} is too large to download here.`);
        return setState("ready");
      }
      if (session.active?.() === false) return;
      const src = downloadBlobUrl(new Blob([blob]));
      const link = document.createElement("a");
      link.href = src;
      link.download = name;
      link.click();
      // The browser has started to save it by then.
      setTimeout(() => URL.revokeObjectURL(src), 60_000);
    } catch {
      notify.error(`Couldn't download ${name}. Try again.`);
    }
    setState("ready");
  };
  return { state, download };
}
/**
 * A file in a room kept in another pod. Drive would ask for permission again, so it is saved from
 * here, under the room's. Its bytes are only ever saved, never shown: that pod chose them.
 */
function RemoteFile({ url, note }: { url: string; note?: string | undefined }) {
  const { state, download } = useDownload(url);
  const name = attachmentLabel(url);
  if (state === "gone") return <FileRow url={url} gone />;
  return (
    <button
      type="button"
      className="chat-file"
      aria-label={`Download ${name}`}
      aria-disabled={state === "busy" || undefined}
      onClick={() => void download()}
    >
      <FileTypeIcon name={name} size={24} decorative />
      <span className="chat-file-name">{name}</span>
      <span className="chat-hint">{state === "busy" ? "Downloading…" : (note ?? "Download")}</span>
    </button>
  );
}
/** A file shared in the room, by name; one in this pod opens in Drive's preview. */
export function FileRow({
  url,
  gone = false,
  note,
}: {
  url: string;
  gone?: boolean;
  /** Why it is a file here, where it would usually be shown or played. */
  note?: string | undefined;
}) {
  const { client } = useChat();
  const name = attachmentLabel(url);
  if (!gone && !client.canOpen(url)) return <RemoteFile url={url} note={note} />;
  const content = (
    <>
      <FileTypeIcon name={name} size={24} decorative />
      <span className="chat-file-name">{name}</span>
    </>
  );
  // A deleted file has nothing to open.
  return gone ? (
    <span className="chat-file" data-gone="">
      {content}
      <span className="chat-hint">No longer available</span>
    </span>
  ) : (
    <Link href={`/drive/p/${encodeRef(url)}`} className="chat-file">
      {content}
      {note && <span className="chat-hint">{note}</span>}
    </Link>
  );
}
