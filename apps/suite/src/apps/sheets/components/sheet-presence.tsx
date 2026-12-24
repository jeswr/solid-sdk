// AUTHORED-BY Claude Opus 5.6
"use client";
import { PresenceAvatars, presenceColour } from "@jeswr/suite-ui";
import type { PresenceRoom } from "@jeswr/y-solid/presence";
import { type CSSProperties, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import type { PodSession } from "@/lib/session/pod-session";
import { useSuiteEnvironment } from "@/shell/environment";
import { useMedia } from "../hooks/use-media";
import { cellsRect, onScreen } from "../lib/charts/place";
import type { GridLayout, SheetEngine } from "../lib/contract";
import { a1, cellsOf, type Peer, peers, placeOf, type Self } from "../lib/presence/people";
import "./sheet-presence.css";

/** How often a moving selection is told to others, at most. */
const TELL_MS = 100;

/** Who else has this spreadsheet open: their faces here, and their cells on the grid. */
export function SheetPresence({
  session,
  container,
  engine,
  editing,
}: {
  session: PodSession;
  container: string;
  engine: SheetEngine | null;
  /** Whether this person can change the spreadsheet. */
  editing: boolean;
}) {
  const { SUITE_TEST_CAPS: capabilities } = useSuiteEnvironment();
  const phone = useMedia("(max-width: 639px)");
  const [room, setRoom] = useState<PresenceRoom>();
  const [people, setPeople] = useState<Peer[]>([]);
  // The addresses alone: a refreshed session is the same person in the same room.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useEffect(() => {
    let live = true;
    let joined: PresenceRoom | undefined;
    void import("../lib/presence/room")
      .then(({ openRoom }) => openRoom(session, container, capabilities))
      .then(
        (opened) => {
          joined = opened;
          if (!live) return opened.destroy();
          const read = () =>
            setPeople(peers(opened.awareness.getStates(), opened.awareness.clientID));
          opened.awareness.on("change", read);
          read();
          setRoom(opened);
        },
        // The spreadsheet works the same without anybody being shown.
        () => {},
      );
    return () => {
      live = false;
      joined?.destroy();
      setRoom(undefined);
      setPeople([]);
    };
  }, [session.webId, container]);

  const { webId, displayName } = session;
  useEffect(() => {
    if (!room) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tell = () => {
      timer = undefined;
      const { sheetId, range } = engine?.selection?.() ?? {};
      const at = engine?.axes && sheetId && range && placeOf(sheetId, range, engine.axes);
      const self: Self = {
        user: { webId, name: displayName || webId },
        editing,
        ...(at && { at }),
      };
      if (JSON.stringify(self) !== JSON.stringify(room.awareness.getLocalState()))
        room.awareness.setLocalState({ ...self });
    };
    const soon = () => {
      timer ??= setTimeout(tell, TELL_MS);
    };
    tell();
    const off = engine?.onSelection?.(soon);
    return () => {
      off?.();
      clearTimeout(timer);
    };
  }, [room, engine, editing, webId, displayName]);

  return (
    <>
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
      {engine && people.length > 0 && <Selections engine={engine} people={people} />}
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
  return createPortal(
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
  );
}
