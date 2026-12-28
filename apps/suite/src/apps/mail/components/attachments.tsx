// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Button, toast } from "@jeswr/suite-ui";
import Link from "next/link";
import { useState } from "react";
import { saveBlob } from "@/lib/native/save-file";
import { encodeRef } from "@/lib/refs";
import { type AttachmentView, isForbidden, mailErrorMessage } from "../lib/client";
import { attachmentBlob, saveToDrive } from "../state/files";
import { useMail } from "../state/mail-context";
import { MailAttachment } from "./attachment";
import { useFileAction } from "./file-action";

/** The files that are missing, by name while there are few of them. */
function missing(names: readonly string[], what: string, denied: boolean): string {
  const subject =
    names.length > 3 ? `${names.length} files` : names.map((name) => `“${name}”`).join(", ");
  return `${subject} couldn't be ${what}.${denied ? " You don't have access." : ""}`;
}

interface Files {
  attachments: readonly AttachmentView[];
  /** Names the archive that holds them all. */
  subject: string;
}

/** A draft can reuse an address even for another file with the same name and size. */
export function MailAttachments(props: Files) {
  const { session, account } = useMail();
  const key = JSON.stringify([session.webId, session.storageUrl, account, props.attachments]);
  return <MessageFiles key={key} {...props} />;
}

function MessageFiles({ attachments, subject }: Files) {
  const { client, session, run, progress, setProgress, pending } = useFileAction();
  /** What an earlier try couldn't save, so that trying again doesn't copy the others twice. */
  const [left, setLeft] = useState<readonly AttachmentView[]>();
  const save = () =>
    run(async (signal, check) => {
      const files = left ?? attachments;
      setProgress(`Saving 1 of ${files.length}…`);
      const { folder, failed } = await saveToDrive(
        session,
        files,
        (file) => attachmentBlob(client, file, signal),
        { signal, pending },
        (index) => setProgress(`Saving ${index + 1} of ${files.length}…`),
      );
      check();
      const names = failed.map(({ file }) => file.name);
      const denied = failed.find(({ error }) => isForbidden(error));
      const saved = files.length - failed.length;
      if (pending.size) {
        setLeft(failed.map(({ file }) => file));
        toast.error(
          `${saved ? `Saved ${saved} of ${files.length} files. ` : ""}Couldn't check whether Drive saved ${names.map((name) => `“${name}”`).join(", ")}.${denied ? " You don't have access." : ""} Try again.`,
        );
        return;
      }
      if (!saved) {
        toast.error(`No files were saved. ${mailErrorMessage((denied ?? failed[0])?.error)}`);
        return;
      }
      setLeft(failed.length ? failed.map(({ file }) => file) : undefined);
      const action = <Link href={`/drive/f/${encodeRef(folder)}`}>Open in Drive</Link>;
      if (failed.length)
        toast.error(
          `Saved ${saved} of ${files.length} files. ${missing(names, "saved", !!denied)}`,
          {
            action,
          },
        );
      else toast.success(saved === 1 ? "1 file saved" : `${saved} files saved`, { action });
    });
  const download = () =>
    run(async (signal, check) => {
      setProgress(`Preparing 1 of ${attachments.length}…`);
      const { buildZip, uniqueZipName, ZipLimitError } = await import(
        "@/apps/drive/lib/download/zip"
      );
      const taken = new Set<string>();
      const byUrl = new Map(attachments.map((file) => [file.url, file]));
      const entries = attachments.map((file) => ({
        url: file.url,
        path: uniqueZipName(file.name, "file", taken),
        size: file.size,
      }));
      const { length: total } = entries;
      let archive: Awaited<ReturnType<typeof buildZip>>;
      // The archive reports the names of skipped files. Keep the reason here for the reader.
      let denied = false;
      const read = async (url: string) => {
        check();
        try {
          return await attachmentBlob(client, byUrl.get(url) as AttachmentView, signal);
        } catch (error) {
          if (isForbidden(error)) denied = true;
          throw error;
        }
      };
      try {
        archive = await buildZip({ read }, entries, {
          signal,
          onProgress: ({ done }) =>
            setProgress(`Preparing ${Math.min(done + 1, total)} of ${total}…`),
        });
      } catch (error) {
        check();
        toast.error(
          error instanceof ZipLimitError
            ? "These files are too large to download together. Download them one at a time."
            : denied
              ? "You don't have access to these files."
              : "The files couldn't be downloaded. Try again.",
        );
        return;
      }
      const name = `${uniqueZipName(subject, "folder", new Set())}.zip`;
      check();
      const finished = await saveBlob(archive.blob, name, "application/zip");
      check();
      const { failed } = archive;
      if (finished && failed.length)
        toast.error(
          `Downloaded ${total - failed.length} of ${total} files. ${missing(failed, "downloaded", denied)}`,
        );
    });
  return (
    <section aria-label="Attachments">
      <div className="mail-attachments">
        {attachments.map((attachment) => (
          <MailAttachment attachment={attachment} key={attachment.url} />
        ))}
      </div>
      {attachments.length > 1 && (
        <div className="mail-attachments-all">
          {/* Not `disabled`, which would drop the keyboard's place. */}
          <Button
            variant="ghost"
            size="sm"
            aria-disabled={!!progress}
            onClick={() => void download()}
          >
            Download all
          </Button>
          <Button variant="ghost" size="sm" aria-disabled={!!progress} onClick={() => void save()}>
            {left ? "Save the rest to Drive" : "Save all to Drive"}
          </Button>
          <span className="mail-muted" role="status">
            {progress}
          </span>
        </div>
      )}
    </section>
  );
}
