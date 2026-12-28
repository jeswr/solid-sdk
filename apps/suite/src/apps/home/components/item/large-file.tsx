// AUTHORED-BY Claude Opus 5.6
"use client";
import { assertWithinPodScope } from "@jeswr/guarded-fetch";
import { Button, formatBytes, toast } from "@jeswr/suite-ui";
import { useRef, useState } from "react";
import { NATIVE_SAVE_LIMIT, saveBlob } from "@/lib/native/save-file";
import { encodeRef } from "@/lib/refs";
import { ShellLink } from "@/shell/shell-link";
import { nameFromUrl } from "../../lib/model/discovery";
import type { HomeSession } from "../../state/use-domain-items";
import { FILE_READ_LIMIT, type ItemRead } from "./data";

/** The size of a file whose contents Home didn't read. */
export const largeFileSize = ({ size }: Pick<ItemRead, "size">) =>
  size === undefined ? `More than ${formatBytes(FILE_READ_LIMIT)}` : formatBytes(size);

/** Shown for a file too large to read here: where to open it, and a download on request. */
export function LargeFile({
  read,
  session,
  online,
}: {
  read: ItemRead;
  session: HomeSession;
  online: boolean;
}) {
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const { url } = read.item;
  const download = async () => {
    if (busy.current || !online) return;
    const native = process.env.NEXT_PUBLIC_SUITE_TARGET === "native";
    if (native && !(read.size !== undefined && read.size <= NATIVE_SAVE_LIMIT)) {
      toast.error("Too large to save on this device");
      return;
    }
    busy.current = true;
    setSaving(true);
    try {
      const response = await session.fetch(assertWithinPodScope(session.storageUrl, url), {
        redirect: "error",
      });
      if (!response.ok) throw new Error("Download failed");
      await saveBlob(await response.blob(), nameFromUrl(url), read.contentType);
    } catch {
      toast.error("Download failed. Check your connection and try again.");
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };
  return (
    <section className="hm-large-file" aria-label="Large file">
      <p>This file is too large to show here ({largeFileSize(read)}).</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild>
          <ShellLink href={`/drive/p/${encodeRef(url)}`}>Open in Drive</ShellLink>
        </Button>
        <Button variant="outline" aria-disabled={saving || !online} onClick={() => void download()}>
          {saving ? "Downloading…" : "Download"}
        </Button>
      </div>
      <p role="status" className="sr-only">
        {saving ? "Downloading the file" : ""}
      </p>
    </section>
  );
}
