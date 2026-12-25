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
import { Download, FileText, ImageOff, X } from "lucide-react";
import { useEffect, useState } from "react";
import { saveBlob } from "../../../lib/native/save-file";
import { type DraftFile, isPicture, type MessageFile, readFile } from "../lib/attachments";
import type { AgentClient } from "../lib/client";

type Shown = Pick<DraftFile, "name" | "blob" | "sent">;
const contents = (client: AgentClient, { blob, sent }: Shown) =>
  blob ? Promise.resolve(blob) : readFile(client, sent as string);

/** An address for a picture on the page while it is shown. Undefined until it is there. */
function usePicture(client: AgentClient, file: Shown) {
  const [address, setAddress] = useState<string>();
  const [failed, setFailed] = useState(false);
  const { blob, sent } = file;
  useEffect(() => {
    let made: string | undefined;
    let active = true;
    setFailed(false);
    contents(client, { name: "", blob, sent }).then(
      (found) => {
        if (!active) return;
        if (!found.type.startsWith("image/")) return setFailed(true);
        made = URL.createObjectURL(found);
        setAddress(made);
      },
      () => active && setFailed(true),
    );
    return () => {
      active = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [client, blob, sent]);
  return { address, failed, fail: () => setFailed(true) };
}

function Picture({ client, file, alt = "" }: { client: AgentClient; file: Shown; alt?: string }) {
  const { address, failed, fail } = usePicture(client, file);
  if (failed)
    return (
      <span className="agent-file-failed">
        <ImageOff size={18} aria-hidden="true" />
        <span className={alt ? undefined : "sr-only"}>This picture couldn't be opened</span>
      </span>
    );
  // biome-ignore lint/performance/noImgElement: a private picture, already in memory
  return address ? <img src={address} alt={alt} onError={fail} /> : null;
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
  if (!files.length && !preparing) return null;
  return (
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
      {preparing > 0 && (
        <li role="status">
          {preparing === 1 ? "Getting a file ready…" : `Getting ${preparing} files ready…`}
        </li>
      )}
    </ul>
  );
}
