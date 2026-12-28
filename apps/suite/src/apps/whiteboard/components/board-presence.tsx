// AUTHORED-BY GPT-6.3 Astra
"use client";
import { type Bounds, LIMITS, type Point } from "@jeswr/excalidraw-scene";
import { presenceColour } from "@jeswr/suite-ui";
import { type CSSProperties, type RefObject, useEffect, useRef, useState } from "react";
import { livePerson, openPresence, presenceNews } from "@/lib/live/presence";
import { liveServices } from "@/lib/live/services";
import type { PodSession } from "@/lib/session/pod-session";
import { useSuiteEnvironment } from "@/shell/environment";
import { canvasPoint, type Viewport } from "../lib/viewport";

type Peer = {
  client: number;
  id: string;
  name: string;
  pointer: Point | null;
  selection: Bounds | null;
};
const coordinate = (value: unknown): value is number =>
  typeof value === "number" && Math.abs(value) <= LIMITS.coordinate;
function point(value: unknown): Point | null {
  return Array.isArray(value) && value.length === 2 && coordinate(value[0]) && coordinate(value[1])
    ? [value[0], value[1]]
    : null;
}
function box(value: unknown): Bounds | null {
  if (!value || typeof value !== "object") return null;
  const { x, y, width, height } = value as Partial<Bounds>;
  return coordinate(x) &&
    coordinate(y) &&
    coordinate(width) &&
    coordinate(height) &&
    width >= 0 &&
    height >= 0
    ? { x, y, width, height }
    : null;
}

const SEND_MS = 50;
const CHECK_MS = 500;
const MAX_PEERS = 32;

/** The board is still saved and read as a whole. Only locations and a hint to read it travel here. */
export function BoardPresence({
  session,
  drawing,
  canvas,
  view,
  size,
  selection,
  saved,
  check,
}: {
  session: PodSession;
  drawing: string;
  canvas: RefObject<HTMLDivElement | null>;
  view: Viewport;
  size: { width: number; height: number };
  selection: Bounds | null;
  saved: number;
  check: () => Promise<unknown>;
}) {
  const { SUITE_TEST_CAPS: caps } = useSuiteEnvironment();
  const [peers, setPeers] = useState<Peer[]>([]);
  const [news, setNews] = useState("");
  const current = useRef({ view, selection, saved, check });
  const publish = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    current.current = { view, selection, saved, check };
    publish.current?.();
  }, [view, selection, saved, check]);

  useEffect(() => {
    const surface = canvas.current;
    if (!surface || !drawing || caps.realtimeCollab === false || session.active?.() === false)
      return;
    let stopped = false;
    let leave: (() => void) | undefined;
    const active = () => !stopped && session.active?.() !== false;
    void liveServices(session, caps, drawing)
      .then((services) => {
        if (
          !active() ||
          services.mode === "log" ||
          services.storage.features.realtimeCollab.state !== "available"
        )
          return;
        // No tab-only room. A public link opened without an account never gets here.
        const room = openPresence(session, drawing, { services, channel: false });
        const { awareness } = room;
        const user = { webId: session.webId, name: session.displayName || session.webId };
        let screen: Point | null = null;
        let sending: ReturnType<typeof setTimeout> | undefined;
        let checking: ReturnType<typeof setTimeout> | undefined;
        let busy = false;
        let again = false;
        let lastCheck = -Infinity;
        let people = new Map<string, string>();
        let counters = new Map<number, number>();
        const send = () => {
          sending = undefined;
          if (!active()) return leave?.();
          if (document.visibilityState === "hidden") return awareness.setLocalState(null);
          const { view, selection, saved } = current.current;
          const pointer = screen && point(canvasPoint(view, screen[0], screen[1]));
          awareness.setLocalState({ user, pointer, selection: box(selection), saved });
        };
        const queue = () => {
          sending ??= setTimeout(send, SEND_MS);
        };
        const move = (event: PointerEvent) => {
          if (event.isPrimary === false) return;
          const rect = surface.getBoundingClientRect();
          screen = [event.clientX - rect.left, event.clientY - rect.top];
          queue();
        };
        const clear = () => {
          screen = null;
          queue();
        };
        const lift = (event: PointerEvent) => {
          if (event.pointerType === "touch") clear();
        };
        const visibility = () => {
          screen = null;
          clearTimeout(sending);
          send();
        };

        // A counter is untrusted. Coalesce bursts, never fetch a supplied address or accept a scene.
        const look = async () => {
          checking = undefined;
          if (!active() || !room.connected || document.visibilityState === "hidden") return;
          if (busy) {
            again = true;
            return;
          }
          busy = true;
          lastCheck = Date.now();
          await current.current.check();
          busy = false;
          if (again) {
            again = false;
            void look();
          }
        };
        const receive = () => {
          if (!active()) return leave?.();
          const next: Peer[] = [];
          const latest = new Map<number, number>();
          const here = new Map<string, string>();
          if (room.connected) {
            for (const [client, state] of awareness.getStates()) {
              if (client === awareness.clientID) continue;
              const who = livePerson(state?.user);
              if (!who) continue;
              const count = state.saved;
              if (Number.isSafeInteger(count) && count > 0) {
                latest.set(client, count);
                if (count !== counters.get(client) && checking === undefined) {
                  const wait = lastCheck + CHECK_MS - Date.now();
                  if (wait <= 0) void look();
                  else checking = setTimeout(look, wait);
                }
              }
              if (who.id === user.webId) continue;
              here.set(who.id, who.name);
              next.push({
                client,
                ...who,
                pointer: point(state.pointer),
                selection: box(state.selection),
              });
              if (next.length >= MAX_PEERS) break;
            }
          }
          counters = latest;
          if (!room.connected) setNews("");
          else if (people.size !== here.size || [...here.keys()].some((id) => !people.has(id)))
            setNews(presenceNews(people, here));
          people = here;
          setPeers(next);
        };
        const change = ({
          added,
          updated,
          removed,
        }: {
          added: number[];
          updated: number[];
          removed: number[];
        }) => {
          if ([...added, ...updated, ...removed].some((id) => id !== awareness.clientID)) receive();
        };
        leave = () => {
          leave = undefined;
          publish.current = undefined;
          clearTimeout(sending);
          clearTimeout(checking);
          awareness.off("change", change);
          surface.removeEventListener("pointermove", move);
          surface.removeEventListener("pointerdown", move);
          surface.removeEventListener("pointerleave", clear);
          surface.removeEventListener("pointercancel", clear);
          surface.removeEventListener("pointerup", lift);
          window.removeEventListener("blur", clear);
          document.removeEventListener("visibilitychange", visibility);
          room.destroy();
          setPeers([]);
          setNews("");
        };
        awareness.on("change", change);
        surface.addEventListener("pointermove", move);
        surface.addEventListener("pointerdown", move);
        surface.addEventListener("pointerleave", clear);
        surface.addEventListener("pointercancel", clear);
        surface.addEventListener("pointerup", lift);
        window.addEventListener("blur", clear);
        document.addEventListener("visibilitychange", visibility);
        publish.current = queue;
        send();
      })
      .catch(() => leave?.());
    return () => {
      stopped = true;
      leave?.();
    };
  }, [session, drawing, caps, canvas]);

  if (!peers.length && !news) return null;
  return (
    <>
      <span className="wb-hidden wb-peer-news" role="status">
        {news}
      </span>
      {peers.map(({ client, id, name, pointer, selection }) => {
        const colour = presenceColour(id);
        const left = view.x + (pointer?.[0] ?? 0) * view.zoom;
        const top = view.y + (pointer?.[1] ?? 0) * view.zoom;
        return (
          <div
            key={client}
            className="wb-peer"
            style={{ "--wb-peer-colour": colour } as CSSProperties}
            aria-hidden="true"
          >
            {selection && (
              <div
                className="wb-peer-selection"
                style={{
                  left: view.x + selection.x * view.zoom,
                  top: view.y + selection.y * view.zoom,
                  width: selection.width * view.zoom,
                  height: selection.height * view.zoom,
                }}
              >
                {!pointer && <bdi className="wb-peer-name">{name}</bdi>}
              </div>
            )}
            {pointer && (
              <div
                className="wb-peer-pointer"
                style={{ left, top }}
                data-left={left > size.width - 150 || undefined}
                data-above={top > size.height - 48 || undefined}
              >
                <svg className="wb-peer-arrow" width="20" height="24" aria-hidden="true">
                  <path
                    d="M1 1L18 13L10 14L6 22Z"
                    stroke="white"
                    strokeWidth="1.5"
                    strokeLinejoin="round"
                    fill="currentColor"
                  />
                </svg>
                <bdi className="wb-peer-name">{name}</bdi>
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}
