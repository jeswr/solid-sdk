// AUTHORED-BY GPT-6.3 Astra
"use client";
import type { SlideObject } from "@jeswr/solid-slides";
import { presenceColour } from "@jeswr/suite-ui";
import { Y_PROTOCOL_V1 } from "@jeswr/y-solid/presence";
import { MousePointer2 } from "lucide-react";
import { type CSSProperties, type RefObject, useEffect, useRef, useState } from "react";
import { livePerson, openPresence, presenceNews } from "@/lib/live/presence";
import { isAllowed, onAgreementsChange } from "@/lib/other-pods/agreements";
import type { PodSession } from "@/lib/session/pod-session";
import { useSuiteEnvironment } from "@/shell/environment";
import { onBeforeSignOut } from "@/shell/session/sign-out-cleanup";
import { SLIDE_WIDTH } from "../lib/design";
import { groupsOf } from "../lib/groups";
import { groupFrame, objectName } from "../lib/objects";
import { type LaserPoint, laserAt, readLaser } from "../state/presentation";

type Room = ReturnType<typeof openPresence>;
interface Connection {
  session: PodSession;
  url: string;
  instance: string;
  room: Room;
  active: () => boolean;
}

/** One relay ticket for the open presentation. Changing slides only moves the cursor. */
export function useSlideRoom(
  session: PodSession,
  url: string | undefined,
  instance: string,
  own: boolean,
) {
  const enabled = useSuiteEnvironment().SUITE_TEST_CAPS.realtimeCollab !== false;
  const [connection, setConnection] = useState<Connection>();
  useEffect(() => {
    if (!enabled || !url || session.mode === "demo" || typeof WebSocket === "undefined") return;
    let closed = false;
    let room: Room | undefined;
    const active = () =>
      !closed && session.active?.() !== false && (own || isAllowed(session, url));
    if (!active()) return;
    const close = () => {
      closed = true;
      room?.destroy();
      setConnection(undefined);
    };
    const stop = onBeforeSignOut(async ({ kind, webId, storageUrl }) => {
      if (kind === session.mode && webId === session.webId && storageUrl === session.storageUrl)
        close();
    });
    const off = own
      ? undefined
      : onAgreementsChange(() => {
          if (!active()) close();
        });
    void (async () => {
      const { liveServices } = await import("@/lib/live/services");
      if (!active()) return;
      const services = await liveServices(session, { liveUpdates: false }, url);
      const service = services.storage.features.realtimeCollab;
      if (
        !active() ||
        services.mode === "log" ||
        !services.fetch ||
        service.state !== "available" ||
        !service.detail.endpoint ||
        !service.detail.protocols.includes(Y_PROTOCOL_V1)
      )
        return;
      // A browser channel cannot establish that another person has access.
      room = openPresence(session, url, { services, instance, channel: false });
      setConnection({ session, url, instance, room, active });
    })().catch(() => {
      // Discovery is optional. The presentation continues to use conditional saves.
    });
    return () => {
      stop();
      off?.();
      close();
    };
  }, [enabled, session, url, instance, own]);
  return enabled &&
    connection?.session === session &&
    connection.url === url &&
    connection.instance === instance &&
    connection.active()
    ? connection
    : undefined;
}

const validId = (id: unknown): id is string =>
  typeof id === "string" && id.length > 0 && id.length <= 256 && !/[\p{Cc}\p{Cf}]/u.test(id);
const MAX_SELECTION = 100;
interface Peer {
  client: number;
  id: string;
  name: string;
  cursor: LaserPoint | null;
  selected: Set<string>;
}

/** Treat every position and label as untrusted. Resolve geometry only against this slide. */
function people({ room, instance, session, active }: Connection, slide: string) {
  const peers: Peer[] = [];
  if (!room.connected || !active()) return peers;
  const { awareness } = room;
  for (const [client, state] of awareness.getStates()) {
    if (client === awareness.clientID || state?.instance !== instance || state.slide !== slide)
      continue;
    const user = livePerson(state.user);
    if (!user || user.id === session.webId) continue;
    const ids: unknown = state.selected;
    if (!Array.isArray(ids) || ids.length > MAX_SELECTION || !ids.every(validId)) continue;
    const cursor = readLaser({ laser: state.cursor }) ?? null;
    peers.push({ ...user, client, cursor, selected: new Set<string>(ids) });
    if (peers.length >= 24) break;
  }
  return peers;
}

/** Send only identifiers and a position relative to the paper, never text or speaker notes. */
export function SlideCursors({
  connection,
  stage,
  slide,
  objects,
  selected,
  height,
}: {
  connection: Connection;
  stage: RefObject<HTMLDivElement | null>;
  slide: string;
  objects: readonly SlideObject[];
  selected: readonly string[];
  height: number;
}) {
  const {
    session,
    instance,
    room: { awareness },
  } = connection;
  const [peers, setPeers] = useState<Peer[]>([]);
  const [news, setNews] = useState("");
  const chosen = JSON.stringify(selected.filter(validId).slice(0, MAX_SELECTION));
  const send = useRef<(ids: string[]) => void>(undefined);
  useEffect(() => {
    const paper = stage.current;
    const person = livePerson({ webId: session.webId, name: session.displayName || session.webId });
    if (!paper || !person || !validId(slide)) return;
    const user = { webId: person.id, name: person.name };
    let ids: string[] = [];
    let cursor: LaserPoint | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let known = new Map<string, string>();
    const read = () => {
      const next = people(connection, slide);
      const now = new Map(next.map(({ id, name }) => [id, name]));
      const changes = presenceNews(known, now);
      if (changes) setNews(changes);
      known = now;
      setPeers(next);
    };
    const publish = () => {
      clearTimeout(timer);
      timer = undefined;
      if (!connection.active()) return;
      awareness.setLocalState(
        document.visibilityState === "hidden"
          ? null
          : { user, instance, slide, cursor, selected: ids },
      );
    };
    const move = (event: PointerEvent) => {
      cursor = laserAt(paper.getBoundingClientRect(), event);
      timer ??= setTimeout(publish, 50);
    };
    const leave = () => {
      cursor = null;
      publish();
    };
    send.current = (selection) => {
      ids = selection;
      publish();
    };
    const changed = ({
      added,
      updated,
      removed,
    }: {
      added: number[];
      updated: number[];
      removed: number[];
    }) => {
      if ([...added, ...updated, ...removed].some((client) => client !== awareness.clientID))
        read();
    };
    awareness.on("change", changed);
    read();
    paper.addEventListener("pointermove", move);
    paper.addEventListener("pointerleave", leave);
    paper.addEventListener("pointercancel", leave);
    window.addEventListener("blur", leave);
    document.addEventListener("visibilitychange", leave);
    return () => {
      clearTimeout(timer);
      send.current = undefined;
      paper.removeEventListener("pointermove", move);
      paper.removeEventListener("pointerleave", leave);
      paper.removeEventListener("pointercancel", leave);
      window.removeEventListener("blur", leave);
      document.removeEventListener("visibilitychange", leave);
      awareness.off("change", changed);
      if (connection.active()) awareness.setLocalState(null);
    };
  }, [connection, session, instance, slide, stage, awareness]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new slide or connection needs the current selection too.
  useEffect(() => send.current?.(JSON.parse(chosen)), [chosen, slide, connection]);
  if (!peers.length && !news) return null;
  const said: string[] = [];
  const marks = peers.map(({ client, id, name, cursor, selected }) => {
    const picked = objects.filter((object) => selected.has(object.id));
    const frames = groupsOf(picked).map(groupFrame);
    if (picked.length)
      said.push(
        `${name} selected ${picked.length === 1 ? objectName(picked[0] as SlideObject) : `${picked.length} objects`}.`,
      );
    const [first] = frames;
    const at = cursor ?? (first && { x: first.x / SLIDE_WIDTH, y: first.y / height });
    if (!at) return null;
    return (
      <div
        key={client}
        className="sld-peer"
        style={{ "--sld-person": presenceColour(id) } as CSSProperties}
      >
        {frames.map(({ x, y, width, height: h }, index) => (
          <div
            key={picked[index]?.id}
            className="sld-peer-frame"
            style={{
              left: `${(100 * x) / SLIDE_WIDTH}%`,
              top: `${(100 * y) / height}%`,
              width: `${(100 * width) / SLIDE_WIDTH}%`,
              height: `${(100 * h) / height}%`,
            }}
          />
        ))}
        <div
          className="sld-peer-point"
          data-right={at.x > 0.5 || undefined}
          data-bottom={at.y > 0.5 || undefined}
          style={{ left: `${at.x * 100}%`, top: `${at.y * 100}%` }}
        >
          {cursor && <MousePointer2 size={20} fill="currentColor" />}
          <bdi>{name}</bdi>
        </div>
      </div>
    );
  });
  return (
    <>
      <div className="sld-peers" aria-hidden="true">
        {marks}
      </div>
      <span role="status" className="sr-only">
        {[news, ...said].join(" ")}
      </span>
    </>
  );
}
