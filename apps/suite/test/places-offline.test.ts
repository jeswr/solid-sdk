// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom
import { Blob as NodeBlob } from "node:buffer";
import {
  type PlaceData,
  PlacesChangedError,
  PlacesPrivacyError,
  type PlacesRepository,
  type PlacesSnapshot,
  type RecordValue,
} from "@jeswr/solid-places";
import { StorageError } from "@jeswr/storage-client";
import { assert, beforeEach, expect, it, vi } from "vitest";
import { openPlaces } from "../src/apps/places/lib/data";
import { type PlaceMode, placeCopies } from "../src/apps/places/lib/offline";
import { placesController } from "../src/apps/places/state/controller";
import { DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/constants";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed } from "../src/lib/demo-pod/seed";
import {
  clearCopiedKeys,
  countUnsavedKeys,
  discardUnsavedKeys,
  purgeDeviceKeys,
} from "../src/lib/session/device-storage";
import { keptChangesPhrase } from "../src/shell/lib/settings-offline";

const alice = {
  id: "a",
  kind: "solid" as const,
  webId: "https://alice.example/me",
  storageUrl: "https://pod.example/",
};
const item = (name: string): PlaceData => ({
  name,
  category: "outdoors",
  latitude: 54,
  longitude: -2,
  notes: "Turn by the river",
  saved: true,
  lists: ["Walks"],
});
const stored: RecordValue<PlaceData> = {
  data: { ...item("Waterfall"), created: new Date(0), modified: new Date(42), importKey: "spring" },
  url: alice.storageUrl + "places/places/a.ttl",
  etag: '"a"',
};
const sample = (): PlacesSnapshot => ({
  places: [
    stored,
    { ...stored, url: stored.url + "x", data: { ...item("Private clinic"), saved: false } },
  ],
  visits: [],
  journeys: [],
});
const offline = () => new StorageError("network", { method: "GET", url: alice.storageUrl });
function fixture() {
  const mode: PlaceMode = { keep: true, offline: false, active: true };
  const device = placeCopies(alice, () => mode);
  const data = sample();
  const repo = {
    initialize: vi.fn(async () => ({})),
    load: vi.fn(async () => structuredClone(data)),
    addPlace: vi.fn<PlacesRepository["addPlace"]>(async (values, creation) => {
      const url = alice.storageUrl + "places/places/" + creation?.key + ".ttl";
      const added = {
        url,
        etag: '"1"',
        data: { ...values, ...(creation && { created: creation.created }) },
      };
      data.places.push(added);
      return added;
    }),
  } as const;
  const open = vi.fn(async () => repo as unknown as PlacesRepository);
  const failed = vi.fn();
  const session = () => placesController(open, false, failed, vi.fn(), vi.fn(), vi.fn(), device);
  return { mode, device, repo, data, open, failed, session };
}
beforeEach(() => localStorage.clear());
it("keeps only starred places, with dates and import keys, for this account and storage", async () => {
  const t = fixture();
  const first = t.session();
  await first.open();
  expect(first.getSnapshot().snapshot.places).toHaveLength(2);
  first.dispose();
  t.mode.offline = true;
  const away = t.session();
  await away.open();
  expect(t.open).toHaveBeenCalledOnce();
  expect(away.getSnapshot()).toMatchObject({
    status: "ready",
    copy: true,
    snapshot: { places: [{ data: stored.data }], visits: [], journeys: [] },
  });
  for (const other of [
    { ...alice, storageUrl: "https://two.example/" },
    { ...alice, webId: "https://bob.example/" },
  ])
    expect(placeCopies(other, () => t.mode).recall()).toEqual([]);
  expect(JSON.stringify(localStorage)).not.toContain("Private clinic");
});
it("adds a place offline, reopens it and submits it once with a stable key", async () => {
  const t = fixture();
  t.mode.offline = true;
  const away = t.session();
  await away.open();
  const place = await away.addPlace(item("Bridge"), { canWait: true });
  expect(place?.data).toMatchObject(item("Bridge"));
  expect(t.repo.addPlace).not.toHaveBeenCalled();
  expect(away.getSnapshot().pending).toHaveLength(1);
  away.dispose();
  const next = t.session();
  await next.open();
  expect(next.getSnapshot().snapshot.places).toEqual([place]);
  t.mode.offline = false;
  await next.reconnect();
  expect(t.repo.addPlace).toHaveBeenCalledTimes(1);
  expect(t.repo.addPlace).toHaveBeenCalledWith(
    item("Bridge"),
    expect.objectContaining({ key: expect.any(String), created: expect.any(Date) }),
  );
  expect(next.getSnapshot().pending).toHaveLength(0);
  expect(next.getSnapshot().snapshot.places).toHaveLength(3);
  expect(next.getSnapshot().copy).toBe(false);
  assert.isDefined(place);
  expect(next.resolve(place.url)).toBe(t.data.places[2]?.url);
  await next.reconnect();
  expect(t.repo.addPlace).toHaveBeenCalledTimes(1);
  expect(t.device.recall().map(({ data }) => data.name)).toContain("Bridge");
});
it("keeps pending additions through sign-out and clearing copies until the person discards them", async () => {
  const t = fixture();
  const page = t.session();
  await page.open();
  t.mode.offline = true;
  await page.addPlace(item("Day one"), { canWait: true });
  await page.addPlace(item("Day two"), { canWait: true });
  expect(countUnsavedKeys([alice.webId], localStorage)).toEqual({ places: 2 });
  expect(keptChangesPhrase({ notes: 0, noteChanges: 0, contacts: 0, places: 2 })).toBe(
    "2 places to add",
  );
  clearCopiedKeys([alice.webId], localStorage);
  expect(t.device.recall()).toEqual([]);
  expect(t.device.waiting()).toHaveLength(2);
  t.device.keep([stored]);
  purgeDeviceKeys(alice, [], [localStorage]);
  expect(t.device.recall()).toEqual([]);
  expect(t.device.waiting()).toHaveLength(2);
  discardUnsavedKeys(alice.webId, localStorage);
  expect(t.device.waiting()).toHaveLength(0);
});

const newPlace = () => ({ key: crypto.randomUUID(), created: new Date(), data: item("New place") });
it("sends one copy when two tabs open at once, with or without Web Locks", async () => {
  for (const locks of [
    undefined,
    { request: vi.fn((_s: string, send: () => Promise<void>) => send()) },
  ]) {
    vi.stubGlobal("navigator", { locks });
    try {
      const t = fixture();
      t.device.keep([stored]);
      t.device.add(newPlace());
      const a = t.session();
      const b = t.session();
      await Promise.all([a.open(), b.open()]);
      if (locks) expect(locks.request).toHaveBeenCalledTimes(2);
      for (const page of [a, b]) {
        expect(page.getSnapshot().snapshot.places).toHaveLength(3);
        expect(page.getSnapshot().pending).toHaveLength(0);
      }
      expect(t.repo.addPlace).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  }
});

it("can retry a refused place, with its notes, after confirming privacy again", async () => {
  const t = fixture();
  const addition = newPlace();
  t.device.add(addition);
  t.repo.addPlace.mockRejectedValueOnce(new PlacesPrivacyError());
  const page = t.session();
  await page.open();
  expect(page.getSnapshot()).toMatchObject({ syncFailed: true, pending: [addition] });
  expect(page.getSnapshot().snapshot.places[2]?.data.notes).toEqual(addition.data.notes);
  await page.reconnect();
  expect(t.repo.initialize).toHaveBeenCalledTimes(2);
  expect(page.getSnapshot()).toMatchObject({ syncFailed: false, pending: [] });
  expect(t.repo.addPlace.mock.calls[1]).toEqual(t.repo.addPlace.mock.calls[0]);
});

it("never shows old locations after a privacy refusal, even when an addition is pending", async () => {
  const t = fixture();
  t.device.keep([stored]);
  t.device.add(newPlace());
  t.open.mockRejectedValueOnce(new PlacesPrivacyError());
  const page = t.session();
  await page.open();
  expect(page.getSnapshot()).toMatchObject({ status: "error", snapshot: { places: [] } });
  expect(t.device.recall()).toEqual([]);
  expect(t.device.waiting()).toHaveLength(1);
  expect(t.repo.addPlace).not.toHaveBeenCalled();
});

it("uses only the pending work when offline copies are turned off and discovery fails", async () => {
  const t = fixture();
  t.device.keep([stored]);
  t.device.add(newPlace());
  t.mode.keep = false;
  t.device.keep([stored]);
  expect(t.device.recall()).toEqual([]);
  t.open.mockRejectedValueOnce(offline());
  const page = t.session();
  await page.open();
  expect(page.getSnapshot()).toMatchObject({
    status: "ready",
    copy: true,
    syncFailed: true,
    snapshot: { places: [{ data: { name: "New place" } }] },
  });
  t.mode.offline = true;
  await page.refresh();
  await page.reconnect();
  expect(t.open).toHaveBeenCalledOnce();
  t.mode.offline = false;
  await page.refresh();
  expect(page.getSnapshot()).toMatchObject({ copy: false, pending: [] });
  t.open.mockRejectedValueOnce(offline());
  const next = t.session();
  await next.open();
  expect(next.getSnapshot().status).toBe("error");
  expect(() => t.device.add(newPlace())).toThrow("Offline storage is off");
  t.mode.keep = true;
  expect(t.device.recall()).toEqual([]);
});

it.each([
  new TypeError("connection interrupted"),
  offline(),
])("keeps a new place if the network goes during a save and uses the same key on retry", async (error) => {
  const t = fixture();
  const page = t.session();
  await page.open();
  t.repo.addPlace.mockRejectedValueOnce(error);
  const local = await page.addPlace(item("Cove"), { canWait: true });
  expect(local?.url).toMatch(/^urn:uuid:/);
  expect(page.getSnapshot().pending).toHaveLength(1);
  t.repo.load.mockRejectedValueOnce(offline());
  await page.reconnect();
  expect(t.repo.addPlace.mock.calls[1]).toEqual(t.repo.addPlace.mock.calls[0]);
  expect(page.getSnapshot()).toMatchObject({ copy: true, pending: [] });
  expect(page.getSnapshot().snapshot.places.map(({ data }) => data.name)).toEqual([
    "Waterfall",
    "Cove",
  ]);
  expect(t.failed).not.toHaveBeenCalled();
});

it.each([
  [true, new PlacesPrivacyError()],
  [false, offline()],
] as const)("reports a failed save if refused or offline storage is off", async (keep, error) => {
  const t = fixture();
  t.mode.keep = keep;
  const page = t.session();
  await page.open();
  t.repo.addPlace.mockRejectedValueOnce(error);
  expect(await page.addPlace(item("Pier"), { canWait: true })).toBeUndefined();
  expect(t.device.waiting()).toEqual([]);
  expect(t.failed).toHaveBeenCalledOnce();
});

it("cannot forget work or keep copies after sign-out, even when a request was in flight", async () => {
  const t = fixture();
  const addition = newPlace();
  t.device.add(addition);
  const sent = vi.fn();
  const repo = await t.open();
  await t.device.send(repo, () => false, sent);
  t.mode.offline = true;
  await t.device.send(repo, () => true, sent);
  t.mode.offline = false;
  expect(t.repo.addPlace).not.toHaveBeenCalled();
  t.repo.addPlace.mockImplementationOnce(async () => {
    t.mode.active = false;
    return stored;
  });
  await t.device.send(repo, () => true, sent);
  expect(t.repo.addPlace).toHaveBeenCalledOnce();
  expect(sent).not.toHaveBeenCalled();
  t.device.keep([stored]);
  expect(t.device.waiting()).toEqual([]);
  expect(t.device.recall()).toEqual([]);
  t.mode.active = true;
  expect(t.device.recall()).toEqual([]);
  expect(t.device.waiting()).toEqual([addition]);
});

it("ignores damaged or imported queue entries and rejects an unreadable addition", async () => {
  const t = fixture();
  const one = newPlace();
  t.device.add(one);
  const key = Object.keys(localStorage)[0];
  assert.isDefined(key);
  const broken = [
    "{",
    JSON.stringify({ ...one, data: {} }),
    JSON.stringify({ ...one, created: "never" }),
    JSON.stringify({ ...one, data: stored.data }),
  ];
  for (const [index, bad] of broken.entries()) localStorage.setItem(key + index, bad);
  expect(t.device.waiting()).toEqual([one]);
  expect(() => t.device.add({ ...newPlace(), data: stored.data })).toThrow();
  expect(() =>
    t.device.add({ ...newPlace(), data: { ...item("Misplaced"), latitude: 500 } }),
  ).toThrow();
  expect(localStorage.length).toBe(broken.length + 1);
});

it("leaves the form open if device storage is full and clears a copy it could not update", async () => {
  const t = fixture();
  const page = t.session();
  await page.open();
  expect(t.device.recall()).toHaveLength(1);
  t.mode.offline = true;
  const fail = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("Full", "QuotaExceededError");
  });
  try {
    expect(await page.addPlace(item("School"), { canWait: true })).toBeUndefined();
    expect(t.failed).toHaveBeenCalledWith(expect.stringMatching(/device couldn't keep/));
    expect(t.device.waiting()).toEqual([]);
    expect(t.device.recall()).toEqual([]);
  } finally {
    fail.mockRestore();
  }
  const unavailable = placeCopies(
    alice,
    () => t.mode,
    () => {
      throw Error("Unavailable");
    },
  );
  unavailable.keep([stored]);
  expect(unavailable.recall()).toEqual([]);
  expect(unavailable.waiting()).toEqual([]);
});

it("finds the one place the pod accepted even when its reply was lost before a reload", async ({
  onTestFinished,
}) => {
  // The repository verifies the parent policy again using Blob.stream(), absent in jsdom.
  vi.stubGlobal("Blob", NodeBlob);
  onTestFinished(() => void vi.unstubAllGlobals());
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(Date.now(), { calendar: false }),
  });
  const mode: PlaceMode = { keep: true, offline: false, active: true };
  let interrupt = false;
  const accepted: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const adding =
      interrupt &&
      ["PUT", "POST"].includes(request.method) &&
      request.url.includes("/places/places/") &&
      (await request.clone().text()).includes("Footbridge");
    const response = await pod.fetch(request);
    if (adding && response.ok) {
      accepted.push(request.url);
      throw new TypeError("Reply lost");
    }
    return response;
  };
  const session = {
    mode: "demo" as const,
    webId: DEMO_WEBID,
    storageUrl: DEMO_ROOT,
    fetch,
    subscribe: pod.subscribe,
    displayName: "Alice",
    reset: async () => {},
  };
  const device = placeCopies(session, () => mode);
  const failed = vi.fn();
  const open = () =>
    placesController(
      () => openPlaces(session, vi.fn()),
      true,
      failed,
      vi.fn(),
      vi.fn(),
      vi.fn(),
      device,
    );
  const first = open();
  await first.open();
  expect(first.getSnapshot().snapshot.places.length).toBeGreaterThan(1);
  interrupt = true;
  const pending = await first.addPlace(item("Footbridge"), { canWait: true });
  expect(accepted).toHaveLength(1);
  expect(pending?.url).toMatch(/^urn:uuid:/);
  expect(device.waiting()).toHaveLength(1);
  first.dispose();
  mode.offline = true;
  const second = open();
  await second.open();
  expect(second.getSnapshot().snapshot.places.map(({ data }) => data.name)).toContain(
    "Fern & Finch café",
  );
  expect(second.getSnapshot().snapshot.visits).toEqual([]);
  mode.offline = false;
  await second.reconnect();
  expect(second.getSnapshot()).toMatchObject({ status: "ready", copy: false, pending: [] });
  const saved = second
    .getSnapshot()
    .snapshot.places.filter(({ data }) => data.name === "Footbridge");
  expect(saved).toHaveLength(1);
  expect(saved[0]?.data).toMatchObject(item("Footbridge"));
  expect(saved[0]?.data.importKey).toBeUndefined();
  assert.isDefined(pending);
  expect(second.resolve(pending.url)).toBe(saved[0]?.url);
  expect(accepted).toHaveLength(1);
  expect(failed).not.toHaveBeenCalled();
  second.dispose();
});

it("still takes a manual place after losing the connection while opening an import", async () => {
  const t = fixture();
  const page = t.session();
  await page.open();
  const attempted = vi.fn();
  vi.stubGlobal(
    "Worker",
    class BrowserWorker {
      constructor(url: URL) {
        attempted(url.href);
        throw new DOMException("Offline", "NetworkError");
      }
    },
  );
  try {
    t.mode.offline = true;
    await page.readFile(new File(["{}"], "Timeline.json"));
    expect(attempted).toHaveBeenCalledWith(expect.stringContaining("timeline.worker.ts"));
    expect(page.getSnapshot().import).toMatchObject({
      stage: "idle",
      filename: "Timeline.json",
      error: "Your browser could not open the import worker.",
    });
    await page.addPlace(item("Stone bridge"), { canWait: true });
    expect(t.device.waiting()).toMatchObject([{ data: item("Stone bridge") }]);
    expect(t.repo.addPlace).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    page.dispose();
  }
});

it("holds a changed place for a decision and sends the next addition once", async () => {
  const t = fixture();
  const first = { ...newPlace(), created: new Date(123), data: item("Footbridge") };
  const second = { ...newPlace(), created: new Date(124), data: item("Garden") };
  const local = t.device.add(first);
  t.device.add(second);
  t.repo.addPlace.mockRejectedValueOnce(new PlacesChangedError("Place"));
  const page = t.session();
  await page.open();
  expect(t.repo.addPlace.mock.calls.map(([place]) => place.name)).toEqual(["Footbridge", "Garden"]);
  expect(page.getSnapshot()).toMatchObject({
    syncFailed: false,
    pending: [{ ...first, conflict: true }],
  });
  expect(t.device.recall().map((place) => place.data.name)).toContain("Garden");
  expect(t.device.recall().map((place) => place.data.name)).not.toContain("Footbridge");
  expect(t.device.waiting()).toEqual([{ ...first, conflict: true }]);
  expect(
    page.getSnapshot().snapshot.places.filter((place) => place.url === local.url),
  ).toHaveLength(1);
  await page.reconnect();
  page.dispose();
  const reopened = t.session();
  await reopened.open();
  expect(t.repo.addPlace).toHaveBeenCalledTimes(2);
  expect(reopened.getSnapshot().pending).toEqual([{ ...first, conflict: true }]);
  expect(countUnsavedKeys([alice.webId]).places).toBe(1);
});

it.each([
  "discard",
  "separate",
] as const)("applies a %s choice only to this conflicted copy", async (choice) => {
  const t = fixture();
  const first = newPlace();
  const second = { ...newPlace(), data: item("New garden") };
  const local = t.device.add(first);
  t.device.add(second);
  t.repo.addPlace.mockRejectedValue(new PlacesChangedError("Place"));
  const page = t.session();
  await page.open();
  const conflict = page.getSnapshot().pending.find((entry) => entry.key === first.key);
  assert.isDefined(conflict);
  expect(conflict.conflict).toBe(true);
  t.repo.addPlace.mockReset();
  await page.decide(conflict, choice);
  expect(t.device.waiting()).toEqual([{ ...second, conflict: true }]);
  expect(page.getSnapshot().pending).toEqual(t.device.waiting());
  if (choice === "separate") {
    expect(t.repo.addPlace).toHaveBeenCalledExactlyOnceWith(first.data, {
      key: expect.any(String),
      created: first.created,
    });
    expect(t.repo.addPlace.mock.calls[0]?.[1]?.key).not.toBe(first.key);
    expect(page.resolve(local.url)).toMatch(/^https:/);
  } else expect(t.repo.addPlace).not.toHaveBeenCalled();
});

it("will not discard a separate save from a second tab and reuses its key after an interrupted retry", async () => {
  const t = fixture();
  const entry = newPlace();
  t.device.add(entry);
  t.repo.addPlace
    .mockRejectedValueOnce(new PlacesChangedError("Place"))
    .mockRejectedValueOnce(offline());
  const a = t.session();
  await a.open();
  const b = t.session();
  await b.open();
  const [conflict] = a.getSnapshot().pending;
  assert.isDefined(conflict);
  expect(conflict.conflict).toBe(true);
  await a.decide(conflict, "separate");
  const retry = t.repo.addPlace.mock.calls[1]?.[1];
  expect(retry?.key).not.toBe(entry.key);
  expect(a.getSnapshot().syncFailed).toBe(true);
  await b.decide(conflict, "discard");
  expect(t.device.waiting()).toHaveLength(1);
  await a.reconnect();
  expect(t.repo.addPlace.mock.calls[2]?.[1]).toEqual(retry);
  expect(t.device.waiting()).toEqual([]);
});

it("does not let a device-only place take a visit or make a list edit look saved", async () => {
  const t = fixture();
  const local = t.device.add(newPlace());
  t.repo.addPlace.mockRejectedValueOnce(new PlacesChangedError("Place"));
  const page = t.session();
  await page.open();
  const visit = vi.fn();
  const save = vi.fn();
  Object.assign(t.repo, { addVisit: visit, savePlace: save });
  expect(
    await page.addVisit(local.url, {
      startTime: new Date(),
      endTime: new Date(),
      source: "manual",
    }),
  ).toBeUndefined();
  expect(await page.save(local, { name: "My edit" }, { form: true })).toBe(false);
  expect(await page.relist([stored.url, local.url], { remove: "Walks" })).toBeUndefined();
  expect(visit).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  expect(t.device.waiting()).toHaveLength(1);
});

it("does not bring back a discarded device entry if a conflict comes in late", async () => {
  const t = fixture();
  t.device.add(newPlace());
  t.repo.addPlace.mockImplementationOnce(async () => {
    discardUnsavedKeys(alice.webId, localStorage);
    throw new PlacesChangedError("Place");
  });
  const page = t.session();
  await page.open();
  expect(t.device.waiting()).toEqual([]);
});

it("keeps sending later additions even without room for the conflict marker", async () => {
  const t = fixture();
  const older = { ...newPlace(), created: new Date(1) };
  const later = { ...newPlace(), created: new Date(2) };
  t.device.add(older);
  t.device.add(later);
  t.repo.addPlace.mockRejectedValueOnce(new PlacesChangedError("Place"));
  const write = vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {
    throw new Error("full");
  });
  try {
    const page = t.session();
    await page.open();
    expect(t.repo.addPlace).toHaveBeenCalledTimes(2);
    expect(page.getSnapshot().pending).toEqual([{ ...older, conflict: true }]);
    const conflict = page.getSnapshot().pending[0];
    assert.isDefined(conflict);
    write.mockImplementationOnce(() => {
      throw new Error("full");
    });
    await page.decide(conflict, "separate");
    expect(t.failed).toHaveBeenCalledWith(expect.stringContaining("still here"));
    expect(t.device.waiting()).toEqual([{ ...older, conflict: true }]);
    page.dispose();
    await page.decide(conflict, "discard");
    expect(t.device.waiting()).toHaveLength(1);
  } finally {
    write.mockRestore();
  }
});

it("doesn't record a conflict after sign-out", async () => {
  const t = fixture();
  const addition = newPlace();
  t.device.add(addition);
  t.repo.addPlace.mockImplementationOnce(async () => {
    t.mode.active = false;
    throw new PlacesChangedError("Place");
  });
  await t.device.send(await t.open(), () => true, vi.fn());
  t.mode.active = true;
  expect(t.device.waiting()).toEqual([addition]);
});

it("skips the rest of a discarded batch while its first save is returning", async () => {
  const t = fixture();
  t.device.add(newPlace());
  t.device.add(newPlace());
  t.repo.addPlace.mockImplementationOnce(async () => {
    discardUnsavedKeys(alice.webId, localStorage);
    return stored;
  });
  const sent = vi.fn();
  await t.device.send(await t.open(), () => true, sent);
  expect(t.repo.addPlace).toHaveBeenCalledOnce();
  expect(sent).not.toHaveBeenCalled();
});
