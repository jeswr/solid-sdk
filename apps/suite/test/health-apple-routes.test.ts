// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { DataFactory } from "n3";
import { describe, expect, it, vi } from "vitest";
import type { AppleRoutes } from "../src/apps/health/lib/browser/apple-export";
import { fingerprint } from "../src/apps/health/lib/browser/chunks";
import { saveAppleWorkouts, undoAppleWorkouts } from "../src/apps/health/lib/data/apple-workouts";
import { importHealth, PartialImportError } from "../src/apps/health/lib/data/import";
import { kindOf, labelImportedWorkout } from "../src/apps/health/lib/data/own-workouts";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { UnansweredDeleteError } from "../src/apps/health/lib/data/unanswered-delete";
import { countedWorkouts, twins } from "../src/apps/health/lib/data/workout-stats";
import {
  deleteWorkout,
  importGpx,
  loadWorkout,
  RouteRemovedError,
  restoreWorkout,
} from "../src/apps/health/lib/data/workouts";
import {
  type AppleWorkout,
  HealthIoError,
  WorkoutEnergy,
  WorkoutFile,
  type WorkoutSummary,
} from "../src/apps/health/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const root = "https://apple-routes.test/";
const owner = `${root}profile#me`;
const year = `${root}health/workouts/apple-2026.ttl`;
const routePath = "/workout-routes/morning.gpx";
const xml =
  '<gpx><trk><trkseg><trkpt lat="48.5" lon="1"><ele>25</ele><time>2026-04-09T07:00:00Z</time></trkpt><trkpt lat="48.51" lon="1.01"><ele>28</ele><time>2026-04-09T07:34:00Z</time></trkpt></trkseg></trk></gpx>';
const hike = (n = 0): AppleWorkout => ({
  identity: `apple-run-${n}`,
  activity: "Run",
  name: undefined,
  start: new Date(Date.parse("2026-04-09T07:00:00Z") + n * 3_600_000),
  end: new Date(Date.parse("2026-04-09T07:30:00Z") + n * 3_600_000),
  calories: 234.5,
  distance: 4500,
  source: "Watch",
  routes: [routePath],
});
const files = (read: () => Promise<string> = async () => xml): AppleRoutes =>
  new Map([[routePath, { size: xml.length, read }]]);
const expected = async (n = 0) =>
  `${root}health/workouts/apple-${await fingerprint(hike(n).identity)}/route.gpx`;
type Fetch = typeof globalThis.fetch;
function setup(intercept: (inner: Fetch) => Fetch = (inner) => inner) {
  const pod = createDemoPod({ root });
  const calls: { url: string; method: string; headers: Headers }[] = [];
  const serve = intercept(pod.fetch);
  const fetch: Fetch = async (input, init) => {
    calls.push({
      url: String(input),
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
    });
    return serve(input, init);
  };
  const store = createHealthDataStore(fetch, root, owner);
  const run = (
    routes?: AppleRoutes,
    found: AppleWorkout[] = [hike()],
    signal?: AbortSignal,
    onRoutes?: (done: number) => void,
  ) =>
    importHealth(
      store,
      owner,
      (async function* () {
        yield "<HealthData/>";
      })(),
      {
        preview: false,
        fingerprint,
        measurements: false,
        found,
        ...(routes ? { routes } : {}),
        ...(signal ? { signal } : {}),
        ...(onRoutes ? { onRoutes } : {}),
      },
    );
  const all = () => store.loadWorkouts();
  const first = async () => (await all())[0] as WorkoutSummary;
  const putFiles = () =>
    calls.filter(({ method, url }) => method === "PUT" && url.endsWith(".gpx"));
  return { store, pod, calls, fetch, run, all, first, putFiles };
}
function interrupted(value: unknown) {
  if (!(value instanceof PartialImportError)) throw new Error("Expected an interrupted import");
  return value.progress.workouts;
}

describe("linking Apple routes to their original workouts", () => {
  it("leaves a pre-existing GPX untouched if its create conflict reply is lost", async () => {
    const url = await expected();
    let dropped = false;
    const { store, run, pod, calls } = setup((inner) => async (input, init) => {
      const response = await inner(input, init);
      if (String(input) === url && init?.method === "PUT" && response.status === 412) {
        dropped = true;
        throw new TypeError("Connection lost before receiving the conflict");
      }
      return response;
    });
    await store.initialize();
    await store.saveRoute(`apple-${await fingerprint(hike().identity)}`, xml);
    const failed = interrupted(await run(files()).catch((error) => error));
    expect(dropped).toBe(true);
    await undoAppleWorkouts(store, failed.saved, failed.filled);
    expect(pod.has(url)).toBe(true);
    expect(await (await pod.fetch(url)).text()).toBe(xml);
    expect(calls.filter((call) => call.url === url && call.method === "DELETE")).toEqual([]);
    expect(failed.saved).toEqual([]);
    expect(failed.filled).toEqual([]);
  });

  it.each([
    503,
    202,
    "lost",
  ] as const)("does not let an uncertain year update undo a later import of the same calories (%s)", async (reply) => {
    let fail = false;
    const { run, store, first } = setup((inner) => async (input, init) => {
      if (fail && String(input) === year && init?.method === "PUT") {
        if (reply === "lost") {
          await inner(input, init);
          throw new TypeError("Lost reply");
        }
        return new Response(null, { status: reply });
      }
      return inner(input, init);
    });
    await run(undefined, [{ ...hike(), calories: undefined }]);
    fail = true;
    const failed = interrupted(await run().catch((error) => error));
    fail = false;
    const retry = await run();
    expect(retry.workouts.updated).toBe(reply === "lost" ? 0 : 1);
    await undoAppleWorkouts(store, failed.saved, failed.filled);
    expect((await first()).calories).toBe(hike().calories);
    expect(failed.updated).toBe(0);
    expect(failed.saved).toEqual([]);
    expect(failed.filled).toEqual([]);
  });

  it("leaves an upload in place even when another tab links it after Undo reads the year", async () => {
    const { run, store, first, pod, calls } = setup();
    await run();
    vi.spyOn(store, "write").mockRejectedValueOnce(new HealthIoError(403, "write"));
    const failed = interrupted(await run(files()).catch((error) => error));
    const url = await expected();
    expect(pod.has(url)).toBe(true);
    const read = store.read;
    const link = async () => expect((await run(files())).workouts.routes.linked).toBe(1);
    const reads = vi.spyOn(store, "read").mockImplementationOnce(async (...args) => {
      const before = await read(...args);
      await link();
      return before;
    });
    await undoAppleWorkouts(store, failed.saved, failed.filled);
    const checked = reads.mock.calls.length;
    reads.mockRestore();
    if (!checked) await link();
    expect((await first()).gpx).toBe(url);
    expect(pod.has(url)).toBe(true);
    expect(calls.filter((call) => call.url === url && call.method === "DELETE")).toEqual([]);
  });

  it("keeps a confirmed route file when undoing the new workout and its link", async () => {
    const { run, store, all, pod, calls } = setup();
    const { workouts } = await run(files());
    const url = await expected();
    expect(workouts.routes.linked).toBe(1);
    expect(await undoAppleWorkouts(store, workouts.saved)).toBe(0);
    expect(await all()).toEqual([]);
    expect(pod.has(url)).toBe(true);
    expect(calls.filter((call) => call.url === url && call.method === "DELETE")).toEqual([]);
  });

  it("reports a lost year reply without any confirmation", async () => {
    const { store } = setup((inner) => async (input, init) => {
      const response = await inner(input, init);
      if (String(input) === year && init?.method === "PUT") throw new Error("Lost reply");
      return response;
    });
    const saved = vi.fn();
    await expect(saveAppleWorkouts(store, owner, [hike()], fingerprint, saved)).rejects.toThrow(
      "Lost reply",
    );
    expect(saved).not.toHaveBeenCalled();
  });
  it("keeps the count from a previous year and no receipt for a refused link to a reused GPX", async () => {
    let refuse = false;
    const { store, run, pod } = setup(
      (inner) => async (input, init) =>
        refuse && String(input) === year && init?.method === "PUT"
          ? new Response(null, { status: 403 })
          : inner(input, init),
    );
    await store.initialize();
    await store.saveRoute(`apple-${await fingerprint(hike().identity)}`, xml);
    const past = {
      ...hike(1),
      start: new Date("2025-04-09T07:00Z"),
      end: new Date("2025-04-09T07:30Z"),
      routes: [],
    };
    refuse = true;
    const stopped = await run(files(), [past, hike()]).catch((error) => error);
    expect(stopped.message).toContain("1 workout saved.");
    const failed = interrupted(stopped);
    expect(failed.saved).toHaveLength(1);
    expect(failed.filled).toEqual([]);
    expect(await undoAppleWorkouts(store, failed.saved, failed.filled)).toBe(0);
    expect(pod.has(await expected())).toBe(true);
  });
  it.each([
    false,
    true,
  ])("finishes all four uploads after Cancel during a conflicting year write (missing first route: %s)", async (missing) => {
    const { run, store, pod, putFiles, all } = setup();
    const found = [hike(), hike(1), hike(2), hike(3)];
    if (missing) found.unshift({ ...hike(4), routes: ["/missing.gpx"] });
    await run(undefined, found);
    const controller = new AbortController();
    vi.spyOn(store, "write").mockImplementationOnce(async () => {
      controller.abort();
      throw new HealthIoError(412, "write");
    });
    const result = await run(files(), found, controller.signal);
    expect(result.cancelled).toBe(true);
    expect(putFiles()).toHaveLength(4);
    expect(result.workouts.routes.linked).toBe(4);
    expect(result.workouts.updated).toBe(4);
    expect(result.workouts.filled).toHaveLength(4);
    expect((await all()).filter((entry) => entry.gpx)).toHaveLength(4);
    expect(await undoAppleWorkouts(store, [], result.workouts.filled)).toBe(0);
    expect(await all()).toHaveLength(found.length);
    expect((await all()).filter((entry) => entry.gpx)).toEqual([]);
    for (const { url } of putFiles()) expect(pod.has(url)).toBe(true);
  });
  it.each([
    false,
    true,
  ])("Undo unlinks a reused GPX without deleting the pre-existing file (existing workout: %s)", async (existing) => {
    const { run, store, pod, all, calls } = setup();
    await store.initialize();
    await store.saveRoute(`apple-${await fingerprint(hike().identity)}`, xml);
    if (existing) await run();
    const { workouts } = await run(files());
    const url = await expected();
    expect((await all())[0]?.gpx).toBe(url);
    expect(await undoAppleWorkouts(store, workouts.saved, workouts.filled)).toBe(0);
    expect(await all()).toHaveLength(existing ? 1 : 0);
    expect((await all())[0]?.gpx).toBeUndefined();
    expect(pod.has(url)).toBe(true);
    expect(calls.filter((call) => call.method === "DELETE" && call.url === url)).toHaveLength(0);
  });
  it.each([
    403, 412,
  ])("a refused year write (%i) cannot undo the same calories filled by someone else", async (status) => {
    const { run, store, first } = setup();
    await run(undefined, [{ ...hike(), calories: undefined }]);
    const write = vi.spyOn(store, "write").mockRejectedValue(new HealthIoError(status, "write"));
    const failed = interrupted(await run().catch((error) => error));
    write.mockRestore();
    expect((await run()).workouts.updated).toBe(1);
    expect(await undoAppleWorkouts(store, failed.saved, failed.filled)).toBe(0);
    expect((await first()).calories).toBe(hike().calories);
    expect(failed.filled).toEqual([]);
  });
  it("keeps four files and no Undo receipts after a conflict followed by a failed read", async () => {
    const { run, store, pod, putFiles, all } = setup();
    const found = [hike(), hike(1), hike(2), hike(3)];
    const controller = new AbortController();
    vi.spyOn(store, "write").mockImplementationOnce(async () => {
      controller.abort();
      vi.spyOn(store, "read").mockRejectedValueOnce(new HealthIoError(503, "read"));
      throw new HealthIoError(412, "write");
    });
    const failed = interrupted(
      await run(files(), found, controller.signal).catch((error) => error),
    );
    expect(failed.saved).toEqual([]);
    expect(failed.filled).toEqual([]);
    expect(failed.updated).toBe(0);
    expect(putFiles()).toHaveLength(4);
    expect(await undoAppleWorkouts(store, failed.saved, failed.filled)).toBe(0);
    for (const { url } of putFiles()) expect(pod.has(url)).toBe(true);
    expect(await all()).toHaveLength(0);
  });
  it("keeps an uploaded file and a later energy update after a refusal", async () => {
    const { run, store, pod, first } = setup();
    await run(undefined, [{ ...hike(), calories: undefined }]);
    vi.spyOn(store, "write").mockRejectedValueOnce(new HealthIoError(403, "write"));
    const failed = interrupted(await run(files()).catch((error) => error));
    expect(failed.updated).toBe(0);
    expect(pod.has(await expected())).toBe(true);
    await run();
    expect(await undoAppleWorkouts(store, failed.saved, failed.filled)).toBe(0);
    expect(failed.filled).toEqual([]);
    expect(pod.has(await expected())).toBe(true);
    expect((await first()).calories).toBe(hike().calories);
  });
  it("does not own a concurrent create of the same year, even when the bytes match", async () => {
    const { run, store, all } = setup((inner) => async (input, init) => {
      if (String(input) === year && init?.method === "PUT") await inner(input, init);
      return inner(input, init);
    });
    const result = (await run()).workouts;
    expect(result.written).toBe(0);
    expect(result.known).toBe(1);
    expect(await undoAppleWorkouts(store, result.saved, result.filled)).toBe(0);
    expect(await all()).toHaveLength(1);
  });
  it("keeps a file if another importer linked it after the first year write was refused", async () => {
    const { run, store, pod, first } = setup();
    await run();
    vi.spyOn(store, "write").mockRejectedValueOnce(new HealthIoError(403, "write"));
    const refused = interrupted(await run(files()).catch((error) => error));
    await run(files());
    expect(refused.filled).toEqual([]);
    expect(await undoAppleWorkouts(store, refused.saved, refused.filled)).toBe(0);
    expect((await first()).gpx).toBe(await expected());
    expect(pod.has(await expected())).toBe(true);
  });
  it("cannot claim an existing GPX if checking it fails after the create conflict", async () => {
    let fail = false;
    const { run, store, pod } = setup(
      (inner) => async (input, init) =>
        fail && (init?.method ?? "GET") === "GET" && String(input).endsWith("route.gpx")
          ? new Response(null, { status: 503 })
          : inner(input, init),
    );
    await store.initialize();
    await store.saveRoute(`apple-${await fingerprint(hike().identity)}`, xml);
    fail = true;
    const failed = interrupted(await run(files()).catch((error) => error));
    fail = false;
    await undoAppleWorkouts(store, failed.saved, failed.filled);
    expect(pod.has(await expected())).toBe(true);
    expect(failed.filled).toEqual([]);
  });
  it("keeps a workout another import filled with calories, but can undo our own retry", async () => {
    const { run, store, first, all } = setup();
    const added = (await run(undefined, [{ ...hike(), calories: undefined }])).workouts.saved;
    const filled = (await run()).workouts.filled;
    expect(await undoAppleWorkouts(store, added)).toBe(1);
    expect((await first()).calories).toBe(hike().calories);
    expect(await undoAppleWorkouts(store, added, filled)).toBe(0);
    expect(await all()).toHaveLength(0);
  });
  it("keeps a route and calories when a later copy of the same workout omits them", async () => {
    const { run, first, putFiles } = setup();
    const base = { ...hike(), distance: undefined, calories: undefined, routes: [] };
    const result = await run(files(), [base, hike(), base]);
    expect(result.workouts.written).toBe(1);
    expect(putFiles()).toHaveLength(1);
    expect(await first()).toMatchObject({ distance: 4500, calories: 234.5, gpx: await expected() });
  });
  it("never leaves a receipt permitting Undo to remove a file after a privacy refusal before upload", async () => {
    let block = false;
    const { run, store, putFiles, pod, calls } = setup(
      (inner) => async (input, init) =>
        block && String(input).includes("workouts/apple-") && String(input).endsWith("/.acl")
          ? new Response(null, { status: 503 })
          : inner(input, init),
    );
    await store.initialize();
    const key = `apple-${await fingerprint(hike().identity)}`;
    await store.saveRoute(key, xml);
    calls.length = 0;
    block = true;
    const partial = interrupted(await run(files()).catch((error) => error));
    expect(putFiles()).toHaveLength(0);
    expect(partial.filled).toHaveLength(0);
    block = false;
    await undoAppleWorkouts(store, partial.saved, partial.filled);
    expect(pod.has(await expected())).toBe(true);
  });
  it("refuses an existing different file without taking ownership of it", async () => {
    const { run, pod, store, all } = setup();
    await store.initialize();
    await store.saveRoute(`apple-${await fingerprint(hike().identity)}`, "different");
    const outcome = interrupted(await run(files()).catch((error) => error));
    expect(outcome.filled).toEqual([]);
    expect(outcome.saved).toEqual([]);
    expect(await all()).toEqual([]);
    expect(await (await pod.fetch(await expected())).text()).toBe("different");
  });
  it("leaves the upload if another device deletes the workout before the link lands", async () => {
    const { run, store, first, fetch, pod, all, calls } = setup();
    await run();
    const old = await first();
    vi.spyOn(store, "write").mockImplementationOnce(async () => {
      await deleteWorkout(store, old, fetch);
      throw new HealthIoError(412, "write");
    });
    const result = await run(files());
    expect(result.workouts.leftOut).toBe(1);
    expect(pod.has(await expected())).toBe(true);
    expect(calls.filter((item) => item.method === "DELETE")).toEqual([]);
    expect(await all()).toHaveLength(0);
  });
  it("reuses the same upload after an ETag race and preserves a concurrent edit", async () => {
    const { run, store, first, putFiles } = setup();
    await run();
    const old = await first();
    vi.spyOn(store, "write").mockImplementationOnce(async () => {
      await labelImportedWorkout(store, old, {
        kind: kindOf(old).kind,
        name: "Edited",
        note: "Mine",
      });
      throw new HealthIoError(412, "write");
    });
    await run(files());
    expect(putFiles()).toHaveLength(1);
    expect(await first()).toMatchObject({ note: "Mine", gpx: await expected() });
  });
  it.each([
    true,
    false,
  ])("does not start saving a year after Cancel while reading it (routes chosen: %s)", async (chosen) => {
    const controller = new AbortController();
    const { run, calls } = setup((inner) => async (input, init) => {
      if (String(input) === year && (init?.method ?? "GET") === "GET") controller.abort();
      return inner(input, init);
    });
    const stopped = await run(
      chosen ? files() : undefined,
      [{ ...hike(), routes: [] }],
      controller.signal,
    );
    expect(stopped.cancelled).toBe(true);
    expect(stopped.workouts.written).toBe(0);
    expect(calls.filter((call) => call.method === "PUT")).toEqual([]);
  });
  it("cancels while unpacking without sending the files or a partially read batch", async () => {
    const { run, all, putFiles } = setup();
    const controller = new AbortController();
    const stopped = await run(
      files(async () => {
        controller.abort();
        return xml;
      }),
      [hike(), hike(1)],
      controller.signal,
    );
    expect(stopped.cancelled).toBe(true);
    expect(putFiles()).toHaveLength(0);
    expect(await all()).toEqual([]);
  });
  it("won't undo an address outside this pod", async () => {
    const { store } = setup();
    await expect(
      undoAppleWorkouts(store, [], [{ iri: "https://another.test/file#it", calories: 10 }]),
    ).rejects.toThrow("Not an Apple workout");
  });
  it("undoes a new workout and the route link filled in on a retry together", async () => {
    const { run, store, all, pod } = setup();
    const added = (await run()).workouts.saved;
    const filled = (await run(files())).workouts.filled;
    expect(filled).toHaveLength(1);
    expect(await undoAppleWorkouts(store, added, filled)).toBe(0);
    expect(await all()).toEqual([]);
    expect(pod.has(await expected())).toBe(true);
  });
  it("keeps a later attachment if the import being undone never supplied its route", async () => {
    const { run, store, first, pod } = setup();
    const added = (await run()).workouts.saved;
    await run(files());
    expect(await undoAppleWorkouts(store, added)).toBe(1);
    expect((await first()).gpx).toBe(await expected());
    expect(pod.has(await expected())).toBe(true);
  });
  it("leaves an already uploaded route alone if consent is withdrawn on a retry", async () => {
    let refused = true;
    const { run, store, all, pod } = setup(
      (inner) => async (input, init) =>
        refused && init?.method === "PUT" && String(input) === year
          ? new Response(null, { status: 503 })
          : inner(input, init),
    );
    const attempted = interrupted(await run(files()).catch((error) => error));
    refused = false;
    const added = (await run()).workouts.saved;
    expect(added[0]?.gpx).toBeUndefined();
    expect(pod.has(await expected())).toBe(true);
    // Retrying must not grant removal rights over the earlier upload.
    expect(attempted.saved).toEqual([]);
    expect(attempted.filled).toEqual([]);
    const retried = added.map((workout) => ({
      ...attempted.saved.find((previous) => previous.iri === workout.iri),
      ...workout,
    }));
    expect(await undoAppleWorkouts(store, retried)).toBe(0);
    expect(pod.has(await expected())).toBe(true);
    expect(await all()).toEqual([]);
  });
  it("does not touch files without consent, then fills just the route and calories, once, and undoes both", async () => {
    const { run, store, first, putFiles, pod, fetch, calls } = setup();
    await run(undefined, [{ ...hike(), calories: undefined }]);
    expect(putFiles()).toHaveLength(0);
    const old = await first();
    expect(old.gpx).toBeUndefined();
    await labelImportedWorkout(store, old, {
      kind: kindOf(old).kind,
      name: "My outing",
      note: "Warm",
    });
    const read = vi.fn(async () => xml);
    const { workouts } = await run(files(read));
    expect(workouts).toMatchObject({
      written: 0,
      known: 1,
      updated: 1,
      routes: { linked: 1, known: 0, leftOut: 0 },
    });
    const route = await expected();
    const added = await first();
    expect(added).toEqual({ ...old, calories: 234.5, gpx: route, name: "My outing", note: "Warm" });
    const file = new WorkoutFile(old.iri, (await store.read(year)).document, DataFactory);
    expect(file.format).toBe("application/gpx+xml");
    expect(putFiles()).toHaveLength(1);
    expect(putFiles()[0]?.headers.get("if-none-match")).toBe("*");
    expect(await (await pod.fetch(route)).text()).toEqual(xml);
    const loaded = await loadWorkout(store, added, fetch);
    expect(loaded.route?.elevationGain).toBe(3);
    expect(loaded.route?.points).toHaveLength(2);
    expect(loaded.workout.distance).toBe(4500);
    expect(loaded.workout.end).toEqual(hike().end);
    calls.length = 0;
    expect((await run(files(read))).workouts).toMatchObject({
      written: 0,
      updated: 0,
      routes: { known: 1, linked: 0 },
    });
    expect(read).toHaveBeenCalledOnce();
    expect(
      calls.some(({ url, method }) => method === "PUT" && (url === year || url === route)),
    ).toBe(false);
    await labelImportedWorkout(store, added, {
      kind: kindOf(old).kind,
      name: "Sunnier",
      note: "Mine",
    });
    expect(await undoAppleWorkouts(store, workouts.saved, workouts.filled)).toBe(0);
    expect(await first()).toEqual({ ...old, name: "Sunnier", note: "Mine" });
    expect(pod.has(route)).toBe(true);
    expect(calls.some(({ method }) => method === "DELETE")).toBe(false);
    expect(
      new WorkoutFile(old.iri, (await store.read(year)).document, DataFactory).format,
    ).toBeUndefined();
    expect(await undoAppleWorkouts(store, workouts.saved, workouts.filled)).toBe(0);
  });
  it("creates one private file per workout, writes the year last, and never reads a route-only index", async () => {
    const { run, store, all, putFiles, calls, pod } = setup();
    const { workouts } = await run(files(), [hike(), hike(1)]);
    expect(workouts.routes.linked).toBe(2);
    expect(putFiles()).toHaveLength(2);
    const writes = calls.filter(
      (c) => c.method === "PUT" && (c.url.endsWith(".gpx") || c.url === year),
    );
    expect(writes.map((c) => c.url)).toEqual([
      expect.stringMatching(/route\.gpx$/),
      expect.stringMatching(/route\.gpx$/),
      year,
    ]);
    calls.length = 0;
    expect(await all()).toHaveLength(2);
    expect(calls.some((c) => c.url.endsWith("/index.ttl") || c.url.endsWith(".gpx"))).toBe(false);
    expect(await undoAppleWorkouts(store, workouts.saved)).toBe(0);
    expect(await all()).toHaveLength(0);
    expect(pod.has(await expected())).toBe(true);
    expect(pod.has(await expected(1))).toBe(true);
    expect(calls.some(({ method }) => method === "DELETE")).toBe(false);
    expect((await run(files())).workouts.written).toBe(1);
  });
  it("counts a matching hand-imported GPX once even though each file opens independently", async () => {
    const { run, store, all, pod } = setup();
    await importGpx(store, `gpx-${await fingerprint(xml)}`, xml);
    const { workouts } = await run(files());
    const items = await all();
    expect(items).toHaveLength(2);
    expect(items.every((item) => item.gpx)).toBe(true);
    expect(new Set(items.map((item) => item.gpx)).size).toBe(2);
    expect(countedWorkouts(items)).toHaveLength(1);
    expect([...twins(items).values()].every((twin) => twin.once)).toBe(true);
    await undoAppleWorkouts(store, workouts.saved);
    const manual = await all();
    expect(manual).toHaveLength(1);
    expect(pod.has(manual[0]?.gpx as string)).toBe(true);
  });
  it("leaves extra, missing, corrupt, empty and unreadable routes out without losing any workout", async () => {
    const { run, all, putFiles } = setup();
    const extra = vi.fn(async () => xml);
    const routes = new Map([
      ...files(),
      ["/extra", { size: 0, read: extra }] as const,
      ["/bad", { size: 1, read: async () => "<broken" }] as const,
      ["/empty", { size: 0, read: async () => "<gpx/>" }] as const,
      [
        "/large",
        {
          size: 12,
          read: async () => {
            throw new Error("large");
          },
        },
      ] as const,
    ]);
    const { workouts } = await run(routes, [
      { ...hike(), routes: [routePath, "/extra"] },
      ...["/missing", "/bad", "/empty", "/large"].map((path, i) => ({
        ...hike(i + 1),
        routes: [path],
      })),
      { ...hike(5), routes: [] },
    ]);
    expect(workouts).toMatchObject({ written: 6, routes: { linked: 1, known: 0, leftOut: 5 } });
    expect(await all()).toHaveLength(6);
    expect(putFiles()).toHaveLength(1);
    expect(extra).not.toHaveBeenCalled();
  });
  it("reports progress, bounds parallel uploads, and commits only the started batch on Cancel", async () => {
    let inFlight = 0;
    let most = 0;
    const { run, all, putFiles, store } = setup((inner) => async (input, init) => {
      if (init?.method !== "PUT" || !String(input).endsWith(".gpx")) return inner(input, init);
      most = Math.max(most, ++inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      try {
        return await inner(input, init);
      } finally {
        inFlight--;
      }
    });
    const controller = new AbortController();
    const found = Array.from({ length: 9 }, (_, i) => hike(i));
    const reported: number[] = [];
    const result = await run(files(), found, controller.signal, (done) => {
      reported.push(done);
      if (done >= 3) controller.abort();
    });
    expect(result.cancelled).toBe(true);
    expect(reported.at(-1)).toBe(3);
    expect(putFiles()).toHaveLength(3);
    expect(most).toBeGreaterThan(0);
    expect(most).toBeLessThanOrEqual(3);
    expect((await all()).map((item) => item.gpx)).toHaveLength(3);
    expect(result.workouts.routes.linked).toBe(3);
    expect(await undoAppleWorkouts(store, result.workouts.saved)).toBe(0);
  });
  it.each([
    "route",
    "year",
    "before year",
  ] as const)("recovers a lost write at %s without duplicating or overwriting anything", async (where) => {
    let interrupt = true;
    const { run, store, all, pod } = setup((inner) => async (input, init) => {
      const match =
        init?.method === "PUT" &&
        (where === "route" ? String(input).endsWith(".gpx") : String(input) === year);
      if (match && interrupt) {
        interrupt = false;
        if (where !== "before year") await inner(input, init);
        throw new Error("Lost");
      }
      return inner(input, init);
    });
    const partial = interrupted(await run(files()).catch((e) => e));
    expect(partial.written).toBe(0);
    expect(pod.has(await expected())).toBe(true);
    const retry = (await run(files())).workouts;
    expect(await all()).toHaveLength(1);
    expect((await all())[0]?.gpx).toBe(await expected());
    expect(partial.saved).toEqual([]);
    expect(partial.filled).toEqual([]);
    expect(await undoAppleWorkouts(store, partial.saved, partial.filled)).toBe(0);
    expect(pod.has(await expected())).toBe(true);
    expect(retry.saved).toHaveLength(where === "year" ? 0 : 1);
    expect(
      await undoAppleWorkouts(
        store,
        [...partial.saved, ...retry.saved],
        [...partial.filled, ...retry.filled],
      ),
    ).toBe(0);
    expect(pod.has(await expected())).toBe(true);
    expect(await all()).toHaveLength(where === "year" ? 1 : 0);
    if (where === "year") expect((await all())[0]?.gpx).toBe(await expected());
  });
  it("keeps an unlinked file after an uncertain year write", async () => {
    const { run, store, pod, all } = setup(
      (inner) => async (input, init) =>
        init?.method === "PUT" && String(input) === year
          ? new Response(null, { status: 503 })
          : inner(input, init),
    );
    const progress = interrupted(await run(files()).catch((e) => e));
    expect(pod.has(await expected())).toBe(true);
    expect(await undoAppleWorkouts(store, progress.saved, progress.filled)).toBe(0);
    expect(progress.saved).toEqual([]);
    expect(progress.filled).toEqual([]);
    expect(pod.has(await expected())).toBe(true);
    expect(await all()).toEqual([]);
  });
  it("retains edited labels, unlinks the imported track and respects a replaced GPX", async () => {
    const { run, first, pod, store } = setup();
    const { workouts } = await run(files());
    const watch = await first();
    await labelImportedWorkout(store, watch, {
      kind: kindOf(watch).kind,
      name: "North",
      note: "Edited",
    });
    expect(await undoAppleWorkouts(store, workouts.saved)).toBe(1);
    expect(await first()).toMatchObject({ name: "North", note: "Edited", gpx: undefined });
    expect(pod.has(await expected())).toBe(true);
    const next = await run(files());
    const path = await expected();
    await pod.fetch(path, { method: "PUT", body: "replacement" });
    expect(await undoAppleWorkouts(store, next.workouts.saved, next.workouts.filled)).toBe(1);
    expect(await (await pod.fetch(path)).text()).toBe("replacement");
    expect((await first()).gpx).toBe(path);
  });
});

describe("deleting and restoring an Apple workout with a route", () => {
  it("keeps a single copy of the route and the latest calories across a yearly conflict", async () => {
    const { run, store, first, fetch, pod, calls } = setup();
    await run(files());
    const watch = await first();
    const write = store.write;
    vi.spyOn(store, "write").mockImplementationOnce(async () => {
      const { document, etag } = await store.read(year);
      new WorkoutEnergy(watch.iri, document, DataFactory).kilocalories = 315;
      await write(year, document, { etag: etag as string });
      throw new HealthIoError(412, "write");
    });
    const gone = await deleteWorkout(store, watch, fetch);
    const route = await expected();
    expect(pod.has(route)).toBe(false);
    expect(calls.filter((call) => call.url === route && call.method === "DELETE")).toHaveLength(1);
    expect(gone.xml).toBe(xml);
    await restoreWorkout(store, gone.id, xml, gone.index);
    expect(await first()).toEqual({ ...watch, calories: 315 });
    expect(await (await pod.fetch(route)).text()).toBe(xml);
  });
  it("does not put a route back under a workout with a different attachment", async () => {
    const { run, store, first, fetch, pod, putFiles, calls } = setup();
    await run(files());
    const watch = await first();
    const gone = await deleteWorkout(store, watch, fetch);
    await restoreWorkout(store, gone.id, "", gone.index);
    const { document, etag } = await store.read(year);
    const replacement = `${root}health/workouts/replacement/route.gpx`;
    new WorkoutFile(watch.iri, document, DataFactory).gpx = replacement;
    await store.write(year, document, { etag: etag as string });
    calls.length = 0;
    await restoreWorkout(store, gone.id, xml, gone.index);
    expect(putFiles()).toHaveLength(0);
    expect((await first()).gpx).toBe(replacement);
    expect(pod.has(await expected())).toBe(false);
  });

  it("leaves an interrupted upload when deleting and restoring an older unlinked workout", async () => {
    const { run, store, first, fetch, pod, calls } = setup();
    await run();
    const old = await first();
    vi.spyOn(store, "write").mockRejectedValueOnce(new HealthIoError(503, "write"));
    await expect(run(files())).rejects.toBeInstanceOf(PartialImportError);
    expect(await first()).toEqual(old);
    const route = await expected();
    expect(pod.has(route)).toBe(true);
    const gone = await deleteWorkout(store, old, fetch);
    expect(pod.has(route)).toBe(true);
    expect(gone.xml).toBe("");
    expect(calls.filter((c) => c.method === "DELETE" && c.url === route)).toEqual([]);
    await restoreWorkout(store, gone.id, gone.xml as string, gone.index);
    expect(await first()).toEqual(old);
    expect(await (await pod.fetch(route)).text()).toBe(xml);
    expect((await run(files())).workouts.routes.linked).toBe(1);
  });
  it("never removes an unrecognised file in place of an interrupted upload", async () => {
    const { run, store, first, fetch, pod, calls } = setup();
    await run();
    const old = await first();
    await store.saveRoute(old.iri.split("#")[1] as string, "some other file");
    const gone = await deleteWorkout(store, old, fetch);
    expect(gone.xml).toBe("");
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    expect(await first()).toBeUndefined();
    await restoreWorkout(store, gone.id, "", gone.index);
    expect(await first()).toEqual(old);
    expect(pod.has(await expected())).toBe(true);
    expect(await (await pod.fetch(await expected())).text()).toBe("some other file");
  });
  it("does not try to delete or restore an unversioned file", async () => {
    const { run, store, fetch, first, putFiles, calls } = setup();
    await run(files());
    for (const etag of [null, 'W/"weak"']) {
      vi.spyOn(store, "readRoute").mockResolvedValueOnce({ xml, etag });
      calls.length = 0;
      await expect(deleteWorkout(store, await first(), fetch)).rejects.toThrow();
      expect(calls.some((c) => c.method === "DELETE")).toBe(false);
      expect(putFiles()).toHaveLength(0);
    }
  });
  it("keeps a refused route delete and compensates a lost DELETE reply before changing the entry", async () => {
    const { run, store, first, fetch, pod } = setup();
    await run(files());
    const watch = await first();
    const remove = store.remove;
    vi.spyOn(store, "remove").mockRejectedValueOnce(new HealthIoError(412, "delete"));
    await expect(deleteWorkout(store, watch, fetch)).rejects.toMatchObject({ status: 412 });
    vi.spyOn(store, "remove").mockImplementationOnce(async (...args) => {
      await remove(...args);
      throw new Error("lost deletion");
    });
    await expect(deleteWorkout(store, watch, fetch)).rejects.toThrow("lost deletion");
    expect(await first()).toEqual(watch);
    expect(await (await pod.fetch(await expected())).text()).toBe(xml);
  });
  it("can undo a workout whose file was already missing", async () => {
    const { run, store, first, fetch, pod } = setup();
    const { workouts } = await run(files());
    await pod.fetch(await expected(), { method: "DELETE" });
    const gone = await deleteWorkout(store, await first(), fetch);
    expect(gone.xml).toBe("");
    await restoreWorkout(store, gone.id, gone.xml as string, gone.index);
    expect(await undoAppleWorkouts(store, workouts.saved)).toBe(0);
  });
  it("deletes the file with If-Match, honours the deletion on reimport and restores the entry and route together", async () => {
    const { run, first, fetch, store, pod, calls, all } = setup();
    await run(files());
    const route = await expected();
    const watch = await first();
    const deleted = await deleteWorkout(store, watch, fetch);
    expect(
      calls.find((c) => c.method === "DELETE" && c.url === route)?.headers.get("if-match"),
    ).toMatch(/^"/);
    expect(pod.has(route)).toBe(false);
    expect(await all()).toEqual([]);
    expect(deleted.xml).toBe(xml);
    const read = vi.fn(async () => xml);
    const again = await run(files(read));
    expect(again.workouts.leftOut).toBe(1);
    expect(again.workouts.routes.leftOut).toBe(1);
    expect(read).not.toHaveBeenCalled();
    expect(pod.has(route)).toBe(false);
    expect((await deleteWorkout(store, watch, fetch)).xml).toBeNull();
    await restoreWorkout(store, deleted.id, xml, deleted.index);
    await restoreWorkout(store, deleted.id, xml, deleted.index);
    expect(await first()).toEqual(watch);
    expect(await (await pod.fetch(route)).text()).toBe(xml);
  });
  it("never deletes a file supplied by an untrusted link or for a stale summary", async () => {
    const { run, first, store, fetch, pod, calls } = setup();
    await run();
    const before = await first();
    await run(files());
    await expect(deleteWorkout(store, before, fetch)).rejects.toMatchObject({ status: 412 });
    const { document, etag } = await store.read(year);
    const foreign = `${root}health/workouts/other/route.gpx`;
    new WorkoutFile(before.iri, document, DataFactory).gpx = foreign;
    await store.write(year, document, { etag: etag as string });
    await expect(deleteWorkout(store, await first(), fetch)).rejects.toThrow();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    expect(pod.has(await expected())).toBe(true);
  });
  it("leaves another app's format in place without unpacking the route", async () => {
    const { run, first, store } = setup();
    await run();
    const { document, etag } = await store.read(year);
    const iri = (await first()).iri;
    new WorkoutFile(iri, document, DataFactory).format = "application/octet-stream";
    await store.write(year, document, { etag: etag as string });
    const read = vi.fn(async () => xml);
    expect((await run(files(read))).workouts.routes.leftOut).toBe(1);
    expect(read).not.toHaveBeenCalled();
    expect(new WorkoutFile(iri, (await store.read(year)).document, DataFactory).format).toBe(
      "application/octet-stream",
    );
  });
  it("puts back a route when the year's delete is refused and keeps the new version of a workout", async () => {
    const { run, first, store, fetch, pod } = setup();
    await run(files());
    const watch = await first();
    vi.spyOn(store, "write").mockRejectedValueOnce(new HealthIoError(403, "write"));
    await expect(deleteWorkout(store, watch, fetch)).rejects.toMatchObject({ status: 403 });
    expect(await first()).toEqual(watch);
    expect(await (await pod.fetch(await expected())).text()).toBe(xml);
  });
  it("keeps the only copy for a retry if route recovery also fails", async () => {
    let refuse = false;
    const { run, first, store, fetch, pod } = setup((inner) => async (input, init) => {
      if (refuse && init?.method === "PUT" && String(input).endsWith(".gpx"))
        return new Response(null, { status: 503 });
      return inner(input, init);
    });
    await run(files());
    const watch = await first();
    refuse = true;
    vi.spyOn(store, "write").mockRejectedValueOnce(new HealthIoError(403, "write"));
    const gone = await deleteWorkout(store, watch, fetch).catch((e) => e);
    expect(gone).toBeInstanceOf(RouteRemovedError);
    expect(gone.xml).toBe(xml);
    refuse = false;
    await restoreWorkout(store, gone.id, gone.xml, gone.index);
    expect(await (await pod.fetch(await expected())).text()).toBe(xml);
  });
  it("restores both from an uncertain delete if the check also failed", async () => {
    const { run, first, store, fetch, pod } = setup();
    await run(files());
    const watch = await first();
    const write = store.write;
    vi.spyOn(store, "write").mockImplementationOnce(async (...args) => {
      await write(...args);
      vi.spyOn(store, "read").mockRejectedValueOnce(new Error("Lost check"));
      throw new Error("Lost reply");
    });
    const failed = await deleteWorkout(store, watch, fetch).catch((e) => e);
    expect(failed).toBeInstanceOf(UnansweredDeleteError);
    await failed.restore();
    expect(await first()).toEqual(watch);
    expect(await (await pod.fetch(await expected())).text()).toBe(xml);
  });
});
