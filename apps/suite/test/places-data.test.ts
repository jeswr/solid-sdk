// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex (GPT-6.1 Sol)
import { openPlacesRepository } from "@jeswr/solid-places";
import { createPodClient } from "@jeswr/storage-client";
import { expect, it, vi } from "vitest";
import { openPlaces } from "../src/apps/places/lib/data";
import { podCapabilities } from "../src/lib/session/pod-client";
import type { PodSession } from "../src/lib/session/pod-session";

vi.mock("@jeswr/storage-client", () => ({
  createPodClient: vi.fn(async () => ({ storage: "session-client" })),
}));
vi.mock("@jeswr/solid-places", () => ({ openPlacesRepository: vi.fn() }));
it.each([
  "demo",
  "solid",
  "extension",
] as const)("uses the selected %s account transport, owner and storage", async (mode) => {
  const session = {
    mode,
    fetch: vi.fn(),
    storageUrl: "https://pod.example/",
    webId: "https://pod.example/me",
  } as unknown as PodSession;
  const warn = vi.fn();
  await openPlaces(session, warn);
  const request = vi.mocked(createPodClient).mock.lastCall?.[0];
  const transport = request?.fetch as typeof session.fetch;
  expect(createPodClient).toHaveBeenCalledWith({
    fetch: mode === "demo" ? expect.any(Function) : session.fetch,
    storage: session.storageUrl,
    capabilities: podCapabilities(transport),
  });
  expect(request?.capabilities).toBe(podCapabilities(transport));
  if (mode === "demo") expect(request?.capabilities).not.toBe(podCapabilities(session.fetch));
  expect(openPlacesRepository).toHaveBeenCalledWith({
    acpDialect: "css",
    fetch: session.fetch,
    storageUrl: session.storageUrl,
    owner: session.webId,
    storage: "session-client",
    opening: { onRegistrationWarning: warn },
  });
});
it("reuses discovery on reopening the demo, but keeps its builder independent", async () => {
  const demo = {
    mode: "demo",
    storageUrl: root,
    webId: `${root}me`,
    fetch: vi.fn(),
    displayName: "Alice",
    subscribe: () => () => {},
    reset: async () => {},
  } as const;
  const made = async () => {};
  await openPlaces(demo, vi.fn());
  const builder = vi.mocked(createPodClient).mock.lastCall?.[0].capabilities;
  await openPlaces({ ...demo, made }, vi.fn());
  const view = vi.mocked(createPodClient).mock.lastCall?.[0].capabilities;
  expect(view).not.toBe(builder);
  await openPlaces({ ...demo, fetch: vi.fn(), made }, vi.fn());
  expect(vi.mocked(createPodClient).mock.lastCall?.[0].capabilities).toBe(view);
});
it("does not continue if the client cannot discover the pod", async () => {
  const before = vi.mocked(openPlacesRepository).mock.calls.length;
  vi.mocked(createPodClient).mockRejectedValueOnce(new Error("No description"));
  await expect(
    openPlaces(
      { fetch: vi.fn(), mode: "solid", storageUrl: root } as unknown as PodSession,
      vi.fn(),
    ),
  ).rejects.toThrow("No description");
  expect(vi.mocked(openPlacesRepository).mock.calls).toHaveLength(before);
});
it("propagates storage discovery failures", async () => {
  vi.mocked(openPlacesRepository).mockRejectedValueOnce(new Error("Offline"));
  await expect(
    openPlaces(
      { fetch: vi.fn(), mode: "solid", storageUrl: root } as unknown as PodSession,
      vi.fn(),
    ),
  ).rejects.toThrow("Offline");
});
// AUTHORED-BY Claude Opus 5.5
const root = "https://pod.example/";
async function demoTransport(metadata: Record<string, string>) {
  const fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.redirect === "error") return new Response(null, { headers: metadata });
    return new Response(init?.method === "OPTIONS" ? null : "<> a <#Root>.", {
      headers: { "x-solid-demo-access-control": "none", "wac-allow": 'user="read"' },
    });
  });
  await openPlaces(
    { mode: "demo", fetch, storageUrl: root, webId: `${root}me` } as unknown as PodSession,
    vi.fn(),
  );
  const transport = vi.mocked(createPodClient).mock.lastCall?.[0].fetch as typeof globalThis.fetch;
  return { fetch, transport };
}
it("reads the method and URL from a Request when the demo transport receives no init", async () => {
  const { fetch, transport } = await demoTransport({});
  const head = new Request(root, { method: "HEAD" });
  const described = await transport(head);
  expect(fetch).toHaveBeenLastCalledWith(head, undefined);
  expect(described.headers.get("link")).toBe(
    `<${root}>; rel="http://www.w3.org/ns/solid/terms#storageDescription"`,
  );
  const listed = await transport(root);
  expect(listed.headers.get("link")).toBeNull();
  await expect(listed.text()).resolves.toBe("<> a <#Root>.");
});
it("copies advertised root metadata onto OPTIONS without clearing headers the root omits", async () => {
  const { fetch, transport } = await demoTransport({ link: `<${root}.acl>; rel="acl"` });
  const options = await transport(root, { method: "OPTIONS" });
  expect(fetch).toHaveBeenLastCalledWith(root, { method: "HEAD", redirect: "error" });
  expect(options.headers.get("link")).toBe(`<${root}.acl>; rel="acl"`);
  expect(options.headers.get("wac-allow")).toBe('user="read"');
});
