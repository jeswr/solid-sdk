// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, it, vi } from "vitest";
import { ensureSample } from "../src/apps/health/demo/sample";
import type { HealthStore } from "../src/apps/health/lib/data/metrics";
import { Opening } from "../src/apps/health/lib/data/opening";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/pod-session";
import { h, mount } from "./drive-ui-dom";
import { withoutHealthSample } from "./health-no-sample";
import { healthUi } from "./health-ui-harness";
import { countedPod, until } from "./open-round-trips";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/health",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));
const { HealthProvider, useHealth } = await import("../src/apps/health/state/health-context");
const { Dashboard } = await import("../src/apps/health/components/dashboard");

const NOW = new Date();
const isAccessRule = (request: string) => request.endsWith(".acl");
const loading = (host: Element) => host.querySelector('[aria-busy="true"]') !== null;
/** As the app does: no page until the folders are known to be private. */
function Gate() {
  const { boot } = useHealth();
  return boot.status === "ready" ? h(Dashboard) : h("p", { "aria-busy": "true" }, boot.status);
}
async function openSummary(summary: boolean) {
  const { pod, counted, session } = await countedPod(NOW.getTime());
  await ensureSample(session("demo", pod.fetch), NOW);
  counted.reset();
  const view = await mount(
    h(HealthProvider, { session: session("solid"), summary, children: h(Gate) }),
  );
  await until(() => !loading(view.host));
  const text = view.host.textContent;
  const trips = counted.trips.map((trip) => [...trip]);
  await view.unmount();
  return { text, trips };
}

it("reads the summary while the folders are checked, and shows the same", async () => {
  const early = await openSummary(true);
  const late = await openSummary(false);
  expect(early.text).toContain("Steps today");
  expect(early.text).toBe(late.text);
  expect(early.trips.length).toBeLessThanOrEqual(late.trips.length - 2);
  const all = (trips: string[][]) => trips.flat().filter((request) => !isAccessRule(request));
  // Nothing is read twice for having been read early.
  expect(all(early.trips).sort()).toEqual(all(late.trips).sort());
});

it("shows nothing of what it read when the folders can't be confirmed private", async () => {
  const root = "https://opening-refused.test/";
  const owner = `${root}profile#me`;
  const pod = createDemoPod({ root });
  await withoutHealthSample(pod.fetch, root, owner);
  const read: string[] = [];
  let refuse = true;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.endsWith(".ttl")) read.push(url);
    if (refuse && (init?.method === "PUT" || url.endsWith(".acl") || url.endsWith("/diary/")))
      return new Response(null, { status: 503 });
    return pod.fetch(input, init);
  };
  const session = {
    mode: "solid",
    webId: owner,
    displayName: "Alice",
    storageUrl: root,
    fetch,
    publicFetch: fetch,
    subscribe: () => () => {},
  } as unknown as PodSession;
  let retry = () => {};
  function Probe() {
    const { boot, retryBoot } = useHealth();
    retry = retryBoot;
    return boot.status === "ready" ? h(Dashboard) : h("p", null, boot.status);
  }
  const view = await mount(h(HealthProvider, { session, summary: true, children: h(Probe) }));
  await until(() => view.host.textContent === "error");
  expect(read.some((url) => url.includes("/observations/"))).toBe(true);
  refuse = false;
  read.length = 0;
  retry();
  await until(() => view.host.textContent.includes("Nothing recorded yet") && !loading(view.host));
  // Trying again reads again: what the refused start read is not kept.
  expect(read.some((url) => url.includes("/observations/"))).toBe(true);
  expect(view.host.textContent).toContain("Nothing logged in the last seven days.");
  await view.unmount();
});

it("hands out each early read once, and reads again after a failure", async () => {
  const pod = createDemoPod({ root: DEMO_ROOT });
  await withoutHealthSample(pod.fetch, DEMO_ROOT, DEMO_WEBID);
  let fail = false;
  const store: HealthStore = createHealthDataStore(
    async (input, init) => (fail ? new Response(null, { status: 503 }) : pod.fetch(input, init)),
    DEMO_ROOT,
    DEMO_WEBID,
  );
  const opening = new Opening();
  const fresh = vi.fn(async () => []);
  opening.start(store, NOW);
  await opening.take("doses", fresh);
  expect(fresh).not.toHaveBeenCalled();
  await opening.take("doses", fresh);
  expect(fresh).toHaveBeenCalledTimes(1);
  opening.clear();
  await opening.take("medications", fresh);
  expect(fresh).toHaveBeenCalledTimes(2);
  fail = true;
  opening.start(store);
  await opening.take("workouts", fresh);
  expect(fresh).toHaveBeenCalledTimes(3);
});

it("never renders with another account's folder check, even before the boot effect runs", async () => {
  const alice = await healthUi("https://first-health.test/");
  const bob = await healthUi(
    "https://second-health.test/",
    (pod) => async (input, init) =>
      String(input).endsWith(".acl") ? new Response(null, { status: 403 }) : pod(input, init),
  );
  const visible = new Set<string>();
  function Probe() {
    const { session, boot } = useHealth();
    if (boot.status === "ready") visible.add(session.webId);
    return h("p", null, boot.status);
  }
  const tree = (session: PodSession) =>
    h(HealthProvider, { session, summary: true, children: h(Probe) });
  const view = await mount(tree(alice.session));
  await until(() => view.host.textContent === "ready");
  await view.render(tree(bob.session));
  await until(() => view.host.textContent === "error");
  expect([...visible]).toEqual([alice.owner]);
  await view.unmount();
});
