// AUTHORED-BY Claude Opus 5.6
import { beforeEach, expect, it, vi } from "vitest";
import { sampleGpx } from "../src/apps/health/demo/sample";
import type { HealthStore } from "../src/apps/health/lib/data/metrics";
import { createRouteMaps, type RouteMap, routeMap } from "../src/apps/health/lib/data/route-maps";
import { importGpx, previewGpx } from "../src/apps/health/lib/data/workouts";
import type { WorkoutSummary } from "../src/apps/health/lib/model";
import { act, click, h } from "./drive-ui-dom";
import { control, eventually, healthUi, says } from "./health-ui-harness";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/health/workouts",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));
const { WorkoutsView } = await import("../src/apps/health/components/workouts-view");

type Fetch = typeof globalThis.fetch;
const DAY = 24 * 3600 * 1000;
const START = new Date("2026-10-30T09:00:00Z").getTime();
/** Answers that wait until the test lets them through, for the route files alone. */
function gate() {
  const asked: string[] = [];
  const waiting: (() => void)[] = [];
  let open = false;
  let failing = false;
  const through =
    (fetch: Fetch): Fetch =>
    async (input, init) => {
      const url = String(input);
      if (!url.endsWith("/route.gpx") || init?.method) return fetch(input, init);
      asked.push(url.split("/").at(-2) as string);
      if (!open) await new Promise<void>((resolve) => waiting.push(resolve));
      return failing ? new Response(null, { status: 503 }) : fetch(input, init);
    };
  return {
    asked,
    through,
    fail: (value: boolean) => {
      failing = value;
    },
    letOne: () => waiting.shift()?.(),
    letAll: () => {
      open = true;
      for (const go of waiting.splice(0)) go();
    },
  };
}

it("keeps only what a small map can show of a long route", () => {
  const points = Array.from(
    { length: 5000 },
    (_, index) => `<trkpt lat="${51 + index / 10_000}" lon="-0.1"><ele>${index % 2}</ele></trkpt>`,
  );
  const xml = `<gpx><trk><trkseg>${points.slice(0, 4990).join("")}</trkseg><trkseg>${points.slice(4990).join("")}</trkseg></trk></gpx>`;
  const map = routeMap(previewGpx(xml));
  expect(map.segments.flat().length).toBeLessThan(210);
  expect(map.segments[0]?.[0]).toEqual({ lat: 51, long: -0.1 });
  expect(map.segments[1]?.at(-1)).toEqual({ lat: 51.4999, long: -0.1 });
  expect(map.climb).toBeGreaterThan(2000);
  const flat = routeMap(previewGpx('<gpx><trkpt lat="1" lon="1"/></gpx>'));
  expect(flat).toEqual({ segments: [[{ lat: 1, long: 1 }]], climb: null });
});

it("reads a few routes at a time, once each, and drops those nobody waits for", async () => {
  const { asked, through, fail, letOne, letAll } = gate();
  const xml = sampleGpx(new Date(START));
  const store = { base: "https://maps.test/health/" } as HealthStore;
  const maps = createRouteMaps(
    store,
    through(async () => new Response(xml)),
  );
  const workout = (id: string) =>
    ({ gpx: `${store.base}workouts/${id}/route.gpx` }) as WorkoutSummary & { gpx: string };
  const heard: [string, RouteMap | null][] = [];
  const ask = (id: string) => maps.ask(workout(id), (map) => heard.push([id, map]));
  const release = ["a", "b", "c", "d", "e"].map(ask);
  expect(asked).toEqual(["a", "b", "c"]);
  // Two rows can show the same one, and one that is being read is still kept when it arrives.
  const again = ask("d");
  release[3]?.();
  release[0]?.();
  release[4]?.();
  letOne();
  await vi.waitFor(() => expect(asked).toEqual(["a", "b", "c", "d"]));
  expect(maps.known(workout("a").gpx)?.segments[0]?.length).toBeGreaterThan(10);
  expect(heard).toEqual([]);
  fail(true);
  letAll();
  await vi.waitFor(() => expect(heard.map(([id]) => id).sort()).toEqual(["b", "c", "d"]));
  expect(heard.every(([, map]) => map === null)).toBe(true);
  // Nobody waited for it any more.
  expect(asked).not.toContain("e");
  expect(maps.known(workout("b").gpx)).toBeUndefined();
  again();
  fail(false);
  ask("b");
  await vi.waitFor(() => expect(heard.at(-1)).toEqual(["b", maps.known(workout("b").gpx)]));
});

const watchers = new Map<Element, (near: boolean) => void>();
beforeEach(() => {
  watchers.clear();
  vi.stubGlobal("IntersectionObserver", undefined);
});
/** jsdom lays nothing out, so the test says which rows are near the screen. */
const watchRows = () =>
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      private readonly seen = new Set<Element>();
      constructor(readonly notify: (entries: { isIntersecting: boolean }[]) => void) {}
      observe(element: Element) {
        this.seen.add(element);
        watchers.set(element, (isIntersecting) => this.notify([{ isIntersecting }]));
      }
      disconnect() {
        for (const element of this.seen) watchers.delete(element);
      }
    },
  );
const rows = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>(".hlt-workout")];
const drawn = (host: HTMLElement) => host.querySelectorAll(".hlt-route-thumbnail").length;
const near = (row: HTMLElement | undefined, value: boolean) =>
  act(async () => {
    if (!row) throw new Error("No such row");
    watchers.get(row)?.(value);
  });
async function withRuns(root: string, count: number, through?: (fetch: Fetch) => Fetch) {
  const ui = await healthUi(root, through);
  for (let index = 0; index < count; index++)
    await importGpx(ui.store, `run${index}`, sampleGpx(new Date(START - index * DAY)));
  return ui;
}

// The page waited for the route of every workout before it showed one.
it("shows the list and the week at once, and a route when its row is near the screen", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-30T18:00:00") });
  watchRows();
  const { asked, through, letAll } = gate();
  const { show } = await withRuns("https://list-near.test/", 6, through);
  const page = await show(h(WorkoutsView));
  await eventually(() => expect(rows(page.host)).toHaveLength(6));
  await says(page.host, "5 workouts,");
  expect(asked).toEqual([]);
  // The place of the climb is kept, so the row doesn't grow when it arrives.
  const [first] = rows(page.host);
  expect(first?.querySelector(".hlt-workout-climb")?.textContent).toBe("");
  for (const row of rows(page.host)) await near(row, true);
  expect(asked).toEqual(["run0", "run1", "run2"]);
  // Scrolled past before its turn came.
  await near(rows(page.host)[3], false);
  letAll();
  await eventually(() => expect(drawn(page.host)).toBe(5));
  expect(asked).toEqual(["run0", "run1", "run2", "run4", "run5"]);
  expect(first?.querySelector(".hlt-workout-climb")?.textContent).toMatch(/\d m climb/);
  await page.unmount();
  // Coming back reads nothing again.
  const again = await show(h(WorkoutsView));
  await eventually(() => expect(drawn(again.host)).toBe(5));
  expect(asked).toHaveLength(5);
  await again.unmount();
  vi.useRealTimers();
});

it("reads the routes of the rows it lists in a browser that can't say which are near", async () => {
  const { asked, through, fail, letAll } = gate();
  const { show, store, session } = await withRuns("https://list-plain.test/", 4, through);
  fail(true);
  const page = await show(h(WorkoutsView));
  await eventually(() => expect(asked).toHaveLength(3));
  letAll();
  await says(page.host, "The route couldn't be loaded.");
  await eventually(() => expect(asked).toHaveLength(4));
  // It is tried again when Health's data is refreshed, as after any change.
  fail(false);
  await act(async () => {
    await store.initialize();
    await session.fetch(`${store.base}workouts/run0/index.ttl`, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: await (await session.fetch(`${store.base}workouts/run0/index.ttl`)).text(),
    });
  });
  await eventually(() => expect(drawn(page.host)).toBe(4));
  expect(page.host.textContent).not.toContain("couldn't be loaded");
  await page.unmount();
});

it("lists a first page of many workouts, and moves to the next ones it shows", async () => {
  watchRows();
  const ui = await healthUi("https://list-many.test/");
  const { addWorkout, WORKOUT_KINDS } = await import("../src/apps/health/lib/data/own-workouts");
  for (let index = 0; index < 65; index++)
    await addWorkout(ui.store, ui.owner, `mine${index}`, {
      kind: WORKOUT_KINDS[0] as (typeof WORKOUT_KINDS)[number],
      name: `Run ${index}`,
      start: new Date(START - index * DAY),
      seconds: 1800,
      metres: 5000,
      note: "",
    });
  const page = await ui.show(h(WorkoutsView));
  await says(page.host, "Showing 30 of 65 workouts");
  expect(rows(page.host)).toHaveLength(30);
  await click(control("Show 30 more"));
  await eventually(() => expect(rows(page.host)).toHaveLength(60));
  expect(document.activeElement?.textContent).toBe("Run 30");
  await page.unmount();
  // Back from a workout, the list is as long as it was.
  const again = await ui.show(h(WorkoutsView));
  await eventually(() => expect(rows(again.host)).toHaveLength(60));
  await click(control("Show 5 more"));
  await eventually(() => expect(rows(again.host)).toHaveLength(65));
  expect(document.activeElement?.textContent).toBe("Run 60");
  expect(() => control("Show 5 more")).toThrow();
  await again.unmount();
});
