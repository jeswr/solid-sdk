// AUTHORED-BY Claude Opus 5.6
/** Web Mercator arithmetic for the places map. Pixels are measured from the map's centre. */
export interface Position {
  latitude: number;
  longitude: number;
}
export interface MapView extends Position {
  zoom: number;
}
export interface Size {
  width: number;
  height: number;
}
export interface Point {
  x: number;
  y: number;
}
export const MIN_ZOOM = 1;
/** The closest zoom that tile.openstreetmap.org draws. */
export const MAX_ZOOM = 19;
const TILE = 256;
/** Mercator stretches the poles to infinity; the square world map ends here. */
const MAX_LATITUDE = 85.0511;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const worldSize = (zoom: number) => TILE * 2 ** zoom;
const clampZoom = (zoom: number) => clamp(zoom, MIN_ZOOM, MAX_ZOOM);

/** Pixels from the top left of the whole world map at this zoom. */
export function project({ latitude, longitude }: Position, zoom: number): Point {
  const size = worldSize(zoom);
  const sine = Math.sin((clamp(latitude, -MAX_LATITUDE, MAX_LATITUDE) * Math.PI) / 180);
  return {
    x: ((longitude + 180) / 360) * size,
    y: (0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI)) * size,
  };
}
export function unproject({ x, y }: Point, zoom: number): Position {
  const size = worldSize(zoom);
  const turn = (((x / size) % 1) + 1) % 1;
  const angle = Math.PI * (1 - (2 * clamp(y, 0, size)) / size);
  return {
    latitude: (Math.atan(Math.sinh(angle)) * 180) / Math.PI,
    longitude: turn * 360 - 180,
  };
}
/** Where a position is drawn, taking the copy of the world nearest to the centre. */
export function offsetOf(position: Position, view: MapView): Point {
  const size = worldSize(view.zoom);
  const centre = project(view, view.zoom);
  const at = project(position, view.zoom);
  const across = at.x - centre.x;
  return { x: across - Math.round(across / size) * size, y: at.y - centre.y };
}
export function positionAt(offset: Point, view: MapView): Position {
  const centre = project(view, view.zoom);
  return unproject({ x: centre.x + offset.x, y: centre.y + offset.y }, view.zoom);
}
/** Move the map so that what was at `offset` is in the centre. */
export function pan(view: MapView, offset: Point): MapView {
  return { ...positionAt(offset, view), zoom: view.zoom };
}
/** Zoom while the position under `offset` stays where it is. */
export function zoomAt(view: MapView, zoom: number, offset: Point = { x: 0, y: 0 }): MapView {
  const next = clampZoom(zoom);
  const anchor = project(positionAt(offset, view), next);
  return { ...unproject({ x: anchor.x - offset.x, y: anchor.y - offset.y }, next), zoom: next };
}
export const DEFAULT_VIEW: MapView = { latitude: 30, longitude: 10, zoom: MIN_ZOOM };
/** The closest whole zoom that shows every position with room for its marker. */
export function fitView(
  positions: readonly Position[],
  { width, height }: Size,
  {
    across = 64,
    down = 48,
    closest = 15,
  }: { across?: number; down?: number; closest?: number } = {},
): MapView {
  const [first] = positions;
  if (!first) return DEFAULT_VIEW;
  // Measure from the first position, so a group either side of the date line stays together.
  const origin: MapView = { ...first, zoom: 0 };
  let [left, right, top, bottom] = [0, 0, 0, 0];
  for (const position of positions) {
    const { x, y } = offsetOf(position, origin);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  const centre = positionAt({ x: (left + right) / 2, y: (top + bottom) / 2 }, origin);
  const room = (space: number, needed: number) =>
    needed === 0 ? closest : Math.log2(Math.max(1, space) / needed);
  const zoom = Math.floor(
    Math.min(
      closest,
      room(width - across * 2, right - left),
      room(height - down * 2, bottom - top),
    ),
  );
  return { ...centre, zoom: clampZoom(zoom) };
}

export interface Tile {
  key: string;
  url: string;
  left: number;
  top: number;
  size: number;
}
/** The map images that cover the view, and no others: none are fetched ahead of need. */
export function tilesFor(view: MapView, { width, height }: Size): Tile[] {
  const level = clamp(Math.round(view.zoom), 0, MAX_ZOOM);
  const count = 2 ** level;
  const size = TILE * 2 ** (view.zoom - level);
  const centre = project(view, view.zoom);
  const column = (offset: number) => Math.floor((centre.x + offset) / size);
  const row = (offset: number) => Math.floor((centre.y + offset) / size);
  const tiles: Tile[] = [];
  for (let y = Math.max(0, row(-height / 2)); y <= Math.min(count - 1, row(height / 2)); y++)
    for (let x = column(-width / 2); x <= column(width / 2); x++) {
      const wrapped = ((x % count) + count) % count;
      tiles.push({
        key: `${level}/${x}/${y}`,
        url: `https://tile.openstreetmap.org/${level}/${wrapped}/${y}.png`,
        left: x * size - centre.x,
        top: y * size - centre.y,
        size,
      });
    }
  return tiles;
}

export interface Marker extends Position {
  id: string;
  name: string;
}
export interface MarkerGroup<T extends Marker> {
  markers: T[];
  /** Where the group is drawn, moved apart from a neighbour at the same spot. */
  position: Position;
  nudge: Point;
}
const GROUP_DISTANCE = 44;
/**
 * Group markers that would overlap at this zoom. Panning never regroups them. At the closest
 * zoom nothing is grouped: places at one spot are set out in a ring so that each can be chosen.
 */
export function groupMarkers<T extends Marker>(
  markers: readonly T[],
  zoom: number,
): MarkerGroup<T>[] {
  if (zoom >= MAX_ZOOM) {
    const spots = new Map<string, T[]>();
    for (const marker of markers) {
      const spot = `${marker.latitude.toFixed(5)},${marker.longitude.toFixed(5)}`;
      spots.set(spot, [...(spots.get(spot) ?? []), marker]);
    }
    return [...spots.values()].flatMap((same) =>
      same.map((marker, index) => {
        const turn = (index / same.length) * 2 * Math.PI;
        const radius = same.length === 1 ? 0 : Math.max(30, same.length * 7.5);
        return {
          markers: [marker],
          position: marker,
          nudge: { x: Math.sin(turn) * radius, y: -Math.cos(turn) * radius },
        };
      }),
    );
  }
  const cells = new Map<string, { at: Point; group: MarkerGroup<T> }[]>();
  const groups: MarkerGroup<T>[] = [];
  for (const marker of markers) {
    const at = project(marker, zoom);
    const column = Math.floor(at.x / GROUP_DISTANCE);
    const row = Math.floor(at.y / GROUP_DISTANCE);
    let joined: MarkerGroup<T> | undefined;
    for (let x = column - 1; x <= column + 1 && !joined; x++)
      for (let y = row - 1; y <= row + 1 && !joined; y++)
        joined = cells
          .get(`${x},${y}`)
          ?.find(
            (other) => Math.hypot(other.at.x - at.x, other.at.y - at.y) < GROUP_DISTANCE,
          )?.group;
    if (joined) {
      joined.markers.push(marker);
      continue;
    }
    const group = { markers: [marker], position: marker, nudge: { x: 0, y: 0 } };
    groups.push(group);
    const cell = `${column},${row}`;
    cells.set(cell, [...(cells.get(cell) ?? []), { at, group }]);
  }
  return groups;
}

/** Single markers whose name fits under them without covering another marker or name. */
export function labelled(items: readonly { id: string; name: string; at: Point }[]): Set<string> {
  const taken = items.map(({ at }) => ({ left: at.x - 18, right: at.x + 18, y: at.y, half: 18 }));
  const shown = new Set<string>();
  items.forEach(({ id, name, at }, index) => {
    const width = Math.min(140, name.length * 7 + 12) / 2;
    const box = { left: at.x - width, right: at.x + width, y: at.y + 29, half: 10 };
    const clear = taken.every(
      (other, position) =>
        position === index ||
        other.right < box.left ||
        other.left > box.right ||
        Math.abs(other.y - box.y) > other.half + box.half,
    );
    if (!clear) return;
    shown.add(id);
    taken.push(box);
  });
  return shown;
}

/** A round distance and how wide it is drawn, at most `widest` pixels. */
export function scaleBar(view: MapView, widest = 100): { metres: number; width: number } {
  const metresPerPixel =
    (40_075_016.686 * Math.cos((view.latitude * Math.PI) / 180)) / worldSize(view.zoom);
  const most = metresPerPixel * widest;
  const power = 10 ** Math.floor(Math.log10(most));
  const step = [5, 2, 1].find((factor) => factor * power <= most) as number;
  return { metres: step * power, width: (step * power) / metresPerPixel };
}
