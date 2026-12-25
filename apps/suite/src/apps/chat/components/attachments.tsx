// AUTHORED-BY Claude Opus 5.6
"use client";
import type { ReactNode } from "react";
import { attachmentKind } from "../lib/text";
import { FileRow } from "./file-row";
import { Pictures } from "./pictures";
import { VideoNote, VoiceNote } from "./player";

export { MAX_INLINE_IMAGE_BYTES } from "../state/media";
export { FileRow } from "./file-row";

/**
 * The files a message carries, below its words: its pictures together, then what can be played,
 * then the rest. `about` (who sent it, and when) shows beside a picture opened full screen.
 */
export function MessageFiles({ files, about }: { files: readonly string[]; about?: ReactNode }) {
  if (!files.length) return null;
  const all = [...new Set(files)].map((url) => ({ url, kind: attachmentKind(url) }));
  const pictures = all.filter(({ kind }) => kind === "picture");
  return (
    <div className="chat-files">
      {pictures.length > 0 && <Pictures urls={pictures.map(({ url }) => url)} about={about} />}
      {all.map(({ url, kind }) =>
        kind === "picture" ? null : kind === "file" ? (
          <FileRow key={url} url={url} />
        ) : kind === "video" ? (
          <VideoNote key={url} url={url} />
        ) : (
          <VoiceNote key={url} url={url} />
        ),
      )}
    </div>
  );
}
