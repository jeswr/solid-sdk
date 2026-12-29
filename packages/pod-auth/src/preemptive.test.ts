// AUTHORED-BY Claude Opus 5.6
import { afterEach, expect, test, vi } from "vitest";
import { createPodAuth } from "./index.js";
import { createMemoryStore, createMockOp } from "./testing.js";
import type { PodAuthOptions } from "./types.js";

afterEach(() => vi.unstubAllGlobals());

/** A pod whose resources are publicly readable, as Community Solid Server makes every pod root. */
function fixture(extra: Partial<PodAuthOptions> = {}) {
  const op = createMockOp({ refreshTokens: true });
  const pod: { url: string; auth: string | null }[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (request.url !== `${op.root}public`) return await op.fetch(request);
    const auth = request.headers.get("authorization");
    pod.push({ url: request.url, auth });
    return new Response(null, {
      headers: { "WAC-Allow": auth ? 'user="read write control"' : 'user="read"' },
    });
  });
  const options: PodAuthOptions = {
    clientId: op.clientId,
    redirectUri: op.redirectUri,
    storage: { sessions: createMemoryStore(), caches: createMemoryStore() },
    ui: { getWebId: vi.fn(async () => op.webId!), getCode: vi.fn(op.getCode) },
    ...extra,
  };
  return { op, pod, options, auth: createPodAuth(options) };
}

test("the owner of a publicly readable pod is recognised only with preemptive credentials", async () => {
  const reactive = fixture();
  await reactive.auth.login({ webId: reactive.op.webId! });
  const visitor = await reactive.auth.fetch(`${reactive.op.root}public`);
  expect(visitor.headers.get("WAC-Allow")).toBe('user="read"');

  const { auth, op, pod } = fixture({ preemptive: true });
  await auth.login({ webId: op.webId! });
  const owner = await auth.fetch(`${op.root}public`);
  expect(owner.headers.get("WAC-Allow")).toBe('user="read write control"');
  expect(pod).toHaveLength(1);
  expect(pod[0]!.auth).toMatch(/^DPoP /);
});

test("account-bound and non-interactive fetches, and a restored session, are preemptive too", async () => {
  const first = fixture({ preemptive: true });
  const identity = await first.auth.login({ webId: first.op.webId! });
  await first.auth.nonInteractiveFetch(`${first.op.root}public`);
  await first.auth.fetchFor(identity)(`${first.op.root}public`);
  const again = createPodAuth(first.options);
  expect(await again.restore()).not.toBeNull();
  await again.fetch(`${first.op.root}public`);
  expect(first.pod).toHaveLength(3);
  for (const { auth } of first.pod) expect(auth).toMatch(/^DPoP /);
});

test("before login, after logout and outside the storage nothing is preempted or prompted", async () => {
  const { auth, op, pod, options } = fixture({ preemptive: true });
  await auth.fetch(`${op.root}public`);
  await auth.login({ webId: op.webId! });
  const prompts = vi.mocked(options.ui.getCode).mock.calls.length;
  await auth.logout();
  await auth.fetch(`${op.root}public`);
  expect(pod.map((request) => request.auth)).toEqual([null, null]);
  expect(options.ui.getCode).toHaveBeenCalledTimes(prompts);
});

test("preemptive must be a boolean", () => {
  expect(() => fixture({ preemptive: "yes" as unknown as boolean })).toThrow(TypeError);
});
