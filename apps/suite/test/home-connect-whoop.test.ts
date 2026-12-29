// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
import { createMemoryPod, TEST_POD_ROOT, TEST_WEBID } from "@jeswr/pod-connectors/testing";
import { parseObservations } from "@jeswr/solid-health";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { typedViewData } from "../src/components/typed-view-data";
import { act, h, mount } from "./drive-ui-dom";

let session: { webId: string; storageUrl: string; fetch: typeof fetch };
let pod: ReturnType<typeof createMemoryPod>;
vi.mock("../src/apps/home/components/home-app", () => ({ useHomeSession: () => session }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn() }),
}));

// Exercise the Tier B flow with its real adapter made available by the host.
vi.mock("../src/apps/home/components/connect/config", async (original) => {
  const config = await original<typeof import("../src/apps/home/components/connect/config")>();
  const { catalogue } = await import("../src/apps/home/lib/connect/catalogue");
  return {
    ...config,
    entries: catalogue(config.registry, true).map((entry) =>
      entry.id === "garmin" ? { ...entry, status: "demo" } : entry,
    ),
  };
});

import { ConnectFlow } from "../src/apps/home/components/connect/flow";

beforeEach(() => {
  localStorage.clear();
  pod = createMemoryPod();
  session = { webId: TEST_WEBID, storageUrl: TEST_POD_ROOT, fetch: pod.fetch };
});
afterEach(() => vi.restoreAllMocks());
it("reads a WHOOP export without any set-up by this site", async () => {
  const { host } = await mount(h(ConnectFlow, { service: "whoop" }));
  const input = host.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error("Missing WHOOP export input");
  expect(input.accept).toContain(".zip");
  expect(host.textContent).toContain("Data Export");
  const text =
    "Sleep onset,Wake onset,Asleep duration (min)\n2026-06-07T22:00:00Z,2026-06-08T06:00:00Z,450";
  Object.defineProperty(input, "files", { value: [new File([text], "sleeps.csv")] });
  await act(() => input.dispatchEvent(new Event("change", { bubbles: true })));
  await vi.waitFor(() =>
    expect(host.querySelector(".hm-connect-result h2")?.textContent).toMatch(
      /Added .*Body & Health/,
    ),
  );
  const saved = Object.keys(localStorage)
    .filter((key) => key.includes("whoop"))
    .map((key) => localStorage.getItem(key))
    .join("\n");
  expect(saved).toContain('"mode":"file"');
  const data = pod.dataset(`${TEST_POD_ROOT}integrations/whoop/health/observations/2026-06.ttl`);
  const [reading] = parseObservations(data);
  if (!reading) throw new Error("Missing sleep reading");
  const card = await typedViewData(data, reading.id, {
    locale: "en-US",
    timeZone: "Asia/Tokyo",
    includeRawData: false,
  });
  expect(card.title).toBe("Asleep duration");
  expect(card.properties.slice(0, 3)).toEqual([
    { key: "reading", label: "Reading", values: ["7 h 30 min"] },
    { key: "measured", label: "Measured", values: [expect.stringContaining("Jun 8, 2026")] },
    { key: "source", label: "Source", values: ["WHOOP"] },
  ]);
  expect(card.rawData).toBeUndefined();
});
