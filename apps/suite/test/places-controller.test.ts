// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Opus 5.6
import {
  type DeletedRecord,
  entities,
  type JourneyData,
  type PlaceData,
  PlacesChangedError,
  PlacesPrivacyError,
  type PlacesRepository,
  type PlacesSnapshot,
  type VisitData,
} from "@jeswr/solid-places";
import { StorageError, type StorageErrorCode } from "@jeswr/storage-client";
import { expect, it, vi } from "vitest";
import { sampleWeek } from "../src/apps/places/demo/sample";
import { placesController } from "../src/apps/places/state/controller";

const read = vi.hoisted(() => vi.fn());
vi.mock("../src/apps/places/lib/import-worker", () => ({ readTimeline: read }));

const place = {
  url: "https://pod.example/places/places/1.ttl",
  etag: '"1"',
  data: {
    name: "Park",
    category: "outdoors",
    saved: false,
    latitude: 50,
    longitude: -1,
  } satisfies PlaceData,
};
const visit = (name: string) => ({
  url: `https://pod.example/places/visits/${name}.ttl`,
  etag: '"1"',
  data: {
    place: entities.Place.subject(place.url),
    source: "manual" as const,
    startTime: new Date("2026-12-01T10:00:00Z"),
    endTime: new Date("2026-12-01T11:00:00Z"),
  } satisfies VisitData,
});
const initial = (): PlacesSnapshot => ({
  places: [structuredClone(place)],
  visits: [],
  journeys: [],
});
const deleted = (kind: DeletedRecord["kind"], url: string) =>
  ({ kind, url, data: {}, body: "" }) as unknown as DeletedRecord;
function setup(demo = false) {
  const repo = {
    base: "https://pod.example/places/",
    initialize: vi.fn(async () => ({})),
    load: vi.fn(async () => initial()),
    savePlace: vi.fn(async (before, patch) => ({
      ...before,
      data: { ...before.data, ...patch },
      etag: '"2"',
    })),
    importTimeline: vi.fn<PlacesRepository["importTimeline"]>(async () => {}),
    addPlace: vi.fn<PlacesRepository["addPlace"]>(async (data) => ({
      url: "https://pod.example/places/places/new.ttl",
      etag: '"1"',
      data,
    })),
    addVisit: vi.fn<PlacesRepository["addVisit"]>(async (url, data) => ({
      ...visit("new"),
      data: { ...data, place: entities.Place.subject(url) },
    })),
    saveVisit: vi.fn<PlacesRepository["saveVisit"]>(async (before, patch) => ({
      ...before,
      etag: '"2"',
      data: { ...before.data, ...patch } as VisitData,
    })),
    removePlace: vi.fn<PlacesRepository["removePlace"]>(async (record, visits, removed) => {
      for (const { url } of visits) removed?.(deleted("Visit", url));
      removed?.(deleted("Place", record.url));
    }),
    removeVisit: vi.fn<PlacesRepository["removeVisit"]>(async ({ url }) => deleted("Visit", url)),
    removeJourney: vi.fn<PlacesRepository["removeJourney"]>(async ({ url }) =>
      deleted("Journey", url),
    ),
    restore: vi.fn<PlacesRepository["restore"]>(async () => {}),
  } satisfies PlacesRepository;
  const failed = vi.fn();
  const busy = vi.fn();
  const controller = placesController(repo, demo, failed, undefined, busy);
  return { repo, failed, busy, controller };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}
it("opens, publishes, unsubscribes and fences a superseded read", async () => {
  const { controller, repo } = setup();
  expect(controller.getSnapshot().status).toBe("loading");
  const listener = vi.fn();
  const stop = controller.subscribe(listener);
  await controller.open();
  expect(controller.getSnapshot().status).toBe("ready");
  expect(listener).toHaveBeenCalled();
  stop();
  listener.mockClear();
  const slow = deferred<PlacesSnapshot>();
  repo.load.mockReturnValueOnce(slow.promise);
  const first = controller.refresh();
  await controller.refresh();
  slow.resolve({ ...initial(), places: [] });
  await first;
  expect(controller.getSnapshot().snapshot.places).toHaveLength(1);
  expect(listener).not.toHaveBeenCalled();
});
it("seeds realistic weeks only for demo sessions that have no places yet", async () => {
  const { controller, repo } = setup(true);
  await controller.open();
  // The dates are relative to today, so seeding a saved demo again would add to it every day.
  expect(repo.importTimeline).not.toHaveBeenCalled();
  repo.load.mockResolvedValueOnce({ places: [], visits: [], journeys: [] });
  await controller.open();
  expect(repo.importTimeline).toHaveBeenCalledWith(sampleWeek());
  expect(controller.getSnapshot().snapshot.places).toHaveLength(1);
  const real = setup();
  await real.controller.open();
  expect(real.repo.importTimeline).not.toHaveBeenCalled();
  expect(sampleWeek().visits).toHaveLength(19);
  expect(sampleWeek().journeys).toHaveLength(7);
});
it("hides stale data after failed privacy checks or refreshes and can retry", async () => {
  const { controller, repo } = setup();
  repo.initialize.mockRejectedValueOnce(new Error("Shared"));
  await controller.open();
  expect(controller.getSnapshot()).toMatchObject({ status: "error", snapshot: { places: [] } });
  await controller.open();
  repo.load.mockRejectedValueOnce(new Error("Forbidden"));
  await controller.refresh();
  expect(controller.getSnapshot().status).toBe("error");
  expect(controller.getSnapshot().snapshot.places).toEqual([]);
});
// Coming back to the window without a connection used to empty Places, and close an open edit.
it.each<[StorageErrorCode, number | null]>([
  ["network", null],
  ["rate-limited", 429],
  ["server", 500],
])("keeps showing the places when a refresh fails with %s, and says so", async (code, status) => {
  const { controller, repo } = setup();
  await controller.open();
  repo.load.mockRejectedValueOnce(new StorageError(code, { method: "GET", status, url: "x" }));
  await controller.refresh();
  expect(controller.getSnapshot()).toMatchObject({
    status: "ready",
    snapshot: { places: [place] },
    error: expect.stringContaining("out of date"),
  });
  await controller.refresh();
  expect(controller.getSnapshot().error).toBeNull();
});
it.each([
  new StorageError("forbidden", { method: "GET", status: 403, url: "x" }),
  new PlacesPrivacyError(),
])("lets go of the places when a refresh is refused: %s", async (refusal) => {
  const { controller, repo } = setup();
  await controller.open();
  repo.load.mockRejectedValueOnce(refusal);
  await controller.refresh();
  expect(controller.getSnapshot()).toMatchObject({ status: "error", snapshot: { places: [] } });
  // Another change used to publish them again.
  await controller.removePlace(place);
  expect(controller.getSnapshot().snapshot.places).toEqual([]);
});
// The form's text was written over whatever another device had saved in the meantime.
it("refuses a form's changes when the place changed since it was opened", async () => {
  const { controller, repo, failed } = setup();
  await controller.open();
  const newer = { ...place, etag: '"2"', data: { ...place.data, notes: "From the phone" } };
  repo.load.mockResolvedValue({ ...initial(), places: [newer] });
  await controller.refresh();
  expect(await controller.save(place, { notes: "From the desk" }, { form: true })).toBe(false);
  expect(repo.savePlace).not.toHaveBeenCalled();
  expect(failed).toHaveBeenCalledExactlyOnceWith(
    expect.stringMatching(/changed somewhere else, so nothing was saved.*close the form/),
  );
  expect(controller.getSnapshot().snapshot.places).toEqual([newer]);
  // A star is not in the form.
  const starred = { ...newer, etag: '"3"', data: { ...newer.data, saved: true } };
  repo.load.mockResolvedValue({ ...initial(), places: [starred] });
  await controller.refresh();
  expect(await controller.save(newer, { notes: "From the desk" }, { form: true })).toBe(true);
  expect(repo.savePlace).toHaveBeenCalledExactlyOnceWith(starred, { notes: "From the desk" });
});
// Saving again after an answer was lost used to be refused as someone else's change.
it("takes a form's changes as saved when the storage has them already", async () => {
  const { controller, repo, failed } = setup();
  await controller.open();
  const saved = { ...place, etag: '"2"', data: { ...place.data, notes: "From the desk" } };
  repo.load.mockResolvedValue({ ...initial(), places: [saved] });
  repo.savePlace.mockRejectedValueOnce(new Error("connection reset"));
  expect(await controller.save(place, { notes: "From the desk" }, { form: true })).toBe(false);
  await vi.waitFor(() => expect(controller.getSnapshot().snapshot.places).toEqual([saved]));
  expect(await controller.save(place, { notes: "From the desk" }, { form: true })).toBe(true);
  expect(repo.savePlace).toHaveBeenCalledOnce();
  expect(failed).toHaveBeenCalledOnce();
  expect(controller.getSnapshot().snapshot.places).toEqual([saved]);
});
it("reads the places again when the storage holds another version", async () => {
  const { controller, repo, failed } = setup();
  await controller.open();
  repo.savePlace.mockRejectedValueOnce(new PlacesChangedError("Place"));
  const newer = { ...place, etag: '"2"', data: { ...place.data, name: "Common" } };
  repo.load.mockResolvedValue({ ...initial(), places: [newer] });
  expect(await controller.save(place, { saved: true })).toBe(false);
  expect(failed).toHaveBeenCalledWith(expect.stringMatching(/nothing was saved. Try again.$/));
  await vi.waitFor(() => expect(controller.getSnapshot().snapshot.places).toEqual([newer]));
});
it("saves a form although a refresh missed its place", async () => {
  const { controller, repo } = setup();
  await controller.open();
  repo.load.mockResolvedValueOnce({ ...initial(), places: [], skipped: 1 });
  await controller.refresh();
  expect(await controller.save(place, { notes: "Bring a hat" }, { form: true })).toBe(true);
  expect(repo.savePlace).toHaveBeenCalledWith(place, { notes: "Bring a hat" });
  expect(controller.getSnapshot().snapshot.places[0]?.data.notes).toBe("Bring a hat");
});
it("opens Places and surfaces a Type Index registration warning without failing", async () => {
  const repo = setup().repo;
  repo.initialize.mockResolvedValueOnce({ registrationWarning: "Not in your Type Index" });
  const warn = vi.fn();
  const controller = placesController(repo, false, vi.fn(), warn);
  await controller.open();
  expect(warn).toHaveBeenCalledWith("Not in your Type Index");
  expect(controller.getSnapshot()).toMatchObject({ status: "ready", error: null });
  repo.initialize.mockResolvedValueOnce({});
  warn.mockClear();
  await controller.open();
  expect(warn).not.toHaveBeenCalled();
});
it("shows edits immediately and persists against the confirmed version", async () => {
  const { controller, repo } = setup();
  await controller.open();
  const pending = deferred<typeof place>();
  repo.savePlace.mockReturnValueOnce(pending.promise);
  const saving = controller.save(place, { name: "My park" });
  expect(controller.getSnapshot().snapshot.places[0]?.data.name).toBe("My park");
  expect(controller.getSnapshot().saving).toBe(1);
  await controller.refresh();
  expect(repo.load).toHaveBeenCalledTimes(1);
  pending.resolve({ ...place, data: { ...place.data, name: "My park" }, etag: '"2"' });
  await saving;
  expect(controller.getSnapshot().saving).toBe(0);
  expect(controller.getSnapshot().snapshot.places[0]?.etag).toBe('"2"');
});
it("rolls back a failed edit while retaining a newer patch to another field", async () => {
  const { controller, repo, failed } = setup();
  await controller.open();
  const pending = deferred<typeof place>();
  repo.savePlace.mockReturnValueOnce(pending.promise);
  const first = controller.save(place, { name: "Failed name" });
  const second = controller.save(place, { notes: "Kept note" });
  pending.reject(new Error("Offline"));
  await Promise.all([first, second]);
  expect(failed).toHaveBeenCalledTimes(1);
  expect(controller.getSnapshot().snapshot.places[0]?.data).toMatchObject({
    name: "Park",
    notes: "Kept note",
  });
});
it("explains a privacy refusal and rolls back the edit", async () => {
  const { controller, repo, failed } = setup();
  await controller.open();
  repo.savePlace.mockRejectedValueOnce(new PlacesPrivacyError());
  await controller.save(place, { notes: "Private note" });
  expect(failed).toHaveBeenCalledWith(
    "Could not confirm owner-only access to this place. Check your storage permissions, then reload.",
  );
  expect(controller.getSnapshot().snapshot.places).toEqual([place]);
});
it("does not resurrect two failed edits or write no-ops", async () => {
  const { controller, repo } = setup();
  await controller.open();
  repo.savePlace.mockRejectedValue(new Error("Offline"));
  await Promise.all([
    controller.save(place, { name: "One" }),
    controller.save(place, { name: "Two" }),
  ]);
  expect(controller.getSnapshot().snapshot.places[0]?.data.name).toBe("Park");
  repo.savePlace.mockClear();
  await controller.save(place, { name: "Park" });
  expect(repo.savePlace).not.toHaveBeenCalled();
});
it("imports with progress and reconciles partial failures", async () => {
  const { controller, repo } = setup();
  await controller.open();
  await controller.importTimeline(sampleWeek());
  expect(repo.importTimeline).toHaveBeenLastCalledWith(
    sampleWeek(),
    expect.any(Function),
    expect.any(AbortSignal),
  );
  expect(controller.getSnapshot().import.stage).toBe("done");
  expect(repo.load).toHaveBeenCalledTimes(2);
  repo.importTimeline.mockRejectedValueOnce(new Error("Partial"));
  await expect(controller.importTimeline(sampleWeek())).rejects.toThrow("Partial");
  expect(controller.getSnapshot().saving).toBe(0);
  expect(repo.load).toHaveBeenCalledTimes(3);
});
it("drops late responses after disposal", async () => {
  const { controller, repo } = setup();
  const slow = deferred<PlacesSnapshot>();
  repo.load.mockReturnValue(slow.promise);
  const opening = controller.open();
  controller.dispose();
  slow.resolve(initial());
  await opening;
  expect(controller.getSnapshot().status).toBe("loading");
});
// A change that was still waiting when the person moved to another app used to be dropped, unseen.
it("finishes the changes that were waiting when Places closed, and takes no more", async () => {
  const { controller, repo, busy, failed } = setup();
  await controller.open();
  expect(busy).not.toHaveBeenCalled();
  const slow = deferred<typeof place>();
  repo.savePlace.mockReturnValueOnce(slow.promise);
  const changes = [
    controller.save(place, { name: "One" }),
    controller.save(place, { notes: "Two" }),
    controller.restore([deleted("Visit", visit("one").url)]),
  ];
  await Promise.resolve();
  controller.dispose();
  expect(busy.mock.calls).toEqual([[true]]);
  slow.resolve({ ...place, etag: '"2"', data: { ...place.data, name: "One" } });
  await Promise.all(changes);
  expect(repo.savePlace).toHaveBeenCalledTimes(2);
  // On the version that the first one left.
  expect(repo.savePlace).toHaveBeenLastCalledWith(expect.objectContaining({ etag: '"2"' }), {
    notes: "Two",
  });
  expect(repo.restore).toHaveBeenCalledOnce();
  expect(busy.mock.calls).toEqual([[true], [false]]);
  expect(await controller.save(place, { name: "Late" })).toBe(false);
  expect(await controller.addPlace(place.data)).toBeUndefined();
  expect(repo.savePlace).toHaveBeenCalledTimes(2);
  expect(repo.addPlace).not.toHaveBeenCalled();
  expect(busy).toHaveBeenCalledTimes(2);
  expect(failed).not.toHaveBeenCalled();
});
it("says when it is busy, also when a change fails or an import runs", async () => {
  const { controller, repo, busy } = setup();
  await controller.open();
  repo.savePlace.mockRejectedValueOnce(new Error("Offline"));
  await controller.save(place, { name: "One" });
  expect(busy.mock.calls).toEqual([[true], [false]]);
  repo.importTimeline.mockRejectedValueOnce(new Error("Offline"));
  await expect(controller.importTimeline(sampleWeek())).rejects.toThrow("Offline");
  expect(busy.mock.calls).toEqual([[true], [false], [true], [false]]);
});
it("ignores obsolete opening failures after a newer retry succeeds", async () => {
  const { controller, repo } = setup();
  const delayed = deferred<Record<string, never>>();
  repo.initialize.mockReturnValueOnce(delayed.promise);
  const obsolete = controller.open();
  await controller.open();
  delayed.reject(new Error("Old error"));
  await obsolete;
  expect(controller.getSnapshot().status).toBe("ready");
});
it("ignores obsolete refresh failures after a newer refresh succeeds", async () => {
  const { controller, repo } = setup();
  await controller.open();
  const delayed = deferred<PlacesSnapshot>();
  repo.load.mockReturnValueOnce(delayed.promise);
  const obsolete = controller.refresh();
  await controller.refresh();
  delayed.reject(new Error("Old error"));
  await obsolete;
  expect(controller.getSnapshot().status).toBe("ready");
});
it("handles a removed place without discarding unrelated confirmed places", async () => {
  const { controller, repo, failed } = setup();
  const second = { ...place, url: place.url + "2" };
  repo.load.mockResolvedValueOnce({ ...initial(), places: [place, second] });
  await controller.open();
  await controller.save(place, { name: "Updated" });
  expect(controller.getSnapshot().snapshot.places[1]).toEqual(second);
  await controller.save({ ...place, url: place.url + "missing" }, { name: "Missing" });
  expect(failed).toHaveBeenCalledTimes(1);
  expect(controller.getSnapshot().snapshot.places).toHaveLength(2);
});
it("suppresses late save errors after the selected account closes", async () => {
  const { controller, repo, failed } = setup();
  await controller.open();
  const delayed = deferred<typeof place>();
  repo.savePlace.mockReturnValueOnce(delayed.promise);
  const pending = controller.save(place, { name: "Pending" });
  await Promise.resolve();
  controller.dispose();
  delayed.reject(new Error("Late failure"));
  await pending;
  expect(failed).not.toHaveBeenCalled();
});
it("keeps account-owned imports and progress when subscribers leave and return", async () => {
  const { controller, repo } = setup();
  await controller.open();
  const done = deferred<void>();
  let active!: AbortSignal;
  vi.mocked(repo.importTimeline).mockImplementationOnce(async (_input, progress, signal) => {
    active = signal!;
    progress!(2, 26);
    await done.promise;
  });
  const unsubscribe = controller.subscribe(vi.fn());
  const importing = controller.importTimeline(sampleWeek());
  await Promise.resolve();
  unsubscribe();
  expect(active.aborted).toBe(false);
  expect(controller.getSnapshot().import).toMatchObject({
    stage: "saving",
    progress: { done: 2, total: 26 },
  });
  const changed = vi.fn();
  controller.subscribe(changed);
  done.resolve();
  await importing;
  expect(controller.getSnapshot().import.stage).toBe("done");
  expect(changed).toHaveBeenCalled();
});
it.each([
  "cancel",
  "dispose",
])("only explicit %s aborts an import, keeping partial records resumable", async (action) => {
  const { controller, repo } = setup();
  await controller.open();
  let active!: AbortSignal;
  const done = deferred<void>();
  vi.mocked(repo.importTimeline).mockImplementationOnce(async (_input, _progress, signal) => {
    active = signal!;
    await done.promise;
    active.throwIfAborted();
  });
  const importing = controller.importTimeline(sampleWeek());
  await Promise.resolve();
  if (action === "cancel") controller.cancelImport();
  else controller.dispose();
  expect(active.aborted).toBe(true);
  done.resolve();
  await expect(importing).rejects.toMatchObject({ name: "AbortError" });
  if (action === "cancel")
    expect(controller.getSnapshot().import.error).toContain("already saved are kept");
});
it("retains skipped-record counts from the repository", async () => {
  const { controller, repo } = setup();
  repo.load.mockResolvedValueOnce({ ...initial(), skipped: 3 });
  await controller.open();
  expect(controller.getSnapshot().snapshot.skipped).toBe(3);
});
// AUTHORED-BY Claude Opus 5.5
it("keeps the newer preview when a superseded read resolves late", async () => {
  const { controller } = setup();
  const first = deferred<ReturnType<typeof sampleWeek>>();
  const newer = { ...sampleWeek(), skipped: 1 };
  read.mockReturnValueOnce(first.promise).mockResolvedValueOnce(newer);
  const stale = controller.readFile(new File(["{}"], "old.json"));
  await controller.readFile(new File(["{}"], "new.json"));
  first.resolve(sampleWeek());
  await stale;
  expect(controller.getSnapshot().import).toMatchObject({
    preview: newer,
    filename: "new.json",
    stage: "idle",
  });
});
it("falls back to a generic message when reading rejects with a non-Error", async () => {
  const { controller } = setup();
  read.mockRejectedValueOnce("worker crashed");
  await controller.readFile(new File(["{}"], "Timeline.json"));
  expect(controller.getSnapshot().import).toMatchObject({
    stage: "idle",
    error: "Could not read this file.",
  });
});
it("refuses to start an import while a file is being read, another import saves, or after disposal", async () => {
  const { controller, repo } = setup();
  await controller.open();
  const reading = deferred<ReturnType<typeof sampleWeek>>();
  read.mockReturnValueOnce(reading.promise);
  const pendingRead = controller.readFile(new File(["{}"], "Timeline.json"));
  await expect(controller.importTimeline(sampleWeek())).resolves.toBeUndefined();
  expect(repo.importTimeline).not.toHaveBeenCalled();
  expect(controller.getSnapshot().import.stage).toBe("reading");
  reading.resolve(sampleWeek());
  await pendingRead;
  const done = deferred<void>();
  repo.importTimeline.mockReturnValueOnce(done.promise);
  const first = controller.importTimeline(sampleWeek());
  await controller.importTimeline(sampleWeek());
  await Promise.resolve();
  expect(repo.importTimeline).toHaveBeenCalledTimes(1);
  done.resolve();
  await first;
  controller.dispose();
  await controller.importTimeline(sampleWeek());
  expect(repo.importTimeline).toHaveBeenCalledTimes(1);
});
it("stops publishing progress once an import is cancelled", async () => {
  const { controller, repo } = setup();
  await controller.open();
  const resume = deferred<void>();
  repo.importTimeline.mockImplementationOnce(async (_input, progress, signal) => {
    progress?.(3, 26);
    await resume.promise;
    progress?.(20, 26);
    signal?.throwIfAborted();
  });
  const importing = controller.importTimeline(sampleWeek());
  await vi.waitFor(() => expect(controller.getSnapshot().import.progress.done).toBe(3));
  controller.cancelImport();
  resume.resolve();
  await expect(importing).rejects.toMatchObject({ name: "AbortError" });
  expect(controller.getSnapshot().import.progress).toEqual({ done: 3, total: 26 });
});
it("opens Places when a registration warning has no listener", async () => {
  const repo = setup().repo;
  repo.initialize.mockResolvedValueOnce({ registrationWarning: "Not in your Type Index" });
  const controller = placesController(repo, false, vi.fn());
  await controller.open();
  expect(controller.getSnapshot()).toMatchObject({ status: "ready", error: null });
});
it("opens on first use although every write it makes is announced back as a change", async () => {
  // The demo pod and a notifying server both do this. A reload started before the folders were
  // ready failed and replaced the opened places with "Can't reach your storage".
  const { controller, repo } = setup(true);
  let ready = false;
  const announce = () => void controller.refresh();
  repo.initialize.mockImplementation(async () => {
    announce();
    await Promise.resolve();
    announce();
    ready = true;
    return {};
  });
  repo.importTimeline.mockImplementation(async () => announce());
  repo.load.mockImplementation(async () => {
    if (!ready) throw new Error("Open private Places storage first");
    return initial();
  });
  await controller.open();
  expect(controller.getSnapshot()).toMatchObject({ status: "ready", error: null });
  expect(repo.load).toHaveBeenCalledTimes(1);
});
it("reloads once after opening when something changed during its own read", async () => {
  const { controller, repo } = setup();
  repo.load.mockImplementationOnce(async () => {
    void controller.refresh();
    void controller.refresh();
    return { ...initial(), places: [] };
  });
  await controller.open();
  await vi.waitFor(() => expect(controller.getSnapshot().snapshot.places).toHaveLength(1));
  expect(repo.load).toHaveBeenCalledTimes(2);
});

it("shows the places when a save overtakes the opening", async () => {
  const { controller, repo } = setup();
  await controller.open();
  const slow = deferred<PlacesSnapshot>();
  repo.load.mockReturnValueOnce(slow.promise);
  const opening = controller.open();
  await vi.waitFor(() => expect(repo.load).toHaveBeenCalledTimes(2));
  await controller.save(place, { notes: "Bring a hat" });
  slow.resolve(initial());
  await opening;
  await vi.waitFor(() => expect(controller.getSnapshot().status).toBe("ready"));
});

it("shows the places when a save is still going after the opening it overtook", async () => {
  const { controller, repo } = setup();
  await controller.open();
  const [slowLoad, slowSave] = [deferred<PlacesSnapshot>(), deferred<void>()];
  repo.load.mockReturnValueOnce(slowLoad.promise);
  repo.savePlace.mockImplementationOnce(async (before, patch) => {
    await slowSave.promise;
    return { ...before, data: { ...before.data, ...patch }, etag: '"2"' };
  });
  const opening = controller.open();
  await vi.waitFor(() => expect(repo.load).toHaveBeenCalledTimes(2));
  const saving = controller.save(place, { notes: "Bring a hat" });
  slowLoad.resolve(initial());
  await opening;
  expect(controller.getSnapshot().status).toBe("loading");
  slowSave.resolve();
  await saving;
  await vi.waitFor(() => expect(controller.getSnapshot().status).toBe("ready"));
});

it("ends every sample visit before now, wherever the demo is opened", () => {
  const zone = process.env.TZ;
  try {
    for (const name of ["Pacific/Auckland", "Pacific/Honolulu", "Europe/London"]) {
      process.env.TZ = name;
      for (let hour = 0; hour < 24 * 8; hour += 5) {
        const now = Date.UTC(2026, 11, 20, hour);
        for (const { data } of sampleWeek(now).visits)
          expect(data.endTime.getTime(), name).toBeLessThanOrEqual(now);
      }
    }
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

it("adds a place and its visit, corrects the visit, and shows each at once", async () => {
  const { controller, repo } = setup();
  await controller.open();
  const added = await controller.addPlace({ ...place.data, name: "Café" });
  expect(controller.getSnapshot().snapshot.places.map(({ data }) => data.name)).toEqual([
    "Park",
    "Café",
  ]);
  const { startTime, endTime, source } = visit("x").data;
  const logged = await controller.addVisit(added!.url, { startTime, endTime, source });
  expect(controller.getSnapshot().snapshot.visits).toEqual([logged]);
  await controller.saveVisit(logged!, { notes: "Lunch" });
  expect(controller.getSnapshot().snapshot.visits[0]).toMatchObject({
    etag: '"2"',
    data: { notes: "Lunch" },
  });
  // Another visit is left as it was.
  await controller.addVisit(added!.url, { startTime, endTime, source });
  await controller.saveVisit({ ...logged!, url: "elsewhere" }, { notes: "Other" });
  expect(controller.getSnapshot().snapshot.visits[0]?.data.notes).toBe("Lunch");
  expect(controller.getSnapshot().saving).toBe(0);
  expect(repo.load).toHaveBeenCalledTimes(1);
});
it("deletes a visit, a journey, and a place with exactly its own visits", async () => {
  const { controller, repo } = setup();
  const other = { ...visit("other"), data: { ...visit("other").data, place: "https://else/#it" } };
  const journey = {
    url: "https://pod.example/places/journeys/1.ttl",
    etag: '"1"',
    data: {} as JourneyData,
  };
  repo.load.mockResolvedValueOnce({
    ...initial(),
    visits: [visit("one"), visit("two"), other],
    journeys: [journey],
  });
  await controller.open();
  expect(await controller.removeVisit(visit("one"))).toEqual([deleted("Visit", visit("one").url)]);
  expect(await controller.removeJourney(journey)).toEqual([deleted("Journey", journey.url)]);
  expect(controller.getSnapshot().snapshot.journeys).toEqual([]);
  expect(await controller.removePlace(place)).toEqual([
    deleted("Visit", visit("two").url),
    deleted("Place", place.url),
  ]);
  expect(repo.removePlace).toHaveBeenCalledWith(place, [visit("two")], expect.any(Function));
  expect(controller.getSnapshot().snapshot).toMatchObject({ places: [], visits: [other] });
  // Already gone: nothing to do.
  expect(await controller.removePlace(place)).toEqual([]);
  expect(repo.removePlace).toHaveBeenCalledTimes(1);
});
// A deletion could not be undone, and was asked about each time instead.
it("puts back what was deleted, and can be asked again after a failure", async () => {
  const { controller, repo, failed } = setup();
  const journey = {
    url: "https://pod.example/places/journeys/1.ttl",
    etag: '"1"',
    data: {} as JourneyData,
  };
  repo.load.mockResolvedValueOnce({ ...initial(), visits: [visit("one")], journeys: [journey] });
  await controller.open();
  const records = [
    ...((await controller.removePlace(place)) ?? []),
    ...((await controller.removeJourney(journey)) ?? []),
  ];
  repo.restore.mockImplementationOnce(async (_records, restored) => {
    restored?.({ kind: "Place", record: place });
    throw new Error("Offline");
  });
  expect(await controller.restore(records)).toBeUndefined();
  expect(failed).toHaveBeenLastCalledWith(expect.stringContaining("Could not put everything back"));
  expect(controller.getSnapshot().snapshot).toMatchObject({ places: [place], visits: [] });
  repo.restore.mockImplementationOnce(async (_records, restored) => {
    restored?.({ kind: "Place", record: place });
    restored?.({ kind: "Visit", record: visit("one") });
    restored?.({ kind: "Journey", record: journey });
  });
  expect(await controller.restore(records)).toBe(true);
  expect(repo.restore).toHaveBeenLastCalledWith(records, expect.any(Function));
  expect(controller.getSnapshot().snapshot).toMatchObject({
    places: [place],
    visits: [visit("one")],
    journeys: [journey],
  });
});
it("explains a failed change, keeps what was not deleted, and stays quiet once closed", async () => {
  const { controller, repo, failed } = setup();
  repo.load.mockResolvedValueOnce({ ...initial(), visits: [visit("one"), visit("two")] });
  await controller.open();
  repo.removePlace.mockImplementationOnce(async (_place, [first], removed) => {
    removed?.(deleted("Visit", first!.url));
    throw new Error("Offline");
  });
  // The visits that did go can be put back; there used to be no way to.
  expect(await controller.removePlace(place)).toEqual([deleted("Visit", visit("one").url)]);
  expect(failed).toHaveBeenLastCalledWith(expect.stringContaining("Could not delete all"));
  expect(controller.getSnapshot().snapshot).toMatchObject({
    places: [place],
    visits: [visit("two")],
  });
  repo.removePlace.mockRejectedValueOnce(new Error("Offline"));
  expect(await controller.removePlace(place)).toBeUndefined();
  repo.addPlace.mockRejectedValueOnce(new PlacesPrivacyError());
  expect(await controller.addPlace(place.data)).toBeUndefined();
  expect(failed).toHaveBeenLastCalledWith(expect.stringContaining("only you can see"));
  expect(await controller.save(place, { name: "" })).toBe(true);
  failed.mockClear();
  repo.removeVisit.mockImplementationOnce(async () => {
    controller.dispose();
    throw new Error("Late");
  });
  expect(await controller.removeVisit(visit("two"))).toBeUndefined();
  expect(await controller.removeVisit(visit("two"))).toBeUndefined();
  expect(repo.removeVisit).toHaveBeenCalledTimes(1);
  expect(failed).not.toHaveBeenCalled();
});
it("shows the places when another change overtakes the opening", async () => {
  const { controller, repo } = setup();
  await controller.open();
  const slow = deferred<PlacesSnapshot>();
  const added = deferred<DeletedRecord>();
  repo.load.mockReturnValueOnce(slow.promise);
  const opening = controller.open();
  await vi.waitFor(() => expect(repo.load).toHaveBeenCalledTimes(2));
  repo.removeVisit.mockReturnValueOnce(added.promise);
  const removing = controller.removeVisit(visit("one"));
  slow.resolve(initial());
  await opening;
  added.resolve(deleted("Visit", visit("one").url));
  await removing;
  await vi.waitFor(() => expect(controller.getSnapshot().status).toBe("ready"));
});

const placeIn = (name: string, ...lists: string[]) => ({
  ...structuredClone(place),
  url: `https://pod.example/places/places/${name}.ttl`,
  data: { ...place.data, name, ...(lists.length ? { lists } : {}) } as PlaceData,
});
const listsOf = (controller: ReturnType<typeof setup>["controller"]) =>
  controller.getSnapshot().snapshot.places.map(({ data }) => data.lists ?? []);
async function withLists() {
  const all = setup();
  const places = [placeIn("a", "Ghent"), placeIn("b", "ghent", "Food"), placeIn("c")];
  all.repo.load.mockImplementation(async () => ({ places, visits: [], journeys: [] }));
  await all.controller.open();
  return { ...all, urls: places.map(({ url }) => url) };
}
it("renames and deletes a list on every place at once, and can put it back", async () => {
  const { controller, repo, urls, failed } = await withLists();
  const renaming = controller.relist(urls, { remove: "Ghent", add: "Belgium" });
  // Shown before the storage has answered. The place outside the list isn't touched.
  expect(listsOf(controller)).toEqual([["Belgium"], ["Food", "Belgium"], ["Belgium"]]);
  expect(await renaming).toEqual(urls);
  const inIt = urls.slice(0, 2);
  expect(await controller.relist(inIt, { remove: "Belgium" })).toEqual(inIt);
  expect(listsOf(controller)).toEqual([[], ["Food"], ["Belgium"]]);
  // An empty set is no set at all, so that nothing is left in the file.
  expect(repo.savePlace).toHaveBeenLastCalledWith(expect.anything(), { lists: ["Food"] });
  expect(repo.savePlace).toHaveBeenCalledWith(expect.anything(), { lists: undefined });
  expect(await controller.relist(inIt, { add: "Belgium" })).toEqual(inIt);
  expect(listsOf(controller)).toEqual([["Belgium"], ["Food", "Belgium"], ["Belgium"]]);
  repo.savePlace.mockClear();
  expect(await controller.relist(urls, { add: "belgium" })).toEqual([]);
  expect(repo.savePlace).not.toHaveBeenCalled();
  expect(failed).not.toHaveBeenCalled();
});
it("keeps two quick changes to the lists of one place", async () => {
  const { controller, urls } = await withLists();
  const [url] = urls as [string];
  const both = [
    controller.relist([url], { add: "Want to go" }),
    controller.relist([url], { remove: "Ghent" }),
  ];
  expect(listsOf(controller)[0]).toEqual(["Want to go"]);
  await Promise.all(both);
  expect(listsOf(controller)[0]).toEqual(["Want to go"]);
});
it("says once that a list could not be changed, and shows what the storage holds", async () => {
  const { controller, repo, urls, failed } = await withLists();
  repo.savePlace.mockRejectedValueOnce(new Error("Offline"));
  repo.load.mockClear();
  expect(await controller.relist(urls, { add: "Belgium" })).toBeUndefined();
  expect(failed).toHaveBeenCalledOnce();
  expect(failed.mock.calls[0]![0]).toContain("Could not change this list for every place");
  expect(listsOf(controller)).toEqual([["Ghent"], ["ghent", "Food"], []]);
  expect(repo.load).toHaveBeenCalledOnce();
  controller.dispose();
  expect(await controller.relist(urls, { add: "Belgium" })).toBeUndefined();
  expect(repo.load).toHaveBeenCalledOnce();
});
