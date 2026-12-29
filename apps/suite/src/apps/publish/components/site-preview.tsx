// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import type { LookData, PageData, SiteData } from "@jeswr/solid-publish";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  IconButton,
} from "@jeswr/suite-ui";
import { House, Monitor, Smartphone, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ownPictures, withPictures } from "../lib/pictures";
import { previewHtml, previewTarget } from "../lib/preview";
import { usePublish } from "../state/publish-context";
import { usePictures } from "./private-pictures";

export interface PreviewContent {
  siteUrl: string;
  publicUrl: string;
  site: SiteData & { look?: LookData | undefined };
  pages: readonly PageData[];
}
export function useSiteHtml({ siteUrl, publicUrl, site, pages }: PreviewContent, slug?: string) {
  const { session } = usePublish();
  const html = useMemo(() => {
    try {
      // A preview may include Markdown from another writer. Only pictures
      // loaded by this app and embedded below may be requested by the frame.
      return previewHtml(site, publicUrl, pages, slug).replace(
        "<head>",
        `<head><meta http-equiv="Content-Security-Policy" content="img-src data:">`,
      );
    } catch {
      return "";
    }
  }, [site, publicUrl, pages, slug]);
  const urls = useMemo(() => ownPictures(html, siteUrl), [html, siteUrl]);
  const { loaded } = usePictures(session, urls);
  return useMemo(() => withPictures(html, siteUrl, loaded), [html, siteUrl, loaded]);
}
/** A small picture of the site itself. Purely to look at: nothing in it can be reached. */
export function SiteThumbnail({ width = 1000, ...content }: PreviewContent & { width?: number }) {
  const html = useSiteHtml(content);
  const frame = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  useEffect(() => {
    const box = frame.current;
    if (!box) return;
    const observer = new ResizeObserver(() => setScale(box.clientWidth / width));
    observer.observe(box);
    return () => observer.disconnect();
  }, [width]);
  return (
    <div className="pub-thumb" ref={frame} aria-hidden="true" inert>
      {scale > 0 && (
        <iframe
          // A changed srcdoc on the same frame would add a step to the Back button.
          key={html}
          title="Small preview"
          sandbox=""
          srcDoc={html}
          tabIndex={-1}
          loading="lazy"
          referrerPolicy="no-referrer"
          style={{ width, height: `${100 / scale}%`, transform: `scale(${scale})` }}
        />
      )}
    </div>
  );
}
/** The whole site to walk through, made exactly as it would be published. */
export function PreviewDialog({
  open,
  onClose,
  start,
  note,
  ...content
}: PreviewContent & { open: boolean; onClose: () => void; start?: string; note: string }) {
  return (
    <Dialog open={open} onOpenChange={(show) => !show && onClose()}>
      <DialogContent className="pub-preview" showCloseButton={false}>
        {open && <PreviewScreen {...content} start={start} note={note} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}
function PreviewScreen({
  start,
  note,
  onClose,
  ...content
}: PreviewContent & { start: string | undefined; note: string; onClose: () => void }) {
  const [slug, setSlug] = useState(start);
  const [narrow, setNarrow] = useState(false);
  const [away, setAway] = useState("");
  const html = useSiteHtml(content, slug);
  const frame = useRef<HTMLIFrameElement>(null);
  const { publicUrl } = content;
  // The page has no scripts and may run none, so following its links is this screen's job.
  function ready() {
    const page = frame.current?.contentDocument;
    page?.addEventListener("click", (event) => {
      const link = (event.target as Element).closest?.("a");
      if (!link) return;
      event.preventDefault();
      setAway("");
      const target = previewTarget(link.getAttribute("href") ?? "", publicUrl);
      if (target.kind === "front") setSlug(undefined);
      else if (target.kind === "page") setSlug(target.slug);
      else if (target.kind === "place") page.getElementById(target.id)?.focus();
      else setAway(target.kind === "away" ? target.url : "That link works once published.");
    });
    page?.addEventListener("keydown", (event) => event.key === "Escape" && onClose());
  }
  return (
    <>
      <div className="pub-preview-bar">
        <div>
          <DialogTitle>Preview</DialogTitle>
          <DialogDescription>{away ? `This link goes to ${away}` : note}</DialogDescription>
        </div>
        {slug !== undefined && (
          <Button variant="ghost" size="sm" onClick={() => setSlug(undefined)}>
            <House size={16} aria-hidden="true" />
            Front page
          </Button>
        )}
        <fieldset className="pub-preview-widths" aria-label="Screen size">
          <IconButton
            variant={narrow ? "ghost" : "secondary"}
            label="Computer"
            aria-pressed={!narrow}
            onClick={() => setNarrow(false)}
          >
            <Monitor size={16} aria-hidden="true" />
          </IconButton>
          <IconButton
            variant={narrow ? "secondary" : "ghost"}
            label="Phone"
            aria-pressed={narrow}
            onClick={() => setNarrow(true)}
          >
            <Smartphone size={16} aria-hidden="true" />
          </IconButton>
        </fieldset>
        <IconButton variant="ghost" label="Close preview" onClick={onClose}>
          <X size={18} aria-hidden="true" />
        </IconButton>
      </div>
      <div className="pub-preview-stage" data-narrow={narrow || undefined}>
        {/* Never allow-scripts: beside allow-same-origin it would undo the sandbox. */}
        <iframe
          key={html}
          ref={frame}
          title="Your site as readers will see it"
          sandbox="allow-same-origin"
          srcDoc={html}
          referrerPolicy="no-referrer"
          onLoad={ready}
        />
      </div>
    </>
  );
}
