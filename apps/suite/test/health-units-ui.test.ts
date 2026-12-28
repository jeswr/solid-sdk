// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { readFile } from "node:fs/promises";
import { afterEach, expect, it, vi } from "vitest";
import { createGoalStore } from "../src/apps/health/lib/data/goals";
import { loadUnits, saveUnits } from "../src/apps/health/lib/data/unit-settings";
import { setChosenUnits } from "../src/apps/health/lib/display-units";
import type { MetricKind } from "../src/apps/health/lib/model";
import { setDateLocale } from "../src/lib/dates";
import { act, click, h } from "./drive-ui-dom";
import { control, eventually, field, fill, healthUi, says } from "./health-ui-harness";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/health",
  useRouter: () => ({ replace: vi.fn() }),
}));
const opened = vi.hoisted(() => ({ with: (..._: unknown[]) => {} }));
vi.mock("../src/apps/health/components/health-app", () => ({
  useMeasurement:
    () =>
    (...args: unknown[]) =>
      opened.with(...args),
}));
const { MetricView } = await import("../src/apps/health/components/metric-view");
const { MeasurementSheet } = await import("../src/apps/health/components/measurement-sheet");
const { ImportView } = await import("../src/apps/health/components/import-view");
const { WorkoutsView } = await import("../src/apps/health/components/workouts-view");
const { WorkoutSheet } = await import("../src/apps/health/components/workout-sheet");

const ROOT = "https://units-ui.test/";
const at = new Date(Date.now() - 3_600_000);
afterEach(() =>
  act(async () => {
    setChosenUnits();
    setDateLocale(undefined);
  }),
);
async function setup(kind: MetricKind, value: number, through?: Parameters<typeof healthUi>[1]) {
  const ui = await healthUi(ROOT, through);
  await ui.store.addObservation(`r1-${kind}`, { kind, value, at, source: "Test" });
  return ui;
}
const submit = () =>
  act(async () =>
    document
      .querySelector('[role="dialog"] form')
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );

it("edits a target in stones and pounds without rounding it on an unrelated save", async () => {
  const { store, show } = await setup("weight", 72.1);
  const goalStore = createGoalStore(store);
  await goalStore.save({ weight: 71.23456 }, { create: true });
  await saveUnits(store, { weight: "st" });
  const { host } = await show(h(MetricView, { metric: "weight" }));
  await says(host, "Target weight 11 st");
  await click(control("Edit goals"));
  await eventually(() => expect(field("Stones").value).toBe("11"));
  await fill(field("Steps a day"), "8000");
  await submit();
  await eventually(async () =>
    expect(await goalStore.read()).toEqual({ weight: 71.23456, steps: 8000 }),
  );
  await eventually(() => expect((control("Edit goals") as HTMLButtonElement).disabled).toBe(false));
  await click(control("Edit goals"));
  await fill(field("Pounds"), "14");
  await submit();
  await says(document.body, "Pounds must be less than 14");
  await fill(field("Stones"), "10");
  await fill(field("Pounds"), "8");
  await submit();
  await eventually(async () =>
    expect((await goalStore.read()).weight).toBeCloseTo(148 * 0.45359237),
  );
});

it("shows weights in stones once they are chosen, and keeps what is stored", async () => {
  const { store, show } = await setup("weight", 72.1);
  const before = await kept(store);
  const { host } = await show(h(MetricView, { metric: "weight" }));
  await says(host, "Latest: 72.1 kg");
  await click(control("Units"));
  await eventually(() => field("Weight"));
  expect(field<HTMLSelectElement>("Weight").selectedOptions[0]?.textContent).toBe(
    "Usual for your language: Kilograms (kg)",
  );
  await fill(field("Weight"), "st");
  await submit();
  await says(host, "Latest: 11 st 5 lb");
  await eventually(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  expect(host.querySelector(".hlt-chart text")?.textContent).toBe("st");
  expect(host.querySelector(".hlt-chart")?.textContent).not.toContain("NaN");
  expect(await loadUnits(store)).toEqual({ weight: "st" });
  expect(await kept(store)).toBe(before);
});
async function kept(store: Awaited<ReturnType<typeof healthUi>>["store"]) {
  const { document } = await store.read(`observations/${at.toISOString().slice(0, 7)}.ttl`);
  return [...document]
    .map(({ object }) => object.value)
    .sort()
    .join("\n");
}
it("uses the language's units, and what was chosen on another device", async () => {
  const { store, show } = await setup("temperature", 37);
  await act(async () => setDateLocale("en-US"));
  const { host } = await show(h(MetricView, { metric: "temperature" }));
  await says(host, "Latest: 98.6 °F");
  await act(async () => saveUnits(store, { temperature: "Cel" }));
  await says(host, "Latest: 37 °C");
});
it("says so when the units can't be read or saved, and tries again", async () => {
  let down = false;
  const { show } = await setup("weight", 72, (pod) => async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    return down && url.endsWith("units.ttl")
      ? new Response(null, { status: 503 })
      : pod(input, init);
  });
  const { host } = await show(h(MetricView, { metric: "weight" }));
  await says(host, "72 kg");
  down = true;
  await click(control("Units"));
  await says(host, "Couldn't open your units.");
  down = false;
  await click(control("Units"));
  await eventually(() => field("Weight"));
  down = true;
  await fill(field("Weight"), "lb");
  await submit();
  await eventually(() =>
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      "Couldn't save your units.",
    ),
  );
  expect(host.textContent).toContain("72 kg");
  down = false;
  await submit();
  await says(host, "158.7 lb");
});
it("fills in a reading to change in the units it is shown in, and keeps an untouched one exact", async () => {
  const ui = await setup("weight", 72.1234);
  await saveUnits(ui.store, { weight: "st" });
  setChosenUnits({ weight: "st" });
  const [entry] = await ui.store.metric("weight", {
    start: new Date(at.getTime() - 1),
    end: new Date(at.getTime() + 1),
  });
  if (!entry) throw new Error("Nothing stored");
  const stored = async () =>
    (
      await ui.store.metric("weight", {
        start: new Date(at.getTime() - 1),
        end: new Date(at.getTime() + 1),
      })
    ).map(({ value }) => value);
  const onClose = vi.fn();
  await ui.show(h(MeasurementSheet, { metric: "weight", editing: [entry], onClose }));
  await eventually(() => expect(field("Stones").value).toBe("11"));
  expect(field("Pounds").value).toBe("5");
  // Another choice that arrives now leaves the form as it is.
  await act(async () => setChosenUnits({ weight: "lb" }));
  expect(field("Stones").value).toBe("11");
  await fill(field("Note (optional)"), "Tired");
  await submit();
  await eventually(() => expect(onClose).toHaveBeenCalled());
  expect(await stored()).toEqual([72.1234]);
});
// Two tabs: the later save put the other's setting back to what it was when its form opened.
it("saves only the units that were changed in the form", async () => {
  const { store, show } = await setup("weight", 72);
  const { host } = await show(h(MetricView, { metric: "weight" }));
  await says(host, "72 kg");
  await click(control("Units"));
  await eventually(() => field("Blood glucose"));
  await act(async () => {
    await saveUnits(store, { weight: "st" });
  });
  await fill(field("Blood glucose"), "mg/dL");
  await submit();
  await eventually(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  expect(await loadUnits(store)).toEqual({ weight: "st", glucose: "mg/dL" });
  await says(host, "11 st 4.7 lb");
});
/** The form with a saved reading in it, or empty, and what is stored after a save. */
async function form(kind: "weight" | "height", value?: number) {
  const ui = await healthUi(ROOT);
  if (value !== undefined)
    await ui.store.addObservation(`r1-${kind}`, { kind, value, at, source: "Test" });
  const stored = () =>
    ui.store.metric(kind, { start: new Date(at.getTime() - 86_400_000), end: new Date() });
  const editing = value === undefined ? undefined : await stored();
  const onClose = vi.fn();
  await ui.show(h(MeasurementSheet, { metric: kind, editing, onClose }));
  await eventually(() => field("Unit"));
  const saved = async () => {
    await submit();
    await eventually(() => expect(onClose).toHaveBeenCalled());
    return (await stored()).map((entry) => entry.value);
  };
  const texts = (...names: string[]) => names.map((name) => field(name).value);
  return { onClose, saved, texts };
}
const alerts = () =>
  [...document.querySelectorAll('[role="dialog"] [role="alert"]')]
    .map(({ textContent }) => textContent)
    .join("");
// 72.1 kg, shown as 11 st 5 lb, was saved as 11 lb when the unit was changed to see it that way.
it("converts a saved weight when another unit is picked, and keeps it exact", async () => {
  setChosenUnits({ weight: "st" });
  const { saved, texts, onClose } = await form("weight", 72.1234);
  expect(texts("Stones", "Pounds")).toEqual(["11", "5"]);
  await fill(field("Unit"), "lb");
  expect(texts("Value")).toEqual(["159"]);
  await fill(field("Unit"), "kg");
  expect(texts("Value")).toEqual(["72.12"]);
  // Seeing it in another unit is nothing to lose.
  await click(control("Cancel"));
  expect(onClose).toHaveBeenCalled();
  await fill(field("Unit"), "st");
  expect(texts("Stones", "Pounds")).toEqual(["11", "5"]);
  await fill(field("Unit"), "lb");
  expect(await saved()).toEqual([72.1234]);
});
it("converts a saved height between centimetres and feet, and keeps it exact", async () => {
  const { saved, texts } = await form("height", 180.4);
  await fill(field("Unit"), "ft");
  expect(texts("Feet", "Inches")).toEqual(["5", "11"]);
  await fill(field("Unit"), "cm");
  expect(texts("Value")).toEqual(["180.4"]);
  await fill(field("Unit"), "ft");
  expect(await saved()).toEqual([180.4]);
});
it("saves a correction typed after the unit was changed", async () => {
  const after = await form("weight", 72.1);
  await fill(field("Unit"), "lb");
  await fill(field("Value"), "160");
  expect((await after.saved())[0]).toBeCloseTo(72.5748, 3);
});
it("keeps the one number typed for a new reading when its unit is then corrected", async () => {
  const added = await form("weight");
  await fill(field("Value"), "160");
  await fill(field("Unit"), "lb");
  expect(added.texts("Value")).toEqual(["160"]);
  expect((await added.saved())[0]).toBeCloseTo(72.5748, 3);
});
it("keeps a number typed over a saved one when its unit is then corrected", async () => {
  const { saved, texts } = await form("weight", 72.1);
  await fill(field("Value"), "160");
  await fill(field("Unit"), "lb");
  expect(texts("Value")).toEqual(["160"]);
  expect((await saved())[0]).toBeCloseTo(72.5748, 3);
});
it.each([
  ["weight", "st", ["Stones", "Pounds"], ["11", "7"], "kg", "73.03"],
  ["height", "ft", ["Feet", "Inches"], ["5", "11"], "cm", "180.34"],
] as const)("converts a new %s typed in two parts, which no single number can keep", async (kind, unit, names, typed, other, text) => {
  const { texts } = await form(kind);
  // One number typed first stays, as the first part.
  await fill(field("Value"), typed[0]);
  await fill(field("Unit"), unit);
  expect(texts(...names)).toEqual([typed[0], ""]);
  await fill(field(names[1]), typed[1]);
  await fill(field("Unit"), other);
  expect(texts("Value")).toEqual([text]);
  await fill(field("Unit"), unit);
  expect(texts(...names)).toEqual(typed);
});
it("leaves what isn't a number for the person to correct", async () => {
  const { texts } = await form("weight", 72.1);
  await fill(field("Value"), "a lot");
  await fill(field("Unit"), "lb");
  expect(texts("Value")).toEqual(["a lot"]);
  await submit();
  await eventually(() => expect(alerts()).toContain("Enter a positive number"));
});
// Health filled in 0 stones itself, and then refused it.
it("saves a baby's weight in stones that Health filled in", async () => {
  setChosenUnits({ weight: "st" });
  const edited = await form("weight", 5);
  expect(edited.texts("Stones", "Pounds")).toEqual(["0", "11"]);
  await fill(field("Note (optional)"), "At the clinic");
  expect(await edited.saved()).toEqual([5]);
});
it("needs some weight, and says how to give none of the first part", async () => {
  setChosenUnits({ weight: "st" });
  const { saved, onClose } = await form("weight");
  await fill(field("Pounds"), "11");
  await submit();
  await eventually(() => expect(alerts()).toContain("Enter stones, or 0 for none"));
  await fill(field("Stones"), "0");
  await fill(field("Pounds"), "0");
  await submit();
  await eventually(() => expect(alerts()).toContain("Enter a positive number"));
  expect(onClose).not.toHaveBeenCalled();
  await fill(field("Pounds"), "11");
  expect((await saved())[0]).toBeCloseTo(4.9895, 3);
});
// The preview was in kilometres whatever was chosen.
it("previews a route file in the chosen units", async () => {
  const ui = await healthUi(ROOT);
  await saveUnits(ui.store, { distance: "mi" });
  const { host } = await ui.show(h(ImportView));
  await eventually(() => host.querySelector("#hlt-gpx-files"));
  const route = await readFile(new URL("../e2e/health/fixtures/route.gpx", import.meta.url));
  const input = host.querySelector("#hlt-gpx-files") as HTMLInputElement;
  Object.defineProperty(input, "files", { value: [new File([route], "run.gpx")] });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  await eventually(() =>
    expect(host.querySelector(".hlt-import-preview li")?.textContent).toMatch(
      /points · [\d.]+ mi · \d+ ft elevation gain/,
    ),
  );
});
it("sets minutes of exercise on the Goals sheet and compares them with this week's workouts", async ({
  onTestFinished,
}) => {
  const { show, store } = await setup("weight", 72.1);
  const goalStore = createGoalStore(store);
  const metric = await show(h(MetricView, { metric: "weight" }));
  await eventually(() => expect((control("Set goals") as HTMLButtonElement).disabled).toBe(false));
  await click(control("Set goals"));
  await fill(field("Minutes of exercise a week"), "1.5");
  await submit();
  await says(document.body, "Enter a whole number of minutes");
  await fill(field("Minutes of exercise a week"), "40");
  await submit();
  await eventually(async () => expect(await goalStore.read()).toEqual({ weeklyExercise: 40 }));
  await metric.unmount();
  // A Friday afternoon keeps the whole workout within this week.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-30T18:00:00") });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { host } = await show(h(WorkoutsView));
  await says(host, "0 of 40 min");
  await click(control("Add workout"));
  await fill(document.querySelector('[aria-label="Minutes"]') as HTMLElement, "40");
  await submit();
  await says(host, "40 of 40 min");
  expect(host.textContent).toContain("Goal reached");
  expect(
    host.querySelector('[aria-label="Weekly exercise goal"]')?.getAttribute("aria-valuenow"),
  ).toBe("100");
});

it("counts workouts in miles", async () => {
  const ui = await healthUi(ROOT);
  await saveUnits(ui.store, { distance: "mi" });
  const { host } = await ui.show(h(WorkoutsView));
  await eventually(() => control("Add workout"));
  await ui.show(h(WorkoutSheet, { onClose: vi.fn() }));
  await eventually(() =>
    expect(document.querySelector<HTMLSelectElement>('[aria-label="Distance unit"]')?.value).toBe(
      "mi",
    ),
  );
  await fill(document.querySelector('[aria-label="Minutes"]') as HTMLElement, "40");
  await fill(field("Distance (optional)"), "5");
  await submit();
  await says(host, "5 mi");
  await says(host, "8:00 /mi");
});
