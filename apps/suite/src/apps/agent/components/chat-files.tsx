// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  IconButton,
  toast,
} from "@jeswr/suite-ui";
import { rasterBlobUrl } from "@jeswr/suite-ui/blob-url";
import { Download, FileText, ImageOff, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { saveBlob } from "../../../lib/native/save-file";
import { type DraftFile, isPicture, type MessageFile, readFile } from "../lib/attachments";
import type { AgentClient } from "../lib/client";

type Shown = Pick<DraftFile, "name" | "blob" | "sent">;
const contents = (client: AgentClient, { blob, sent }: Shown) =>
  blob ? Promise.resolve(blob) : readFile(client, sent as string);

/** Whether an element is on the screen, or soon will be. Once it was, it stays so. */
function useNear(at: boolean) {
  const place = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(at || typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (near || !place.current) return;
    const watch = new IntersectionObserver(
      (seen) => seen.some(({ isIntersecting }) => isIntersecting) && setNear(true),
      { rootMargin: "400px" },
    );
    watch.observe(place.current);
    return () => watch.disconnect();
  }, [near]);
  return { place, near };
}
/** An address for a picture on the page while it is shown. Undefined until it is there. */
function usePicture(client: AgentClient, file: Shown, near: boolean) {
  const [address, setAddress] = useState<string>();
  const [failed, setFailed] = useState(false);
  const { blob, sent } = file;
  useEffect(() => {
    if (!near) return;
    let made: string | undefined;
    let active = true;
    setFailed(false);
    contents(client, { name: "", blob, sent })
      .then((found) => {
        if (!active) return;
        // It throws for anything but a picture.
        made = rasterBlobUrl(found);
        setAddress(made);
      })
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [client, blob, sent, near]);
  return { address, failed, fail: () => setFailed(true) };
}

function Picture({ client, file, alt = "" }: { client: AgentClient; file: Shown; alt?: string }) {
  // The pictures of a long conversation are fetched as they come into view.
  const { place, near } = useNear(alt !== "" || file.blob !== undefined);
  const { address, failed, fail } = usePicture(client, file, near);
  if (failed)
    return (
      <span className="agent-file-failed">
        <ImageOff size={18} aria-hidden="true" />
        <span className={alt ? undefined : "sr-only"}>This picture couldn't be opened</span>
      </span>
    );
  // biome-ignore lint/performance/noImgElement: a private picture, already in memory
  return address ? <img src={address} alt={alt} onError={fail} /> : <span ref={place} />;
}

/** The files of a message. A picture opens larger, and any other file is saved to the device. */
export function MessageFiles({
  client,
  files,
}: {
  client: AgentClient;
  files: readonly (DraftFile | MessageFile)[];
}) {
  const [saving, setSaving] = useState(false);
  const save = (file: Shown) => {
    setSaving(true);
    void contents(client, file)
      .then((blob) => saveBlob(blob, file.name, blob.type))
      .catch(() => toast.error(`“${file.name}” couldn't be opened. Try again.`))
      .finally(() => setSaving(false));
  };
  return (
    <ul className="agent-files" aria-label="Files in this message">
      {files.map((given) => {
        const file: Shown = "url" in given ? { name: given.name, sent: given.url } : given;
        const { name } = file;
        return (
          <li key={"url" in given ? given.url : given.key}>
            {isPicture(name) ? (
              <Dialog>
                <DialogTrigger asChild>
                  <button type="button" className="agent-file-picture" aria-label={`Open ${name}`}>
                    <Picture client={client} file={file} />
                  </button>
                </DialogTrigger>
                <DialogContent className="agent-app agent-picture-open">
                  <DialogTitle>{name}</DialogTitle>
                  <DialogDescription className="sr-only">
                    A picture in this message
                  </DialogDescription>
                  <Picture client={client} file={file} alt={name} />
                  <Button variant="outline" disabled={saving} onClick={() => save(file)}>
                    <Download size={16} aria-hidden="true" />
                    Save
                  </Button>
                </DialogContent>
              </Dialog>
            ) : (
              <button
                type="button"
                className="agent-file"
                aria-label={`Save ${name}`}
                disabled={saving}
                onClick={() => save(file)}
              >
                <FileText size={18} aria-hidden="true" />
                <span>{name}</span>
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** What is in the box to go with the message. */
export function DraftFiles({
  client,
  files,
  preparing,
  remove,
}: {
  client: AgentClient;
  files: readonly DraftFile[];
  /** How many more are being made ready. */
  preparing: number;
  remove(file: DraftFile): void;
}) {
  const ready = files.length === 1 ? "1 file to send" : `${files.length} files to send`;
  const making = preparing === 1 ? "Getting a file ready…" : `Getting ${preparing} files ready…`;
  const list = files.length > 0 && (
    <ul className="agent-draft-files" aria-label="Files to send">
      {files.map((file) => (
        <li key={file.key}>
          <span className="agent-draft-thumb">
            {isPicture(file.name) ? (
              <Picture client={client} file={file} />
            ) : (
              <FileText size={18} aria-hidden="true" />
            )}
          </span>
          <span className="agent-draft-name">{file.name}</span>
          <IconButton
            type="button"
            size="icon-sm"
            variant="ghost"
            label={`Remove ${file.name}`}
            onClick={() => remove(file)}
          >
            <X size={14} aria-hidden="true" />
          </IconButton>
        </li>
      ))}
    </ul>
  );
  return (
    <>
      {list}
      <p role="status" className={preparing ? "agent-draft-making" : "sr-only"}>
        {preparing ? making : files.length ? ready : ""}
      </p>
    </>
  );
}
