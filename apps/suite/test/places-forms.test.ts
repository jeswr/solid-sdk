// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import type { RecordValue } from "@jeswr/solid-places";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, click, deferred, h, key, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({ native: false, search: vi.fn(), at: vi.fn() }));
vi.mock("@jeswr/suite-native", () => ({ isNativeApp: () => mocks.native }));
vi.mock("../src/apps/places/lib/lookup", async (load) => ({
  ...(await load<typeof import("../src/apps/places/lib/lookup")>()),
  lookup: { search: mocks.search, at: mocks.at },
}));
const { toast } = await import("@jeswr/suite-ui");
const { AddPlaceDialog } = await import("../src/apps/places/components/place-form");
const { PlaceMap } = await import("../src/apps/places/components/place-map");
const { SharePlace } = await import("../src/apps/places/components/place-share");
const { ListNameDialog } = await import("../src/apps/places/components/place-lists");

vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
vi.stubGlobal("DocumentFragment", window.DocumentFragment);
const { navigator } = globalThis;
afterEach(() => {
  vi.stubGlobal("navigator", navigator);
});
const webId = "https://pod.example/me";
const text = () => document.body.textContent ?? "";
const TEAROOM = {
  latitude: 51.048,
  longitude: 3.727,
  name: "Tearoom",
  address: "1 Voldersstraat, Gent",
  category: "food" as const,
};
const none = { places: [], visits: [], journeys: [], skipped: 0 };
function field(label: string) {
  const found = [...document.querySelectorAll("label")].find(
    ({ textContent }) => textContent === label,
  );
  return found && (document.getElementById(found.htmlFor) as HTMLInputElement | null);
}
function button(name: string) {
  const found = [...document.querySelectorAll("button")].find(
    ({ textContent }) => textContent?.trim() === name,
  );
  expect(found, name).toBeDefined();
  return found as HTMLButtonElement;
}
async function type(label: string, value: string) {
  const input = field(label);
  if (!input) throw new Error(`Missing field: ${label}`);
  await act(async () => {
    const proto = Object.getPrototypeOf(input);
    Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  return input;
}
const SEARCH = "Search for a place or address";
const submitForm = () =>
  document
    .querySelector("form")
    ?.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
const add = (props: object = {}) =>
  mount(
    h(AddPlaceDialog, {
      webId,
      snapshot: none,
      offline: false,
      close: vi.fn(),
      submit: vi.fn(async () => {}),
      ...props,
    }),
  );
beforeEach(() => {
  mocks.native = false;
  mocks.search.mockReset().mockResolvedValue([TEAROOM]);
  mocks.at.mockReset();
});

it("sends a search only on Enter or Search, and Enter never saves the place", async () => {
  const submit = vi.fn(async () => {});
  await add({ submit });
  const input = await type(SEARCH, "tearoom");
  expect(mocks.search).not.toHaveBeenCalled();
  await key(input, "Enter");
  expect(mocks.search.mock.calls).toEqual([["tearoom"]]);
  // Its position and name are filled in, so Enter in the search field could save it by mistake.
  expect(field("Name")?.value).toBe("Tearoom");
  await key(input, "Enter");
  expect(submit).not.toHaveBeenCalled();
});
it("asks for words instead of sending an empty search", async () => {
  await add();
  await click(button("Search"));
  expect(document.querySelector("[role=alert]")?.textContent).toBe(
    "Type the name of a place, or an address.",
  );
  expect(mocks.search).not.toHaveBeenCalled();
});
it("reads coordinates in the search field without a request", async () => {
  await add();
  const input = await type(SEARCH, "51.0543, 3.7205");
  await key(input, "Enter");
  expect(text()).toContain("51.0543, 3.7205");
  expect(mocks.search).not.toHaveBeenCalled();
});
it("keeps a name the person typed when another result is chosen", async () => {
  await add();
  const input = await type(SEARCH, "tearoom");
  await key(input, "Enter");
  await type("Name", "Where we met");
  mocks.search.mockResolvedValue([{ ...TEAROOM, name: "Other", address: "2 Other street" }]);
  await key(input, "Enter");
  expect(field("Name")?.value).toBe("Where we met");
  expect(field("Address")?.value).toBe("2 Other street");
});
it("goes on without the search when it fails, with the words as the name", async () => {
  mocks.search.mockRejectedValue(new Error("No answer from OpenStreetMap."));
  await add({ query: "Heron bridge" });
  // Words handed over from elsewhere are not sent by opening the form.
  expect(mocks.search).not.toHaveBeenCalled();
  await click(button("Search"));
  expect(document.querySelector("[role=alert]")?.textContent).toBe("No answer from OpenStreetMap.");
  expect(field("Name")?.value).toBe("Heron bridge");
  expect(field("Or paste coordinates or a map link")).toBeTruthy();
});
it("can't search or save offline, and says so, but still reads a map link", async () => {
  await add({ offline: true });
  const input = await type(SEARCH, "tearoom");
  expect(button("Search").disabled).toBe(true);
  await key(input, "Enter");
  expect(mocks.search).not.toHaveBeenCalled();
  expect(text()).toContain("You’re offline, so there is no search.");
  await type(SEARCH, "https://www.google.com/maps/place/Tearoom/@51.0543,3.7205,17z");
  expect(field("Name")?.value).toBe("Tearoom");
  expect(button("Save place").disabled).toBe(true);
});
it("offers no search or location in the native app, only the ways that work there", async () => {
  mocks.native = true;
  await add();
  expect(field(SEARCH)).toBeUndefined();
  expect(text()).not.toContain("Use my location");
  expect(field("Name")).toBeTruthy();
  await type("Name", "Tearoom");
  await type("Or paste coordinates or a map link", "51.0543, 3.7205");
  expect(text()).not.toContain("Find the address");
  expect(button("Save place").disabled).toBe(false);
});
it("points out a place that is there already, and opens it", async () => {
  const openPlace = vi.fn();
  const place = {
    url: "https://pod.example/places/places/tearoom.ttl",
    etag: null,
    data: { name: "tearoom", category: "food", latitude: 51.0481, longitude: 3.727 },
  } as RecordValue<never>;
  await add({ openPlace, snapshot: { ...none, places: [place] } });
  await key(await type(SEARCH, "tearoom"), "Enter");
  expect(text()).toContain("You already have “tearoom” here.");
  await click(button("Open it"));
  expect(openPlace).toHaveBeenCalledWith(place.url);
  await type("Name", "Another");
  expect(text()).not.toContain("You already have");
});
it("saves once, however often Save is pressed while it is at work", async () => {
  const saving = deferred<void>();
  const submit = vi.fn(() => saving.promise);
  await add({ submit });
  await key(await type(SEARCH, "tearoom"), "Enter");
  await act(async () => submitForm());
  expect(button("Saving…").disabled).toBe(true);
  await click(button("Saving…"));
  expect(submit).toHaveBeenCalledTimes(1);
  await act(async () => saving.resolve());
  expect(button("Save place").disabled).toBe(false);
});

const data = {
  name: "Tearoom",
  category: "food" as const,
  latitude: 51.048,
  longitude: 3.727,
  notes: "Bring cash",
};
const words = "Tearoom\nhttps://www.openstreetmap.org/?mlat=51.048&mlon=3.727#map=16/51.048/3.727";
async function chooseShare(name: string) {
  await mount(h(SharePlace, { data: data as never }));
  await key(document.querySelector('[aria-label="Share place"]') as Element, "Enter");
  const item = [...document.querySelectorAll("[role=menuitem]")].find(
    ({ textContent }) => textContent === name,
  );
  expect(item, name).toBeDefined();
  await click(item as Element);
}
it.each([
  ["closing the share sheet does nothing", "AbortError", 0],
  ["a share sheet that fails copies the words instead", "NotAllowedError", 1],
])("%s", async (_, name, copies) => {
  const writeText = vi.fn(async () => {});
  const share = vi.fn(async () => {
    throw Object.assign(new Error("no"), { name });
  });
  vi.stubGlobal("navigator", { clipboard: { writeText }, share });
  await chooseShare("Share with another app");
  // The notes are the person's own.
  expect(share).toHaveBeenCalledWith({ title: "Tearoom", text: words });
  expect(writeText).toHaveBeenCalledTimes(copies);
});
it("says when copying isn't allowed", async () => {
  const failed = vi.spyOn(toast, "error");
  vi.stubGlobal("navigator", { clipboard: { writeText: () => Promise.reject(new Error()) } });
  await chooseShare("Copy link and address");
  expect(failed).toHaveBeenCalledWith(expect.stringContaining("didn’t allow copying"));
  expect(text()).not.toContain("Share with another app");
});

it("keeps a journey in view from end to end when a place on it has no marker", async () => {
  const [home, work] = [
    { latitude: 52, longitude: 1 },
    { latitude: 52.2, longitude: 1.4 },
  ];
  await mount(
    h(PlaceMap, {
      webId,
      label: "Map",
      markers: [{ id: "home", name: "Home", ...home, icon: null }],
      lines: [{ id: "way", from: home, to: work }],
    }),
  );
  const line = document.querySelector(".pl-map-lines line");
  // The map is taken to be 600 by 360 until it is measured; offsets are from its middle.
  for (const [name, half] of [
    ["x1", 300],
    ["x2", 300],
    ["y1", 180],
    ["y2", 180],
  ] as const)
    expect(Math.abs(Number(line?.getAttribute(name)))).toBeLessThan(half);
});
it("explains a list name it can't take, and keeps what was typed", async () => {
  const submit = vi.fn();
  await mount(
    h(ListNameDialog, {
      lists: [
        { name: "Trips", count: 2 },
        { name: "Food", count: 1 },
      ],
      renaming: "Food",
      submit,
      close: vi.fn(),
    } as never),
  );
  await type("Name", " trips ");
  await act(async () => submitForm());
  expect(document.querySelector("[role=alert]")?.textContent).toContain("already have a list");
  expect(submit).not.toHaveBeenCalled();
  expect(field("Name")?.value).toBe(" trips ");
});

it("can keep a typed place offline when the device accepts new places, without searching", async () => {
  const submit = vi.fn(async () => {});
  await add({ offline: true, canWait: true, submit });
  const input = await type(SEARCH, "51.0543, 3.7205");
  await key(input, "Enter");
  await type("Name", "Old market");
  await type("Notes", "Ask for the side entrance");
  expect(button("Save on this device").disabled).toBe(false);
  await click(button("Save on this device"));
  expect(submit).toHaveBeenCalledWith(
    expect.objectContaining({
      name: "Old market",
      notes: "Ask for the side entrance",
      latitude: 51.0543,
      longitude: 3.7205,
    }),
  );
  expect(mocks.search).not.toHaveBeenCalled();
});
