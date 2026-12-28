// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import {
  forgetPodDescription,
  openPodClient,
  sharePodDescription,
} from "../src/lib/session/pod-client";

const storageUrl = "https://pod.example/ana/";
const acl = `${storageUrl}.acl`;
/** A Community Solid Server pod root, as far as discovery asks. `broken` makes the ACL HEAD fail. */
function pod(state: { broken?: boolean; down?: boolean } = {}) {
  const asked: string[] = [];
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    init?.signal?.throwIfAborted();
    const url = String(input instanceof Request ? input.url : input);
    asked.push(`${init?.method ?? "GET"} ${url}`);
    await new Promise((resolve) => setTimeout(resolve, 1));
    if (state.down) return new Response(null, { status: 503 });
    if (url === acl) return new Response(null, { status: state.broken ? 503 : 200 });
    if (url.endsWith("/.well-known/solid"))
      return new Response("", { headers: { "content-type": "text/turtle" } });
    if (init?.method === "OPTIONS") return new Response(null, { status: 204 });
    return new Response(null, {
      headers: [
        ["link", '<http://www.w3.org/ns/pim/space#Storage>; rel="type"'],
        ["link", `<${acl}>; rel="acl"`],
        [
          "link",
          '<https://pod.example/.well-known/solid>; rel="http://www.w3.org/ns/solid/terms#storageDescription"',
        ],
      ],
    });
  });
  return { fetch, asked };
}

it("asks the pod to describe itself once for checks that start together", async () => {
  const { fetch, asked } = pod();
  const session = { fetch, storageUrl };
  const pods = await Promise.all([openPodClient(session), openPodClient(session)]);
  for (const { features } of pods) expect(features.accessControl.detail.model).toBe("wac");
  expect(asked).toEqual([...new Set(asked)]);
  const before = asked.length;
  await openPodClient(session);
  expect(asked).toHaveLength(before);
});

it("shares the signed-in account's discovery with Home and Permissions", async () => {
  const { discoverCaps } = await import("../src/apps/home/state/caps");
  const { fetch, asked } = pod();
  vi.stubGlobal("navigator", { onLine: true });
  try {
    await openPodClient({ fetch, storageUrl });
    const before = [...asked];
    const caps = await discoverCaps({
      fetch,
      storageUrl,
      webId: `${storageUrl}profile/card#me`,
      mode: "solid",
    });
    expect(caps?.storage.features.accessControl.detail.model).toBe("wac");
    expect(asked).toEqual(before);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("shares the answer between the apps of one account, and with nobody else", async () => {
  const account = {};
  const [first, second, other] = [pod(), pod(), pod()];
  for (const { fetch } of [first, second]) sharePodDescription(fetch, account);
  sharePodDescription(other.fetch, {});
  await openPodClient({ fetch: first.fetch, storageUrl });
  await openPodClient({ fetch: second.fetch, storageUrl });
  await openPodClient({ fetch: other.fetch, storageUrl });
  expect(first.asked).not.toHaveLength(0);
  expect(second.asked).toHaveLength(0);
  expect(other.asked).toEqual(first.asked);
});

it("learns afresh once an account's saved answers turned out to be outdated", async () => {
  const account = {};
  const [first, second] = [pod(), pod()];
  sharePodDescription(first.fetch, account);
  await openPodClient({ fetch: first.fetch, storageUrl });
  forgetPodDescription(account);
  sharePodDescription(second.fetch, account);
  await openPodClient({ fetch: second.fetch, storageUrl });
  expect(second.asked).toEqual(first.asked);
});

it("asks again after an answer that left the access rules unknown", async () => {
  const state = { broken: true };
  const { fetch } = pod(state);
  expect((await openPodClient({ fetch, storageUrl })).features.accessControl.state).toBe("unknown");
  state.broken = false;
  const { features } = await openPodClient({ fetch, storageUrl });
  expect(features.accessControl.detail.model).toBe("wac");
});

it("lets whoever waited for a failed discovery make its own", async () => {
  const state = { down: true };
  const { fetch } = pod(state);
  const first = openPodClient({ fetch, storageUrl });
  const second = openPodClient({ fetch, storageUrl });
  await expect(first).rejects.toThrow();
  state.down = false;
  await expect(second).resolves.toBeDefined();
});

it("asks nothing for a caller that has already given up", async () => {
  const { fetch, asked } = pod();
  const signal = AbortSignal.abort(new Error("gave up"));
  void openPodClient({ fetch, storageUrl }, { send: () => new Promise(() => {}) });
  await expect(openPodClient({ fetch, storageUrl }, { signal })).rejects.toThrow("gave up");
  expect(asked).toEqual([]);
});

it("stops waiting for another check's discovery when its own caller gives up", async () => {
  const { fetch } = pod();
  const stalled: typeof globalThis.fetch = () => new Promise(() => {});
  void openPodClient({ fetch, storageUrl }, { send: stalled });
  const controller = new AbortController();
  const waiting = openPodClient({ fetch, storageUrl }, { signal: controller.signal });
  controller.abort(new Error("gave up"));
  await expect(waiting).rejects.toThrow("gave up");
});
