// AUTHORED-BY Claude Opus 5.6
"use client";

/**
 * The pictures that come with a note, presentation or album somebody asked for. Whoever can edit it
 * chose them, and could have pointed at a picture kept for something else, so the owner sees each one
 * before sharing it.
 */

import type { DecisionPreview } from "@jeswr/pod-access/requests-solid";
import { Button } from "@jeswr/suite-ui";
import { rasterBlobUrl } from "@jeswr/suite-ui/blob-url";
import { useEffect, useId, useState } from "react";
import { readCappedBlob } from "@/apps/docs/lib/editor/capped-read";
import { encodeRef } from "@/lib/refs";
import { relativePath } from "../../lib/permissions/view";
import { SHOWN_PICTURES, sharedPictures } from "../../lib/requests/pictures";
import { useHomeSession } from "../home-app";

const MAX_BYTES = 12 * 1024 * 1024;

function Picture({ url, name }: { url: string; name: string }) {
  const session = useHomeSession();
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    const controller = new AbortController();
    let made: string | undefined;
    session
      .fetch(url, { signal: controller.signal, redirect: "error" })
      .then(async (response) => {
        if (!response.ok) return;
        const blob = await readCappedBlob(response, MAX_BYTES);
        if (controller.signal.aborted) return;
        made = rasterBlobUrl(blob);
        setSrc(made);
      })
      // Its name stays in its place.
      .catch(() => undefined);
    return () => {
      controller.abort();
      if (made) URL.revokeObjectURL(made);
    };
  }, [session, url]);
  return (
    <li>
      <a href={`/drive/p/${encodeRef(url)}`} target="_blank" rel="noreferrer" title={name}>
        {src ? (
          // Private bytes and local addresses can't go through Next's image proxy.
          // biome-ignore lint/performance/noImgElement: local object URL
          <img src={src} alt={name} onError={() => setSrc(undefined)} />
        ) : (
          <span className="hm-request-picture-name">{name}</span>
        )}
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    </li>
  );
}

export function SharedPictures({
  preview,
  requested,
}: {
  preview: DecisionPreview;
  requested: readonly string[];
}) {
  const id = useId();
  const [all, setAll] = useState(false);
  const pictures = sharedPictures(preview.targets, requested);
  if (!pictures.length) return null;
  const one = pictures.length === 1;
  return (
    <section className="hm-request-pictures" aria-labelledby={id}>
      <p id={id}>
        {one
          ? "Also shares this picture. Make sure you want to share it."
          : `Also shares these ${pictures.length} pictures. Make sure you want to share them all.`}
      </p>
      <ul>
        {(all ? pictures : pictures.slice(0, SHOWN_PICTURES)).map((url) => (
          <Picture key={url} url={url} name={relativePath(url, preview.storage)} />
        ))}
      </ul>
      {!all && pictures.length > SHOWN_PICTURES && (
        <Button variant="outline" size="sm" onClick={() => setAll(true)}>
          Show all {pictures.length} pictures
        </Button>
      )}
    </section>
  );
}
