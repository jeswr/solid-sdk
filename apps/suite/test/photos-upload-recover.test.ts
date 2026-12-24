// AUTHORED-BY Claude Opus 5.6
// What a later visit does with an upload that an earlier one began, against the demo pod.
import { expect, it, vi } from "vitest";
import { uploadWork } from "../src/apps/photos/state/upload-work";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";

const encoder = vi.hoisted(() => ({
  dimensions: async () => ({ width: 160, height: 100 }),
  stripLocation: async () => new Blob(["bare"], { type: "image/png" }),
  thumbnail: async () => new Blob(["thumb"], { type: "image/webp" }),
}));
vi.mock("../src/apps/photos/lib/browser/encoder", async (load) => ({
  ...(await load<object>()),
  browserEncoder: encoder,
}));
const ROOT = "https://recover.demo.pod/";
const ITEM = `${ROOT}photos/items/one.ttl`;
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);
function setup() {
  const pod = createDemoPod({ root: ROOT });
  /** The status that the pod answers instead, for a request that this names. */
  const fails = { status: 0, when: (_url: string, _method: string) => false };
  const session = {
    mode: "demo",
    webId: `${ROOT}profile#me`,
    storageUrl: ROOT,
    displayName: "Me",
    fetch: async (input, init) =>
      fails.when(String(input), init?.method ?? "GET")
        ? new Response(null, { status: fails.status })
        : pod.fetch(input, init),
    subscribe: () => () => {},
    reset: async () => {},
  } satisfies PodSession;
  const refused = new Set<string>();
  const checked: string[] = [];
  /** Each visit has its own memory of what it sent. */
  const visit = () =>
    uploadWork({
      session,
      options: { verifyDestination: async () => true },
      verifyDestination: async () => true,
      confirmWrite: async (url) => {
        checked.push(url);
        return ![...refused].some((part) => url.includes(part));
      },
      photos: async () => [],
    });
  const send = (work: ReturnType<typeof visit>, stripLocation: boolean) =>
    work.upload(
      {
        id: "one",
        name: "a.png",
        original: new Blob([PNG], { type: "image/png" }),
        stripLocation,
        added: new Date("2026-12-24T10:00:00Z"),
      },
      () => {},
    );
  const has = async (url: string) => (await pod.fetch(url, { method: "HEAD" })).ok;
  const original = async () => (await pod.fetch(`${ROOT}photos/originals/one.png`)).text();
  return { visit, send, has, original, refused, checked, fails };
}

it("counts a photo that arrived as uploaded only once all of it is confirmed private", async () => {
  // The next visit only asked whether it could be read, and dropped the warning.
  const s = setup();
  expect(await s.send(s.visit(), false)).toMatchObject({ ok: true });
  s.checked.length = 0;
  expect(await s.visit().recover("one", false)).toBe(true);
  expect(s.checked).toEqual([
    ITEM,
    expect.stringContaining("/originals/one."),
    expect.stringContaining("/thumbs/one."),
  ]);
  for (const part of ["/items/", "/originals/", "/thumbs/"]) {
    s.refused.clear();
    s.refused.add(part);
    await expect(s.visit().recover("one", false)).rejects.toMatchObject({
      name: "PrivateWriteUnconfirmedError",
      message: expect.stringContaining("Check who can access your Photos folder."),
    });
    // The person may have shared it meanwhile, so it is not removed.
    expect(await s.has(ITEM)).toBe(true);
  }
});

it("removes what was sent with the other choice, and sends the photo again", async () => {
  // "Try again" failed each time with a reason that wasn't the reason.
  const s = setup();
  const work = s.visit();
  expect(await s.send(work, false)).toMatchObject({ ok: true });
  expect(await s.original()).not.toBe("bare");
  expect(await work.recover("one", true)).toBe(false);
  expect(await s.has(ITEM)).toBe(false);
  expect(await s.send(work, true)).toMatchObject({ ok: true });
  expect(await s.original()).toBe("bare");
});

it("forgets an upload that failed at the pod, so that it can be sent with another choice", async () => {
  const s = setup();
  const work = s.visit();
  Object.assign(s.fails, {
    status: 507,
    when: (url: string, method: string) => method === "PUT" && url === ITEM,
  });
  expect(await s.send(work, false)).toMatchObject({ ok: false, error: { status: 507 } });
  s.fails.when = () => false;
  expect(await work.recover("one", true)).toBe(false);
  expect(await s.send(work, true)).toMatchObject({ ok: true });
  expect(await s.original()).toBe("bare");
});

it("passes on a pod that can't say whether the photo is there", async () => {
  const s = setup();
  Object.assign(s.fails, { status: 503, when: () => true });
  await expect(s.visit().recover("one", false)).rejects.toMatchObject({ status: 503 });
});
