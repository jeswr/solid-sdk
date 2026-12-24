// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { safeHttpIri } from "@jeswr/rdf-serialize";
import { type Deck, decodeDeck } from "@jeswr/solid-slides";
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
  X,
} from "lucide-react";
import { type CSSProperties, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { SLIDE_WIDTH, slideHeight } from "../lib/design";
import {
  elapsedTime,
  isPresenterCommand,
  keepsKey,
  presentationStep,
  startingSlide,
  swipeStep,
  visibleSlides,
} from "../state/presentation";
import { openSlideLink, SlideCanvas } from "./slide-canvas";
import { SharedDeckContext } from "./slide-picture";

/** How long the controls stay once the pointer stops. */
const IDLE_MS = 2500;
/** What the presenting window tells presenter view after every change. */
interface Shown {
  deck: Deck;
  url: string;
  index: number;
  started: number;
  black: boolean;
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
  const [index, setIndex] = useState(() => startingSlide(deck.slides, from));
  const [black, setBlack] = useState(false);
  const [idle, setIdle] = useState(false);
  const [full, setFull] = useState(false);
  const [started] = useState(() => Date.now());
  const channel = useRef<BroadcastChannel | null>(null);
  const latest = useRef<Shown>({ deck, url, index, started, black });
  latest.current = { deck, url, index, started, black };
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
      const { deck, index } = latest.current;
      const next = presentationStep(key, index, visibleSlides(deck.slides).length);
      if (next === undefined) return false;
      if (next === "exit") close();
      else if (next === "black") setBlack((on) => !on);
      else {
        setBlack(false);
        setIndex(next);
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
    };
    return () => {
      transport.postMessage("ended");
      transport.close();
      channel.current = null;
    };
  }, [channelId, press]);
  useEffect(() => {
    channel.current?.postMessage(JSON.stringify({ deck, url, index, started, black }));
  }, [deck, url, index, started, black]);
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
    const keyboard = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || keepsKey(event.key, event.target))
        return;
      if (event.key === "f" || event.key === "F") toggleFull();
      else if (!press(event.key)) return;
      event.preventDefault();
    };
    addEventListener("keydown", keyboard);
    return () => removeEventListener("keydown", keyboard);
  }, [press, toggleFull]);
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
  const slide = slides[index];
  return createPortal(
    // biome-ignore lint/a11y/useKeyWithClickEvents: the window's key handler covers the keyboard.
    <div
      ref={stage}
      className="sld-present"
      data-idle={idle || undefined}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Presentation"
      style={{ "--sld-ratio": SLIDE_WIDTH / slideHeight(deck.aspectRatio) } as CSSProperties}
      onPointerMove={stir}
      onFocus={stir}
      onPointerDown={(event) => {
        swiped.current = false;
        touch.current =
          event.pointerType === "touch" ? { x: event.clientX, y: event.clientY } : null;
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
        <div className="sld-present-slide" hidden={black}>
          <SlideCanvas slide={slide} deck={deck} />
        </div>
      ) : (
        <EmptyState
          title="Nothing to present"
          body="Every slide is set to be skipped. Turn that off for at least one."
        />
      )}
      <div className="sld-present-controls">
        <IconButton
          label="Previous slide"
          variant="ghost"
          disabled={index === 0}
          onClick={() => press("ArrowLeft")}
        >
          <ArrowLeft aria-hidden="true" size={20} />
        </IconButton>
        <span role="status">
          {black && <span className="sr-only">Screen is black. </span>}
          <span className="sr-only">Slide </span>
          {slides.length ? index + 1 : 0}
          <span aria-hidden="true"> / </span>
          <span className="sr-only"> of </span>
          {slides.length}
        </span>
        <IconButton
          label="Next slide"
          variant="ghost"
          disabled={index >= slides.length - 1}
          onClick={() => press("ArrowRight")}
        >
          <ArrowRight aria-hidden="true" size={20} />
        </IconButton>
        <IconButton
          label="Black screen (B)"
          variant="ghost"
          aria-pressed={black}
          onClick={() => press("b")}
        >
          <Moon aria-hidden="true" size={18} />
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

function readShown(data: string): Shown | undefined {
  try {
    const parsed = JSON.parse(data);
    if (!Number.isInteger(parsed.index) || parsed.index < 0 || !Number.isFinite(parsed.started))
      return;
    return {
      deck: decodeDeck(JSON.stringify(parsed.deck)),
      url: safeHttpIri(parsed.url) ?? "",
      index: parsed.index,
      started: parsed.started,
      black: parsed.black === true,
    };
  } catch {
    // Ignore malformed messages from other pages on this site.
    return;
  }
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
  const channel = useRef<BroadcastChannel | null>(null);
  const send = (key: string) => channel.current?.postMessage({ key });
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const transport = new BroadcastChannel(`solid-slides:${channelId}`);
    channel.current = transport;
    transport.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (data === "ended") setEnded(true);
      else if (typeof data === "string") setShown((before) => readShown(data) ?? before);
    };
    transport.postMessage("ready");
    const keyboard = (event: KeyboardEvent) => {
      if (
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        !isPresenterCommand({ key: event.key }) ||
        keepsKey(event.key, event.target)
      )
        return;
      event.preventDefault();
      transport.postMessage({ key: event.key });
    };
    addEventListener("keydown", keyboard);
    return () => {
      removeEventListener("keydown", keyboard);
      transport.close();
      channel.current = null;
    };
  }, [channelId]);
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
  const slides = visibleSlides(shown.deck.slides);
  const current = slides[shown.index];
  const next = slides[shown.index + 1];
  return (
    <SharedDeckContext value={{ url: shown.url, allowed: 0 }}>
      <main className="sld-presenter-window">
        <header>
          <h1>Presenter view</h1>
          <Timer started={shown.started} />
        </header>
        <div className="sld-presenter-grid">
          <section aria-label="Current slide" data-black={shown.black || undefined}>
            {current && <SlideCanvas slide={current} deck={shown.deck} />}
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
          <Button variant="outline" disabled={!shown.index} onClick={() => send("ArrowLeft")}>
            <ArrowLeft aria-hidden="true" size={18} />
            Previous
          </Button>
          <span role="status">
            Slide {slides.length ? shown.index + 1 : 0} of {slides.length}
          </span>
          <Button disabled={!next} onClick={() => send("ArrowRight")}>
            Next
            <ArrowRight aria-hidden="true" size={18} />
          </Button>
          <Button variant="outline" aria-pressed={shown.black} onClick={() => send("b")}>
            <Moon aria-hidden="true" size={18} />
            Black screen
          </Button>
          <Button variant="outline" onClick={() => send("Escape")}>
            End presentation
          </Button>
        </footer>
      </main>
    </SharedDeckContext>
  );
}
