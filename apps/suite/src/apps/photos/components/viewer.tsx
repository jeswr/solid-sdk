// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
"use client";
import { Dialog, DialogContent, DialogDescription, DialogTitle, IconButton } from "@jeswr/suite-ui";
import { ChevronLeft, ChevronRight, Info, Pause, Play, X } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LibraryPhoto } from "../lib/data/library";
import { takenAt } from "../lib/library/dates";
import { useDateLabels } from "./use-date-labels";
import { VideoPlayer } from "./video-player";
import { PhotoSlide, type StageControls, ZoomStage } from "./zoom-stage";

const SLIDE_MS = 4_000;
const IDLE_MS = 3_000;

/** One photo or video at a time on a dark stage, with the collection it is in to browse. */
export function Viewer({
  photos,
  photo,
  onNavigate,
  onClose,
  actions,
  info,
  play = false,
  busy = false,
  children,
}: {
  photos: readonly LibraryPhoto[];
  photo: LibraryPhoto;
  onNavigate: (photo: LibraryPhoto) => void;
  onClose: () => void;
  actions?: ReactNode;
  info: ReactNode;
  /** Start as a slideshow. */
  play?: boolean;
  /** Another dialog is open over the viewer. */
  busy?: boolean;
  children?: ReactNode;
}) {
  const found = photos.findIndex(({ ref }) => ref === photo.ref);
  // A photo that has just left the collection, e.g. a favourite, stays until the person moves on.
  // The photos around it are the ones that were there, so the person can go on from its place.
  const last = useRef<readonly LibraryPhoto[]>([]);
  if (found >= 0) last.current = photos;
  const list = useMemo(
    () =>
      found >= 0
        ? photos
        : last.current.some(({ ref }) => ref === photo.ref)
          ? last.current
          : [photo],
    [found, photo, photos],
  );
  const index = Math.max(
    0,
    list.findIndex(({ ref }) => ref === photo.ref),
  );
  const previous = list[index - 1];
  const next = list[index + 1];
  const [showInfo, setShowInfo] = useState(false);
  const [playing, setPlaying] = useState(play);
  const [ready, setReady] = useState<string>();
  const [hidden, setHidden] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const controls = useRef<StageControls>(null);
  const content = useRef<HTMLDivElement>(null);
  const video = photo.kind === "video";
  // A slideshow must not leave while someone is reading the instructions
  // or getting the original file for another player.
  const holdVideo = (event: { target: EventTarget }) => {
    if (playing && (event.target as Element).closest(".su-unplayable")) setPlaying(false);
  };

  /** Where the last step went: the page follows a little later, and the next step counts from it. */
  const heading = useRef<{ ref: string; at: number }>(undefined);
  const step = useCallback(
    (by: 1 | -1) => {
      const { ref, at } = heading.current ?? { ref: "", at: 0 };
      const from = Date.now() - at < 1_000 ? list.findIndex((item) => item.ref === ref) : -1;
      const target = list[(from < 0 ? index : from) + by];
      if (!target) return;
      heading.current = { ref: target.ref, at: Date.now() };
      onNavigate(target);
    },
    [list, index, onNavigate],
  );
  /** The photo the viewer opened at: the dialog's own name says that one. */
  const [first] = useState(photo.ref);
  const [moved, setMoved] = useState(false);
  if (!moved && photo.ref !== first) setMoved(true);
  // A button that goes with the photo it was pressed on would leave the keys without a viewer.
  // biome-ignore lint/correctness/useExhaustiveDependencies: looks again after each photo
  useEffect(() => {
    const node = content.current;
    const focused = document.activeElement;
    if (node && !busy && (!focused || focused === document.body)) node.focus();
  }, [photo.ref, list, busy]);
  const advance = useCallback(() => {
    const target = next ?? list[0];
    if (!target || list.length < 2) setPlaying(false);
    else onNavigate(target);
  }, [next, list, onNavigate]);
  // The next photo waits until this one could be seen, or couldn't be loaded. A video goes on by
  // itself at its end, and is only ready here when it can't play.
  useEffect(() => {
    if (!playing || busy || ready !== photo.ref) return;
    const timer = setTimeout(advance, SLIDE_MS);
    return () => clearTimeout(timer);
  }, [playing, busy, ready, photo.ref, advance]);

  // The controls leave a moment after the last movement, unless one of them is being used.
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const hold = showInfo || busy;
  const wake = useCallback(() => {
    setHidden(false);
    clearTimeout(timer.current);
    if (hold) return;
    timer.current = setTimeout(() => {
      const node = content.current;
      if (node?.querySelector(".pho-chrome:hover, .pho-chrome :focus-visible, [data-state=open]"))
        return;
      setHidden(true);
    }, IDLE_MS);
  }, [hold]);
  useEffect(() => {
    wake();
    return () => clearTimeout(timer.current);
  }, [wake]);

  const labels = useDateLabels();
  const taken = takenAt(photo);
  return (
    <Dialog
      open
      // Its address is its place in the history: Back leaves it without a layer of its own.
      backLayer={false}
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        ref={content}
        className="pho-lightbox dark"
        showCloseButton={false}
        data-hidden={hidden}
        data-info={showInfo}
        onOpenAutoFocus={(event) => {
          // The photo comes first: focus on a button would open its tooltip over it.
          event.preventDefault();
          content.current?.focus();
        }}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => {
          // A field being changed is left first, the photo after that.
          if ((event.target as Element | null)?.closest?.("[data-own-escape]"))
            event.preventDefault();
        }}
        onInteractOutside={(event) => {
          // "Undo" on a message over the photo is part of using it, not a way out.
          if ((event.target as Element | null)?.closest?.("[data-sonner-toaster]"))
            event.preventDefault();
        }}
        onPointerMove={(event) => {
          if (event.pointerType === "mouse") wake();
        }}
        onPointerDownCapture={holdVideo}
        onFocus={(event) => {
          holdVideo(event);
          wake();
        }}
        onKeyDown={(event) => {
          wake();
          const target = event.target as HTMLElement;
          if (
            busy ||
            event.ctrlKey ||
            event.metaKey ||
            event.altKey ||
            target.closest("input, textarea, select, video, [role=combobox], [role=menu]")
          )
            return;
          const keys: Record<string, () => void> = {
            ArrowLeft: () => step(-1),
            ArrowRight: () => step(1),
            i: () => setShowInfo((value) => !value),
            "+": () => controls.current?.zoomBy(1.5),
            "=": () => controls.current?.zoomBy(1.5),
            "-": () => controls.current?.zoomBy(1 / 1.5),
            "0": () => controls.current?.reset(),
          };
          const run = keys[event.key.length === 1 ? event.key.toLowerCase() : event.key];
          if (run) {
            event.preventDefault();
            run();
          } else if (event.key === " " && !target.closest("button, a, summary")) {
            event.preventDefault();
            setPlaying((value) => !value);
          }
        }}
      >
        <DialogTitle className="sr-only">{photo.name}</DialogTitle>
        <DialogDescription className="sr-only">
          {video
            ? "Left and right arrows go to other photos when the video's own controls aren't in use. I shows information. Escape closes."
            : "Left and right arrows go to other photos. Plus and minus zoom. I shows information. Space plays a slideshow. Escape closes."}
        </DialogDescription>
        {/* A slideshow moves on by itself, so it isn't read out. */}
        <p className="sr-only" role="status">
          {moved &&
            !playing &&
            `${photo.name}, ${video ? "video" : "photo"} ${index + 1} of ${list.length}`}
        </p>
        <div className="pho-stage-area" data-zoomed={zoomed}>
          <ZoomStage
            photos={list}
            index={index}
            controls={controls}
            onMove={step}
            onClose={onClose}
            onTap={() => (hidden ? wake() : setHidden(true))}
            onZoomed={setZoomed}
            slide={(item, active, view) =>
              item.kind === "video" && active ? (
                <VideoPlayer
                  key={item.ref}
                  photo={item}
                  autoPlay={playing}
                  {...(playing ? { onEnded: advance } : {})}
                  onUnplayable={(unplayable) => setReady(unplayable ? item.ref : undefined)}
                />
              ) : (
                <PhotoSlide
                  photo={item}
                  active={active}
                  view={view}
                  onReady={() => setReady(item.ref)}
                />
              )
            }
          />
          <header className="pho-bar pho-chrome">
            <IconButton label="Close photo" variant="ghost" onClick={onClose}>
              <X size={22} />
            </IconButton>
            <div className="pho-bar-title">
              <h1>{photo.name}</h1>
              {taken && <p>{labels.moment(taken)}</p>}
            </div>
            {list.length > 1 && (
              <span className="pho-position">
                <span className="sr-only">Photo </span>
                {index + 1} / {list.length}
              </span>
            )}
            <div className="pho-bar-actions">
              {list.length > 1 && (
                <IconButton
                  label={playing ? "Pause slideshow" : "Play slideshow"}
                  variant="ghost"
                  onClick={() => setPlaying(!playing)}
                >
                  {playing ? <Pause size={20} /> : <Play size={20} />}
                </IconButton>
              )}
              {actions}
              <IconButton
                label={showInfo ? "Hide information" : "Show information"}
                variant="ghost"
                onClick={() => setShowInfo(!showInfo)}
              >
                <Info size={20} />
              </IconButton>
            </div>
          </header>
          {list.length > 1 && (
            <>
              {/* At either end the button stays, for the focus that may be on it. */}
              <div className="pho-previous pho-chrome" data-end={!previous}>
                <IconButton
                  label="Previous photo"
                  variant="ghost"
                  disabled={!previous}
                  onClick={() => step(-1)}
                >
                  <ChevronLeft size={28} />
                </IconButton>
              </div>
              <div className="pho-next pho-chrome" data-end={!next}>
                <IconButton
                  label="Next photo"
                  variant="ghost"
                  disabled={!next}
                  onClick={() => step(1)}
                >
                  <ChevronRight size={28} />
                </IconButton>
              </div>
            </>
          )}
          {photo.description && !showInfo && (
            <p className="pho-stage-caption pho-chrome">{photo.description}</p>
          )}
        </div>
        {showInfo && (
          <aside
            className="pho-info"
            aria-label={video ? "Video information" : "Photo information"}
          >
            <header>
              <h2>Information</h2>
              <IconButton
                label="Close information"
                variant="ghost"
                onClick={() => setShowInfo(false)}
              >
                <X size={18} />
              </IconButton>
            </header>
            {info}
          </aside>
        )}
        {children}
      </DialogContent>
    </Dialog>
  );
}
