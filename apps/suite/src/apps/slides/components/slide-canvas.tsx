// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
"use client";
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { type Deck, readSlideImage, renderSlideMarkdown, type Slide } from "@jeswr/solid-slides";
import { Button } from "@jeswr/suite-ui";
import { imageBlobUrl } from "@jeswr/suite-ui/blob-url";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { loadSlideDrawing, type SlideDrawing } from "../lib/data/drawing";
import { slideImageFetch } from "../lib/data/image-transport";

/** The pod session images load through. The presenter window supplies it without the store. */
export const SlideSessionContext = createContext<PodSession | null>(null);

function Markdown({ text }: { text: string }) {
  const html = useMemo(() => renderSlideMarkdown(text), [text]);
  // biome-ignore lint/style/useNamingConvention: React requires the __html property.
  // biome-ignore lint/security/noDangerouslySetInnerHtml: package helper sanitises the marked output with a strict allowlist.
  return <div className="sld-markdown" dangerouslySetInnerHTML={{ __html: html }} />;
}
/** Shown on the canvas when a linked board has no title of its own. */
export const DRAWING_ALT = "Drawing linked to this slide";
/**
 * Whether an element is on screen yet. A thumbnail waits for this before it loads anything,
 * so a long sorter or library reads only the drawings in view. Without IntersectionObserver
 * everything counts as visible.
 */
function useVisible(element: Element | null, wait: boolean): boolean {
  const [visible, setVisible] = useState(
    () => !wait || typeof IntersectionObserver === "undefined",
  );
  useEffect(() => {
    if (visible || !element) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setVisible(true);
        observer.disconnect();
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, visible]);
  return visible;
}
/**
 * A picture loaded through the pod session: a slide's raster image, or its linked drawing
 * rendered as SVG. Both are shown through an <img> on a temporary blob URL, where an SVG can
 * neither run scripts nor load anything else. A `quiet` picture (a thumbnail) is decorative:
 * it loads only once it scrolls into view, has empty alt text, and shows nothing while it
 * loads or when it fails. Drawings come from the session's shared cache (`loadSlideDrawing`).
 * A slide image outside the signed-in pod (for example from an imported deck) waits for a
 * click before anything is requested, so opening a deck can't reveal the viewer's address to
 * a third-party host (sst-lxmv).
 */
function SlidePicture({
  url,
  alt,
  drawing = false,
  quiet = false,
}: {
  url: string;
  alt: string;
  drawing?: boolean;
  quiet?: boolean;
}) {
  const session = useContext(SlideSessionContext);
  const [slot, setSlot] = useState<HTMLSpanElement | null>(null);
  const visible = useVisible(slot, quiet);
  const [source, setSource] = useState<string>();
  const [title, setTitle] = useState<string>();
  const [failed, setFailed] = useState(false);
  const external = !drawing && !!session && !isWithinPodScope(session.storageUrl, url);
  const [allowed, setAllowed] = useState<string>();
  const waiting = external && allowed !== url;
  useEffect(() => {
    let objectUrl: string | undefined;
    let active = true;
    setFailed(false);
    setSource(undefined);
    setTitle(undefined);
    if (!session || !visible || waiting) return;
    const controller = new AbortController();
    void (
      drawing
        ? loadSlideDrawing(session, url)
        : readSlideImage(slideImageFetch(session, url), url, controller.signal).then(
            (picture): SlideDrawing => ({ picture }),
          )
    )
      .then(async ({ picture, title }) => {
        const loaded = await imageBlobUrl(picture);
        if (!active) {
          URL.revokeObjectURL(loaded);
          return;
        }
        objectUrl = loaded;
        setTitle(title);
        setSource(loaded);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [session, url, drawing, visible, waiting]);
  if (source && !failed)
    return (
      // biome-ignore lint/performance/noImgElement: authenticated pod images use temporary blob URLs.
      <img
        src={source}
        alt={quiet ? "" : drawing && title ? `Drawing: ${title}` : alt}
        className={drawing ? "sld-drawing" : undefined}
        onError={() => setFailed(true)}
      />
    );
  if (quiet) return <span ref={setSlot} className="sld-picture-slot" />;
  if (waiting)
    return (
      <p className="sld-external-image">
        <span>This image is stored outside your pod.</span>{" "}
        <Button variant="outline" size="sm" onClick={() => setAllowed(url)}>
          Load external image
        </Button>
      </p>
    );
  const what = drawing ? "Drawing" : "Image";
  return (
    <p role="status">
      {failed
        ? `${what} unavailable. ${drawing ? "Check that it is still in your pod, or reconnect." : "Check the URL or reconnect."}`
        : `Loading ${what.toLowerCase()}…`}
    </p>
  );
}
export function SlideCanvas({
  slide,
  deck,
  thumbnail = false,
}: {
  slide: Slide;
  deck: Deck;
  thumbnail?: boolean;
}) {
  if (thumbnail)
    return (
      <span
        className="sld-canvas"
        data-theme={deck.theme}
        style={{ aspectRatio: deck.aspectRatio === "4:3" ? "4 / 3" : "16 / 9" }}
      >
        <strong>{slide.title}</strong>
        <span>{slide.body?.slice(0, 120)}</span>
        {slide.drawing && <SlidePicture url={slide.drawing} alt="" drawing quiet />}
      </span>
    );
  return (
    <div
      className="sld-canvas"
      data-theme={deck.theme}
      data-layout={slide.layout}
      style={{ aspectRatio: deck.aspectRatio === "4:3" ? "4 / 3" : "16 / 9" }}
    >
      {slide.layout !== "blank" && (
        <>
          {slide.title && <h3>{slide.title}</h3>}
          {slide.image &&
            slide.layout === "image" &&
            (thumbnail ? (
              <span>Image</span>
            ) : (
              <SlidePicture url={slide.image} alt={slide.imageAlt ?? ""} />
            ))}
          <div className="sld-columns">
            <Markdown text={slide.body ?? ""} />
            {slide.layout === "two-column" && <Markdown text={slide.secondBody ?? ""} />}
          </div>
        </>
      )}
      {slide.drawing && <SlidePicture url={slide.drawing} alt={DRAWING_ALT} drawing />}
    </div>
  );
}
