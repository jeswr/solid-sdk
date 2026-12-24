// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, IconButton, toast } from "@jeswr/suite-ui";
import { Copy, ExternalLink } from "lucide-react";

export function copyLink(url: string) {
  void Promise.resolve()
    .then(() => navigator.clipboard.writeText(url))
    .then(
      () => toast.success("Link copied"),
      () => toast.error("Couldn't copy the link. Select it and copy it yourself."),
    );
}
/** A public address to read, copy and open. A demo's addresses are not on the web, so it opens a preview. */
export function PublicLink({
  url,
  onPreview,
}: {
  url: string;
  onPreview?: (() => void) | undefined;
}) {
  const words = url.replace(/^https?:\/\//, "").replace(/\/index\.html$/, "/");
  return (
    <div className="pub-public-link">
      {onPreview ? (
        <Button variant="link" onClick={onPreview} title="Open a preview">
          {words}
        </Button>
      ) : (
        <a href={url} target="_blank" rel="noopener noreferrer">
          {words}
          <ExternalLink size={14} aria-hidden="true" />
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      )}
      <IconButton variant="ghost" size="icon-sm" label="Copy link" onClick={() => copyLink(url)}>
        <Copy size={15} aria-hidden="true" />
      </IconButton>
    </div>
  );
}
