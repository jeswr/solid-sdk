// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { dateLabels, dayOf, localClock, onThisDay } from "../src/apps/photos/lib/library/dates";
import {
  DAY_HEADER,
  type FlowItem,
  type FlowTile,
  flowBoxes,
  layoutFlow,
  SECTION_HEADER,
  sectionAt,
  verticalNeighbour,
} from "../src/apps/photos/lib/library/flow";
import { quarterTurn, turnFrom } from "../src/apps/photos/lib/library/turn";

const desktop = { width: 1200, rowHeight: 200, gap: 4, grouped: true };
const phone = { width: 390, rowHeight: 130, gap: 2, columns: 3, grouped: true };
const shots = (day: string, count: number, ratio = 1.5): FlowItem[] =>
  Array.from({ length: count }, () => ({ day, ratio }));

function overlaps(a: FlowTile, b: FlowTile) {
  return (
    a.left < b.left + b.width - 0.01 &&
    b.left < a.left + a.width - 0.01 &&
    a.top < b.top + b.height - 0.01 &&
    b.top < a.top + a.height - 0.01
  );
}

describe("the timeline layout", () => {
  it("puts days with one photo beside each other instead of one to a row", () => {
    const items = ["20", "18", "15", "11"].flatMap((day) => shots(`2026-11-${day}`, 1));
    const flow = layoutFlow(items, desktop);
    expect(flow.sections).toHaveLength(1);
    const days = flow.sections[0]?.days ?? [];
    expect(days.map(({ key }) => key)).toEqual([
      "2026-11-20",
      "2026-11-18",
      "2026-11-15",
      "2026-11-11",
    ]);
    expect(new Set(days.map(({ top }) => top)).size).toBe(1);
    // A gap between days that is wider than the one between photos.
    expect((days[1]?.left ?? 0) - (days[0]?.width ?? 0)).toBeGreaterThan(desktop.gap * 2);
  });
  it("fills the rows of a busy day from edge to edge", () => {
    const flow = layoutFlow(shots("2026-11-20", 17), desktop);
    const rows = new Map<number, FlowTile[]>();
    for (const tile of flow.sections[0]?.days[0]?.tiles ?? [])
      rows.set(tile.top, [...(rows.get(tile.top) ?? []), tile]);
    expect(rows.size).toBeGreaterThan(1);
    for (const tiles of rows.values()) {
      const last = tiles.at(-1) as FlowTile;
      expect(last.left + last.width).toBeCloseTo(1200, 3);
    }
  });
  it("keeps every photo once, in order, inside the width and never over another", () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const items: FlowItem[] = [];
    for (let day = 0; items.length < 400; day++) {
      const key = new Date(Date.UTC(2026, 11, 20) - day * 86_400_000 * 2).toISOString();
      items.push(
        ...shots(key.slice(0, 10), 1 + Math.floor(random() ** 3 * 14), 0.3 + random() * 4),
      );
    }
    items.push({ day: "undated", ratio: Number.NaN });
    for (const options of [desktop, phone, { ...desktop, grouped: false }]) {
      const flow = layoutFlow(items, options);
      const boxes = flowBoxes(flow);
      expect(boxes).toHaveLength(items.length);
      boxes.forEach((box, index) => {
        expect(box.index).toBe(index);
        expect(box.left + box.width).toBeLessThanOrEqual(options.width + 0.01);
        expect(box.top + box.height).toBeLessThanOrEqual(flow.height + 0.01);
        for (const other of boxes.slice(index + 1, index + 12))
          expect(overlaps(box, other)).toBe(false);
      });
    }
  });
  it("joins small neighbouring months, but not across a year", () => {
    const flow = layoutFlow(
      [...shots("2026-03-02", 1), ...shots("2026-02-11", 1), ...shots("2025-12-30", 1)],
      desktop,
    );
    expect(flow.sections.map(({ newest, oldest }) => [newest, oldest])).toEqual([
      ["2026-03", "2026-02"],
      ["2025-12", "2025-12"],
    ]);
  });
  it("lays phones out three across, edge to edge", () => {
    const boxes = flowBoxes(layoutFlow(shots("2026-11-20", 7), phone));
    expect(boxes.slice(0, 3).map(({ left }) => Math.round(left))).toEqual([0, 131, 261]);
    expect((boxes[2]?.left ?? 0) + (boxes[2]?.width ?? 0)).toBeCloseTo(390, 3);
    expect(boxes[3]?.left).toBe(0);
  });
  it("moves up and down by position and finds the month at a height", () => {
    const flow = layoutFlow([...shots("2026-11-20", 12), ...shots("2026-08-02", 12)], desktop);
    const boxes = flowBoxes(flow);
    const below = verticalNeighbour(boxes, 1, 1);
    expect(boxes[below]?.top).toBeGreaterThan(boxes[1]?.top ?? 0);
    expect(verticalNeighbour(boxes, below, -1)).toBe(1);
    expect(verticalNeighbour(boxes, 0, -1)).toBe(0);
    expect(verticalNeighbour(boxes, boxes.length - 1, 1)).toBe(boxes.length - 1);
    expect(sectionAt(flow, 0)).toBe(0);
    expect(sectionAt(flow, flow.height)).toBe(1);
    expect(layoutFlow([], desktop)).toEqual(
      expect.objectContaining({ height: expect.any(Number) }),
    );
  });
  it("shows a panorama that is wider than the page whole, without empty rows around it", () => {
    const flow = layoutFlow(shots("2026-11-20", 1, 3.2), {
      ...desktop,
      width: 300,
      rowHeight: 300,
    });
    const [tile] = flowBoxes(flow) as [FlowTile];
    expect(tile.width).toBeCloseTo(300, 3);
    expect(tile.top).toBe(SECTION_HEADER + DAY_HEADER);
    expect(flow.height).toBeCloseTo(tile.top + tile.height + desktop.gap, 3);
  });
  it("takes no room for an empty album on a phone", () => {
    const flow = layoutFlow([], { ...phone, grouped: false });
    expect(flow.height).toBe(0);
    expect(flowBoxes(flow)).toEqual([]);
  });
  it("stays where it is when the photo in focus is no longer there", () => {
    const boxes = flowBoxes(layoutFlow(shots("2026-11-20", 3), phone));
    expect(verticalNeighbour(boxes, 7, -1)).toBe(7);
  });
  it("places 5,000 photos quickly enough to do while a window is resized", () => {
    const items = Array.from({ length: 5000 }, (_, index) => ({
      day: new Date(Date.UTC(2026, 11, 20) - Math.floor(index / 4) * 86_400_000)
        .toISOString()
        .slice(0, 10),
      ratio: [1.5, 0.75, 1.33][index % 3] as number,
    }));
    layoutFlow(items, desktop);
    const started = performance.now();
    layoutFlow(items, desktop);
    expect(performance.now() - started).toBeLessThan(100);
  });
});

describe("the dates of photos", () => {
  // Tests run in Europe/London, which was an hour ahead of UTC on this night.
  it("uses the camera's clock as it is, and this device's clock for when a photo was added", () => {
    const shot = { exif: { dateTimeOriginal: "2026-07-10T23:40:00.000Z" }, created: undefined };
    expect(dayOf(shot as never)).toBe("2026-07-10");
    expect(dayOf({ exif: {}, created: "2026-07-10T23:40:00.000Z" } as never)).toBe("2026-07-11");
    expect(dayOf({ exif: {}, created: "not a date" } as never)).toBe("undated");
  });
  it("finds photos from this day in earlier years only when the camera recorded a date", () => {
    const now = new Date("2026-12-23T12:00:00Z");
    const taken = (date: string) => ({ exif: { dateTimeOriginal: `${date}T10:00:00.000Z` } });
    const found = onThisDay(
      [
        taken("2026-12-23"),
        taken("2025-12-23"),
        taken("2023-12-23"),
        taken("2025-12-22"),
        { exif: {}, created: "2024-12-23T10:00:00.000Z" },
      ] as never[],
      now,
    );
    expect(found.map(({ years, photos }) => [years, photos.length])).toEqual([
      [1, 1],
      [3, 1],
    ]);
  });
  it("names today, yesterday, joined months and ranges", () => {
    const now = new Date("2026-12-23T12:00:00Z");
    const labels = dateLabels(now);
    expect(labels.day(localClock(now).slice(0, 10))).toBe("Today");
    expect(labels.day("2026-12-22")).toBe("Yesterday");
    expect(labels.day("undated")).toBe("No date");
    expect(labels.months("2026-09", "2026-07")).toBe("July – September");
    expect(labels.months("2025-10")).toBe("October 2025");
    expect(labels.range("2026-12-06", "2026-12-04")).toMatch(/^.*4.* – .*6.*2026$/);
    expect(labels.range("2026-01-02", "2025-12-30")).toMatch(/^.*30.*2025 – .*2.*2026$/);
    expect(labels.month("undated")).toBe("No date");
    // A narrow day leaves out the weekday.
    expect(labels.day("2026-12-04")).toMatch(/Fri/);
    expect(labels.day("2026-12-04", true)).not.toMatch(/Fri/);
  });
});

describe("turning a photo", () => {
  it("comes back to where it started after four quarter turns", () => {
    for (const start of [1, 2, 3, 4, 5, 6, 7, 8]) {
      let at = start;
      for (const turned of [90, 180, 270, 0]) {
        at = quarterTurn(at);
        expect(turnFrom(start, at)).toBe(turned);
      }
      expect(at).toBe(start);
    }
  });
  it("leaves a picture as the browser shows it when no turn leads from one to the other", () => {
    expect(turnFrom(1, 2)).toBe(0);
    expect(turnFrom(5, 6)).toBe(0);
  });
});
