// AUTHORED-BY Claude Opus 5.6
"use client";
import { FileTypeIcon, IconButton } from "@jeswr/suite-ui";
import { X } from "lucide-react";
import { useState } from "react";
import { attachmentKind, attachmentLabel } from "../lib/text";
import { useMedia } from "../state/media";

/** A file attached to a message that is not sent yet: a picture as itself, any other by its icon. */
export function DraftFile({
  url,
  onRemove,
  disabled = false,
}: {
  url: string;
  onRemove: () => void;
  disabled?: boolean;
}) {
  const media = useMedia(url, "picture", attachmentKind(url) === "picture");
  const [broken, setBroken] = useState(false);
  const name = attachmentLabel(url);
  return (
    <>
      {media.status === "shown" && !broken ? (
        // biome-ignore lint/performance/noImgElement: the pod's bytes are a local object URL
        <img
          className="chat-draft-picture"
          src={media.src}
          alt=""
          onError={() => setBroken(true)}
        />
      ) : (
        <span className="chat-draft-picture">
          <FileTypeIcon name={name} size={24} decorative />
        </span>
      )}
      <span className="chat-file-name">{name}</span>
      <IconButton
        label={`Remove ${name}`}
        size="icon-sm"
        variant="ghost"
        disabled={disabled}
        onClick={onRemove}
      >
        <X size={14} aria-hidden="true" />
      </IconButton>
    </>
  );
}
