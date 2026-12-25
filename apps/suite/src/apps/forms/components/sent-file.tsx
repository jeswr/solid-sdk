// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, toast } from "@jeswr/suite-ui";
import { rasterBlobUrl } from "@jeswr/suite-ui/blob-url";
import { Download } from "lucide-react";
import { useEffect, useState } from "react";
import { saveBlob } from "@/lib/native/save-file";
import { MAX_FILE_BYTES, pictureType } from "../lib/files";
import type { FormModel } from "../lib/questions";
import { useLibrary } from "./forms-context";

/**
 * A file that came with an answer. Anyone can send one, so it is never opened as a page: it is
 * saved to the device, and only what the browser itself takes for a picture is shown.
 */
export function SentFile({
  form,
  url,
  name,
  show,
}: {
  form: FormModel;
  url: string;
  name: string;
  /** Whether a picture shows itself. If not, it can still be downloaded. */
  show: boolean;
}) {
  const { store } = useLibrary();
  const [picture, setPicture] = useState<string>();
  const [saving, setSaving] = useState(false);
  const type = show ? pictureType(name) : undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a file never changes, so its address is enough
  useEffect(() => {
    if (!type) return;
    let live = true;
    let shown: string | undefined;
    store
      .file(url, form, { maxBytes: MAX_FILE_BYTES })
      .then((blob) => {
        if (!live) return;
        shown = rasterBlobUrl(new Blob([blob], { type }));
        setPicture(shown);
      })
      // The file can still be asked for with the button, which says what went wrong.
      .catch(() => {});
    return () => {
      live = false;
      if (shown) URL.revokeObjectURL(shown);
    };
  }, [store, url, type]);
  return (
    <div className="fm-sent-file">
      {picture && (
        // biome-ignore lint/performance/noImgElement: a picture held in memory, not at an address
        <img src={picture} alt={name} onError={() => setPicture(undefined)} />
      )}
      <Button
        variant="outline"
        size="sm"
        disabled={saving}
        onClick={async () => {
          setSaving(true);
          try {
            const blob = await store.file(url, form);
            await saveBlob(new Blob([blob], { type: "application/octet-stream" }), name);
          } catch {
            toast.error("Couldn't get that file. Check your connection and try again.");
          }
          setSaving(false);
        }}
      >
        <Download aria-hidden="true" />{" "}
        <span>
          Download <bdi>{name}</bdi>
        </span>
      </Button>
    </div>
  );
}
