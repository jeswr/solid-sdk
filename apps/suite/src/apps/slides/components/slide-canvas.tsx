// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
"use client";
import { type Deck, readSlideImage, renderSlideMarkdown, type Slide } from "@jeswr/solid-slides";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { readSlideDrawing } from "../lib/data/drawing";
import { slideImageFetch } from "../lib/data/image-transport";

/** The pod session images load through. The presenter window supplies it without the store. */
export const SlideSessionContext = createContext<PodSession | null>(null);

function Markdown({ text }: { text: string }) {
  const html = useMemo(() => renderSlideMarkdown(text), [text]);
  // biome-ignore lint/style/useNamingConvention: React requires the __html property.
  // biome-ignore lint/security/noDangerouslySetInnerHtml: package helper sanitises the marked output with a strict allowlist.
  return <div className="sld-markdown" dangerouslySetInnerHTML={{ __html: html }} />;
}
/**
 * A picture loaded through the pod session: a slide's raster image, or its linked drawing
 * rendered as SVG. Both are shown through an <img> on a temporary blob URL, where an SVG can
 * neither run scripts nor load anything else. A `quiet` picture (a thumbnail) shows nothing
 * while it loads or when it fails.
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
  const [source, setSource] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let objectUrl: string | undefined;
    let active = true;
    setFailed(false);
    setSource(undefined);
    if (!session) return;
    const controller = new AbortController();
    void (
      drawing
        ? readSlideDrawing(session, url, controller.signal)
        : readSlideImage(slideImageFetch(session, url), url, controller.signal)
    )
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setSource(objectUrl);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [session, url, drawing]);
  if (source && !failed)
    return (
      // biome-ignore lint/performance/noImgElement: authenticated pod images use temporary blob URLs.
      <img
        src={source}
        alt={alt}
        className={drawing ? "sld-drawing" : undefined}
        onError={() => setFailed(true)}
      />
    );
  if (quiet) return null;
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
        {slide.drawing && <SlidePicture url={slide.drawing} alt="Drawing" drawing quiet />}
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
      {slide.drawing && <SlidePicture url={slide.drawing} alt="Drawing" drawing />}
    </div>
  );
}
