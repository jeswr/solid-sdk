// AUTHORED-BY Claude Opus 5.6
// Changes to places that fail once the person has left Places.
import {
  type DeletedRecord,
  entities,
  type JourneyData,
  type PlaceData,
  type PlacePatch,
  PlacesChangedError,
  PlacesPrivacyError,
  type PlacesRepository,
  type RecordValue,
  type VisitData,
  type VisitPatch,
} from "@jeswr/solid-places";
import { StorageError } from "@jeswr/storage-client";
import { expect, it, vi } from "vitest";
import { placesController } from "../src/apps/places/state/controller";
import type { Unsaved } from "../src/shell/lib/unsaved";

const base = "https://pod.example/places/";
const park: RecordValue<PlaceData> = {
  url: `${base}places/1.ttl`,
  etag: '"p1"',
  data: { name: "Park", category: "outdoors", saved: false, latitude: 50, longitude: -1 },
};
const subject = entities.Place.subject(park.url);
const time = {
  startTime: new Date("2026-12-01T10:00:00Z"),
  endTime: new Date("2026-12-01T11:00:00Z"),
};
const walk: RecordValue<VisitData> = {
  url: `${base}visits/1.ttl`,
  etag: '"v1"',
  data: { place: subject, source: "manual", ...time },
};
const trip = { url: `${base}journeys/1.ttl`, etag: '"j1"', data: { ...time } };
const journey = trip as unknown as RecordValue<JourneyData>;
type Any = RecordValue<PlaceData | VisitData | JourneyData>;

/** A pod whose connection can fail before or after a write lands. */
async function setup() {
  const records = new Map<string, Any>([park, walk, journey].map((item) => [item.url, item]));
  const at = { mode: "online" as "online" | "offline" | "answer lost" | "private?" };
  let version = 1;
  const send = async <T>(write: () => T) => {
    await Promise.resolve();
    if (at.mode === "offline") throw new Error("offline");
    if (at.mode === "private?") throw new PlacesPrivacyError();
    const result = write();
    if (at.mode === "answer lost") throw new Error("lost");
    return result;
  };
  const current = (record: Any) => {
    if (records.get(record.url)?.etag !== record.etag) throw new PlacesChangedError("Place");
  };
  const put = (url: string, data: Any["data"]) => {
    const record = { url, etag: `"${++version}"`, data };
    records.set(url, record);
    return record;
  };
  const save = (record: Any, patch: object) =>
    send(() => {
      current(record);
      return put(record.url, { ...record.data, ...patch } as Any["data"]);
    });
  const remove = (record: Any) => {
    current(record);
    records.delete(record.url);
    const kind = record.url.includes("/places/1") ? "Place" : "Visit";
    return { kind, url: record.url, data: record.data, body: "" } as DeletedRecord;
  };
  const within = <T>(folder: string) =>
    [...records.values()].filter(({ url }) => url.startsWith(base + folder)) as RecordValue<T>[];
  const repo = {
    initialize: async () => ({}),
    load: vi.fn(async () => {
      if (at.mode === "offline") throw new Error("offline");
      return {
        places: within<PlaceData>("places/"),
        visits: within<VisitData>("visits/"),
        journeys: within<JourneyData>("journeys/"),
      };
    }),
    savePlace: vi.fn((record: Any, patch: PlacePatch) => save(record, patch)),
    saveVisit: vi.fn((record: Any, patch: VisitPatch) => save(record, patch)),
    addPlace: vi.fn((data: PlaceData) => send(() => put(`${base}places/n${++version}.ttl`, data))),
    addVisit: vi.fn((url: string, data: VisitData) =>
      send(() =>
        put(`${base}visits/n${++version}.ttl`, { ...data, place: entities.Place.subject(url) }),
      ),
    ),
    removeVisit: vi.fn((record: Any) => send(() => remove(record))),
    removeJourney: vi.fn((record: Any) => send(() => remove(record))),
    removePlace: vi.fn(
      async (place: Any, visits: Any[], removed: (record: DeletedRecord) => void) => {
        for (const visit of visits) removed(await send(() => remove(visit)));
        removed(await send(() => remove(place)));
      },
    ),
    restore: vi.fn((deleted: DeletedRecord[]) =>
      send(() => {
        for (const { url, data } of deleted) put(url, data);
      }),
    ),
    importTimeline: vi.fn<PlacesRepository["importTimeline"]>(async () => {}),
  };
  const failed = vi.fn();
  const busy = vi.fn();
  const lost: Unsaved[] = [];
  const controller = placesController(
    repo as unknown as PlacesRepository,
    false,
    failed,
    undefined,
    busy,
    (unsaved) => lost.push(unsaved),
  );
  await controller.open();
  const leave = async (count = 1) => {
    controller.dispose();
    await vi.waitFor(() => expect(lost).toHaveLength(count));
  };
  const elsewhere = (record: Any, change: object) =>
    put(record.url, { ...(records.get(record.url) ?? record).data, ...change } as Any["data"]);
  return { repo, records, at, failed, busy, lost, controller, leave, elsewhere, within };
}
const latest = (controller: Awaited<ReturnType<typeof setup>>["controller"]) =>
  controller.getSnapshot().snapshot?.visits[0] ?? walk;
const again = (unsaved: Unsaved | undefined) => {
  if (!unsaved?.retry) throw new Error("There is no way to try again");
  return unsaved.retry();
};

it("tells of a change that failed after leaving, and saves it on another try", async () => {
  const { controller, at, failed, busy, leave, lost, records } = await setup();
  at.mode = "offline";
  void controller.save(park, { name: "Old park", notes: "Shade" });
  void controller.save(park, { name: "New park" });
  await leave(2);
  expect(lost[0]).toEqual({
    app: "Places",
    what: "place Park",
    act: undefined,
    detail: undefined,
    retry: expect.any(Function),
  });
  expect(failed).not.toHaveBeenCalled();
  expect(await again(lost[0])).toMatchObject({ what: "place Park", retry: expect.any(Function) });
  at.mode = "online";
  busy.mockClear();
  // Two at once wait for each other, like any two changes.
  expect(await Promise.all([again(lost[1]), again(lost[0])])).toEqual([undefined, undefined]);
  expect(busy.mock.calls).toEqual([[true], [false]]);
  // The older name does not replace the newer.
  expect(records.get(park.url)?.data).toMatchObject({ name: "New park", notes: "Shade" });
  expect(await again(lost[1])).toBeUndefined();
});

it("tells the person in Places only while it is open", async () => {
  const { controller, at, failed, lost } = await setup();
  at.mode = "offline";
  await controller.save(park, { name: "New park" });
  await controller.removeVisit(walk);
  expect(failed).toHaveBeenCalledTimes(2);
  expect(lost).toEqual([]);
});

it("never replaces what was changed somewhere else, at first or on another try", async () => {
  const first = await setup();
  first.elsewhere(park, { name: "Their park" });
  void first.controller.save(park, { name: "New park" });
  await first.leave();
  expect(first.lost).toEqual([
    { app: "Places", what: "place Park", act: undefined, changed: true },
  ]);
  const { controller, at, leave, lost, elsewhere, records } = await setup();
  at.mode = "offline";
  void controller.save(park, { name: "New park" });
  void controller.saveVisit(walk, { notes: "Mine" });
  void controller.removeVisit(walk);
  void controller.removeJourney(journey);
  void controller.removePlace(park);
  await leave(5);
  at.mode = "online";
  elsewhere(park, { name: "Their park" });
  elsewhere(walk, { notes: "Theirs" });
  elsewhere(journey, { mode: "walking" });
  for (const unsaved of lost) expect(await again(unsaved)).toMatchObject({ changed: true });
  expect(records.get(park.url)?.data).toMatchObject({ name: "Their park" });
  expect(records.get(walk.url)?.data).toMatchObject({ notes: "Theirs" });
  records.clear();
  expect(await again(lost[0])).toMatchObject({ changed: true });
  expect(await again(lost[1])).toMatchObject({ changed: true });
  // What was to be deleted has gone.
  for (const unsaved of lost.slice(2)) expect(await again(unsaved)).toBeUndefined();
});

it("counts a refused write as changed elsewhere, and says when sharing stopped it", async () => {
  const { controller, repo, at, leave, lost } = await setup();
  repo.savePlace.mockRejectedValueOnce(
    new StorageError("precondition-failed", { method: "PUT", url: park.url }),
  );
  void controller.save(park, { name: "New park" });
  void controller.addPlace({ ...park.data, name: "Café" });
  at.mode = "private?";
  await leave(2);
  expect(lost[0]).toMatchObject({ changed: true });
  expect(lost[1]).toMatchObject({
    what: "place Café",
    detail: expect.stringContaining("only you can see it"),
    retry: expect.any(Function),
  });
});

it("adds a place and a visit once, also when only the answer was lost", async () => {
  for (const mode of ["offline", "answer lost"] as const) {
    const { controller, at, leave, lost, within, repo } = await setup();
    at.mode = mode;
    void controller.addPlace({ ...park.data });
    void controller.addVisit(park.url, { source: "manual", ...time });
    void controller.addVisit(`${base}places/gone.ttl`, { source: "manual", ...time });
    void controller.saveVisit(walk, { notes: "Mine" });
    await leave(4);
    expect(lost.map(({ what }) => what)).toEqual([
      "place Park",
      "visit to Park",
      "visit",
      "visit to Park",
    ]);
    at.mode = "online";
    for (const unsaved of lost) expect(await again(unsaved)).toBeUndefined();
    // The first park and visit look the same, and were there before.
    expect(within("places/")).toHaveLength(2);
    expect(within("visits/")).toHaveLength(3);
    expect(repo.addPlace).toHaveBeenCalledTimes(mode === "offline" ? 2 : 1);
    expect(repo.addVisit).toHaveBeenCalledTimes(mode === "offline" ? 4 : 2);
    expect(within<VisitData>("visits/")[0]?.data.notes).toBe("Mine");
    expect(repo.saveVisit).toHaveBeenCalledTimes(mode === "offline" ? 2 : 1);
  }
});

it("deletes on another try, but no visit that the person hasn't seen", async () => {
  const { controller, at, leave, lost, records, elsewhere } = await setup();
  at.mode = "offline";
  void controller.removePlace(park);
  void controller.removeVisit(walk);
  void controller.removeJourney(journey);
  await leave(3);
  expect(lost.map(({ act, what }) => `${act} ${what}`)).toEqual([
    "delete place Park",
    "delete visit to Park",
    "delete journey",
  ]);
  at.mode = "online";
  const later = elsewhere({ ...walk, url: `${base}visits/later.ttl` }, {});
  expect(await again(lost[0])).toMatchObject({ changed: true });
  expect(records.size).toBe(4);
  records.delete(later.url);
  expect(await again(lost[1])).toBeUndefined();
  expect(await again(lost[2])).toBeUndefined();
  expect(await again(lost[0])).toBeUndefined();
  expect(records.size).toBe(0);
});

it("puts back what an undo couldn't", async () => {
  const { controller, at, leave, lost, records } = await setup();
  const place = await controller.removePlace(park);
  at.mode = "offline";
  void controller.restore(place as DeletedRecord[]);
  void controller.restore([(place as DeletedRecord[])[0] as DeletedRecord]);
  await leave(2);
  expect(lost.map(({ act, what }) => `${act} ${what}`)).toEqual([
    "put back place Park",
    "put back deleted history",
  ]);
  at.mode = "online";
  expect(await again(lost[0])).toBeUndefined();
  expect(records.has(park.url)).toBe(true);
});

it("says that leaving stopped an import, but not one that the person had cancelled", async () => {
  const input = { places: [], visits: [], journeys: [], warnings: [] } as never;
  for (const cancelled of [false, true]) {
    const { controller, repo, lost, failed } = await setup();
    const held = Promise.withResolvers<void>();
    repo.importTimeline.mockReturnValueOnce(held.promise);
    const importing = controller.importTimeline(input).catch(() => {});
    if (cancelled) controller.cancelImport();
    controller.dispose();
    held.resolve();
    await importing;
    expect(failed).not.toHaveBeenCalled();
    expect(lost).toEqual(
      cancelled
        ? []
        : [
            {
              app: "Places",
              what: "location history",
              detail: "What was saved already is kept. Open Places and import the same file again.",
            },
          ],
    );
  }
});

it("never deletes a visit that has changed since its place was deleted", async () => {
  const { controller, at, leave, lost, elsewhere, records } = await setup();
  at.mode = "offline";
  void controller.removePlace(park);
  await leave();
  at.mode = "online";
  elsewhere(walk, { notes: "Theirs" });
  expect(await again(lost[0])).toMatchObject({ act: "delete", changed: true });
  expect(records.has(park.url)).toBe(true);
  expect(records.get(walk.url)?.data).toMatchObject({ notes: "Theirs" });
});

it("deletes what the person changed just before, once both are tried again", async () => {
  for (const remove of ["removeVisit", "removePlace"] as const) {
    const { controller, at, leave, lost, records } = await setup();
    at.mode = "offline";
    void controller.saveVisit(walk, { notes: "Mine" });
    void controller.save(park, { name: "My park" });
    if (remove === "removeVisit") void controller.removeVisit(walk);
    else void controller.removePlace(park);
    await leave(3);
    at.mode = "online";
    for (const unsaved of lost) expect(await again(unsaved)).toBeUndefined();
    expect(records.has(walk.url)).toBe(false);
    expect(records.has(park.url)).toBe(remove === "removeVisit");
  }
});

// Some servers name a version by its content. Following such versions once never ended.
it("deletes on another try after a change that was changed back", async () => {
  for (const words of [
    ["A", "B", "A"],
    ["A", "A"],
  ]) {
    const { controller, repo, at, leave, lost, records } = await setup();
    repo.saveVisit.mockImplementation(async (record: Any, patch: VisitPatch) => {
      const saved = {
        ...record,
        etag: `"${patch.notes}"`,
        data: { ...record.data, ...patch } as Any["data"],
      };
      records.set(record.url, saved);
      return saved;
    });
    for (const notes of words) await controller.saveVisit(latest(controller), { notes });
    at.mode = "offline";
    void controller.removeVisit(latest(controller));
    void controller.removePlace(park);
    await leave(2);
    at.mode = "online";
    expect(await again(lost[0])).toBeUndefined();
    expect(records.has(walk.url)).toBe(false);
    expect(await again(lost[1])).toBeUndefined();
    expect(records.has(park.url)).toBe(false);
  }
});
