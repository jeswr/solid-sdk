// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { importGpx } from "../src/apps/health/lib/data/workouts";
import type { WorkoutSummary } from "../src/apps/health/lib/model";
import { encodeRef } from "../src/lib/refs";
import { act, click, h } from "./drive-ui-dom";
import { control, eventually, field, fill, healthUi, says } from "./health-ui-harness";

const replace = vi.fn();
const toasts = vi.hoisted(() => [] as { text: string; undo?: () => void }[]);
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/health/workouts",
  useRouter: () => ({ replace, push: vi.fn() }),
}));
vi.mock("@jeswr/suite-ui", async (original) => {
  const real = await original<typeof import("@jeswr/suite-ui")>();
  const note = (text: string, options?: { action?: { onClick(): void } }) =>
    toasts.push({ text, ...(options?.action && { undo: options.action.onClick }) });
  return { ...real, toast: { success: note, error: note, message: note } };
});
const { WorkoutsView, WorkoutView } = await import("../src/apps/health/components/workouts-view");
const { Dashboard } = await import("../src/apps/health/components/dashboard");
const { SearchView } = await import("../src/apps/health/components/search-view");

beforeEach(() => {
  // A Friday, so that the days before it are in the same week.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-30T18:00:00") });
});
afterEach(() => {
  vi.useRealTimers();
  toasts.length = 0;
  replace.mockClear();
});
const said = (text: string) =>
  eventually(() => expect(toasts.map((entry) => entry.text)).toContain(text));
const choose = (label: string, value: string) => fill(field<HTMLSelectElement>(label), value);
const input = (name: string) =>
  document.querySelector(`[role=dialog] [aria-label="${name}"]`) as HTMLInputElement;
const dialog = () => document.querySelector("[role=dialog]") as HTMLElement;
const closed = () => eventually(() => expect(document.querySelector("[role=dialog]")).toBeNull());
const save = () => click(control("Save workout"));

it("adds a workout, counts it this week, and opens, changes, deletes and restores it", async () => {
  const { store, show } = await healthUi("https://own-ui.test/");
  const list = await show(h(WorkoutsView));
  await says(list.host, "Add one yourself, or import an Apple Health export");
  await click(control("Add workout"));
  // It says what is missing, and keeps the form.
  await save();
  await says(dialog(), "Enter how long it took, up to 24 hours.");
  await choose("Kind", "Run");
  await fill(input("Minutes"), "30");
  await fill(field("Distance (optional)"), "5.25");
  await fill(field("Note (optional)"), "Windy");
  // Nobody chose a time: it ended just now.
  await save();
  await closed();
  await said("“Run” saved");
  const [run] = (await store.loadWorkouts()) as [WorkoutSummary];
  expect(run.start).toEqual(new Date("2026-10-30T17:30:00"));
  expect(run.end).toEqual(new Date("2026-10-30T18:00:00"));
  await says(list.host, "1 workout, 30 min");
  await says(list.host, "5.25 km30 min5:43 /km");
  await list.unmount();

  const page = await show(h(WorkoutView, { reference: encodeRef(run.iri) }));
  await says(page.host, "added by hand");
  await says(page.host, "Windy");
  // Nothing about it is missing.
  for (const text of ["Not recorded", "No route attached", "Climb"])
    expect(page.host.textContent).not.toContain(text);
  await click(control("Edit"));
  expect(field("Distance (optional)").value).toBe("5.25");
  await fill(field("Name (optional)"), "Canal run");
  await fill(input("Minutes"), "25");
  await save();
  await closed();
  await says(page.host, "Canal run");
  await says(page.host, "25 min");
  await click(control("Delete"));
  expect(replace).toHaveBeenCalledWith("/health/workouts");
  await said("Deleted “Canal run”");
  expect(await store.loadWorkouts()).toEqual([]);
  toasts.find(({ undo }) => undo)?.undo?.();
  await said("“Canal run” is back");
  expect(await store.loadWorkouts()).toMatchObject([{ name: "Canal run", note: "Windy" }]);
  await page.unmount();
});

it("shows time for workouts without a distance, and never calls one Other", async () => {
  const { show } = await healthUi("https://own-yoga.test/");
  const summary = await show(h(Dashboard));
  await eventually(() => control("Workout"));
  await click(control("Workout"));
  await choose("Kind", "Yoga");
  // No distance and no second name for a kind that has neither.
  expect(dialog().textContent).not.toContain("Distance");
  expect(dialog().textContent).not.toContain("Name (optional)");
  await fill(input("Minutes"), "90");
  await save();
  await closed();
  await says(summary.host, "1 workout in the last 7 days1 h 30 min in total.");
  const exercise = summary.host.querySelector(".hlt-weekly-goal");
  expect(exercise?.textContent).toContain("Exercise this week");
  expect(exercise?.textContent).toContain("90 min");
  expect(exercise?.querySelector('[role="progressbar"]')).toBeNull();
  await summary.unmount();
  const list = await show(h(WorkoutsView));
  await says(list.host, "This week1 h 30 min1 workout");
  expect(list.host.querySelector("[role=img]")?.getAttribute("aria-label")).toMatch(
    /^Time each week: .* 1 h 30 min\.$/,
  );
  expect(list.host.textContent).not.toMatch(/Other|Not recorded/);
  await list.unmount();
  const search = await show(h(SearchView, { query: "exercise" }));
  await says(search.host, "Yoga · Fri");
  await search.unmount();
});

it("asks what an unlisted activity was, and about a distance that can't be right", async () => {
  const { store, show } = await healthUi("https://own-other.test/");
  const list = await show(h(WorkoutsView));
  await eventually(() => control("Add workout"));
  await click(control("Add workout"));
  await choose("Kind", "Something else");
  await fill(input("Hours"), "1");
  await save();
  await says(dialog(), "Say what you did.");
  await choose("Kind", "Swimming");
  expect(input("Distance unit").value).toBe("m");
  await fill(field("Distance (optional)"), "15,000");
  await save();
  await says(dialog(), "15,000 m in 1 h is very fast. Save anyway?");
  expect(await store.loadWorkouts()).toEqual([]);
  // Changing it takes the question away.
  await fill(field("Distance (optional)"), "1,500");
  expect(dialog().textContent).not.toContain("Save anyway?");
  await save();
  await closed();
  expect(await store.loadWorkouts()).toMatchObject([{ name: "Swimming", distance: 1500 }]);
  await says(list.host, "1.5 km1 h4:00 /100 m");
  await list.unmount();
});

it("refuses a workout that isn't over, and one with impossible fields", async () => {
  const { store, show } = await healthUi("https://own-future.test/");
  const list = await show(h(WorkoutsView));
  await eventually(() => control("Add workout"));
  await click(control("Add workout"));
  await fill(input("Hours"), "1");
  await fill(field("Started"), "2026-10-30T17:30");
  await fill(field("Distance (optional)"), "-3");
  await fill(field("Note (optional)"), "x".repeat(2001));
  await fill(field("Name (optional)"), "x".repeat(201));
  await save();
  for (const text of [
    "1 h from then hasn't passed yet.",
    "Enter a positive number.",
    "Keep notes under 2,000 characters.",
    "Keep the name under 200 characters.",
  ])
    await says(dialog(), text);
  await fill(field("Started"), "2026-10-31T09:00");
  await save();
  await says(dialog(), "Choose a time that has passed.");
  await fill(field("Started"), "");
  await save();
  await says(dialog(), "Choose when you started.");
  // Today without a time says no more than that it has just ended.
  await fill(field("Started"), "today");
  await fill(field("Distance (optional)"), "3");
  await fill(input("Distance unit"), "mi");
  await fill(field("Note (optional)"), "");
  await fill(field("Name (optional)"), "");
  await save();
  await closed();
  expect(await store.loadWorkouts()).toMatchObject([
    { start: new Date("2026-10-30T17:00:00"), distance: 3 * 1609.344 },
  ]);
  await list.unmount();
});

it("keeps what was typed when saving fails, and says when the workout changed elsewhere", async () => {
  let failing = false;
  const { pod, store, show } = await healthUi(
    "https://own-conflict.test/",
    (fetch) => async (url, init) =>
      failing && init?.method === "PUT" ? new Response(null, { status: 500 }) : fetch(url, init),
  );
  const list = await show(h(WorkoutsView));
  await eventually(() => control("Add workout"));
  failing = true;
  await click(control("Add workout"));
  await fill(input("Minutes"), "20");
  await save();
  await says(dialog(), "Couldn't save this workout.");
  expect(input("Minutes").value).toBe("20");
  expect(await store.loadWorkouts()).toEqual([]);
  failing = false;
  await save();
  await closed();
  await list.unmount();
  const [run] = (await store.loadWorkouts()) as [WorkoutSummary];
  const page = await show(h(WorkoutView, { reference: encodeRef(run.iri) }));
  await eventually(() => control("Edit"));
  await click(control("Edit"));
  await fill(field("Note (optional)"), "Mine");
  const file = run.iri.replace("#it", "");
  const before = await (await pod.fetch(file)).text();
  await pod.fetch(file, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `${before}\n<${run.iri}> <http://schema.org/description> "Theirs" .`,
  });
  await save();
  await says(dialog(), "This workout changed somewhere else.");
  expect(field<HTMLTextAreaElement>("Note (optional)").value).toBe("Mine");
  expect(await store.loadWorkouts()).toMatchObject([{ note: "Theirs" }]);
  await page.unmount();
});

// Only a workout typed in could be corrected: an imported ride stayed a run for good.
it("renames an imported workout, corrects its kind and adds a note, and keeps them", async () => {
  const { store, show } = await healthUi("https://own-gpx.test/");
  const { sampleGpx } = await import("../src/apps/health/demo/sample");
  await importGpx(store, "run", sampleGpx(new Date("2026-10-28T09:00:00Z")));
  const [run] = (await store.loadWorkouts()) as [WorkoutSummary];
  const page = await show(h(WorkoutView, { reference: encodeRef(run.iri) }));
  await eventually(() => control("Edit"));
  await click(control("Edit"));
  await says(dialog(), "Its time and distance stay as they were recorded.");
  expect(field("Name (optional)").value).toBe("Riverside run");
  // What was measured isn't there to change.
  for (const text of ["How long", "Started", "Distance (optional)"])
    expect(dialog().textContent).not.toContain(text);
  await choose("Kind", "Something else");
  await fill(field("What did you do?"), "");
  await fill(field("Note (optional)"), "x".repeat(2001));
  await save();
  await says(dialog(), "Say what you did.");
  await says(dialog(), "Keep notes under 2,000 characters.");
  await choose("Kind", "Ride");
  await fill(field("Name (optional)"), "To work");
  await fill(field("Note (optional)"), "Headwind");
  await save();
  await closed();
  await said("“To work” saved");
  await says(page.host, "Headwind");
  await says(page.host, "Average speed");
  await says(page.host, "Climb");
  const named = { ...run, name: "To work", activity: "Ride", note: "Headwind" };
  expect(await store.loadWorkouts()).toEqual([named]);
  await click(control("Delete"));
  await said("Deleted “To work”");
  toasts.find(({ undo }) => undo)?.undo?.();
  await said("“To work” is back");
  expect(await store.loadWorkouts()).toEqual([named]);
  await page.unmount();
});

it("leaves the words of an imported workout alone when its file is imported again", async () => {
  const { store, show } = await healthUi("https://own-gpx-again.test/");
  const { sampleGpx } = await import("../src/apps/health/demo/sample");
  const { labelImportedWorkout, WORKOUT_KINDS } = await import(
    "../src/apps/health/lib/data/own-workouts"
  );
  const { ImportView } = await import("../src/apps/health/components/import-view");
  const file = new File([sampleGpx(new Date("2026-10-28T09:00:00Z"))], "run.gpx");
  const importFile = async (outcome: string) => {
    const page = await show(h(ImportView));
    await eventually(() => field("Choose or drop GPX files"));
    const picker = field("Choose or drop GPX files");
    Object.defineProperty(picker, "files", { value: [file] });
    await act(async () => picker.dispatchEvent(new Event("change", { bubbles: true })));
    await eventually(() => control("Import 1 workout"));
    await click(control("Import 1 workout"));
    await says(page.host, outcome);
    await page.unmount();
  };
  await importFile("1 workouts imported.");
  const [run] = (await store.loadWorkouts()) as [WorkoutSummary];
  await labelImportedWorkout(store, run, {
    kind: WORKOUT_KINDS[1] as (typeof WORKOUT_KINDS)[number],
    name: "With Sam",
    note: "Slow",
  });
  await importFile("1 was already in Health.");
  expect(await store.loadWorkouts()).toEqual([
    { ...run, activity: "Walk", name: "With Sam", note: "Slow" },
  ]);
});

it("keeps what was typed about an imported workout that changed elsewhere", async () => {
  const { store, show } = await healthUi("https://own-gpx-conflict.test/");
  const { sampleGpx } = await import("../src/apps/health/demo/sample");
  const { labelImportedWorkout, WORKOUT_KINDS } = await import(
    "../src/apps/health/lib/data/own-workouts"
  );
  await importGpx(store, "run", sampleGpx(new Date("2026-10-28T09:00:00Z")));
  const [run] = (await store.loadWorkouts()) as [WorkoutSummary];
  const page = await show(h(WorkoutView, { reference: encodeRef(run.iri) }));
  await eventually(() => control("Edit"));
  await click(control("Edit"));
  await fill(field("Note (optional)"), "Mine");
  await labelImportedWorkout(store, run, {
    kind: WORKOUT_KINDS[0] as (typeof WORKOUT_KINDS)[number],
    name: "Theirs",
    note: "",
  });
  await save();
  await says(dialog(), "This workout changed somewhere else.");
  expect(field<HTMLTextAreaElement>("Note (optional)").value).toBe("Mine");
  expect(await store.loadWorkouts()).toMatchObject([{ name: "Theirs", note: undefined }]);
  await page.unmount();
});

// Searching read the route of every workout there is, to show their names.
it("finds a workout without reading its route", async () => {
  const read: string[] = [];
  const { store, show } = await healthUi("https://own-search.test/", (fetch) => (input, init) => {
    read.push(String(input));
    return fetch(input, init);
  });
  const { sampleGpx } = await import("../src/apps/health/demo/sample");
  await importGpx(store, "run", sampleGpx(new Date("2026-10-28T09:00:00Z")));
  const page = await show(h(SearchView, { query: "riverside" }));
  await says(page.host, "Riverside run");
  expect(read.filter((url) => url.endsWith(".gpx"))).toEqual([]);
  await page.unmount();
});

// Saving any change wrote the end again from whole minutes.
it("keeps the seconds of a length that wasn't changed", async () => {
  const { pod, store, session, show } = await healthUi("https://own-seconds.test/");
  const { addWorkout, WORKOUT_KINDS } = await import("../src/apps/health/lib/data/own-workouts");
  const [run] = WORKOUT_KINDS;
  if (!run) throw new Error("No kinds");
  const start = new Date("2026-10-30T12:00:10");
  await addWorkout(store, session.webId, "mine", {
    kind: run,
    name: "",
    start,
    seconds: 1840,
    metres: 5000,
    note: "",
  });
  const [saved] = (await store.loadWorkouts()) as [WorkoutSummary];
  const page = await show(h(WorkoutView, { reference: encodeRef(saved.iri) }));
  await eventually(() => control("Edit"));
  await click(control("Edit"));
  expect(input("Minutes").value).toBe("31");
  await fill(field("Note (optional)"), "Windy");
  await save();
  await closed();
  expect(await store.loadWorkouts()).toMatchObject([
    { note: "Windy", start, end: new Date("2026-10-30T12:30:50") },
  ]);
  await eventually(() => control("Edit"));
  await click(control("Edit"));
  await fill(input("Minutes"), "32");
  await save();
  await closed();
  expect(await store.loadWorkouts()).toMatchObject([{ end: new Date("2026-10-30T12:32:10") }]);
  expect(pod.has(saved.iri.replace("#it", ""))).toBe(true);
  await page.unmount();
});

// A run typed in and imported counted twice in the week, and nothing said so.
it("says that a workout is there twice, counts it once, and deletes either", async () => {
  const { store, session, show } = await healthUi("https://own-twice.test/");
  const { addWorkout, WORKOUT_KINDS } = await import("../src/apps/health/lib/data/own-workouts");
  const { sampleGpx } = await import("../src/apps/health/demo/sample");
  await importGpx(store, "run", sampleGpx(new Date("2026-10-28T09:00:00Z")));
  const [file] = (await store.loadWorkouts()) as [WorkoutSummary];
  const seconds = ((file.end?.getTime() ?? 0) - (file.start?.getTime() ?? 0)) / 1000;
  const add = () =>
    addWorkout(store, session.webId, "mine", {
      kind: WORKOUT_KINDS[0] as (typeof WORKOUT_KINDS)[number],
      name: "Typed run",
      start: file.start as Date,
      seconds,
      metres: 5000,
      note: "",
    });
  await add();
  const list = await show(h(WorkoutsView));
  await says(list.host, "Also imported from a file at the same time.");
  await says(list.host, "Also added by hand at the same time.");
  expect(list.host.textContent).toContain("1 workout,");
  await list.unmount();
  const mine = file.iri.replace("run/index.ttl", "mine.ttl");
  const page = await show(h(WorkoutView, { reference: encodeRef(mine) }));
  await says(page.host, "Also imported from a file at the same time. Your totals count it once.");
  expect(control("Riverside run").getAttribute("href")).toBe(`/health/w/${encodeRef(file.iri)}`);
  await click(control("Delete the imported one"));
  await said("Deleted “Riverside run”");
  // The page that is open stays.
  expect(replace).not.toHaveBeenCalled();
  await eventually(() => expect(page.host.textContent).not.toContain("Recorded twice"));
  toasts.find(({ undo }) => undo)?.undo?.();
  await said("“Riverside run” is back");
  await page.unmount();
  const other = await show(h(WorkoutView, { reference: encodeRef(file.iri) }));
  await says(other.host, "Also added by hand at the same time. Your totals count it once.");
  await click(control("Delete the one added by hand"));
  await said("Deleted “Typed run”");
  expect((await store.loadWorkouts()).map(({ iri }) => iri)).toEqual([file.iri]);
  await other.unmount();
});

it("offers to keep a workout when nobody can tell whether it was deleted", async () => {
  let lost = false;
  const { store, show } = await healthUi("https://own-lost.test/", (fetch) => async (url, init) => {
    if (init?.method === "DELETE") {
      await fetch(url, init);
      lost = true;
    }
    if (lost) throw new TypeError("Failed to fetch");
    return fetch(url, init);
  });
  const list = await show(h(WorkoutsView));
  await eventually(() => control("Add workout"));
  await click(control("Add workout"));
  await fill(input("Minutes"), "20");
  await save();
  await closed();
  await list.unmount();
  const [run] = (await store.loadWorkouts()) as [WorkoutSummary];
  const page = await show(h(WorkoutView, { reference: encodeRef(run.iri) }));
  await eventually(() => control("Delete"));
  await click(control("Delete"));
  await said("Couldn't tell whether the workout was deleted.");
  lost = false;
  expect(await store.loadWorkouts()).toEqual([]);
  toasts.find(({ undo }) => undo)?.undo?.();
  await said("“Run” is back");
  expect(await store.loadWorkouts()).toHaveLength(1);
  await page.unmount();
});
