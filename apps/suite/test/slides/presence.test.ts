// AUTHORED-BY GPT-6.3 Astra
import { mkdirSync, writeFileSync } from "node:fs";
import { useRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PodSession } from "@/lib/session/pod-session";
import { FakeRelay } from "../../../../packages/y-solid/src/testRelay";
import { makeStorage, withRealtime } from "../../../../packages/y-solid/src/testStorage";
import { SlideCursors, useSlideRoom } from "../../src/apps/slides/components/slide-presence";
import { act, h, mount } from "../drive-ui-dom";

const service = vi.hoisted(() => ({
  liveServices: vi.fn(),
  allowed: false,
  change: () => {},
  stop: async (_account: unknown) => {},
}));
vi.mock("@/lib/live/services", () => ({ liveServices: service.liveServices }));
vi.mock("@/shell/environment", () => ({ useSuiteEnvironment: () => ({ SUITE_TEST_CAPS: {} }) }));
vi.mock("@/shell/session/sign-out-cleanup", () => ({
  onBeforeSignOut: (listener: typeof service.stop) => {
    service.stop = listener;
    return () => {};
  },
}));
vi.mock("@/lib/other-pods/agreements", () => ({
  isAllowed: () => service.allowed,
  onAgreementsChange: (listener: () => void) => {
    service.change = listener;
    return () => {};
  },
}));
const url = "https://pod.example/slides/one.ttl";
const instance = "2026-12-23T10:01:42.000Z";
const author = (name: string) =>
  ({
    webId: `https://pod.example/${name}#me`,
    mode: "solid",
    displayName: name,
    storageUrl: "https://pod.example/",
    active: vi.fn(() => true),
  }) as unknown as PodSession;
const objects = ["a", "b", "c"].map((id, i) => ({
  id,
  x: 80 + i * 302,
  y: 230,
  width: 180,
  height: 112,
  text: "Private words",
  ...(i < 2 ? { group: "together" } : {}),
}));
let relay: FakeRelay;
let session: PodSession;
let offer: Awaited<ReturnType<typeof makeStorage>>["storage"];
beforeEach(async () => {
  relay = new FakeRelay();
  vi.stubGlobal("WebSocket", relay.socketClass);
  session = author("Writer");
  offer = withRealtime((await makeStorage()).storage, relay.endpoint);
  service.liveServices.mockReset().mockResolvedValue({ storage: offer, fetch: relay.fetch });
  service.allowed = false;
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
});
afterEach(() => relay.destroy());

function Paper({
  account,
  slide = "first",
  selected = [],
  own = true,
  enabled = true,
  created = instance,
}: {
  account: PodSession;
  slide?: string;
  selected?: string[];
  own?: boolean;
  enabled?: boolean;
  created?: string;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const connection = useSlideRoom(account, enabled ? url : undefined, created, own);
  return h(
    "div",
    { ref: stage },
    connection && h(SlideCursors, { connection, stage, slide, objects, selected, height: 540 }),
  );
}
const sheet = (props: Partial<Parameters<typeof Paper>[0]> = {}) =>
  h(Paper, { account: session, ...props });
const settle = async () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });

it("shows another editor's pointer and grouped selection on the same slide only", async () => {
  const viewer = await mount(sheet());
  const other = author("River");
  const editor = await mount(sheet({ account: other, selected: ["a", "b"] }));
  await settle();
  expect(service.liveServices).toHaveBeenCalledWith(session, expect.anything(), url);
  expect(relay.openSockets()).toHaveLength(2);
  const frame = () => viewer.host.querySelectorAll<HTMLElement>(".sld-peer-frame");
  expect(frame()).toHaveLength(1);
  expect(frame()[0]?.style.width).toBe(`${48200 / 960}%`);
  expect(viewer.host.querySelector('[role="status"]')?.textContent).toContain(
    "River selected 2 objects",
  );
  const paper = editor.host.firstElementChild as HTMLElement;
  vi.spyOn(paper, "getBoundingClientRect").mockReturnValue({
    left: 5,
    top: 10,
    width: 400,
    height: 200,
  } as DOMRect);
  await act(async () => {
    paper.dispatchEvent(new MouseEvent("pointermove", { clientX: 305, clientY: 110 }));
    await new Promise((resolve) => setTimeout(resolve, 70));
  });
  const point = viewer.host.querySelector<HTMLElement>(".sld-peer-point");
  expect(point?.style.left).toBe("75%");
  expect(point?.style.top).toBe("50%");
  expect(point?.textContent).toBe("River");
  // An optional visual review fixture from the receiving editor. The demo pod has no relay.
  if (process.env.SLIDES_SCREENSHOTS) {
    const folder = new URL("../../../../artifacts/slides-check/", import.meta.url);
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      new URL("presence.html", folder),
      viewer.host.querySelector(".sld-peers")?.outerHTML ?? "",
    );
  }
  const sent = [...relay.room(url).awareness.getStates().values()];
  expect(sent).toContainEqual({
    user: { webId: other.webId, name: "River" },
    instance,
    slide: "first",
    cursor: { x: 0.75, y: 0.5 },
    selected: ["a", "b"],
  });
  expect(JSON.stringify(sent)).not.toContain("Private words");
  await act(async () => {
    paper.dispatchEvent(new MouseEvent("pointerleave"));
  });
  expect(viewer.host.querySelector("svg")).toBeNull();
  await editor.render(sheet({ account: other, slide: "second", selected: ["c"] }));
  expect(frame()).toHaveLength(0);
  expect(viewer.host.textContent).toContain("River left");
  await viewer.render(sheet({ slide: "second" }));
  expect(frame()).toHaveLength(1);
  expect(relay.ticketRequests).toBe(2);
  await viewer.render(sheet({ slide: "second", created: "later" }));
  expect(frame()).toHaveLength(0);
  await viewer.render(sheet({ slide: "second", enabled: false }));
  expect(relay.openSockets()).toHaveLength(1);
  await editor.unmount();
  expect(relay.openSockets()).toHaveLength(0);
});
it("keeps relay messages on the correct deck, with plain names and known object ids", async () => {
  const viewer = await mount(sheet());
  await settle();
  const remote = relay.room(url).awareness;
  const user = { webId: "https://other.example/me", name: "Sky\u202e <img>" };
  const peer = { user, instance, slide: "first", selected: ["c"], cursor: { x: 0, y: 1 } };
  for (const state of [
    { ...peer, user: { ...user, webId: "file:///example" } },
    { ...peer, user: { ...user, webId: session.webId } },
    { ...peer, instance: "other" },
    { ...peer, slide: "other" },
    { ...peer, selected: 0 },
    { ...peer, selected: [{}] },
    { ...peer, selected: Array(101).fill("a") },
    { ...peer, selected: ["missing"], cursor: { x: -1, y: 2 } },
  ]) {
    await act(async () => remote.setLocalState(state));
    expect(viewer.host.querySelector(".sld-peer")).toBeNull();
  }
  await act(async () => remote.setLocalState(peer));
  expect(viewer.host.querySelector("bdi")?.textContent).toBe("Sky <img>");
  expect(viewer.host.querySelector("img")).toBeNull();
  expect(viewer.host.querySelectorAll(".sld-peer-frame")).toHaveLength(1);
  await act(async () => relay.dropAll(4403));
  expect(viewer.host.querySelector(".sld-peer")).toBeNull();
});
it("sends nothing without a relay, a saved editable deck and an active account", async () => {
  service.liveServices.mockResolvedValue({
    storage: (await makeStorage()).storage,
    fetch: relay.fetch,
  });
  const view = await mount(sheet({ enabled: false }));
  await view.render(sheet({ own: false }));
  await view.render(sheet({ account: { ...session, active: () => false } }));
  expect(service.liveServices).not.toHaveBeenCalled();
  await view.render(sheet());
  await settle();
  expect(service.liveServices).toHaveBeenCalledOnce();
  expect(relay.ticketRequests).toBe(0);
  expect(view.host.querySelector(".sld-peers")).toBeNull();
});
it("stops when access is withdrawn or the account signs out, including during discovery", async () => {
  const wait = Promise.withResolvers<unknown>();
  service.liveServices.mockReturnValueOnce(wait.promise);
  service.allowed = true;
  const view = await mount(sheet({ own: false }));
  await settle();
  service.allowed = false;
  await act(async () => {
    service.change();
    wait.resolve({ storage: offer, fetch: relay.fetch });
  });
  expect(relay.ticketRequests).toBe(0);
  await view.render(sheet());
  await settle();
  expect(relay.openSockets()).toHaveLength(1);
  await act(async () => service.stop({ ...session, kind: session.mode }));
  expect(relay.openSockets()).toHaveLength(0);
});
it("stays out after a refused ticket, including when the slide changes", async () => {
  relay.ticketResponses.push(() => new Response(null, { status: 403 }));
  const view = await mount(sheet());
  await settle();
  await view.render(sheet({ slide: "other", selected: ["a"] }));
  await settle();
  expect(relay.ticketRequests).toBe(1);
  expect(relay.openSockets()).toHaveLength(0);
  expect(view.host.textContent).toBe("");
});
