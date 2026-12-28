// AUTHORED-BY Claude Opus 5.6
import { NS } from "@jeswr/suite-vocab";
import { DataFactory } from "n3";
import { it, vi } from "vitest";
import { addMeasurement, emptyHealthDocument } from "../src/apps/health/lib/model";
import { Observation } from "../src/apps/health/lib/model/model";
import { h } from "./drive-ui-dom";
import { healthUi, says } from "./health-ui-harness";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/health",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));
const { MetricView } = await import("../src/apps/health/components/metric-view");
const { Dashboard } = await import("../src/apps/health/components/dashboard");

/** Weights that another app stored an hour ago, each in the unit given. */
async function setup(weights: readonly (readonly [value: number, unit: string, code: string])[]) {
  const { store, show } = await healthUi("https://units-ui.test/");
  const document = emptyHealthDocument();
  const at = new Date(Date.now() - 3_600_000);
  const path = `observations/${at.toISOString().slice(0, 7)}.ttl`;
  for (const [index, [value, unit, code]] of weights.entries()) {
    const iri = `${store.base}${path}#w${index}`;
    addMeasurement(document, { iri, kind: "weight", value, at, source: "Scales" });
    const observation = new Observation(iri, document, DataFactory);
    observation.unit = `${NS.UNIT}${unit}`;
    observation.unitCode = code;
  }
  await store.write(path, document, { create: true });
  return show;
}

it("shows a weight stored in pounds in kilograms, and says what it can't show", async () => {
  const show = await setup([
    [180, "LB", "[lb_av]"],
    [1, "FURLONG", "[fur_us]"],
  ]);
  const summary = await show(h(Dashboard));
  await says(summary.host, "81.6 kg");
  await says(summary.host, "One reading isn't shown.");
  await summary.unmount();
  const page = await show(h(MetricView, { metric: "weight" }));
  await says(page.host, "81.6 kg");
  await says(page.host, "One reading isn't shown. Another app saved it in a unit");
});

it("says so when nothing on the page can be shown", async () => {
  const show = await setup([
    [1, "FURLONG", "[fur_us]"],
    [2, "FURLONG", "[fur_us]"],
  ]);
  const page = await show(h(MetricView, { metric: "weight" }));
  await says(page.host, "No readings to show in this range");
  await says(page.host, "2 readings aren't shown.");
});
