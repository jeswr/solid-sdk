// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import { insights } from "@jeswr/suite-insights";
import { describe, expect, it, vi } from "vitest";
import { ensureSample as seedHealth } from "../src/apps/health/demo/sample";
import { ensureSample } from "../src/apps/insights/demo/sample";
import { availableSeries, describeFinding, notices } from "../src/apps/insights/lib/presentation";
import { loadSources } from "../src/apps/insights/lib/sources";
import { ensureSample as seedMoney } from "../src/apps/money/demo/sample";
import { ensureSample as seedMusic } from "../src/apps/music/demo/sample";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";

const now = new Date("2026-12-23T15:00:00Z");
function setup() {
  const pod = createDemoPod({ root: "https://insights.test/", latency: 0 });
  const session: PodSession = {
    mode: "demo",
    storageUrl: pod.root,
    webId: `${pod.root}profile#me`,
    displayName: "Fictional sample",
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  return { pod, session };
}
/** Everything in the pod, by address. */
const contents = (pod: ReturnType<typeof setup>["pod"]) =>
  new Map([...pod.snapshot().resources].map(([url, { body }]) => [url, String(body)]));

describe("Insights demo pod", { timeout: 90_000 }, () => {
  it("adds nothing to the samples that Health, Money and Music keep for themselves", async () => {
    const own = setup();
    await Promise.all([
      seedHealth(own.session, now),
      seedMoney(own.session, now),
      seedMusic(own.session, now),
    ]);
    const { pod, session } = setup();
    await ensureSample(session, now);
    expect([...contents(pod).keys()].sort()).toEqual([...contents(own.pod).keys()].sort());
  });
  it("has something to say about the sample", async () => {
    const { session } = setup();
    await ensureSample(session, now);
    const sources = await loadSources({ session, now, timeZone: "UTC" });
    expect(sources.find((s) => s.id === "health")?.days).toBeGreaterThanOrEqual(119);
    const series = availableSeries(sources, now, "UTC");
    const told = insights(series, { timeZone: "UTC" }).flatMap(
      (finding) => describeFinding(finding, series)?.title ?? [],
    );
    expect(told).toContain("You sleep longer the day after you walk more");
    expect(
      series.flatMap((s) => notices(s, now, "UTC", series.length)).length,
    ).toBeGreaterThanOrEqual(2);
  });
  it("never seeds real or extension sessions", async () => {
    const { session } = setup();
    const fetch = vi.fn();
    await ensureSample({ ...session, mode: "solid", fetch, publicFetch: fetch }, now);
    await ensureSample(
      { ...session, mode: "extension", fetch, publicFetch: fetch, disconnect: async () => {} },
      now,
    );
    expect(fetch).not.toHaveBeenCalled();
  });
});
