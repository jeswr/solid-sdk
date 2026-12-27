// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import type { PlacesRepository } from "@jeswr/solid-places";
import { beforeEach, expect, it, vi } from "vitest";
import { sampleWeek } from "../src/apps/places/demo/sample";
import { NO_FILTER } from "../src/apps/places/lib/address";
import { dayTitle, time } from "../src/apps/places/lib/format";
import { placesController } from "../src/apps/places/state/controller";
import { act, click, deferred, h, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({ native: false, read: vi.fn() }));
vi.mock("@jeswr/suite-native", () => ({ isNativeApp: () => mocks.native }));
vi.mock("../src/apps/places/lib/import-worker", () => ({ readTimeline: mocks.read }));
const { ImportView } = await import("../src/apps/places/components/import-view");
const { PlaceDetail } = await import("../src/apps/places/components/place-detail");
const { MapView, PlacesList } = await import("../src/apps/places/components/places-list");
const { TimelineView } = await import("../src/apps/places/components/timeline-view");
const { StatsView } = await import("../src/apps/places/components/stats-view");
const { allowMapImages } = await import("../src/apps/places/state/map-images");
const { entities } = await import("@jeswr/solid-places");
const place = {
  url: "https://pod.example/places/places/p.ttl",
  etag: '"1"',
  data: { ...sampleWeek().places[0]!.data, saved: true },
};
const snapshot = {
  places: [place],
  visits: [
    {
      url: "https://pod.example/visit.ttl",
      etag: null,
      data: {
        place: entities.Place.subject(place.url),
        source: "manual" as const,
        startTime: new Date("2026-07-01T23:30:00Z"),
        endTime: new Date("2026-07-02T00:30:00Z"),
      },
    },
  ],
  journeys: [],
};
function button(name: string) {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (item) => item.textContent?.trim() === name,
  );
  expect(found, name).toBeDefined();
  return found!;
}
const unused = () => ({
  savePlace: vi.fn(),
  saveVisit: vi.fn(),
  addPlace: vi.fn(),
  addVisit: vi.fn(),
  removePlace: vi.fn(),
  removeVisit: vi.fn(),
  removeJourney: vi.fn(),
  restore: vi.fn(),
});
const importView = {
  offline: false,
  showDay: vi.fn(),
  showMap: vi.fn(),
  places: snapshot.places,
  find: vi.fn(),
  addToLists: vi.fn(),
};
const text = () => document.body.textContent ?? "";
// jsdom lays nothing out, so there is nowhere to scroll.
window.HTMLElement.prototype.scrollIntoView = () => {};
vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
vi.stubGlobal("DocumentFragment", window.DocumentFragment);
beforeEach(() => {
  mocks.native = false;
  mocks.read.mockReset();
});
const webId = "https://pod.example/me";
const named = (label: string) =>
  document.querySelector<HTMLElement>(`[aria-label="${label}"]`) as HTMLElement;
const detail = (props: object = {}) =>
  h(PlaceDetail, {
    webId,
    place,
    snapshot,
    lists: [],
    offline: false,
    edit: vi.fn(),
    save: vi.fn(),
    relist: vi.fn(),
    showList: vi.fn(),
    logVisit: vi.fn(),
    editVisit: vi.fn(),
    removeVisit: vi.fn(),
    remove: vi.fn(),
    showDay: vi.fn(),
    ...props,
  });
const day = (props: object = {}) =>
  h(TimelineView, {
    webId,
    snapshot,
    day: undefined,
    setDay: vi.fn(),
    selected: undefined,
    select: vi.fn(),
    offline: false,
    editVisit: vi.fn(),
    removeVisit: vi.fn(),
    removeJourney: vi.fn(),
    showImport: vi.fn(),
    ...props,
  });
it("shows a place before its form, and saves only what changed", async () => {
  const save = vi.fn(async () => {});
  const edit = vi.fn();
  const ui = await mount(detail({ edit }));
  expect(text()).toContain(place.data.name);
  expect(text()).toContain("1 visit");
  expect(document.querySelector("form")).toBeNull();
  await click(named("Edit place"));
  expect(edit).toHaveBeenCalledOnce();
  const editing = { save, cancel: vi.fn(), onUnsaved: vi.fn(), question: null };
  await ui.render(detail({ editing }));
  const label = [...document.querySelectorAll("label")].find(
    (item) => item.textContent === "Category",
  )!;
  expect(document.getElementById(label.htmlFor)?.getAttribute("role")).toBe("combobox");
  await act(async () => {
    document
      .querySelector("form")!
      .dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(save).toHaveBeenCalledWith({});
});
const listProps = {
  snapshot,
  query: "",
  search: vi.fn(),
  filter: NO_FILTER,
  setFilter: vi.fn(),
  clear: vi.fn(),
  lists: [],
  renameList: vi.fn(),
  deleteList: vi.fn(),
  selected: undefined,
  select: vi.fn(),
  newPlace: vi.fn(),
  showImport: vi.fn(),
  offline: false,
};
it("lists places with words for their visits, and filters by every word typed", async () => {
  const list = (query: string) =>
    h(PlacesList, {
      ...listProps,
      query,
    });
  const ui = await mount(list("blue merewick"));
  expect(document.querySelector('[role="img"][aria-label="Saved"]')).not.toBeNull();
  expect(text()).toContain("1 place");
  expect(text()).toContain("1 visit");
  expect(text()).not.toContain("1 visits");
  await ui.render(list("blue nowhere"));
  expect(text()).toContain("No places match");
  // The words come from the header's search; the page can only clear them.
  expect(document.querySelector("input[type=search]")).toBeNull();
  await click(named("Clear the search for blue nowhere"));
  expect(listProps.search).toHaveBeenCalledWith("");
});
const images = () =>
  [...document.querySelectorAll("img")].filter((image) => image.src.includes("openstreetmap"));
it("fetches map images only once allowed, and stops when that is taken back", async () => {
  localStorage.clear();
  await mount(
    h(MapView, {
      webId,
      ...listProps,
    }),
  );
  expect(named("Map of 1 place").getAttribute("role")).toBe("application");
  expect(document.querySelector(".pl-map-marker")?.getAttribute("aria-label")).toBe(
    place.data.name,
  );
  expect(images()).toHaveLength(0);
  expect(text()).not.toContain("OpenStreetMap contributors");
  // The explanation used to stand under every map at once.
  expect(text()).not.toContain("which then sees");
  await click(button("Show map images"));
  expect(text()).toContain("which then sees which area you look at");
  expect(images()).toHaveLength(0);
  await click(button("Not now"));
  expect(images()).toHaveLength(0);
  // Put away for good, on every map: only a small button among the map's own is left.
  expect(document.querySelector(".pl-map-invite")).toBeNull();
  await click(named("Show map images"));
  await click(button("Load map images"));
  expect(text()).not.toContain("which then sees");
  expect(images().length).toBeGreaterThan(0);
  for (const image of images()) {
    expect(image.src).toMatch(/^https:\/\/tile\.openstreetmap\.org\/\d+\/\d+\/\d+\.png$/);
    expect(image.getAttribute("referrerpolicy")).toBe("origin");
  }
  expect(text()).toContain("© OpenStreetMap contributors");
  await click(named("Turn off map images"));
  expect(images()).toHaveLength(0);
});
it("draws the map without images in the native app, even where they were allowed", async () => {
  mocks.native = true;
  allowMapImages(webId, true);
  await mount(detail());
  expect(document.querySelector(".pl-map-marker")).not.toBeNull();
  expect(images()).toHaveLength(0);
  expect(text()).not.toContain("Show map images");
  expect(document.querySelector('a[href^="https://www.openstreetmap.org/"]')).not.toBeNull();
  allowMapImages(webId, false);
});
it("shows local times on the most recent day, without the import's own terms", async () => {
  // The suite test environment uses Europe/London: 23:30Z in July is 00:30 the next day.
  const ui = await mount(day());
  expect(named(`Day: ${dayTitle("2026-07-02")}`)).not.toBeNull();
  expect(document.querySelector("time")?.textContent).toBe(time(new Date("2026-07-01T23:30:00Z")));
  expect(text()).toContain("1 visit");
  for (const noise of ["manual", "confidence", "UTC", "1 visits"])
    expect(text()).not.toContain(noise);
  const setDay = vi.fn();
  await ui.render(day({ day: "2026-07-10", setDay }));
  expect(text()).toContain(`Nothing recorded on ${dayTitle("2026-07-10")}`);
  await click(button(dayTitle("2026-07-02")));
  expect(setDay).toHaveBeenCalledWith("2026-07-02");
});
it("offers to finish a visit that has no leaving time yet", async () => {
  const [first] = snapshot.visits;
  const open = { ...first!, data: { ...first!.data, endTime: first!.data.startTime } };
  const editVisit = vi.fn();
  await mount(day({ snapshot: { ...snapshot, visits: [open] }, editVisit }));
  expect(text()).toContain("Arrived");
  await click(button("Add leaving time"));
  expect(editVisit).toHaveBeenCalledWith(expect.objectContaining({ url: open.url }));
});
it("opens the statistics on the month of the latest visit", async () => {
  const setPeriod = vi.fn();
  await mount(h(StatsView, { snapshot, period: undefined, setPeriod, select: vi.fn() }));
  expect(text()).toContain("July 2026");
  expect(text()).toContain("Most visited");
  expect(text()).toContain("Time by category");
  await click(named("Previous month"));
  expect(setPeriod).toHaveBeenCalledWith("2026-06");
});
it("retains preview, progress and cancellation after the import view unmounts", async () => {
  const saved = deferred<void>();
  let signal!: AbortSignal;
  const repo: PlacesRepository = {
    base: "https://pod.example/places/",
    initialize: vi.fn(async () => ({})),
    load: vi.fn(async () => snapshot),
    ...unused(),
    importTimeline: vi.fn(async (_data, progress, active) => {
      signal = active!;
      progress!(1, 26);
      await saved.promise;
      signal.throwIfAborted();
    }),
  };
  const controller = placesController(repo, false, vi.fn());
  await controller.open();
  mocks.read.mockResolvedValue(sampleWeek());
  const ui = await mount(h(ImportView, { controller, ...importView }));
  await act(async () => {
    await controller.readFile(new File(["{}"], "Timeline.json"));
  });
  expect(text()).toContain("Timeline.json");
  await click(button("Import"));
  expect(text()).toContain("Saving 1 of 26 records");
  await ui.render(h("p", {}, "Timeline tab"));
  expect(signal.aborted).toBe(false);
  await ui.render(h(ImportView, { controller, ...importView }));
  expect(text()).toContain("Saving 1 of 26 records");
  expect(text()).toContain("Timeline.json");
  await click(button("Cancel import"));
  expect(signal.aborted).toBe(true);
  await act(async () => {
    saved.resolve();
    await saved.promise;
  });
  expect(text()).toContain("Records already saved are kept");
  controller.dispose();
});
it("keeps file reading in the controller and ignores superseded or disposed reads", async () => {
  const repo = {
    base: "https://pod.example/places/",
    initialize: vi.fn(),
    load: vi.fn(async () => snapshot),
    ...unused(),
    importTimeline: vi.fn(),
  } satisfies PlacesRepository;
  const controller = placesController(repo, false, vi.fn());
  const first = deferred<ReturnType<typeof sampleWeek>>();
  const second = deferred<ReturnType<typeof sampleWeek>>();
  mocks.read.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const a = controller.readFile(new File(["{}"], "one.json"));
  const b = controller.readFile(new File(["{}"], "two.json"));
  expect(mocks.read.mock.calls[0]![1].aborted).toBe(true);
  first.reject(new Error("Obsolete"));
  await a;
  expect(controller.getSnapshot().import.filename).toBe("two.json");
  controller.cancelImport();
  second.reject(new DOMException("Aborted", "AbortError"));
  await b;
  expect(controller.getSnapshot().import.error).toBe("Reading cancelled.");
  mocks.read.mockRejectedValueOnce(new Error("Invalid JSON"));
  await controller.readFile(new File(["{"], "bad.json"));
  expect(controller.getSnapshot().import.error).toBe("Invalid JSON");
  controller.dispose();
  const calls = mocks.read.mock.calls.length;
  await controller.readFile(new File([], "closed.json"));
  expect(mocks.read).toHaveBeenCalledTimes(calls);
});
it.each([
  [0, null],
  [1, "1 raw location trace left out."],
  [3, "3 raw location traces left out."],
])("reports %i raw traces apart from invalid records", async (traces, notice) => {
  const repo = {
    base: "https://pod.example/places/",
    initialize: vi.fn(),
    load: vi.fn(async () => snapshot),
    ...unused(),
    importTimeline: vi.fn(),
  } satisfies PlacesRepository;
  const controller = placesController(repo, false, vi.fn());
  await controller.open();
  mocks.read.mockResolvedValue({ ...sampleWeek(), skipped: 2, traces });
  await mount(h(ImportView, { controller, ...importView }));
  await act(async () => {
    await controller.readFile(new File(["{}"], "Timeline.json"));
  });
  expect(text()).toContain("2 records could not be used.");
  if (notice) expect(text()).toContain(`could not be used. ${notice} Anything`);
  else {
    expect(text()).not.toContain("raw location");
    expect(text()).toContain("could not be used. Anything");
  }
  controller.dispose();
});

it("lists the places a file has no position for, and which of them are there by now", async () => {
  const controller = placesController(
    {
      base: "x",
      ...unused(),
      initialize: async () => ({}),
      load: async () => snapshot,
      importTimeline: vi.fn(),
    },
    false,
    vi.fn(),
  );
  const heron = { name: "Heron bridge", notes: "At dusk", lists: ["Want to go"] };
  mocks.read.mockResolvedValue({
    places: [],
    visits: [],
    journeys: [],
    skipped: 0,
    traces: 0,
    unplaced: [
      heron,
      { name: "Heron bridge", url: "https://www.google.com/maps/place/Heron/data=!1s0x3:0x4" },
      { name: place.data.name, lists: ["Want to go", "Tea"] },
    ],
  });
  await controller.readFile(new File(["x"], "Want to go.csv"));
  const find = vi.fn();
  const addToLists = vi.fn();
  await mount(h(ImportView, { controller, ...importView, find, addToLists }));
  expect(text()).toContain("3 places without a position");
  expect(text()).not.toContain("Nothing to import");
  expect(document.querySelectorAll(".pl-unplaced button")).toHaveLength(4);
  // One that is saved already can join the list it is in here, or be another place of that name.
  await click(named(`Add to list Want to go and Tea: ${place.data.name}`));
  expect(addToLists).toHaveBeenCalledExactlyOnceWith(place.url, ["Want to go", "Tea"]);
  expect(named(`Find ${place.data.name}`)).toBeDefined();
  await click(named("Find Heron bridge"));
  expect(find).toHaveBeenCalledExactlyOnceWith(heron);
  controller.dispose();
});
// Saving one of two places with one name used to mark both of them as saved, with no way to the other.
it("says which names are saved, and still finds another place with that name", async () => {
  const controller = placesController(
    {
      base: "x",
      ...unused(),
      initialize: async () => ({}),
      load: async () => snapshot,
      importTimeline: vi.fn(),
    },
    false,
    vi.fn(),
  );
  const { name } = place.data;
  mocks.read.mockResolvedValue({
    places: [],
    visits: [],
    journeys: [],
    skipped: 0,
    traces: 0,
    unplaced: [
      { name, url: "x", lists: ["Tea"] },
      { name, url: "y", lists: ["Tea"] },
    ],
  });
  await controller.readFile(new File(["x"], "Tea.csv"));
  const saved = { ...place, data: { ...place.data, lists: ["Tea"] } };
  const shown = async (places: (typeof place)[]) => {
    const view = await mount(h(ImportView, { controller, ...importView, places }));
    return [...view.host.querySelectorAll(".pl-unplaced li")].map((item) => item.textContent);
  };
  expect(await shown([saved])).toEqual([`${name}SavedFind`, `${name}SavedFind`]);
  expect(await shown([])).toEqual([`${name}Find`, `${name}Find`]);
  controller.dispose();
});

it("doesn't mistake a saved list without visit history for a list of unvisited places", async () => {
  const saved = { ...snapshot, visits: [], journeys: [] };
  const ui = await mount(detail({ snapshot: saved, offline: true, historyMissing: true }));
  expect(text()).toContain("Visit history needs a connection");
  expect(text()).not.toContain("No visits yet");
  await ui.render(
    h(PlacesList, { ...listProps, snapshot: saved, offline: true, historyMissing: true }),
  );
  expect(text()).toContain(place.data.name);
  expect(text()).not.toContain("Not visited");
  expect(named("Filter by visits")).toBeNull();
});
