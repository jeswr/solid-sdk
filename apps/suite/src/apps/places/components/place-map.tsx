// AUTHORED-BY Claude Opus 5.6
"use client";
import { isNativeApp } from "@jeswr/suite-native";
import { Button, IconButton } from "@jeswr/suite-ui";
import {
  Image as ImageIcon,
  ImageOff,
  Map as MapIcon,
  MapPin,
  Maximize2,
  Minus,
  Plus,
  X,
} from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useConnectionState } from "@/shell/sync/connection-state";
import { distance, plural } from "../lib/format";
import {
  fitView,
  groupMarkers,
  labelled,
  type MapView,
  type Marker,
  offsetOf,
  type Point,
  type Position,
  pan,
  positionAt,
  type Size,
  scaleBar,
  tilesFor,
  zoomAt,
} from "../lib/map";
import {
  allowMapImages,
  declineMapImages,
  mapImagesAllowed,
  mapImagesDeclined,
  subscribeMapImages,
} from "../state/map-images";

export interface PlaceMarker extends Marker {
  icon: ReactNode;
}
export interface MapLine {
  id: string;
  from: Position;
  to: Position;
}
export function useMapImages(webId: string): boolean {
  return useSyncExternalStore(
    subscribeMapImages,
    () => mapImagesAllowed(webId),
    () => false,
  );
}
function useInvitationDeclined(webId: string): boolean {
  return useSyncExternalStore(
    subscribeMapImages,
    () => mapImagesDeclined(webId),
    () => true,
  );
}
/** On the map, but no part of it: a press there neither drags it nor chooses a position. */
const isControl = (target: EventTarget) =>
  !!(target as Element).closest("button, a, .pl-map-invite");
const none: readonly MapLine[] = [];
const offsetStyle = ({ x, y }: Point): CSSProperties => ({
  transform: `translate(${x}px, ${y}px)`,
});

/**
 * A map of places. It fetches nothing until the person allows map images; without them, and
 * offline, the markers keep their true positions on a plain grid.
 */
export function PlaceMap({
  webId,
  label,
  markers,
  lines = none,
  selected,
  onSelect,
  onPick,
  pin,
  approach = false,
  onPin,
  tools,
  embedded = false,
}: {
  webId: string;
  label: string;
  markers: readonly PlaceMarker[];
  lines?: readonly MapLine[];
  selected?: string | undefined;
  onSelect?: ((id: string) => void) | undefined;
  /** Choose a position: by clicking the map, or its middle with the keyboard. */
  onPick?: ((position: Position) => void) | undefined;
  /** A position that is no place yet, and what a click on an empty part of the map does with it. */
  pin?: Position | null | undefined;
  /** Bring the pin into view, close by: it is where the person is, not where they clicked. */
  approach?: boolean;
  onPin?: ((position: Position | null) => void) | undefined;
  /** More buttons beside the map's own. */
  tools?: ReactNode;
  /** Part of a longer page: a one-finger drag up or down, and the wheel, still scroll the page. */
  embedded?: boolean;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size>({ width: 600, height: 360 });
  /** Null follows the markers until the person moves the map. */
  const [moved, setMoved] = useState<MapView | null>(null);
  const allowed = useMapImages(webId);
  const online = useConnectionState() === "online";
  // The native shells send no website address with image requests, which OpenStreetMap requires.
  const native = isNativeApp();
  const images = allowed && online && !native;
  const [broken, setBroken] = useState(false);
  /** The explanation is open. Until then each map only offers its images. */
  const [asking, setAsking] = useState(false);
  const explanation = useId();
  const declined = useInvitationDeclined(webId);
  const imageless = !allowed && !native && online;
  const inviting = imageless && (asking || !declined);
  const answer = (allow: boolean) => {
    setAsking(false);
    if (allow) allowMapImages(webId, true);
    else declineMapImages(webId);
    // The question is gone; keep the keyboard on the map.
    frame.current?.focus({ preventScroll: true });
  };

  const chosen = markers.find(({ id }) => id === selected);
  const picking = !!onPick;
  // A journey whose place has no marker is still in view from end to end.
  const ends = useMemo(
    () => [...markers, ...lines.flatMap(({ from, to }) => [from, to])],
    [markers, lines],
  );
  const fitted = useMemo(
    // The markers start clear of the invitation along the top, and of a phone's buttons on the left.
    () =>
      fitView(picking && chosen ? [chosen] : ends, size, {
        down: inviting ? 76 : 48,
        across: size.width < 480 ? 80 : 64,
      }),
    [ends, chosen, picking, size, inviting],
  );
  const view = moved ?? fitted;
  const current = useRef(view);
  current.current = view;
  const change = useCallback((next: MapView) => {
    current.current = next;
    setMoved(next);
  }, []);

  useEffect(() => {
    const element = frame.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry?.contentRect ?? { width: 0, height: 0 };
      if (width && height) setSize({ width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // The chosen marker is always drawn by itself, never inside a group.
  const groups = useMemo(() => {
    const rest = chosen ? markers.filter((marker) => marker !== chosen) : markers;
    return [...groupMarkers(rest, view.zoom), ...(chosen ? groupMarkers([chosen], 0) : [])];
  }, [markers, chosen, view.zoom]);
  // Another set of markers (a new day, say) is shown whole again.
  const ids = [...markers, ...lines].map(({ id }) => id).join();
  const shown = useRef(ids);
  useEffect(() => {
    if (shown.current !== ids && !picking) setMoved(null);
    shown.current = ids;
  }, [ids, picking]);
  // Bring a place chosen elsewhere into view, close enough to tell it from its neighbours.
  const latest = useRef({ markers, size, picking });
  latest.current = { markers, size, picking: picking || !!pin };
  const target = pin ?? chosen;
  const [latitude, longitude] = [target?.latitude, target?.longitude];
  useEffect(() => {
    if (latitude === undefined || longitude === undefined) return;
    if (approach) {
      change({ latitude, longitude, zoom: Math.max(current.current.zoom, 15) });
      return;
    }
    const { markers: all, size: room, picking: free } = latest.current;
    const at = offsetOf({ latitude, longitude }, current.current);
    const visible = Math.abs(at.x) < room.width / 2 - 20 && Math.abs(at.y) < room.height / 2 - 20;
    const crowded =
      !free &&
      all.some((marker) => {
        const other = offsetOf(marker, current.current);
        const apart = Math.hypot(other.x - at.x, other.y - at.y);
        return apart > 0 && apart < 44;
      });
    if (visible && !crowded) return;
    change({ latitude, longitude, zoom: Math.max(current.current.zoom, 15) });
  }, [latitude, longitude, approach, change]);

  /** Whole zooms keep the images sharp, so a wheel or pinch settles on one. */
  const settling = useRef<ReturnType<typeof setTimeout>>(undefined);
  const zoomSmoothly = useCallback(
    (zoom: number, at: Point) => {
      change(zoomAt(current.current, zoom, at));
      clearTimeout(settling.current);
      settling.current = setTimeout(
        () => change(zoomAt(current.current, Math.round(current.current.zoom), at)),
        180,
      );
    },
    [change],
  );
  useEffect(() => () => clearTimeout(settling.current), []);
  const fromCentre = useCallback((clientX: number, clientY: number): Point => {
    const box = frame.current?.getBoundingClientRect();
    return box
      ? { x: clientX - box.left - box.width / 2, y: clientY - box.top - box.height / 2 }
      : { x: 0, y: 0 };
  }, []);
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    // React listens passively, and the page must not scroll or zoom under the map.
    const wheel = (event: WheelEvent) => {
      if (embedded && !event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const lines = event.deltaMode === 1 ? 16 : 1;
      const step = Math.max(-1, Math.min(1, (-event.deltaY * lines) / (event.ctrlKey ? 60 : 240)));
      zoomSmoothly(current.current.zoom + step, fromCentre(event.clientX, event.clientY));
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [embedded, zoomSmoothly, fromCentre]);

  const pointers = useRef(new Map<number, Point>());
  const dragged = useRef(false);
  const start = useRef<Point>({ x: 0, y: 0 });
  const down = (event: PointerEvent) => {
    if (event.button !== 0 || (event.target as Element).closest(".pl-map-invite")) return;
    if (!pointers.current.size) dragged.current = false;
    const at = { x: event.clientX, y: event.clientY };
    pointers.current.set(event.pointerId, at);
    start.current = at;
  };
  const move = (event: PointerEvent) => {
    const before = pointers.current.get(event.pointerId);
    if (!before) return;
    const at = { x: event.clientX, y: event.clientY };
    if (!dragged.current && pointers.current.size === 1) {
      if (Math.hypot(at.x - start.current.x, at.y - start.current.y) < 5) return;
    }
    if (!dragged.current) {
      dragged.current = true;
      // Only now, so that a press without a drag still reaches the marker under it.
      frame.current?.setPointerCapture?.(event.pointerId);
    }
    const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1];
    pointers.current.set(event.pointerId, at);
    if (!other) {
      change(pan(current.current, { x: before.x - at.x, y: before.y - at.y }));
      return;
    }
    const gap = (point: Point) => Math.max(1, Math.hypot(point.x - other.x, point.y - other.y));
    const middle = (point: Point) => fromCentre((point.x + other.x) / 2, (point.y + other.y) / 2);
    const [from, to] = [middle(before), middle(at)];
    change(pan(current.current, { x: from.x - to.x, y: from.y - to.y }));
    zoomSmoothly(current.current.zoom + Math.log2(gap(at) / gap(before)), to);
  };
  const up = (event: PointerEvent) => void pointers.current.delete(event.pointerId);
  const step = (count: number) => change(zoomAt(view, Math.round(view.zoom) + count));
  const keys = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const moves: Record<string, Point> = {
      ArrowLeft: { x: -80, y: 0 },
      ArrowRight: { x: 80, y: 0 },
      ArrowUp: { x: 0, y: -80 },
      ArrowDown: { x: 0, y: 80 },
    };
    const by = moves[event.key];
    if (by) change(pan(view, by));
    else if (event.key === "+" || event.key === "=") step(1);
    else if (event.key === "-" || event.key === "_") step(-1);
    else if (event.key === "0" || event.key === "Home") setMoved(null);
    else return;
    event.preventDefault();
  };

  const choose = (offset: Point) => {
    // The map stays put under the new marker.
    change(view);
    onPick?.(positionAt(offset, view));
  };
  const drawn = groups.map((group) => {
    const at = offsetOf(group.position, view);
    return { ...group, at: { x: at.x + group.nudge.x, y: at.y + group.nudge.y } };
  });
  const inView = drawn.filter(
    ({ at }) => Math.abs(at.x) < size.width / 2 + 30 && Math.abs(at.y) < size.height / 2 + 30,
  );
  const names = labelled(
    inView.map(({ markers: [first, ...others], at }) => ({
      id: (first as PlaceMarker).id,
      name: others.length ? "" : (first as PlaceMarker).name,
      at,
    })),
  );
  const tiles = images ? tilesFor(view, size) : [];
  const scale = scaleBar(view);
  const origin = offsetOf({ latitude: 0, longitude: 0 }, view);
  return (
    <div className="pl-map" data-embedded={embedded || undefined}>
      <div
        ref={frame}
        className="pl-map-frame"
        role="application"
        aria-label={label}
        aria-roledescription="map"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: arrow keys pan and + and - zoom the map
        tabIndex={0}
        data-pick={onPick ? true : undefined}
        data-images={images || undefined}
        style={
          images
            ? undefined
            : {
                backgroundPosition: `calc(50% + ${origin.x % 64}px) calc(50% + ${origin.y % 64}px)`,
              }
        }
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onKeyDown={keys}
        onDoubleClick={(event) => {
          if (onPick || isControl(event.target)) return;
          // The first click of the two left a pin.
          onPin?.(null);
          change(zoomAt(view, Math.round(view.zoom) + 1, fromCentre(event.clientX, event.clientY)));
        }}
        onClick={(event) => {
          if (dragged.current || isControl(event.target)) return;
          const at = fromCentre(event.clientX, event.clientY);
          if (onPick) choose(at);
          else if (event.detail === 1) onPin?.(positionAt(at, view));
        }}
      >
        <div className="pl-map-centre">
          {tiles.map((tile) => (
            // biome-ignore lint/performance/noImgElement: map tiles load straight from OpenStreetMap, after consent
            <img
              key={tile.key}
              src={tile.url}
              alt=""
              draggable={false}
              // OpenStreetMap asks to be told which website shows its images, and nothing more.
              referrerPolicy="origin"
              onLoad={() => setBroken(false)}
              onError={(event) => {
                event.currentTarget.style.visibility = "hidden";
                setBroken(true);
              }}
              style={{
                left: tile.left,
                top: tile.top,
                width: tile.size + 0.5,
                height: tile.size + 0.5,
              }}
            />
          ))}
          {lines.length > 0 && (
            <svg className="pl-map-lines" aria-hidden="true">
              {lines.map(({ id, from, to }) => {
                const [a, b] = [offsetOf(from, view), offsetOf(to, view)];
                return (
                  <g key={id}>
                    <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="pl-map-halo" />
                    <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
                  </g>
                );
              })}
            </svg>
          )}
          {inView.map(({ markers: [first, ...others], at }) => {
            const marker = first as PlaceMarker;
            if (others.length) {
              const all = [marker, ...others];
              const listed = all.slice(0, 3).map(({ name }) => name);
              return (
                <button
                  data-slot="plain"
                  key={`group ${marker.id}`}
                  type="button"
                  className="pl-map-group"
                  aria-label={`Zoom in on ${plural(all.length, "place")}: ${listed.join(", ")}${all.length > 3 ? " and more" : ""}`}
                  style={offsetStyle(at)}
                  onClick={() => {
                    if (dragged.current) return;
                    const next = fitView(all, size, { closest: 19 });
                    change({ ...next, zoom: Math.max(next.zoom, Math.floor(view.zoom) + 1) });
                    // The group is about to disappear; keep the keyboard on the map.
                    frame.current?.focus({ preventScroll: true });
                  }}
                >
                  {all.length}
                </button>
              );
            }
            const content = (
              <>
                <span className="pl-map-pin" aria-hidden="true">
                  {marker.icon}
                </span>
                <span
                  className="pl-map-name"
                  aria-hidden="true"
                  data-shown={names.has(marker.id) || undefined}
                >
                  {marker.name}
                </span>
              </>
            );
            return onSelect ? (
              <button
                data-slot="plain"
                key={marker.id}
                type="button"
                className="pl-map-marker"
                aria-label={marker.name}
                aria-pressed={marker.id === selected}
                style={offsetStyle(at)}
                onClick={() => !dragged.current && onSelect(marker.id)}
              >
                {content}
              </button>
            ) : (
              <span
                key={marker.id}
                className="pl-map-marker"
                data-chosen={marker.id === selected || undefined}
                role="img"
                aria-label={marker.name}
                style={offsetStyle(at)}
              >
                {content}
              </span>
            );
          })}
          {pin && (
            <span
              className="pl-map-marker"
              data-chosen
              role="img"
              aria-label="Pin"
              style={offsetStyle(offsetOf(pin, view))}
            >
              <span className="pl-map-pin" aria-hidden="true">
                <MapPin size={16} />
              </span>
            </span>
          )}
          {onPick && <span className="pl-map-cross" aria-hidden="true" />}
        </div>
        <div className="pl-map-tools">
          <IconButton label="Zoom in" variant="outline" onClick={() => step(1)}>
            <Plus size={16} aria-hidden="true" />
          </IconButton>
          <IconButton label="Zoom out" variant="outline" onClick={() => step(-1)}>
            <Minus size={16} aria-hidden="true" />
          </IconButton>
          {markers.length > 0 && (
            <IconButton
              label={markers.length === 1 ? "Centre the map" : "Show all on the map"}
              variant="outline"
              onClick={() => setMoved(null)}
            >
              <Maximize2 size={16} aria-hidden="true" />
            </IconButton>
          )}
          {tools}
          {images && (
            <IconButton
              label="Turn off map images"
              variant="outline"
              onClick={() => {
                allowMapImages(webId, false);
                // Someone who turns them off knows where they are.
                declineMapImages(webId);
              }}
            >
              <ImageOff size={16} aria-hidden="true" />
            </IconButton>
          )}
          {imageless && !inviting && (
            <IconButton label="Show map images" variant="outline" onClick={() => setAsking(true)}>
              <ImageIcon size={16} aria-hidden="true" />
            </IconButton>
          )}
        </div>
        {inviting && (
          <div className="pl-map-invite" data-asking={asking || undefined}>
            {asking ? (
              <>
                <p id={explanation}>
                  Map images come from OpenStreetMap, which then sees which area you look at. It
                  isn’t told about your places.
                </p>
                <div className="pl-actions">
                  <Button
                    type="button"
                    size="sm"
                    autoFocus
                    aria-describedby={explanation}
                    onClick={() => answer(true)}
                  >
                    Load map images
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => answer(false)}>
                    Not now
                  </Button>
                </div>
              </>
            ) : (
              <>
                <Button type="button" size="sm" onClick={() => setAsking(true)}>
                  <MapIcon size={16} aria-hidden="true" />
                  Show map images
                </Button>
                <IconButton
                  label="Keep the map without images"
                  size="icon-sm"
                  variant="ghost"
                  onClick={() => answer(false)}
                >
                  <X size={16} aria-hidden="true" />
                </IconButton>
              </>
            )}
          </div>
        )}
        <span className="pl-map-scale" aria-hidden="true" style={{ width: scale.width }}>
          {distance(scale.metres)}
        </span>
        {images && (
          <a
            className="pl-map-credit"
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noopener noreferrer"
          >
            © OpenStreetMap contributors
          </a>
        )}
      </div>
      {onPick && (
        <Button type="button" variant="outline" size="sm" onClick={() => choose({ x: 0, y: 0 })}>
          Use the middle of the map
        </Button>
      )}
      {allowed && !native && (!online || broken) && (
        <p role="status" className="pl-muted">
          {online
            ? "Some map images couldn’t be loaded. Your places are still in the right positions."
            : "Map images need a connection. Your places are still in the right positions."}
        </p>
      )}
    </div>
  );
}
