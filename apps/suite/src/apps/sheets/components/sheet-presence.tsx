// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import { PresenceAvatars, presenceColour } from "@jeswr/suite-ui";
import type { PresenceRoom } from "@jeswr/y-solid/presence";
import { type CSSProperties, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { livePerson, openRelayPresence, presenceNews } from "@/lib/live/presence";
import type { Services } from "@/lib/live/services";
import type { PodSession } from "@/lib/session/pod-session";
import { useSuiteEnvironment } from "@/shell/environment";
import { useMedia } from "../hooks/use-media";
import { cellsRect, onScreen } from "../lib/charts/place";
import type { GridLayout, SheetEngine } from "../lib/contract";
import { a1, cellsOf, type Peer, peers, placeOf, type Self } from "../lib/presence/people";
import "./sheet-presence.css";

declare global {
  interface Window {
    // biome-ignore lint/style/useNamingConvention: demo-only relay for browser tests
    __sheetsPresence?: Services;
  }
}

/** How often a moving selection is told to others, at most. */
const TELL_MS = 100;

/** Who else has this spreadsheet open: their faces here, and their cells on the grid. */
export function SheetPresence({
  session,
  container,
  signal,
  engine,
  editing,
}: {
  session: PodSession;
  /** The log with the current instance id and the lifetime of its read access. */
  container: string;
  signal: AbortSignal;
  engine: SheetEngine;
  /** Whether this person can change the spreadsheet. */
  editing: boolean;
}) {
  const { realtimeCollab } = useSuiteEnvironment().SUITE_TEST_CAPS;
  const phone = useMedia("(max-width: 639px)");
  const [people, setPeople] = useState<Peer[]>();
  const [news, setNews] = useState("");
  useEffect(() => {
    const { webId, displayName } = session;
    const person = livePerson({ webId, name: displayName || webId });
    if (!person || signal.aborted || session.active?.() === false || realtimeCollab === false)
      return;
    let live = true;
    let room: PresenceRoom | undefined;
    let off: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let names = new Map<string, string>();

    function stop() {
      if (!live) return;
      live = false;
      clearTimeout(timer);
      off?.();
      room?.awareness.off("change", read);
      room?.destroy();
      setPeople(undefined);
      setNews("");
    }

    function read() {
      if (!live || !room) return;
      if (session.active?.() === false) return stop();
      const others = peers(room.awareness.getStates(), room.awareness.clientID);
      const next = new Map(others.map((peer) => [peer.webId, peer.name]));
      const message = presenceNews(names, next);
      names = next;
      if (message) setNews(message);
      setPeople(others);
    }

    const tell = () => {
      timer = undefined;
      if (!live || !room) return;
      if (session.active?.() === false) return stop();
      const { sheetId, range } = engine.selection?.() ?? {};
      const at = engine.axes && sheetId && range && placeOf(sheetId, range, engine.axes);
      const self: Self = {
        user: { webId, name: person.name },
        editing,
        ...(at && { at }),
      };
      if (JSON.stringify(self) !== JSON.stringify(room.awareness.getLocalState()))
        room.awareness.setLocalState({ ...self });
    };
    const join = async () => {
      const { liveServices } = await import("@/lib/live/services");
      if (!live || session.active?.() === false) return;
      const demo = process.env.NEXT_PUBLIC_DEV_FIXTURES === "1" && session.mode === "demo";
      const services =
        (demo ? window.__sheetsPresence : undefined) ??
        (await liveServices(session, { realtimeCollab }, container));
      if (!live || session.active?.() === false) return;
      room = openRelayPresence(container, services, undefined, session);
      if (!room) return;
      room.awareness.on("change", read);
      tell();
      off = engine.onSelection?.(() => {
        if (live) timer ??= setTimeout(tell, TELL_MS);
      });
    };
    signal.addEventListener("abort", stop);
    void join().catch(stop);
    return () => {
      signal.removeEventListener("abort", stop);
      stop();
    };
  }, [session, container, signal, realtimeCollab, engine, editing]);

  if (!people) return null;
  return (
    <>
      <span className="suite-sr-only" role="status">
        {news}
      </span>
      <div className="sht-people">
        <PresenceAvatars
          size="sm"
          // A phone's header has room for one.
          max={phone ? 1 : 3}
          people={people.map((peer) => ({
            id: peer.webId,
            name: peer.name,
            activity: peer.editing ? "editing" : "viewing",
          }))}
        />
      </div>
      {people.length > 0 && <Selections engine={engine} people={people} />}
    </>
  );
}

/** Each person's cells, outlined in their colour with their name, on the sheet that is open. */
function Selections({ engine, people }: { engine: SheetEngine; people: Peer[] }) {
  const view = useMemo(() => engine.view?.(), [engine]);
  const [layout, setLayout] = useState<GridLayout>();
  /** Counts changes to the workbook, any of which may have moved rows or columns. */
  const [change, setChange] = useState(0);
  useEffect(() => {
    if (!view) return;
    const read = () => setLayout(view.layout());
    read();
    const stop = view.onLayout(read);
    const off = engine.onChange(() => setChange((value) => value + 1));
    return () => {
      stop();
      off();
    };
  }, [view, engine]);
  const sheetId = layout?.sheetId;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `change` says when the rows may differ
  const here = useMemo(() => {
    const known = new Map<string, ReturnType<NonNullable<SheetEngine["axes"]>>>();
    const axesOf = (id: string) => {
      if (!known.has(id)) known.set(id, engine.axes?.(id));
      return known.get(id);
    };
    return people.flatMap((peer) => {
      if (!peer.at || peer.at.sheet !== sheetId) return [];
      const cells = cellsOf(peer.at, axesOf);
      return cells ? [{ peer, cells }] : [];
    });
  }, [people, sheetId, engine, change]);
  if (!view || !layout) return null;
  const { cells: area, scale } = layout;
  return (
    <>
      {here.map(({ peer, cells }) => (
        <span className="suite-sr-only" key={peer.client}>
          {peer.name} selected {a1(cells)}
        </span>
      ))}
      {createPortal(
        here.map(({ peer, cells }) => {
          const rect = cellsRect(cells, layout);
          const { left, top, hidden } = onScreen(rect, layout);
          const x = left + hidden.left * scale;
          const y = top + hidden.top * scale;
          const width = (rect.width - hidden.left) * scale;
          const height = (rect.height - hidden.top) * scale;
          const seen =
            width > 0 &&
            height > 0 &&
            x < area.left + area.width &&
            y < area.top + area.height &&
            rect.width > 0;
          if (!seen) return null;
          return (
            <div
              key={peer.client}
              className="sht-person"
              data-person={peer.webId}
              data-cells={a1(cells)}
              // The first row has no room for a name above it.
              data-below={y < area.top + 18 || undefined}
              aria-hidden="true"
              style={
                {
                  left: x,
                  top: y,
                  width,
                  height,
                  "--sht-person": presenceColour(peer.webId),
                } as CSSProperties
              }
            >
              <span>{peer.name}</span>
            </div>
          );
        }),
        view.host,
      )}
    </>
  );
}
