// AUTHORED-BY Claude Opus 5.6
/**
 * Where every photo of a collection goes. The whole layout is computed from the photos' shapes
 * and the width, so the page can draw only what is near the viewport, and the keyboard can move
 * to photos that are not drawn yet.
 *
 * Months are sections. In a section, days with few photos share a row and each keeps its own
 * label; a day with many fills rows of its own. Small neighbouring months join up.
 */
export interface FlowItem {
  /** Width divided by height, as displayed. */
  readonly ratio: number;
  /** `YYYY-MM-DD`, or any other key for photos without a date. */
  readonly day: string;
}
export interface FlowOptions {
  readonly width: number;
  readonly rowHeight: number;
  readonly gap: number;
  /** Squares in this many columns instead of rows of equal height. */
  readonly columns?: number;
  /** Without headings: one run of photos in the given order. */
  readonly grouped: boolean;
}
export interface FlowTile {
  readonly index: number;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}
export interface FlowDay {
  readonly key: string;
  readonly start: number;
  readonly end: number;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  /** Tiles, in order; positions are relative to the section. */
  readonly tiles: readonly FlowTile[];
}
export interface FlowSection {
  readonly newest: string;
  readonly oldest: string;
  readonly top: number;
  readonly height: number;
  readonly days: readonly FlowDay[];
}
export interface Flow {
  readonly height: number;
  readonly sections: readonly FlowSection[];
}

export const SECTION_HEADER = 48;
export const DAY_HEADER = 32;
const SECTION_GAP = 24;
/** Between two days that share a row: wide enough to read as a break. */
const DAY_GAP = 20;
/** A row that cannot be filled grows its photos by this much at most. */
const MAX_GROWTH = 1.35;

interface Run {
  key: string;
  start: number;
  end: number;
}
function runs(items: readonly FlowItem[], keyOf: (item: FlowItem) => string): Run[] {
  const found: Run[] = [];
  items.forEach((item, index) => {
    const key = keyOf(item);
    const last = found.at(-1);
    if (last?.key === key) last.end = index + 1;
    else found.push({ key, start: index, end: index + 1 });
  });
  return found;
}

export function layoutFlow(items: readonly FlowItem[], options: FlowOptions): Flow {
  const { gap, grouped, columns } = options;
  const width = Math.max(1, options.width);
  const rowHeight = Math.max(1, Math.min(options.rowHeight, width));
  // A panorama or a very tall picture is cropped rather than breaking the rhythm of the page.
  const ratios = items.map(({ ratio }) =>
    Number.isFinite(ratio) && ratio > 0 ? Math.min(3.2, Math.max(0.5, ratio)) : 1,
  );
  const natural = (start: number, end: number) => {
    let sum = gap * (end - start - 1);
    for (let index = start; index < end; index++) sum += (ratios[index] as number) * rowHeight;
    return sum;
  };

  // Neighbouring months that fit one row together become one section.
  const sections: { newest: string; oldest: string; start: number; end: number }[] = [];
  for (const month of grouped
    ? runs(items, ({ day }) => (/^\d{4}-\d\d-\d\d$/.test(day) ? day.slice(0, 7) : day))
    : [{ key: "", start: 0, end: items.length }]) {
    const last = sections.at(-1);
    const fits =
      last &&
      (columns
        ? month.end - last.start <= columns
        : natural(last.start, month.end) + DAY_GAP * 2 <= width);
    if (
      last &&
      fits &&
      /^\d/.test(month.key) &&
      last.newest.slice(0, 5) === month.key.slice(0, 5)
    ) {
      last.end = month.end;
      last.oldest = month.key;
    } else
      sections.push({ newest: month.key, oldest: month.key, start: month.start, end: month.end });
  }

  let top = 0;
  const placed = sections.map((section, position): FlowSection => {
    const header = grouped ? SECTION_HEADER : 0;
    const days = grouped
      ? runs(items.slice(section.start, section.end), ({ day }) => day).map((run) => ({
          key: run.key,
          start: run.start + section.start,
          end: run.end + section.start,
        }))
      : [{ key: "", start: section.start, end: section.end }];
    const body = columns
      ? squares(days, section.start, header, width, gap, columns)
      : rows(days, header);
    const result = {
      newest: section.newest,
      oldest: section.oldest,
      top,
      height: body.bottom,
      days: body.days,
    };
    top += body.bottom + (position < sections.length - 1 ? SECTION_GAP : 0);
    return result;
  });
  return { height: top, sections: placed };

  function rows(days: readonly Run[], header: number): { days: FlowDay[]; bottom: number } {
    const result: FlowDay[] = [];
    let y = header;
    let shared: Run[] = [];
    const wide = (parts: readonly Run[]) =>
      parts.reduce((sum, { start, end }) => sum + natural(start, end), 0) +
      DAY_GAP * (parts.length - 1);
    /** Several small days beside each other, stretched to the edges when that is not a stretch. */
    const flush = () => {
      if (!shared.length) return;
      const photos = shared.reduce((sum, { start, end }) => sum + end - start, 0);
      const fixed = DAY_GAP * (shared.length - 1) + gap * (photos - shared.length);
      const scale = Math.min(MAX_GROWTH, (width - fixed) / (wide(shared) - fixed));
      const height = rowHeight * scale;
      const labelled = grouped ? DAY_HEADER : 0;
      let left = 0;
      for (const run of shared) {
        const start = left;
        const tiles: FlowTile[] = [];
        for (let index = run.start; index < run.end; index++) {
          const tile = (ratios[index] as number) * height;
          tiles.push({ index, left, top: y + labelled, width: tile, height });
          left += tile + gap;
        }
        left += DAY_GAP - gap;
        result.push({ ...run, left: start, top: y, width: left - DAY_GAP - start, tiles });
      }
      y += labelled + height + (grouped ? gap * 2 : gap);
      shared = [];
    };
    for (const run of days) {
      const size = natural(run.start, run.end);
      if (size <= width * 0.72) {
        // A little shrinking is better than a gap at the end of the row.
        if (shared.length && wide([...shared, run]) > width * 1.1) flush();
        shared.push(run);
        continue;
      }
      flush();
      const count = Math.max(1, Math.round(size / width));
      const lines: number[][] = Array.from({ length: count }, () => []);
      let passed = 0;
      for (let index = run.start; index < run.end; index++) {
        const tile = (ratios[index] as number) * rowHeight + gap;
        const line = Math.min(count - 1, Math.floor(((passed + tile / 2) / (size + gap)) * count));
        (lines[line] as number[]).push(index);
        passed += tile;
      }
      const tiles: FlowTile[] = [];
      const start = y;
      if (grouped) y += DAY_HEADER;
      for (const line of lines) {
        if (!line.length) continue;
        const shape = line.reduce((sum, index) => sum + (ratios[index] as number), 0);
        const height = Math.min(
          rowHeight * MAX_GROWTH * 1.15,
          (width - gap * (line.length - 1)) / shape,
        );
        let left = 0;
        for (const index of line) {
          const tile = (ratios[index] as number) * height;
          tiles.push({ index, left, top: y, width: tile, height });
          left += tile + gap;
        }
        y += height + gap;
      }
      if (grouped) y += gap;
      result.push({ ...run, left: 0, top: start, width, tiles });
    }
    flush();
    return { days: result, bottom: Math.max(header, y - gap) };
  }
}

function squares(
  days: readonly Run[],
  first: number,
  header: number,
  width: number,
  gap: number,
  columns: number,
): { days: FlowDay[]; bottom: number } {
  const side = (width - gap * (columns - 1)) / columns;
  let last = first;
  const placed = days.map((run) => {
    const tiles: FlowTile[] = [];
    for (let index = run.start; index < run.end; index++) {
      const slot = index - first;
      tiles.push({
        index,
        left: (slot % columns) * (side + gap),
        top: header + Math.floor(slot / columns) * (side + gap),
        width: side,
        height: side,
      });
    }
    last = run.end;
    return { ...run, left: 0, top: tiles[0]?.top ?? header, width, tiles };
  });
  return { days: placed, bottom: header + Math.ceil((last - first) / columns) * (side + gap) };
}

/** Every tile's box on the page, by photo index. */
export function flowBoxes(flow: Flow): FlowTile[] {
  const boxes: FlowTile[] = [];
  for (const section of flow.sections)
    for (const day of section.days)
      for (const tile of day.tiles) boxes[tile.index] = { ...tile, top: tile.top + section.top };
  return boxes;
}
/** The photo above or below: the nearest row, then the one that sits closest across it. */
export function verticalNeighbour(
  boxes: readonly FlowTile[],
  index: number,
  direction: 1 | -1,
): number {
  const from = boxes[index];
  if (!from) return index;
  const centre = from.left + from.width / 2;
  let row: number | undefined;
  let best = index;
  let distance = Number.POSITIVE_INFINITY;
  for (let next = index + direction; next >= 0 && next < boxes.length; next += direction) {
    const box = boxes[next] as FlowTile;
    if (Math.abs(box.top - from.top) < 1) continue;
    row ??= box.top;
    if (Math.abs(box.top - row) >= 1) break;
    const away = Math.abs(box.left + box.width / 2 - centre);
    if (away < distance) {
      best = next;
      distance = away;
    }
  }
  return best;
}
/** The section at a height, for the date scrubber. */
export function sectionAt(flow: Flow, y: number): number {
  let low = 0;
  let high = flow.sections.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if ((flow.sections[middle] as FlowSection).top <= y) low = middle;
    else high = middle - 1;
  }
  return Math.max(0, low);
}
