// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const pod = vi.hoisted(() => ({ reset: vi.fn(async () => {}) }));
vi.mock("../../src/lib/demo-pod/browser", () => ({
  resetDemoPod: pod.reset,
  getDemoPod: async () => undefined,
}));

import { DEMO_ROOT, DEMO_WEBID } from "../../src/lib/demo-pod/constants";
import { warnBeforeLeaving, watchHistory } from "../../src/shell/lib/leave-warning";
import { resetDemo } from "../../src/shell/session/reset-demo";

const { IDBFactory } = createRequire(resolve("../../packages/solid-offline/package.json"))(
  "fake-indexeddb",
) as { IDBFactory: new () => IDBFactory };

const alice = "https://alice.example/profile/card#me";
const demoKeys = [
  `suite.docs.draft:${DEMO_ROOT}docs/a.ttl`,
  `whiteboard.drafts.v1:${encodeURIComponent(DEMO_WEBID)}:board`,
  "suite.recent.v1.demo",
  "suite.prefs.v1.demo",
];
const kept = [
  "suite.accounts.v1",
  "suite.demo.plain",
  "suite.tasks.prefs",
  `suite.docs.draft:https://alice.example/docs/a.ttl`,
  `suite.recent.v1.${alice}`,
  // Real accounts whose addresses resemble the demo's.
  "suite.docs.draft:https://alice.demo.pod.example.org/docs/a.ttl",
  `whiteboard.drafts.v1:${encodeURIComponent("https://alice.demo.pod.example.org/#me")}:board`,
  "suite.recent.v1.https://jo.example/people/jo.demo",
  "suite.recent.v1.https%3A%2F%2Fjo.example%2Fjo.demo",
  "suite.odd%",
];
const keys = (storage: Storage) => Object.keys(storage).sort();
const create = (name: string) =>
  new Promise<IDBDatabase>((opened, reject) => {
    const request = indexedDB.open(name, 1);
    request.onsuccess = () => opened(request.result);
    request.onerror = () => reject(request.error);
  });
const names = async () => (await indexedDB.databases()).map(({ name }) => name).sort();

beforeEach(() => {
  // As instrumentation-client.ts does, before any app listens.
  watchHistory();
  pod.reset.mockReset().mockResolvedValue();
  vi.stubGlobal("indexedDB", new IDBFactory());
  for (const storage of [localStorage, sessionStorage]) {
    storage.clear();
    for (const key of [...demoKeys, ...kept]) storage.setItem(key, "{}");
  }
});
afterEach(() => {
  // The page a reset leaves closes, which uses up its one silent close.
  window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  vi.unstubAllGlobals();
});

it("clears the demo pod and what the browser kept for it, and nothing of anyone else's", async () => {
  const databases = [
    `solid-offline:1234:${encodeURIComponent(DEMO_WEBID)}`,
    "suite-notifications-demo",
    "solid-suite-demo",
    `solid-offline:5678:${encodeURIComponent(alice)}`,
    "solid-offline:https://alice.demo.pod.example.org/",
    "suite-notifications-alice",
  ];
  // The first is still open, as an app's own connection would be.
  const [open, ...others] = await Promise.all(databases.map(create));
  for (const db of others) db.close();
  const load = vi.fn();
  await resetDemo("/notes", load);
  open?.close();
  expect(pod.reset).toHaveBeenCalledOnce();
  expect(load.mock.calls).toEqual([["/notes"]]);
  expect(keys(localStorage)).toEqual([...kept].sort());
  expect(keys(sessionStorage)).toEqual([...kept].sort());
  await vi.waitFor(async () => expect(await names()).toEqual(databases.slice(2).sort()));
  // A draft that an app writes as the page goes is not carried into the fresh demo.
  localStorage.setItem(demoKeys[0] as string, "{}");
  window.dispatchEvent(new Event("pagehide"));
  expect(keys(localStorage)).toEqual([...kept].sort());
  localStorage.setItem(demoKeys[0] as string, "{}");
  document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
  expect(keys(localStorage)).toEqual([...kept].sort());
});

it("doesn't ask about unsaved work that the reset has deleted", async () => {
  const release = warnBeforeLeaving();
  const leaving = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(leaving()).toBe(true);
  await resetDemo("/notes", vi.fn());
  expect(leaving()).toBe(false);
  release();
});

it("clears records that name the demo account only inside, and no one else's", async () => {
  const draft = (webId: string) => JSON.stringify({ webId, body: "Typed" });
  localStorage.setItem("notes-capture-draft:1", draft(DEMO_WEBID));
  localStorage.setItem("notes-capture-draft:2", draft(alice));
  localStorage.setItem("suite.note", JSON.stringify({ webId: alice, body: DEMO_WEBID }));
  localStorage.setItem("suite.text", `See ${DEMO_WEBID}`);
  await resetDemo("/notes", vi.fn());
  expect(localStorage.getItem("notes-capture-draft:1")).toBeNull();
  expect(keys(localStorage)).toEqual(
    [...kept, "notes-capture-draft:2", "suite.note", "suite.text"].sort(),
  );
});

it("an app's own question about closing is not asked either, once", async () => {
  watchHistory();
  const own = vi.fn((event: Event) => event.preventDefault());
  window.addEventListener("beforeunload", own);
  const leaving = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  await resetDemo("/sheets", vi.fn());
  expect(leaving()).toBe(false);
  expect(own).not.toHaveBeenCalled();
  expect(leaving()).toBe(true);
  window.removeEventListener("beforeunload", own);
});

it("works where the browser can't list its databases", async () => {
  vi.stubGlobal("indexedDB", undefined);
  const load = vi.fn();
  await resetDemo("/home", load);
  expect(load).toHaveBeenCalledWith("/home");
});

it("keeps everything when the demo pod can't be cleared", async () => {
  pod.reset.mockRejectedValue(new Error("blocked"));
  const load = vi.fn();
  await expect(resetDemo("/notes", load)).rejects.toThrow("blocked");
  expect(load).not.toHaveBeenCalled();
  expect(keys(localStorage)).toEqual([...demoKeys, ...kept].sort());
});
