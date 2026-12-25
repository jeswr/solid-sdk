// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { loadMeasurements } from "../src/apps/health/lib/data/metrics";
import type { MetricKind } from "../src/apps/health/lib/model";
import { act, click, h } from "./drive-ui-dom";
import { control, eventually, field, fill, healthUi, says } from "./health-ui-harness";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/health",
  useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock("../src/apps/health/components/health-app", () => ({ useMeasurement: () => vi.fn() }));
const { MeasurementSheet } = await import("../src/apps/health/components/measurement-sheet");
const { MetricView } = await import("../src/apps/health/components/metric-view");
const { Dashboard } = await import("../src/apps/health/components/dashboard");
const { ExportView } = await import("../src/apps/health/components/export-view");

const ROOT = "https://more-measures.test/";
const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const alerts = () =>
  [...document.querySelectorAll('[role="dialog"] [role="alert"]')]
    .map(({ textContent }) => textContent)
    .join("");
const save = () =>
  act(async () =>
    document
      .querySelector('[role="dialog"] form')
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
async function open(metric: "height" | "glucose" | "temperature" | "oxygen" | "weight") {
  const ui = await healthUi(ROOT);
  const onClose = vi.fn();
  await ui.show(h(MeasurementSheet, { metric, onClose }));
  await eventually(() => field("Unit"));
  const stored = async () =>
    (await loadMeasurements(ui.store, { start: ago(40), end: ago(-1) })).map(({ kind, value }) => [
      kind,
      Math.round(value * 1000) / 1000,
    ]);
  return { ...ui, onClose, stored };
}

it("takes a height in feet and inches", async () => {
  const { stored, onClose } = await open("height");
  await fill(field("Unit"), "ft");
  await fill(field("Feet"), "5");
  await fill(field("Inches"), "13");
  await save();
  await eventually(() => expect(alerts()).toContain("Enter inches from 0 up to 12"));
  await fill(field("Inches"), "11");
  await save();
  await eventually(() => expect(onClose).toHaveBeenCalled());
  expect(await stored()).toEqual([["height", 180.34]]);
});
it("takes a weight in stones and pounds, with the pounds left out when there are none", async () => {
  const { stored, onClose } = await open("weight");
  await fill(field("Unit"), "st");
  await fill(field("Stones"), "11");
  await save();
  await eventually(() => expect(onClose).toHaveBeenCalled());
  expect(await stored()).toEqual([["weight", 69.853]]);
});
it.each([
  ["glucose", "mg/dL", "110", 6.106],
  ["temperature", "[degF]", "98.6", 37],
  ["oxygen", "%", "97", 97],
] as const)("takes %s in %s", async (metric, unit, typed, expected) => {
  const { stored, onClose } = await open(metric);
  await fill(field("Unit"), unit);
  await fill(field("Value"), typed);
  await save();
  await eventually(() => expect(onClose).toHaveBeenCalled());
  expect(await stored()).toEqual([[metric, expected]]);
});
it("asks before it saves a height that somebody can hardly have", async () => {
  const { onClose, stored } = await open("height");
  await fill(field("Unit"), "ft");
  await fill(field("Feet"), "9");
  await save();
  await eventually(() => expect(alerts()).toContain("9 ft 0 in is unusual. Save anyway?"));
  expect(onClose).not.toHaveBeenCalled();
  await save();
  await eventually(() => expect(onClose).toHaveBeenCalled());
  expect(await stored()).toEqual([["height", 274.32]]);
});

async function filled() {
  const ui = await healthUi(ROOT);
  const readings: [MetricKind, number, number][] = [
    ["glucose", 5.6, 1],
    ["glucose", 6.4, 2],
    ["glucose", 5.4, 3],
    ["glucose", 5, 8],
    ["glucose", 5, 9],
    ["glucose", 5, 10],
    ["oxygen", 97, 1],
  ];
  for (const [index, [kind, value, days]] of readings.entries())
    await ui.store.addObservation(`r${index}-${kind}`, {
      kind,
      value,
      at: ago(days),
      source: "Test",
    });
  return ui;
}
const card = (id: string) => document.querySelector(`[data-testid="health-card-${id}"]`);
it("has a card on the summary for what was recorded, and for nothing else that is new", async () => {
  const { show } = await filled();
  const { host } = await show(h(Dashboard));
  await eventually(() => expect(card("glucose")?.textContent).toContain("5.6 mmol/L"));
  expect(card("glucose")?.textContent).toContain("0.8 mmol/L higher than the week before");
  expect(card("oxygen")?.textContent).toContain("97 %");
  expect(card("oxygen")?.textContent).not.toMatch(/week before|compare weeks/);
  expect(card("temperature")).toBeNull();
  expect(card("height")).toBeNull();
  // What everybody has seen until now keeps its place, recorded or not.
  expect(card("weight")).not.toBeNull();
  expect(host.textContent).not.toContain("NaN");
});
it("gives each a page of its own", async () => {
  const { show } = await filled();
  const { host } = await show(h(MetricView, { metric: "oxygen" }));
  await says(host, "Latest: 97%");
  await click(control("Show as table"));
  expect([...host.querySelectorAll("td")].map(({ textContent }) => textContent)).toEqual(["97"]);
  expect(host.querySelector("caption")?.textContent).toBe("Day by day, in %");
});
it("puts them in the summary for an appointment, unless they are left out", async () => {
  const { show } = await filled();
  const { host } = await show(h(ExportView));
  await says(host, "Other readings");
  const rows = [...host.querySelectorAll(".hlt-visit tbody tr")].map(
    ({ textContent }) => textContent,
  );
  expect(rows).toEqual([
    expect.stringMatching(/^Blood glucose5\.4 mmol\/L5 mmol\/L to 6\.4 mmol\/L65\.6 mmol\/L on /),
    expect.stringMatching(/^Blood oxygen97%97%197% on /),
  ]);
  const choice = [...host.querySelectorAll("label")].find(({ textContent }) =>
    textContent?.startsWith("Blood glucose, temperature"),
  );
  await click(choice?.querySelector("input") as HTMLElement);
  expect(host.textContent).not.toContain("Other readings");
});
