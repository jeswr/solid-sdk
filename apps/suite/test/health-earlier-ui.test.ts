// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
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
