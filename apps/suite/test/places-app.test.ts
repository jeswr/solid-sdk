// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// The whole app over a storage that can fail: what a form holds must survive it.
import "./drive-ui-dom";

import {
  entities,
  type PlaceData,
  PlacesChangedError,
  PlacesPrivacyError,
  type PlacesRepository,
  type PlacesSnapshot,
  type RecordValue,
  type VisitData,
} from "@jeswr/solid-places";
import { StorageError } from "@jeswr/storage-client";
import { toast } from "@jeswr/suite-ui";
import { type ReactNode, useSyncExternalStore } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { placeCopies } from "../src/apps/places/lib/offline";
import { ownUnsaved } from "../src/shell/lib/unsaved";
import { act, click, h, key, mount } from "./drive-ui-dom";
import { clearMessages, messages, tryAgain } from "./unsaved-toasts";

const mocks = vi.hoisted(() => ({ repo: undefined as unknown, notify: (_url: string) => {} }));
const moved = new Set<() => void>();
const announce = () => {
  for (const listener of moved) listener();
};
vi.stubGlobal("location", window.location);
vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
vi.stubGlobal("DocumentFragment", window.DocumentFragment);
// jsdom lays nothing out, so there is nowhere to scroll.
window.HTMLElement.prototype.scrollIntoView = () => {};
const push = window.history.pushState.bind(window.history);
window.history.pushState = (...args) => {
  push(...args);
  announce();
};
const swap = window.history.replaceState.bind(window.history);
window.history.replaceState = (...args) => {
  swap(...args);
  announce();
};
vi.mock("next/navigation", () => ({
  usePathname: () => "/places",
  useSearchParams: () =>
    new URLSearchParams(
      useSyncExternalStore(
        (listener) => {
          moved.add(listener);
          return () => moved.delete(listener);
        },
        () => window.location.search,
      ),
    ),
}));
const session = {
  mode: "solid",
  webId: "https://pod.example/me",
  storageUrl: "https://pod.example/",
  subscribe: (listener: (url: string) => void) => {
    mocks.notify = listener;
    return () => {};
  },
};
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
  usePodSessionState: () => ({ status: "ready", session }),
}));
vi.mock("@/shell/app-frame", () => ({
  AppSessionGuard: ({ children }: { children: ReactNode }) => children,
  AppHeading: ({ children }: { children: ReactNode }) => h("h1", {}, children),
  AppFrame: ({
    children,
    actions,
    details,
    onDetailsClose,
  }: {
    children: ReactNode;
    actions: ReactNode;
    details: ReactNode;
    onDetailsClose: () => void;
  }) =>
    h(
      "main",
      {},
      actions,
      children,
      details,
      h("button", { type: "button", onClick: onDetailsClose }, "Close details"),
    ),
}));
vi.mock("@/shell/sync/connection-state", () => ({ useConnectionState: () => "online" }));
vi.mock("../src/apps/places/lib/data", () => ({ openPlaces: async () => mocks.repo }));
const { PlacesApp } = await import("../src/apps/places/components/places-app");

const place: RecordValue<PlaceData> = {
  url: "https://pod.example/places/places/park.ttl",
  etag: '"1"',
  data: { name: "Park", category: "outdoors", saved: false, latitude: 50, longitude: -1 },
};
const visit: RecordValue<VisitData> = {
  url: "https://pod.example/places/visits/2026/12/one.ttl",
  etag: '"1"',
  data: {
    place: entities.Place.subject(place.url),
    source: "manual",
    startTime: new Date("2026-12-01T10:00:00Z"),
    endTime: new Date("2026-12-01T11:00:00Z"),
  },
};
const snapshot = (): PlacesSnapshot => ({ places: [place], visits: [visit], journeys: [] });
function setup() {
  const repo = {
    base: "https://pod.example/places/",
    initialize: vi.fn(async () => ({})),
    load: vi.fn(async () => snapshot()),
    savePlace: vi.fn<PlacesRepository["savePlace"]>(async (before, patch) => ({
      ...before,
      etag: '"2"',
      data: { ...before.data, ...patch } as PlaceData,
    })),
    importTimeline: vi.fn(),
    addPlace: vi.fn(),
    addVisit: vi.fn(),
    saveVisit: vi.fn(),
    removePlace: vi.fn<PlacesRepository["removePlace"]>(),
    removeVisit: vi.fn(),
    removeJourney: vi.fn(),
    restore: vi.fn<PlacesRepository["restore"]>(async () => {}),
  } satisfies PlacesRepository;
  mocks.repo = repo;
  return repo;
}
beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "", "/places?view=places&place=park");
});
const text = () => document.body.textContent ?? "";
const named = (name: string) => {
  const found = [...document.querySelectorAll<HTMLElement>("button, a")].find(
    (item) => item.getAttribute("aria-label") === name || item.textContent?.trim() === name,
  );
  if (!found) throw new Error(`Missing control: ${name}`);
  return found;
};
/** The field that a visible label names. */
const field = (label: string) => {
  const found = [...document.querySelectorAll("label")].find((item) => item.textContent === label);
  return document.getElementById(found?.htmlFor ?? "") as HTMLTextAreaElement | null;
};
async function type(label: string, value: string) {
  const input = field(label);
  if (!input) throw new Error(`Missing field: ${label}`);
  const prototype = input.tagName === "INPUT" ? HTMLInputElement : window.HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submit() {
  await act(async () => {
    document
      .querySelector("form")
      ?.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  });
}
const refocus = () => act(async () => mocks.notify("https://pod.example/places/places/"));
const pressEscape = () => key(document.activeElement ?? document.body, "Escape");
async function openApp(ready = "1 visit") {
  const app = await mount(h(PlacesApp));
  await act(async () => vi.waitFor(() => expect(text()).toContain(ready)));
  return app;
}

it.each([
  ["the connection is lost", new StorageError("network", { method: "GET", url: "x" })],
  ["privacy can't be confirmed", new PlacesPrivacyError()],
])("keeps an open edit through a refresh when %s", async (_, error) => {
  const repo = setup();
  await openApp();
  await click(named("Edit place"));
  await type("Notes", "By the pond");
  repo.load.mockRejectedValueOnce(error);
  await refocus();
  expect(field("Notes")?.value).toBe("By the pond");
  // One place that a refresh could not read is no reason either.
  repo.load.mockResolvedValueOnce({ ...snapshot(), places: [], skipped: 1 });
  await refocus();
  expect(field("Notes")?.value).toBe("By the pond");
  await submit();
  expect(repo.savePlace).toHaveBeenCalledExactlyOnceWith(place, { notes: "By the pond" });
  expect(field("Notes")).toBeNull();
});
it("does not write a form over a change made elsewhere, and keeps its text", async () => {
  const repo = setup();
  const failed = vi.spyOn(toast, "error");
  await openApp();
  await click(named("Edit place"));
  await type("Notes", "From the desk");
  const newer = { ...place, etag: '"2"', data: { ...place.data, notes: "From the phone" } };
  repo.load.mockResolvedValue({ ...snapshot(), places: [newer] });
  await refocus();
  await submit();
  expect(repo.savePlace).not.toHaveBeenCalled();
  expect(failed).toHaveBeenCalledWith(expect.stringContaining("changed somewhere else"));
  expect(field("Notes")?.value).toBe("From the desk");
});
// Closing the page on a change that had not reached the pod lost it without a word.
it("asks before the page closes while something deleted is put back, also after leaving", async () => {
  const repo = setup();
  const shown = vi.spyOn(toast, "success");
  const asks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  const record = { kind: "Visit", url: visit.url, data: visit.data, body: "" } as const;
  repo.removePlace.mockImplementationOnce(async (_place, _visits, removed) => removed?.(record));
  let finish = () => {};
  repo.restore.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const { unmount } = await openApp();
  expect(asks()).toBe(false);
  await click(named("Delete place"));
  expect(asks()).toBe(false);
  const [, options] = shown.mock.lastCall as unknown as [
    string,
    { action: { onClick: () => void } },
  ];
  await act(async () => options.action.onClick());
  expect(asks()).toBe(true);
  await unmount();
  expect(asks()).toBe(true);
  await act(async () => finish());
  expect(asks()).toBe(false);
});
it("leaves the address of another app alone when a visit is saved after leaving", async () => {
  const repo = setup();
  let finish = () => {};
  repo.addVisit.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve(visit);
      }),
  );
  const { unmount } = await openApp();
  await click(named("New visit"));
  await submit();
  expect(repo.addVisit).toHaveBeenCalledOnce();
  await unmount();
  window.history.replaceState(null, "", "/trips?view=past");
  await act(async () => finish());
  expect(`${window.location.pathname}${window.location.search}`).toBe("/trips?view=past");
});
it("asks before an edit is lost to another page or the close button", async () => {
  setup();
  await openApp();
  await click(named("Edit place"));
  await click(named("Close details"));
  // Untouched, it closes at once.
  expect(field("Notes")).toBeNull();
  await act(async () => window.history.pushState(null, "", "/places?view=places&place=park"));
  await click(named("Edit place"));
  await type("Notes", "By the pond");
  await click(named("Stats"));
  expect(text()).toContain("Discard your changes?");
  await click(named("Keep editing"));
  expect(field("Notes")?.value).toBe("By the pond");
  // The browser's Back can't be asked about, so the form stays.
  await act(async () => window.history.pushState(null, "", "/places?view=places"));
  expect(field("Notes")?.value).toBe("By the pond");
  await click(named("Stats"));
  await click(named("Discard"));
  expect(field("Notes")).toBeNull();
  expect(window.location.search).toContain("view=stats");
});
it.each([
  ["New place", "Discard this place?"],
  ["New visit", "Discard this visit?"],
])("asks before Escape closes %s with something in it", async (name, question) => {
  setup();
  window.history.replaceState(null, "", "/places?view=places");
  await openApp();
  await click(named(name));
  await pressEscape();
  expect(document.querySelector("[role=dialog]")).toBeNull();
  await click(named(name));
  // A new place shows its fields once there is something to put in them.
  if (name === "New place") await click(named("Set the position another way"));
  await type("Notes", "Closed on Mondays");
  await pressEscape();
  expect(document.querySelector("[role=alertdialog]")?.textContent).toContain(question);
  await click(named("Keep editing"));
  expect(field("Notes")?.value).toBe("Closed on Mondays");
  await click(named("Cancel"));
  await click(named("Discard"));
  expect(document.querySelector("[role=dialog]")).toBeNull();
});
// Leaving for the new place form used to lose the notes and times that were typed already.
it("keeps a new visit as it was while its place is added, or is not", async () => {
  const repo = setup();
  window.history.replaceState(null, "", "/places?view=places");
  await openApp();
  const added = {
    ...place,
    url: "https://pod.example/places/places/pier.ttl",
    data: { ...place.data, name: "Pier" },
  };
  repo.addPlace.mockResolvedValueOnce(added);
  repo.addVisit.mockResolvedValueOnce({
    ...visit,
    data: { ...visit.data, place: entities.Place.subject(added.url) },
  });
  await click(named("New visit"));
  await type("Notes", "Windy");
  const search = document.querySelector<HTMLInputElement>("[placeholder='Search your places']");
  if (!search) throw new Error("Missing search");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(search, "Pier");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const nameField = () =>
    [...document.querySelectorAll("label")]
      .filter((item) => item.textContent === "Name")
      .map((item) => document.getElementById(item.htmlFor) as HTMLInputElement)[0];
  await click(named("It’s a new place"));
  expect(field("Search for a place or address")?.value).toBe("Pier");
  // Nothing is typed twice, and nothing was sent.
  await click(named("Set the position another way"));
  expect(nameField()?.value).toBe("Pier");
  const dialogs = () => [...document.querySelectorAll<HTMLElement>("[role=dialog]")];
  const cancel = () =>
    [...(dialogs().at(-1)?.querySelectorAll("button") ?? [])].find(
      ({ textContent }) => textContent === "Cancel",
    ) as HTMLElement;
  await click(cancel());
  await click(named("Discard"));
  expect(dialogs()).toHaveLength(1);
  expect(field("Notes")?.value).toBe("Windy");
  await click(named("It’s a new place"));
  await click(named("Set the position another way"));
  await type("Or paste coordinates or a map link", "52.1, 1.5");
  await act(async () => {
    nameField()
      ?.closest("form")
      ?.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(repo.addPlace).toHaveBeenCalledExactlyOnceWith({
    name: "Pier",
    category: "other",
    latitude: 52.1,
    longitude: 1.5,
    saved: false,
  });
  expect(dialogs()).toHaveLength(1);
  await submit();
  expect(repo.addVisit).toHaveBeenCalledExactlyOnceWith(
    added.url,
    expect.objectContaining({ notes: "Windy" }),
  );
});
it("offers to put back the visits of a place that could not be deleted", async () => {
  const repo = setup();
  const shown = vi.spyOn(toast, "success");
  await openApp();
  const gone = { kind: "Visit" as const, url: visit.url, data: visit.data, body: "" };
  repo.removePlace.mockImplementationOnce(async (_place, _visits, removed) => {
    removed?.(gone);
    throw new Error("Offline");
  });
  await click(named("Delete place"));
  expect(shown).toHaveBeenCalledWith("Deleted 1 visit to 'Park'", expect.anything());
  // The place is still there, and still open.
  expect(window.location.search).toContain("place=park");
  const [, options] = shown.mock.lastCall as unknown as [
    string,
    { action: { onClick: () => void } },
  ];
  await act(async () => options.action.onClick());
  expect(repo.restore).toHaveBeenCalledWith([gone], expect.any(Function));
  expect(shown).toHaveBeenLastCalledWith("1 visit to 'Park' is back");
});

it("says that a place wasn't saved after leaving Places, until it is or the account ends", async () => {
  const repo = setup();
  const lose = async () => {
    const answer = Promise.withResolvers<Awaited<ReturnType<typeof repo.savePlace>>>();
    repo.savePlace.mockReturnValueOnce(answer.promise);
    const app = await mount(h(PlacesApp));
    await act(async () => {
      await vi.waitFor(() => expect(text()).toContain("Park"));
    });
    await click(named("Add to saved places"));
    await app.unmount();
    answer.reject(new Error("offline"));
    await vi.waitFor(() => expect(messages()).toEqual(["We couldn't save your place Park."]));
  };
  clearMessages();
  ownUnsaved(() => session);
  await lose();
  tryAgain("place Park");
  await vi.waitFor(() => expect(messages()).toEqual(["Saved your place Park"]));
  expect(repo.savePlace).toHaveBeenLastCalledWith(place, { saved: true });
  clearMessages();
  const signOut = ownUnsaved(() => session);
  await lose();
  signOut();
  expect(messages()).toEqual([]);
});
const inLists = (name: string, lists: string[]): RecordValue<PlaceData> => ({
  url: `https://pod.example/places/places/${name}.ttl`,
  etag: '"1"',
  data: { ...place.data, name, lists },
});
it("deletes a list without its places, leaves its address, and brings it back", async () => {
  const repo = setup();
  const shown = vi.spyOn(toast, "success");
  const all = [place, inLists("Pond", ["Ghent"]), inLists("Hill", ["ghent", "Views"])];
  repo.load.mockResolvedValue({ ...snapshot(), places: all });
  window.history.replaceState(null, "", "/places?view=places&list=Ghent");
  await openApp("2 places in Ghent");
  await key(named("Options for the list Ghent"), "Enter");
  const item = [...document.querySelectorAll("[role=menuitem]")].find(
    ({ textContent }) => textContent === "Delete list",
  );
  await click(item!);
  await act(async () => vi.waitFor(() => expect(repo.savePlace).toHaveBeenCalledTimes(2)));
  expect(repo.savePlace.mock.calls.map(([, patch]) => patch)).toEqual([
    { lists: undefined },
    { lists: ["Views"] },
  ]);
  expect(window.location.search).toBe("?view=places");
  expect(text()).toContain("3 places");
  await act(async () => vi.waitFor(() => expect(shown).toHaveBeenCalled()));
  const [message, options] = shown.mock.lastCall as unknown as [
    string,
    { description: string; action: { onClick: () => void } },
  ];
  expect([message, options.description]).toEqual([
    "Deleted the list 'Ghent'",
    "Its 2 places are still here.",
  ]);
  repo.savePlace.mockClear();
  await act(async () => options.action.onClick());
  expect(repo.savePlace.mock.calls.map(([, patch]) => patch)).toEqual([
    { lists: ["Ghent"] },
    { lists: ["Views", "Ghent"] },
  ]);
  expect(shown).toHaveBeenLastCalledWith("The list 'Ghent' is back");
});

it("keeps editing and visits available for confirmed places while a different place awaits a choice", async () => {
  const repo = setup();
  const device = placeCopies(session, () => ({ active: true, offline: false, keep: true }));
  device.add({
    data: { ...place.data, saved: true, name: "Bridge", notes: "Near pier" },
    created: new Date(),
    key: "pending",
  });
  repo.addPlace.mockRejectedValueOnce(new PlacesChangedError("Place"));
  repo.addVisit.mockResolvedValueOnce(visit);
  await openApp();
  expect((named("Edit place") as HTMLButtonElement).disabled).toBe(false);
  await click(named("Edit place"));
  await type("Notes", "Still open");
  await submit();
  expect(repo.savePlace).toHaveBeenCalledWith(place, { notes: "Still open" });
  await click(named("New visit"));
  await submit();
  expect(repo.addVisit).toHaveBeenCalledOnce();
  expect(device.waiting()).toMatchObject([{ data: { notes: "Near pier" }, conflict: true }]);
  await click(named("Review Bridge"));
  expect(document.querySelector("[role=dialog]")?.textContent).toContain("Near pier");
  await click(named("Discard device copy"));
  await click(named("Keep copy"));
  expect(device.waiting()).toHaveLength(1);
  await click(named("Discard device copy"));
  await click(named("Discard copy"));
  expect(device.waiting()).toHaveLength(0);
  expect(repo.removePlace).not.toHaveBeenCalled();
});
