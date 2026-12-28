// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import type { Deck, Slide } from "@jeswr/solid-slides";
import { Button, EmptyState, IconButton, toast } from "@jeswr/suite-ui";
import {
  ArrowLeft,
  ArrowRight,
  Maximize,
  Minimize,
  Moon,
  Pause,
  Play,
  RotateCcw,
  Wand,
  X,
} from "lucide-react";
import {
  type CSSProperties,
  type PointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { SLIDE_WIDTH, slideHeight } from "../lib/design";
import { revealClicks } from "../lib/reveal";
import {
  elapsedTime,
  isPresenterCommand,
  type LaserPoint,
  laserAt,
  placeOf,
  presentingKey,
  readLaser,
  readShown,
  revealStep,
  type Showing,
  type Shown,
  showNext,
  slideNumberKeys,
  startingSlide,
  swipeStep,
  visibleSlides,
} from "../state/presentation";
import { openSlideLink, SlideCanvas } from "./slide-canvas";
import { SharedDeckContext } from "./slide-picture";

/** How long the controls stay once the pointer stops. */
const IDLE_MS = 2500;
/** The red dot that shows the audience where to look. */
function LaserDot({ at }: { at: LaserPoint | null }) {
  return (
    at && (
      <span
        className="sld-laser"
        aria-hidden="true"
        style={{ left: `${at.x * 100}%`, top: `${at.y * 100}%` }}
      />
    )
  );
}
/** A saved click can be far from its neighbour, or disappear during a talk. Count real steps. */
function useProgress(slide: Slide | undefined, at: number) {
  const clicks = useMemo(() => (slide ? revealClicks(slide) : [0]), [slide]);
  const step = clicks.findLastIndex((click) => click <= at);
  return { click: clicks[step] as number, step, last: clicks.length - 1 };
}
/** Whether what the latest click brought is to play its way in. */
function useArriving(now: Omit<Showing, "arriving">): boolean {
  const [showing, setShowing] = useState<Showing>({ ...now, arriving: now.click === 0 });
  const next = showNext(showing, now);
  if (JSON.stringify(next) !== JSON.stringify(showing)) setShowing(next);
  return next.arriving;
}
/** How far a slide that shows things one at a time has come. */
const stepLabel = (click: number, last: number) => `Step ${click} of ${last}`;
/** How long one slide takes to give way to the next: `--sld-turn` in slides.css. */
const TURN_MS = 450;
/** The slide shown, and for a moment the one before it, underneath, while the new one moves in. */
function Turning({
  slide,
  index,
  click,
  black,
  deck,
}: {
  slide: Slide;
  index: number;
  click: number;
  black: boolean;
  deck: Deck;
}) {
  const [now, setNow] = useState({ slide, index, click });
  const arriving = useArriving({ id: slide.id, index, click, black });
  const [before, setBefore] = useState<typeof now>();
  if (slide.id !== now.slide.id) {
    const moves = deck.transition && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    setBefore(moves ? now : undefined);
    setNow({ slide, index, click });
  } else if (click !== now.click) setNow({ ...now, click });
  // biome-ignore lint/correctness/useExhaustiveDependencies: another slide starts the time again.
  useEffect(() => {
    if (!before) return;
    const timer = setTimeout(() => setBefore(undefined), TURN_MS);
    return () => clearTimeout(timer);
  }, [before, slide.id]);
  return (
    <>
      {before && before.slide.id !== slide.id && (
        <div key={before.slide.id} className="sld-turned" aria-hidden="true" inert>
          <SlideCanvas slide={before.slide} deck={deck} click={before.click} />
        </div>
      )}
      <div
        key={slide.id}
        data-turn={before && deck.transition}
        data-back={(before && before.index > index) || undefined}
      >
        <SlideCanvas slide={slide} deck={deck} click={click} arriving={arriving} />
      </div>
    </>
  );
}
/** The same slide in presenter view, which shows what the audience sees. */
function CurrentSlide({
  slide,
  shown: { deck, index, black },
  click,
}: {
  slide: Slide;
  shown: Shown;
  click: number;
}) {
  const arriving = useArriving({ id: slide.id, index, click, black });
  return <SlideCanvas slide={slide} deck={deck} click={click} arriving={arriving} />;
}
const laserOn = (event: PointerEvent<HTMLElement>) =>
  laserAt(event.currentTarget.getBoundingClientRect(), event);
/** Says which slide is shown, and goes to any other. */
function SlidePicker({
  slides,
  index,
  onChoose,
}: {
  slides: readonly Slide[];
  index: number;
  onChoose: (key: string) => void;
}) {
  if (!slides.length) return null;
  return (
    <span className="sld-picker">
      <span aria-hidden="true">
        {index + 1} / {slides.length}
      </span>
      <select
        aria-label="Go to slide"
        value={index}
        onChange={(event) => {
          onChoose(`#${Number(event.target.value) + 1}`);
          // The next key moves through the slides again, not through this list.
          event.target.blur();
        }}
      >
        {slides.map((slide, at) => (
          <option key={slide.id} value={at}>
            {`${at + 1}. ${slide.title?.trim() || "Untitled"}`}
          </option>
        ))}
      </select>
    </span>
  );
}
export function Presenter({
  deck,
  url,
  from,
  channelId,
  onClose,
}: {
  deck: Deck;
  url: string;
  /** The slide being edited, where presenting starts. */
  from: string | undefined;
  channelId: string;
  onClose: (slide: string | undefined) => void;
}) {
  const slides = visibleSlides(deck.slides);
  const [at, setAt] = useState(() => {
    const index = startingSlide(deck.slides, from);
    return { id: slides[index]?.id, order: slides.map(({ id }) => id), click: 0 };
  });
  // Someone else may change the slides meanwhile; the audience keeps seeing the same one.
  const index = placeOf(slides, at);
  const slide = slides[index];
  const { click, step, last } = useProgress(slide, at.id === slide?.id ? at.click : 0);
  if (
    slides.length &&
    (at.id !== slide?.id ||
      at.click !== click ||
      at.order.join() !== slides.map(({ id }) => id).join())
  )
    setAt({ id: slide?.id, order: slides.map(({ id }) => id), click });
  const [black, setBlack] = useState(false);
  const [idle, setIdle] = useState(false);
  const [full, setFull] = useState(false);
  const [laser, setLaser] = useState(false);
  const [dot, setDot] = useState<LaserPoint | null>(null);
  const toggleLaser = useCallback(() => {
    setLaser((on) => !on);
    setDot(null);
  }, []);
  const [started] = useState(() => Date.now());
  const channel = useRef<BroadcastChannel | null>(null);
  const latest = useRef<Shown>({ deck, url, index, click, started, black });
  latest.current = { deck, url, index, click, started, black };
  const stage = useRef<HTMLDivElement>(null);
  const closing = useRef(onClose);
  closing.current = onClose;
  const close = useCallback(
    () => closing.current(visibleSlides(latest.current.deck.slides)[latest.current.index]?.id),
    [],
  );
  /** Every way of moving through the slides comes here: keys, clicks, swipes and presenter view. */
  const press = useCallback(
    (key: string): boolean => {
      const { deck } = latest.current;
      const slides = visibleSlides(deck.slides);
      const next = revealStep(key, latest.current, slides);
      if (next === undefined) return false;
      if (next === "exit") close();
      else if (next === "black") setBlack((on) => !on);
      else {
        setBlack(false);
        setAt(({ order }) => ({ id: slides[next.index]?.id, order, click: next.click }));
      }
      return true;
    },
    [close],
  );
  useEffect(() => {
    const previous = document.activeElement;
    const background = [...document.body.children].filter(
      (element) => element !== stage.current && element instanceof HTMLElement,
    ) as HTMLElement[];
    const old = background.map((element) => element.inert);
    background.forEach((element) => {
      element.inert = true;
    });
    stage.current?.focus();
    return () => {
      background.forEach((element, index) => {
        element.inert = old[index] ?? false;
      });
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const transport = new BroadcastChannel(`solid-slides:${channelId}`);
    channel.current = transport;
    transport.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (data === "ready") transport.postMessage(JSON.stringify(latest.current));
      if (isPresenterCommand(data)) press(data.key);
      const point = readLaser(data);
      if (point !== undefined) setDot(point);
    };
    return () => {
      transport.postMessage("ended");
      transport.close();
      channel.current = null;
    };
  }, [channelId, press]);
  useEffect(() => {
    channel.current?.postMessage(JSON.stringify({ deck, url, index, click, started, black }));
  }, [deck, url, index, click, started, black]);
  /** Set while the control, rather than Escape, leaves full screen: that keeps presenting. */
  const leaving = useRef(false);
  const toggleFull = useCallback(() => {
    leaving.current = Boolean(document.fullscreenElement);
    const done = document.fullscreenElement
      ? document.exitFullscreen()
      : document.documentElement.requestFullscreen?.();
    void done?.catch(() => toast.error("Full screen isn't available in this browser."));
  }, []);
  useEffect(() => {
    const numbered = slideNumberKeys();
    const keyboard = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const key = presentingKey(numbered, event);
      if (key === undefined) return;
      if (key === "f" || key === "F") toggleFull();
      else if (key === "l" || key === "L") toggleLaser();
      else if (!press(key)) return;
      event.preventDefault();
    };
    // Pressing something else forgets a number typed before.
    const forget = () => void numbered("");
    addEventListener("keydown", keyboard);
    addEventListener("pointerdown", forget);
    return () => {
      removeEventListener("keydown", keyboard);
      removeEventListener("pointerdown", forget);
    };
  }, [press, toggleFull, toggleLaser]);
  useEffect(() => {
    let entered = Boolean(document.fullscreenElement);
    setFull(entered);
    const change = () => {
      if (entered && !document.fullscreenElement && !leaving.current) close();
      leaving.current = false;
      entered = Boolean(document.fullscreenElement);
      setFull(entered);
    };
    document.addEventListener("fullscreenchange", change);
    return () => document.removeEventListener("fullscreenchange", change);
  }, [close]);
  // The controls and the pointer go once nothing has moved for a while.
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stir = useCallback(() => {
    setIdle(false);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setIdle(true), IDLE_MS);
  }, []);
  useEffect(() => {
    stir();
    return () => clearTimeout(timer.current);
  }, [stir]);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const swiped = useRef(false);
  return createPortal(
    // biome-ignore lint/a11y/useKeyWithClickEvents: the window's key handler covers the keyboard.
    <div
      ref={stage}
      className="sld-present"
      data-idle={idle || undefined}
      data-laser={laser || undefined}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Presentation"
      style={{ "--sld-ratio": SLIDE_WIDTH / slideHeight(deck.aspectRatio) } as CSSProperties}
      onPointerMove={stir}
      onFocus={stir}
      onPointerDown={(event) => {
        // With the laser on, a finger points: it neither turns the page nor taps to the next slide.
        swiped.current = laser && event.pointerType === "touch";
        touch.current =
          event.pointerType === "touch" && !laser ? { x: event.clientX, y: event.clientY } : null;
      }}
      onPointerUp={(event) => {
        const from = touch.current;
        touch.current = null;
        const step = from && swipeStep(event.clientX - from.x, event.clientY - from.y);
        if (!step) return;
        swiped.current = true;
        press(step);
      }}
      onClick={(event) => {
        if (swiped.current) {
          swiped.current = false;
          return;
        }
        if (
          event.target instanceof Element &&
          event.target.closest(".sld-present-controls, button")
        )
          return;
        if (!openSlideLink(event)) press("ArrowRight");
      }}
    >
      {slide ? (
        <div
          className="sld-present-slide"
          hidden={black}
          {...(laser
            ? {
                onPointerDown: (event) => setDot(laserOn(event)),
                onPointerMove: (event) => setDot(laserOn(event)),
                onPointerLeave: () => setDot(null),
              }
            : {})}
        >
          <Turning slide={slide} index={index} click={click} black={black} deck={deck} />
          <LaserDot at={dot} />
        </div>
      ) : (
        <EmptyState
          title="Nothing to present"
          body="Every slide is set to be skipped. Turn that off for at least one."
        />
      )}
      <div className="sld-present-controls">
        <IconButton
          label={click > 0 ? "Hide the last thing shown" : "Previous slide"}
          variant="ghost"
          disabled={index === 0 && click === 0}
          onClick={() => press("ArrowLeft")}
        >
          <ArrowLeft className="suite-rtl-mirror" aria-hidden="true" size={20} />
        </IconButton>
        <span role="status" className="sr-only">
          {black && "Screen is black. "}
          Slide {slides.length ? index + 1 : 0} of {slides.length}
          {last > 0 && `. ${stepLabel(step, last)}`}
        </span>
        <SlidePicker slides={slides} index={index} onChoose={press} />
        <IconButton
          label={step < last ? "Show the next thing" : "Next slide"}
          variant="ghost"
          disabled={index >= slides.length - 1 && step >= last}
          onClick={() => press("ArrowRight")}
        >
          <ArrowRight className="suite-rtl-mirror" aria-hidden="true" size={20} />
        </IconButton>
        <IconButton
          label="Black screen (B)"
          variant="ghost"
          aria-pressed={black}
          onClick={() => press("b")}
        >
          <Moon aria-hidden="true" size={18} />
        </IconButton>
        <IconButton
          label="Laser pointer (L)"
          variant="ghost"
          aria-pressed={laser}
          onClick={toggleLaser}
        >
          <Wand aria-hidden="true" size={18} />
        </IconButton>
        {document.fullscreenEnabled && (
          <IconButton
            label={full ? "Leave full screen (F)" : "Full screen (F)"}
            variant="ghost"
            onClick={toggleFull}
          >
            {full ? (
              <Minimize aria-hidden="true" size={18} />
            ) : (
              <Maximize aria-hidden="true" size={18} />
            )}
          </IconButton>
        )}
        <IconButton label="End presentation (Esc)" variant="ghost" onClick={close}>
          <X aria-hidden="true" size={20} />
        </IconButton>
      </div>
    </div>,
    document.body,
  );
}

/** Time spent presenting, which the speaker can pause and restart. */
function Timer({ started }: { started: number }) {
  const [now, setNow] = useState(Date.now);
  const [from, setFrom] = useState(started);
  const [paused, setPaused] = useState<number>();
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  const at = paused ?? Math.max(now, from);
  return (
    <div className="sld-timer">
      <p role="timer" aria-label="Elapsed time">
        {elapsedTime(from, at)}
      </p>
      <IconButton
        label={paused === undefined ? "Pause timer" : "Resume timer"}
        variant="ghost"
        onClick={() => {
          if (paused === undefined) setPaused(Date.now());
          else {
            setFrom(from + (Date.now() - paused));
            setPaused(undefined);
          }
        }}
      >
        {paused === undefined ? (
          <Pause aria-hidden="true" size={18} />
        ) : (
          <Play aria-hidden="true" size={18} />
        )}
      </IconButton>
      <IconButton
        label="Restart timer"
        variant="ghost"
        onClick={() => {
          const time = Date.now();
          setFrom(time);
          if (paused !== undefined) setPaused(time);
        }}
      >
        <RotateCcw aria-hidden="true" size={18} />
      </IconButton>
    </div>
  );
}
export function PresenterWindow({ channelId }: { channelId: string }) {
  const [shown, setShown] = useState<Shown>();
  const [ended, setEnded] = useState(false);
  const [laser, setLaser] = useState(false);
  const [dot, setDot] = useState<LaserPoint | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const send = (key: string) => channel.current?.postMessage({ key });
  const point = useCallback((at: LaserPoint | null) => {
    setDot(at);
    channel.current?.postMessage({ laser: at });
  }, []);
  const toggleLaser = useCallback(() => {
    setLaser((on) => !on);
    point(null);
  }, [point]);
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const transport = new BroadcastChannel(`solid-slides:${channelId}`);
    channel.current = transport;
    transport.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (data === "ended") setEnded(true);
      else if (typeof data === "string") setShown((before) => readShown(data) ?? before);
    };
    transport.postMessage("ready");
    const numbered = slideNumberKeys();
    const keyboard = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const key = presentingKey(numbered, event);
      if (key === "l" || key === "L") toggleLaser();
      else if (isPresenterCommand({ key })) transport.postMessage({ key });
      else return;
      event.preventDefault();
    };
    // Pressing something else forgets a number typed before.
    const forget = () => void numbered("");
    addEventListener("keydown", keyboard);
    addEventListener("pointerdown", forget);
    return () => {
      removeEventListener("keydown", keyboard);
      removeEventListener("pointerdown", forget);
      transport.close();
      channel.current = null;
    };
  }, [channelId, toggleLaser]);
  const slides = shown ? visibleSlides(shown.deck.slides) : [];
  const current = shown && slides[shown.index];
  const next = shown && slides[shown.index + 1];
  const { click, step, last } = useProgress(current, shown?.click ?? 0);
  if (ended)
    return (
      <main className="sld-presenter-window">
        <EmptyState title="Presentation ended" body="You can close this window." />
      </main>
    );
  if (!shown)
    return (
      <main className="sld-presenter-window">
        <EmptyState
          title="Waiting for your presentation"
          body="Keep it open in the other window, and your notes will appear here."
        />
      </main>
    );
  return (
    <SharedDeckContext value={{ url: shown.url, allowed: 0 }}>
      <main className="sld-presenter-window">
        <header>
          <h1>Presenter view</h1>
          <Timer started={shown.started} />
        </header>
        <div className="sld-presenter-grid">
          <section aria-label="Current slide" data-black={shown.black || undefined}>
            {current && (
              <div
                className="sld-presenter-current"
                data-laser={laser || undefined}
                {...(laser
                  ? {
                      onPointerDown: (event) => point(laserOn(event)),
                      onPointerMove: (event) => point(laserOn(event)),
                      onPointerLeave: () => point(null),
                    }
                  : {})}
              >
                <CurrentSlide slide={current} shown={shown} click={click} />
                <LaserDot at={dot} />
              </div>
            )}
          </section>
          <section aria-label="Next slide">
            <h2>Next</h2>
            {next ? (
              <SlideCanvas slide={next} deck={shown.deck} />
            ) : (
              <p className="sld-last-slide">This is the last slide.</p>
            )}
          </section>
          <section aria-label="Speaker notes" className="sld-presenter-notes">
            <h2>Speaker notes</h2>
            {/* biome-ignore lint/a11y/noNoninteractiveTabindex: long notes scroll from the keyboard. */}
            <p tabIndex={0}>{current?.notes || "No notes for this slide."}</p>
          </section>
        </div>
        <footer>
          <Button
            variant="outline"
            disabled={!shown.index && !click}
            onClick={() => send("ArrowLeft")}
          >
            <ArrowLeft className="suite-rtl-mirror" aria-hidden="true" size={18} />
            Previous
          </Button>
          <span role="status" className="sr-only">
            Slide {slides.length ? shown.index + 1 : 0} of {slides.length}
            {last > 0 && `. ${stepLabel(step, last)}`}
          </span>
          <SlidePicker slides={slides} index={shown.index} onChoose={send} />
          {last > 0 && (
            <span className="sld-steps" aria-hidden="true">
              {stepLabel(step, last)}
            </span>
          )}
          <Button disabled={!next && step >= last} onClick={() => send("ArrowRight")}>
            Next
            <ArrowRight className="suite-rtl-mirror" aria-hidden="true" size={18} />
          </Button>
          <Button variant="outline" aria-pressed={shown.black} onClick={() => send("b")}>
            <Moon aria-hidden="true" size={18} />
            Black screen
          </Button>
          <Button variant="outline" aria-pressed={laser} onClick={toggleLaser}>
            <Wand aria-hidden="true" size={18} />
            Laser pointer
          </Button>
          <Button variant="outline" onClick={() => send("Escape")}>
            End presentation
          </Button>
        </footer>
      </main>
    </SharedDeckContext>
  );
}
