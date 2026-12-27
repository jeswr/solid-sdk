// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { readFile } from "node:fs/promises";
import { zipSync } from "fflate";
import { expect, it, vi } from "vitest";
import type { WorkoutSummary } from "../src/apps/health/lib/model";
import { encodeRef } from "../src/lib/refs";
import { act, click, h, mount } from "./drive-ui-dom";
import { control, eventually, healthUi, says } from "./health-ui-harness";

vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: { error: vi.fn(), success: vi.fn() },
}));
const { undoAppleWorkouts } = await import("../src/apps/health/lib/data/apple-workouts");
const { kindOf, labelImportedWorkout } = await import("../src/apps/health/lib/data/own-workouts");
const EVER = { start: new Date("2024-01-01Z"), end: new Date("2027-01-01Z") };
const { ImportProgressBar, useFileProgress } = await import(
  "../src/apps/health/components/import-progress"
);
const { ImportOutcome } = await import("../src/apps/health/components/import-outcome");
const { WorkoutView } = await import("../src/apps/health/components/workouts-view");
const { ImportView } = await import("../src/apps/health/components/import-view");

const fixture = readFile(
  new URL("../e2e/health/fixtures/export-workouts.xml", import.meta.url),
  "utf8",
);
const choose = async (file: File) => {
  const input = document.querySelector("#hlt-apple-file") as HTMLInputElement;
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
};
const exported = async (xml?: string) =>
  new File([xml ?? (await fixture)], "export.xml", { type: "text/xml" });
const track =
  '<gpx><trk><trkseg><trkpt lat="43.1" lon="0.5"/><trkpt lat="43.2" lon="0.6"/></trkseg></trk></gpx>';
const zipped = async (route = track) => {
  const text = new TextEncoder();
  const bytes = zipSync({
    "apple_health_export/export.xml": text.encode(await fixture),
    "apple_health_export/workout-routes/route_2026-10-15_6.12pm.gpx": text.encode(route),
  });
  return new File([bytes as Uint8Array<ArrayBuffer>], "export.zip", { lastModified: 5 });
};
const BOTH = "Import 1 measurement and 3 workouts";
const box = (name: string) => {
  const label = [...document.querySelectorAll("label")].find((one) => one.textContent === name);
  return label?.querySelector("input") as HTMLInputElement;
};
/** As a keyboard does: the button has the focus when it is pressed. */
const press = async (name: string) => {
  await act(async () => control(name).focus());
  await click(control(name));
};
const ready = (name: string) => eventually(() => control(name));

it("asks separately on every ZIP, names the location risk and amount, and can undo only the new link", async () => {
  const { store, pod, show } = await healthUi("https://apple-roads.test/");
  const { host, unmount } = await show(h(ImportView));
  await choose(await exported());
  await ready(BOTH);
  expect(host.textContent).toContain("Choose export.zip");
  expect(box("Import the routes")).toBeUndefined();
  await choose(await zipped());
  await ready(BOTH);
  expect(box("Import the routes").checked).toBe(false);
  expect(host.textContent).toContain("A route can show where you live.");
  expect(host.textContent).toContain("Undo leaves the GPX files on your pod.");
  expect(host.textContent).toContain(`1 route · ${track.length} bytes`);
  await click(box("Import the routes"));
  await click(box("Import the workouts"));
  expect(box("Import the routes")).toBeUndefined();
  await click(box("Import the workouts"));
  expect(box("Import the routes").checked).toBe(false);
  await click(control(BOTH));
  await says(host, "3 workouts saved.");
  const before = await store.loadWorkouts();
  expect(before.every((workout) => !workout.gpx)).toBe(true);
  const { host: detail, unmount: close } = await show(
    h(WorkoutView, { reference: encodeRef(before[0]?.iri as string) }),
  );
  await says(detail, "Import an Apple Health ZIP");
  await close();
  await choose(await zipped());
  await ready(BOTH);
  await click(box("Import the routes"));
  await click(control("Import 1 measurement, 3 workouts and 1 route"));
  await says(host, "1 route attached.");
  const route = (await store.loadWorkouts()).find((workout) => !!workout.gpx)?.gpx as string;
  expect(pod.has(route)).toBe(true);
  const withTrack = (await store.loadWorkouts()).find((item) => item.gpx) as WorkoutSummary;
  const map = await show(h(WorkoutView, { reference: encodeRef(withTrack.iri) }));
  await says(map.host, "Deleting this workout also removes its route file.");
  expect(map.host.querySelector("svg.hlt-route")?.getAttribute("aria-label")).toBe(
    "Workout route with 2 points in 1 segment. North is up.",
  );
  await map.unmount();
  await press("Undo the workouts");
  await says(host, "Undid the workout changes from this import.");
  expect(await store.loadWorkouts()).toEqual(before);
  expect(host.textContent).toContain("Route files stay on your pod.");
  expect(pod.has(route)).toBe(true);
  await choose(await zipped());
  await ready(BOTH);
  expect(box("Import the routes").checked).toBe(false);
  await unmount();
});

it("stops before the next batch of location files when the import page is closed", async () => {
  let start = () => {};
  const paused = new Promise<void>((resolve) => {
    start = resolve;
  });
  let release = () => {};
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  let sent = 0;
  const { show, store } = await healthUi(
    "https://apple-leave.test/",
    (inner) => async (input, init) => {
      if (init?.method === "PUT" && String(input).endsWith(".gpx")) {
        sent++;
        start();
        await wait;
      }
      return inner(input, init);
    },
  );
  const { unmount } = await show(h(ImportView));
  const names = Array.from({ length: 6 }, (_, n) => `/workout-routes/event-${n}.gpx`);
  const workouts = names.map(
    (name, index) =>
      `<Workout workoutActivityType="HKWorkoutActivityTypeWalking" duration="30" durationUnit="min" startDate="2026-10-1${index} 08:00:00 +0000"><WorkoutRoute><FileReference path="${name}"/></WorkoutRoute></Workout>`,
  );
  const bytes = zipSync(
    Object.fromEntries([
      ["export.xml", new TextEncoder().encode(`<HealthData>${workouts.join("")}</HealthData>`)],
      ...names.map((name) => [name.slice(1), new TextEncoder().encode(track)]),
    ]),
  );
  await choose(new File([bytes as Uint8Array<ArrayBuffer>], "export.zip"));
  await ready("Import 6 workouts");
  await click(box("Import the routes"));
  await click(control("Import 6 workouts and 6 routes"));
  await paused;
  await unmount();
  release();
  await eventually(async () => expect((await store.loadWorkouts()).length).toBeGreaterThan(0));
  expect(sent).toBeLessThanOrEqual(3);
  expect((await store.loadWorkouts()).filter((item) => item.gpx)).toHaveLength(sent);
});

it("counts a broken route without dropping the workout", async () => {
  const { store, show } = await healthUi("https://apple-broken-road.test/");
  const { host, unmount } = await show(h(ImportView));
  await choose(await zipped("<gpx/>"));
  await ready(BOTH);
  await click(box("Import the routes"));
  await click(control("Import 1 measurement, 3 workouts and 1 route"));
  await says(host, "1 route left out.");
  expect(await store.loadWorkouts()).toHaveLength(3);
  await unmount();
});

it("explains recovery without offering Undo when only a route landed", async () => {
  let file = "";
  const { show, pod } = await healthUi(
    "https://apple-interrupted.test/",
    (inner) => async (input, init) => {
      if (init?.method === "PUT" && String(input).endsWith("route.gpx")) file = String(input);
      if (init?.method === "PUT" && String(input).endsWith("apple-2026.ttl"))
        return new Response(null, { status: 503 });
      return inner(input, init);
    },
  );
  const { host, unmount } = await show(h(ImportView));
  await choose(await zipped());
  await ready(BOTH);
  await click(box("Import the routes"));
  await click(control("Import 1 measurement, 3 workouts and 1 route"));
  await says(host, "Route files may already be in your pod.");
  expect(pod.has(file)).toBe(true);
  expect(host.textContent).toContain("Retry with routes selected");
  expect(host.textContent).toContain("couldn't confirm");
  expect(host.textContent).not.toContain("Nothing was saved");
  expect(host.textContent).not.toContain("Undo the workouts");
  expect(control("Retry preview")).toBeDefined();
  await unmount();
});

it("warns that route files remain after retrying without routes", async () => {
  let refuse = true;
  let path = "";
  const { show, pod, store } = await healthUi(
    "https://apple-uncheck.test/",
    (inner) => async (input, init) => {
      if (init?.method === "PUT" && String(input).endsWith("route.gpx")) path = String(input);
      if (refuse && init?.method === "PUT" && String(input).endsWith("apple-2026.ttl"))
        return new Response(null, { status: 503 });
      return inner(input, init);
    },
  );
  const { host, unmount } = await show(h(ImportView));
  await choose(await zipped());
  await ready(BOTH);
  await click(box("Import the routes"));
  await click(control("Import 1 measurement, 3 workouts and 1 route"));
  await says(host, "Route files may already be in your pod.");
  expect(pod.has(path)).toBe(true);
  refuse = false;
  await click(control("Retry preview"));
  await ready(BOTH);
  expect(box("Import the routes").checked).toBe(false);
  expect(host.textContent).toContain("An earlier attempt may have saved route files.");
  await click(control(BOTH));
  await says(host, "3 workouts saved.");
  expect(host.textContent).toContain("An earlier attempt may have saved route files.");
  await click(control("Undo the workouts"));
  await says(host, "Removed 3 workouts.");
  expect(host.textContent).toContain("Route files stay on your pod.");
  expect(pod.has(path)).toBe(true);
  expect(await store.loadWorkouts()).toHaveLength(0);
  await unmount();
});

it("shows the workouts of an export, saves them or not, and undoes them", async () => {
  const { store, show } = await healthUi("https://apple-ui.test/");
  const { host, unmount } = await show(h(ImportView));
  await choose(await exported());
  await ready(BOTH);
  const [readings, workouts] = [...host.querySelectorAll(".hlt-import-total")];
  expect(readings?.textContent).toBe("1 measurement");
  expect(workouts?.textContent).toBe("3 workouts");
  expect(workouts?.nextElementSibling?.textContent).toMatch(/15.*29/);
  expect(host.textContent).toContain("Routes aren't imported.");
  await click(box("Import the workouts"));
  await click(control("Import 1 measurement"));
  await says(host, "Import complete");
  // The workouts that were left out still stood under that heading.
  expect(host.querySelector(".hlt-import-preview")?.textContent).not.toContain("workout");
  expect(host.textContent).not.toContain("workouts saved");
  expect(await store.loadWorkouts()).toEqual([]);

  await choose(await exported());
  await ready(BOTH);
  await click(control(BOTH));
  await says(host, "3 workouts saved.");
  expect(await store.loadWorkouts()).toHaveLength(3);
  await press("Undo the workouts");
  await says(host, "Removed 3 workouts.");
  // It used to say so right above that they are gone, and the focus was lost with the button.
  expect(host.textContent).not.toContain("3 workouts saved.");
  expect(document.activeElement?.textContent).toBe("Removed 3 workouts.");
  expect(await store.loadWorkouts()).toEqual([]);
  expect(() => control("Undo the workouts")).toThrow();
  await unmount();
});

it("shows the calories of a workout that came with them, and no gap for one without", async () => {
  const { store, show } = await healthUi("https://apple-calories.test/");
  const { host, unmount } = await show(h(ImportView));
  const burned =
    '<WorkoutStatistics type="HKQuantityTypeIdentifierActiveEnergyBurned" sum="1234.6" unit="kcal"/>';
  await choose(await exported((await fixture).replace("<WorkoutRoute", `${burned}<WorkoutRoute`)));
  await ready(BOTH);
  await click(control(BOTH));
  await says(host, "3 workouts saved.");
  await unmount();
  const all = await store.loadWorkouts();
  const open = (item: WorkoutSummary | undefined) =>
    show(h(WorkoutView, { reference: encodeRef(item?.iri as string) }));
  const climb = await open(all.find(({ calories }) => calories !== undefined));
  await says(climb.host, `Calories${(1235).toLocaleString()} kcal`);
  await climb.unmount();
  const swim = await open(all.find(({ calories }) => calories === undefined));
  await says(swim.host, "Distance");
  expect(swim.host.textContent).not.toContain("Calories");
  await swim.unmount();
});

it.each([
  403, 503,
])("explains a failed calorie edit without offering to undo somebody else's work (%s)", async (status) => {
  let refused = false;
  const { show } = await healthUi(
    "https://apple-denied.test/",
    (inner) => async (input, init) =>
      refused && init?.method === "PUT" && String(input).endsWith("apple-2026.ttl")
        ? new Response(null, { status })
        : inner(input, init),
  );
  const { host, unmount } = await show(h(ImportView));
  await choose(await exported());
  await ready(BOTH);
  await click(control(BOTH));
  await says(host, "3 workouts saved.");
  const burned =
    '<WorkoutStatistics type="HKQuantityTypeIdentifierActiveEnergyBurned" sum="300" unit="kcal"/>';
  await choose(await exported((await fixture).replace("<WorkoutRoute", `${burned}<WorkoutRoute`)));
  await ready(BOTH);
  refused = true;
  await click(control(BOTH));
  await says(host, "Import stopped.");
  expect(host.textContent).toContain(
    status === 403 ? "Check your write access" : "couldn't confirm",
  );
  expect(host.textContent).not.toContain("Undo the workouts");
  expect(host.textContent).not.toContain("workout update saved");
  await unmount();
});
it("offers Undo when the only change was filling in missing calories", async () => {
  const { store, show } = await healthUi("https://apple-backfill.test/");
  const { host, unmount } = await show(h(ImportView));
  await choose(await exported());
  await ready(BOTH);
  await click(control(BOTH));
  await says(host, "3 workouts saved.");
  const before = await store.loadWorkouts();
  const burned =
    '<WorkoutStatistics type="HKQuantityTypeIdentifierActiveEnergyBurned" sum="100" unit="kcal"/>';
  await choose(await exported((await fixture).replace("<WorkoutRoute", `${burned}<WorkoutRoute`)));
  await ready(BOTH);
  await click(control(BOTH));
  await says(host, "3 workouts were already in Health.");
  expect(host.textContent).toContain("Updated 1 earlier workout.");
  expect((await store.loadWorkouts()).some((item) => item.calories === 100)).toBe(true);
  await press("Undo the workouts");
  await says(host, "Undid the workout changes from this import.");
  expect(await store.loadWorkouts()).toEqual(before);
  await unmount();
});

it("reads the ZIP, and imports workouts that come without readings", async () => {
  const { store, show } = await healthUi("https://apple-zip.test/");
  const { host, unmount } = await show(h(ImportView));
  const xml = (await fixture).replace(/<Record[^>]*>/, "<Workout/>");
  const bytes = zipSync({ "apple_health_export/export.xml": new TextEncoder().encode(xml) });
  await choose(new File([bytes as Uint8Array<ArrayBuffer>], "export.zip"));
  await ready("Import 3 workouts");
  expect(host.textContent).toContain("1 workout left out because its time can't be read.");
  await click(control("Import 3 workouts"));
  await says(host, "3 workouts saved.");
  expect(await store.loadWorkouts()).toHaveLength(3);
  await choose(new File(["zip"], "export.zip"));
  await says(host, "Couldn't read this ZIP file. Export it from the Health app again.");
  await choose(new File(["?"], "export.pdf"));
  await says(host, "Choose your Apple Health export, usually named export.zip or export.xml.");
  await unmount();
});

it("offers to undo what an import saved before it stopped, and to try that again", async () => {
  let refuse = "";
  const { store, show } = await healthUi(
    "https://apple-stops.test/",
    (pod) => async (input, init) =>
      init?.method === "PUT" && refuse && String(input).endsWith(refuse)
        ? new Response(null, { status: 503 })
        : pod(input, init),
  );
  const { host, unmount } = await show(h(ImportView));
  const older = (await fixture).replaceAll("2026-10-15", "2024-10-15");
  await choose(await exported(older));
  await ready(BOTH);
  // The years are saved in the order of the file: 2026 first.
  refuse = "apple-2024.ttl";
  await click(control(BOTH));
  await says(host, "Import stopped. 2 workouts saved.");
  refuse = "apple-2026.ttl";
  await click(control("Undo the workouts"));
  await says(host, "Undo didn't finish.");
  refuse = "";
  await click(control("Undo the workouts"));
  await says(host, "Removed 2 workouts.");
  expect(host.textContent).not.toContain("2 workouts saved.");
  expect(await store.loadWorkouts()).toEqual([]);
  await unmount();
});

it("saves only what is ticked, and the workouts without reading the file again", async () => {
  const { store, show } = await healthUi("https://apple-ticks.test/");
  const { host, unmount } = await show(h(ImportView));
  await choose(await exported());
  await ready(BOTH);
  const reading = vi.spyOn(Blob.prototype, "stream");
  await click(box("Import the measurements"));
  await click(box("Import the workouts"));
  expect((control("Import") as HTMLButtonElement).disabled).toBe(true);
  expect(host.textContent).toContain("Choose measurements, workouts or both to import.");
  await click(box("Import the workouts"));
  await click(control("Import 3 workouts"));
  await says(host, "3 workouts saved.");
  expect(host.textContent).not.toMatch(/\d read · \d/);
  expect(host.querySelector(".hlt-import-preview")?.textContent).not.toMatch(/measurement|Weight/);
  expect(reading).not.toHaveBeenCalled();
  reading.mockRestore();
  expect(await store.loadWorkouts()).toHaveLength(3);
  expect(await store.metric("weight", EVER)).toEqual([]);
  await unmount();
});

// Each pick is a new File, so what the first try had saved could no longer be undone.
it("undoes both tries with a file that was picked again, and counts each workout once", async () => {
  let fail = false;
  const { store, show } = await healthUi(
    "https://apple-twice.test/",
    (pod) => async (input, init) => {
      const response = await pod(input, init);
      // The year is saved, and the answer lost.
      if (fail && init?.method === "PUT" && String(input).endsWith("apple-2024.ttl"))
        throw new TypeError("Connection lost");
      return response;
    },
  );
  const { host, unmount } = await show(h(ImportView));
  const older = (await fixture).replaceAll("2026-10-15", "2024-10-15");
  const pick = () => new File([older], "export.xml", { lastModified: 5 });
  await choose(pick());
  await ready(BOTH);
  fail = true;
  await click(control(BOTH));
  await says(host, "Import stopped.");
  fail = false;
  // It turns out not to have been, so the second try saves it.
  const climb = (await store.loadWorkouts()).find(({ start }) => start?.getUTCFullYear() === 2024);
  await undoAppleWorkouts(store, [climb as WorkoutSummary]);
  await choose(pick());
  await ready(BOTH);
  await click(control(BOTH));
  await says(host, "1 workout saved.");
  // Only the confirmed retry can be undone, and later edits still win.
  const again = (await store.loadWorkouts()).find(
    ({ iri }) => iri === climb?.iri,
  ) as WorkoutSummary;
  await labelImportedWorkout(store, again, { ...kindOf(again), note: "Steep" });
  await click(control("Undo the workouts"));
  await says(host, "Removed 2 workouts. 1 that you changed or deleted since was left as it is.");
  expect(await store.loadWorkouts()).toHaveLength(1);
  await unmount();
});

it("stops a preview and an import when asked, and says what was saved", async () => {
  let held: { url: string; go: () => void } | undefined;
  let hold = "";
  const { store, show } = await healthUi(
    "https://apple-cancel.test/",
    (pod) => async (input, init) => {
      const url = String(input);
      if (init?.method === "PUT" && hold && url.endsWith(hold))
        await new Promise<void>((go) => {
          held = { url, go };
        });
      return pod(input, init);
    },
  );
  const { host, unmount } = await show(h(ImportView));
  // A preview that waits for its file.
  const slow = await exported();
  let more = () => {};
  const waiting = new Promise<void>((resolve) => {
    more = resolve;
  });
  const stream = vi.spyOn(Blob.prototype, "stream").mockImplementationOnce(
    () =>
      new ReadableStream({
        async start(controller) {
          controller.enqueue(new TextEncoder().encode("<HealthData>"));
          await waiting;
          controller.enqueue(new TextEncoder().encode(" "));
        },
      }),
  );
  await choose(slow);
  await ready("Cancel");
  expect(host.querySelector("progress")?.getAttribute("aria-label")).toBe(
    "Reading your Apple Health export",
  );
  await click(control("Cancel"));
  more();
  await says(host, "Preview cancelled. Nothing was saved.");
  stream.mockRestore();
  expect(document.activeElement?.textContent).toBe("Preview cancelled. Nothing was saved.");

  await click(control("Retry preview"));
  await ready(BOTH);
  hold = "apple-2026.ttl";
  await press(BOTH);
  await eventually(() => expect(held).toBeDefined());
  expect(host.querySelector("progress")?.getAttribute("aria-label")).toBe(
    "Importing from Apple Health",
  );
  expect(host.textContent).toContain("0 of 1 measurements done");
  await click(control("Cancel"));
  hold = "";
  held?.go();
  // What was on its way is waited for, so that the count is true.
  await says(host, "Import cancelled. 3 workouts were saved and are kept.");
  expect(await store.loadWorkouts()).toHaveLength(3);
  expect(await store.metric("weight", EVER)).toEqual([]);

  // The rest can follow straight away, and Undo still knows the workouts.
  await click(control(BOTH));
  await says(host, "3 workouts were already in Health.");
  expect(await store.metric("weight", EVER)).toHaveLength(1);
  expect(document.activeElement?.textContent).toContain("1 read · 1 saved");
  await click(control("Undo the workouts"));
  await says(host, "Removed 3 workouts.");
  await unmount();
});

// The focus went back to the top of the page, away from Cancel and from what came of it.
it("moves the focus to Cancel when an import starts, and to the error when it stops", async () => {
  let go = () => {};
  let started = false;
  const { show } = await healthUi("https://apple-focus.test/", (pod) => async (input, init) => {
    if (init?.method !== "PUT" || !String(input).endsWith("apple-2026.ttl"))
      return pod(input, init);
    started = true;
    await new Promise<void>((resolve) => {
      go = resolve;
    });
    return new Response(null, { status: 503 });
  });
  const { host, unmount } = await show(h(ImportView));
  await choose(await exported());
  await ready(BOTH);
  await press(BOTH);
  await eventually(() => expect(started).toBe(true));
  expect(document.activeElement).toBe(control("Cancel"));
  go();
  await says(host, "Import stopped.");
  expect(document.activeElement?.getAttribute("role")).toBe("alert");
  await unmount();
});

it("names the kinds that a month had no room for", async () => {
  const { host, unmount } = await mount(
    h(ImportOutcome, {
      known: 0,
      leftOut: 0,
      tooMany: { heartRate: 2500, steps: 12, systolic: 1, diastolic: 1 },
    }),
  );
  expect(host.textContent).toBe(
    "12 step, 2,500 heart rate and 2 blood pressure readings not saved. A month in Health holds up to 10,000 readings: up to 4,000 step counts, and each day up to 80 heart rates, 64 blood glucose and 12 blood oxygen readings. Steps are saved from the start of a month, so its last days may have none.",
  );
  await unmount();
  const one = await mount(h(ImportOutcome, { known: 0, leftOut: 0, tooMany: { sleep: 1 } }));
  expect(one.host.textContent).toContain("1 sleep reading not saved.");
  await one.unmount();
});

it("draws progress now and then, and announces it far less often", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
  let bar: ReturnType<typeof useFileProgress> | undefined;
  let draws = 0;
  const Long = () => {
    bar = useFileProgress();
    draws++;
    return h(ImportProgressBar, {
      label: "Importing",
      progress: bar.shown,
      cancelling: false,
      onCancel: () => {},
    });
  };
  const { host, unmount } = await mount(h(Long));
  const said = () => host.querySelector("[role=status]")?.textContent;
  await act(async () => bar?.start({ bytes: 0, size: 2e9, total: 4000 }));
  draws = 0;
  for (let step = 1; step <= 500; step++)
    await act(async () => {
      vi.setSystemTime(Date.now() + 10);
      bar?.update({ bytes: step * 2e6 });
    });
  expect(draws).toBeLessThan(30);
  expect(host.textContent).toContain("0 of 4,000 measurements done");
  expect(said()).toBe("");
  await act(async () => bar?.update({ done: 1000 }));
  // What was saved is shown at once.
  expect(host.textContent).toContain("1,000 of 4,000 measurements done · 1,000 of 2,000 MB read");
  expect(host.querySelector("progress")?.value).toBeCloseTo(0.375);
  await act(async () => vi.advanceTimersByTime(10_000));
  expect(said()).toBe("1,000 of 4,000 measurements done · 1,000 of 2,000 MB read");
  await act(async () => bar?.start({ bytes: 0, size: 0, routeCount: 18 }));
  await act(async () => bar?.update({ routesDone: 6 }));
  expect(host.querySelector("progress")?.value).toBeCloseTo(1 / 3);
  await act(async () => vi.advanceTimersByTime(10_000));
  expect(said()).toBe("6 of 18 routes checked");
  await unmount();
  vi.useRealTimers();
});
