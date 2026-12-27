// AUTHORED-BY Claude Opus 5.6
"use client";
import { isColour, type Scene, sceneToSvgContent } from "@jeswr/excalidraw-scene";
import { Dialog, DialogContent, DialogTitle, IconButton } from "@jeswr/suite-ui";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { type CSSProperties, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { CANVAS_VARIABLES, WHITE } from "../lib/palette";
import { type Page, pageScene, pagesToShow } from "../lib/sections";

const paper = (scene: Scene) =>
  isColour(scene.appState.viewBackgroundColor) ? scene.appState.viewBackgroundColor : WHITE;
/** One section filling the space it is given. Pictures come from the board file itself. */
function PageView({ scene, page }: { scene: Scene; page: Page }) {
  const markup = useMemo(() => {
    try {
      return sceneToSvgContent(pageScene(scene, page));
    } catch {
      return "";
    }
  }, [scene, page]);
  const { x, y, width, height } = page.box;
  return (
    <svg
      className="wb-page-view"
      role="img"
      aria-label={page.title}
      viewBox={`${x} ${y} ${width} ${height}`}
      // biome-ignore lint/security/noDangerouslySetInnerHtml lint/style/useNamingConvention: escaped SDK SVG only.
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  );
}
/** Shows a board to a room: its sections one after another, or all of it when it has none. */
export function Presenter({
  scene,
  title,
  onClose,
}: {
  scene: Scene;
  title: string;
  onClose: () => void;
}) {
  const pages = useMemo(() => pagesToShow(scene, title), [scene, title]);
  const [at, setAt] = useState(0);
  const place = Math.min(at, pages.length - 1);
  const page = pages[place] as Page;
  const step = (by: number) => setAt(Math.max(0, Math.min(pages.length - 1, place + by)));
  useEffect(() => {
    const root = document.documentElement;
    // Only an extra: the pages already fill the window.
    void root.requestFullscreen?.().catch(() => {});
    return () => {
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
  }, []);
  // Leaving full screen with its own key ends the show too.
  useEffect(() => {
    let was = document.fullscreenElement !== null;
    const changed = () => {
      if (was && !document.fullscreenElement) onClose();
      was = document.fullscreenElement !== null;
    };
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, [onClose]);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="wb-present"
        aria-describedby={undefined}
        showCloseButton={false}
        style={{ ...CANVAS_VARIABLES, backgroundColor: paper(scene) } as CSSProperties}
        onKeyDown={(event) => {
          const by = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1 }[event.key];
          const pressed = (event.target as Element).closest("button");
          if (by) step(by);
          else if (event.key === " " && !pressed) step(1);
          else if (event.key === "Home") setAt(0);
          else if (event.key === "End") setAt(pages.length - 1);
          else return;
          event.preventDefault();
        }}
      >
        <DialogTitle className="wb-hidden">{`Showing ${title}`}</DialogTitle>
        {/* biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: the arrow keys and buttons do the same. */}
        <div className="wb-present-page" onClick={() => step(1)}>
          <PageView scene={scene} page={page} />
        </div>
        <div className="wb-present-bar">
          {pages.length > 1 && (
            <IconButton
              label="Previous section"
              variant="ghost"
              aria-disabled={place === 0}
              onClick={() => step(-1)}
            >
              <ChevronLeft className="suite-rtl-mirror" size={20} aria-hidden="true" />
            </IconButton>
          )}
          <span role="status">
            {page.title}
            {pages.length > 1 && ` · ${place + 1} of ${pages.length}`}
          </span>
          {pages.length > 1 && (
            <IconButton
              label="Next section"
              variant="ghost"
              aria-disabled={place === pages.length - 1}
              onClick={() => step(1)}
            >
              <ChevronRight className="suite-rtl-mirror" size={20} aria-hidden="true" />
            </IconButton>
          )}
          <IconButton label="Stop showing" variant="ghost" onClick={onClose}>
            <X size={20} aria-hidden="true" />
          </IconButton>
        </div>
      </DialogContent>
    </Dialog>
  );
}
/** Puts the board on paper, a page for each section, and goes once the print window closes. */
export function PrintPages({
  scene,
  title,
  onDone,
}: {
  scene: Scene;
  title: string;
  onDone: () => void;
}) {
  const pages = useMemo(() => pagesToShow(scene, title), [scene, title]);
  const wide = (pages[0] as Page).box.width >= (pages[0] as Page).box.height;
  useEffect(() => {
    addEventListener("afterprint", onDone);
    const timer = setTimeout(() => window.print(), 100);
    return () => {
      clearTimeout(timer);
      removeEventListener("afterprint", onDone);
    };
  }, [onDone]);
  return createPortal(
    <div className="wb-print" aria-hidden="true">
      <style>{`@page { size: ${wide ? "landscape" : "portrait"}; margin: 10mm; }`}</style>
      {pages.map((page) => (
        <section key={page.id}>
          {pages.length > 1 && <h2>{page.title}</h2>}
          <PageView scene={scene} page={page} />
        </section>
      ))}
    </div>,
    document.body,
  );
}
