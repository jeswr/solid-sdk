// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, it, vi } from "vitest";
import { createGoalStore } from "../src/apps/health/lib/data/goals";
import { writeSamples } from "../src/apps/health/lib/data/import";
import type { Measurement } from "../src/apps/health/lib/model";
import { click, h } from "./drive-ui-dom";
import { control, eventually, healthUi, says } from "./health-ui-harness";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/health/m/weight",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));
const { MetricView } = await import("../src/apps/health/components/metric-view");

const ROOT = "https://earlier.test/";
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
const weight = (days: number, value: number): Measurement => ({
  iri: `${ROOT}x#w${days}`,
  kind: "weight",
  value,
  at: daysAgo(days),
  source: "Scales",
});

// Health stopped at a year: older readings, imported or not, couldn't be seen at all.
it("goes back to readings from years ago, and forward again", async () => {
  const { store, owner, show } = await healthUi(ROOT);
  await writeSamples(store, [weight(1, 71), weight(40, 72), weight(800, 80)], owner, () => {});
  const page = await show(h(MetricView, { metric: "weight" }));
  await says(page.host, "Latest: 71 kg");
  const later = () => control("Later") as HTMLButtonElement;
  expect(later().disabled).toBe(true);
  await click(control("Earlier"));
  await says(page.host, "Last in this period: 72 kg");
  expect(page.host.textContent).not.toContain("71 kg");
  expect(page.host.querySelector("svg[role=group]")?.getAttribute("aria-label")).toMatch(
    /^Weight, each day, .+ – .+\./,
  );
  // Another range starts from today again.
  await click(control("Year"));
  await says(page.host, "Latest: 71 kg");
  await click(control("Earlier"));
  await says(page.host, "No readings in this range");
  await click(control("Earlier"));
  await says(page.host, "80 kg");
  const year = String(daysAgo(800).getFullYear());
  expect(page.host.querySelector('[aria-label="Period"] [role=status]')?.textContent).toContain(
    year,
  );
  await click(later());
  await click(later());
  await says(page.host, "Latest: 71 kg");
  await eventually(() => expect(later().disabled).toBe(true));
});

it("keeps empty months blank for a sparse year and shows a target beyond all the weights", async () => {
  const { store, owner, show } = await healthUi(ROOT);
  await writeSamples(store, [weight(3, 80), weight(16, 81)], owner, () => {});
  await createGoalStore(store).save({ weight: 68.5 }, { create: true });
  const { host } = await show(h(MetricView, { metric: "weight" }));
  await says(host, "Target weight 68.5 kg");
  await click(control("Year"));
  await says(host, "Readings from");
  const svg = host.querySelector("svg.hlt-chart") as SVGSVGElement;
  const first = svg.querySelector("circle") as SVGCircleElement;
  const width = Number(svg.getAttribute("viewBox")?.split(" ")[2]);
  expect(Number(first.getAttribute("cx"))).toBeGreaterThan(width * 0.75);
  const goal = svg.querySelector(".hlt-chart-goal");
  expect(goal).toBeTruthy();
  expect(Number(goal?.getAttribute("y1"))).toBeGreaterThan(Number(first.getAttribute("cy")));
  expect(Number(goal?.getAttribute("y1"))).toBeLessThanOrEqual(218);
  expect(svg.getAttribute("aria-label")).toContain("Target weight 68.5 kg");
});

it.each([
  "steps",
  "sleep",
] as const)("counts %s goal days from one source and keeps missing days visible", async (kind) => {
  const { store, owner, show } = await healthUi(ROOT);
  const target = kind === "steps" ? 6000 : 7.5 * 3600;
  const reading = (days: number, value: number, source = "Watch"): Measurement => ({
    ...weight(days, value),
    kind,
    iri: `${ROOT}#${source}-${days}`,
    source,
  });
  await writeSamples(
    store,
    [
      ...[1, 2, 3, 4, 5].map((day) => reading(day, target)),
      reading(6, target * 0.6),
      reading(6, target * 0.6, "Phone"),
    ],
    owner,
    () => {},
  );
  await createGoalStore(store).save({ [kind]: target }, { create: true });
  const { host } = await show(h(MetricView, { metric: kind }));
  await click(control("Week"));
  await says(host, "Reached on 5 of 7 days");
  expect(host.textContent).toContain("1 day without readings");
  const chart = host.querySelector("svg.hlt-chart") as SVGSVGElement;
  expect(chart.querySelector(".hlt-chart-goal")).toBeTruthy();
  expect(chart.getAttribute("aria-label")).toContain(
    kind === "steps" ? "6,000 steps" : "7 h 30 min",
  );
  await click(control("Year"));
  await says(host, "Reached on 5 of 365 days");
  await click(control("Show as table"));
  expect(host.textContent).toContain("Reached on 5 of 365 days");
});

const night = (days: number, hour: number, hours: number): Measurement => {
  const at = daysAgo(days);
  at.setHours(hour, 0, 0, 0);
  return {
    iri: `${ROOT}x#apple-${days}-${hour}`,
    kind: "sleep",
    value: hours * 3600,
    at,
    source: "Watch",
  };
};
// The last evening's hour before midnight stood as a night of its own, one more than the period has.
it("gives an earlier period of sleep whole nights only", async () => {
  const root = "https://earlier-sleep.test/";
  const { store, owner, show } = await healthUi(root);
  const nights = Array.from({ length: 16 }, (_, days) => [
    // Asleep by 21:00, awake, and asleep again after midnight.
    night(days + 1, 21, 1),
    night(days, 1, 7),
  ]);
  await writeSamples(store, nights.flat(), owner, () => {});
  const page = await show(h(MetricView, { metric: "sleep" }));
  await eventually(() => control("Week"));
  await click(control("Week"));
  await click(control("Earlier"));
  await says(page.host, "Daily average8 hLowest day8 hHighest day8 h");
  await click(control("Show as table"));
  await eventually(() => expect(page.host.querySelectorAll("tbody tr")).toHaveLength(7));
  await page.unmount();
});
