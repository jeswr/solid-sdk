// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { writeSamples } from "../src/apps/health/lib/data/import";
import { NO_TIME } from "../src/apps/health/lib/data/metrics";
import { shift } from "../src/apps/health/lib/diary-time";
import { dayLabel, timeLabel } from "../src/apps/health/lib/format";
import { h } from "./drive-ui-dom";
import { healthUi, says } from "./health-ui-harness";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/health",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));
const { MetricView } = await import("../src/apps/health/components/metric-view");
const { Dashboard } = await import("../src/apps/health/components/dashboard");
const { MeasurementSheet } = await import("../src/apps/health/components/measurement-sheet");

it("shows the day and no time for a reading that came with a date alone", async () => {
  const { store, owner, show } = await healthUi("https://date-only.test/");
  const at = shift(new Date(), -3);
  at.setHours(12);
  const entry = {
    iri: `${store.base}observations/import#csv-1`,
    kind: "weight",
    value: 71,
    at,
    source: "home.csv",
    note: NO_TIME,
  } as const;
  await writeSamples(store, [entry], owner, () => {});
  for (const view of [h(Dashboard), h(MetricView, { metric: "weight" })]) {
    const { host, unmount } = await show(view);
    await says(host, dayLabel(at, new Date()));
    expect(host.textContent).toContain("71 kg");
    expect(host.textContent).not.toContain(timeLabel(at));
    await unmount();
  }
  await show(h(MeasurementSheet, { metric: "weight", editing: [entry], onClose: () => {} }));
  await says(document.body, "No time was recorded for this reading, so noon stands in for it.");
});
