// AUTHORED-BY Claude Opus 5.6
import { afterEach, expect, it, vi } from "vitest";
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
