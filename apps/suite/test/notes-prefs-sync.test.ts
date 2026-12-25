// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { togglePinned } from "../src/apps/notes/lib/model/prefs";
import { useNotesPreferences } from "../src/apps/notes/state/prefs";
import { loadChanges } from "../src/apps/notes/state/prefs-device";
// Loaded at the first save; not part of what is timed here.
import "../src/lib/private-container";
import { SAVE_DELAY } from "../src/apps/notes/state/prefs-sync";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, h, mount } from "./drive-ui-dom";

const ROOT = "https://pod.example/";
const FILE = `${ROOT}settings/suite/notes.ttl`;
const a = `${ROOT}notes/a.ttl`;
const b = `${ROOT}notes/b.ttl`;
const kept = "suite.notes.prefs.";

type Answer = (
  url: string,
  init: RequestInit,
  pod: typeof fetch,
) => Promise<Response | undefined> | Response | undefined;

/** One pod, and browsers that open Notes on it, each with storage of its own. */
function world() {
  const pod = createDemoPod({ root: ROOT });
  return {
    pod,
    async browser(account = "me", answer?: Answer) {
      const requests: string[] = [];
      let respond = answer;
      let changedInPod = (_url: string) => {};
      const session: PodSession = {
        mode: "demo",
        webId: `${ROOT}${account}#me`,
        storageUrl: ROOT,
        displayName: "Me",
        fetch: vi.fn(async (input, init = {}) => {
          const url = String(input);
          const method = init.method ?? "GET";
          if (method !== "HEAD") requests.push(`${method} ${url.slice(ROOT.length)}`);
          return (await respond?.(url, init, pod.fetch)) ?? pod.fetch(input, init);
        }),
        subscribe: (listener) => {
          changedInPod = listener;
          return () => {
            changedInPod = () => {};
          };
        },
        reset: async () => {},
      };
      let value!: ReturnType<typeof useNotesPreferences>;
      let first: unknown;
      function Harness() {
        value = useNotesPreferences(session.webId, session);
        first ??= value[0];
        return null;
      }
      const ui = await mount(h(Harness));
      return {
        session,
        requests,
        get prefs() {
          return value[0];
        },
        first,
        change: (edit: Parameters<(typeof value)[1]>[0]) => act(() => value[1](edit)),
        answer(next?: Answer) {
          respond = next;
        },
        podChanged: () => act(() => changedInPod(ROOT)),
        close: () => ui.unmount(),
        writes: () => requests.filter((request) => request === "PUT settings/suite/notes.ttl"),
        unsent: () => loadChanges(session.webId, ROOT).size,
      };
    },
  };
}
const elsewhere = () => {
  localStorage.clear();
};
const colour = (url: string, value: "red" | "blue") => (prefs: { colours: object }) =>
  ({ ...prefs, colours: { ...prefs.colours, [url]: value } }) as never;
const passes = (ms = SAVE_DELAY) => act(() => vi.advanceTimersByTimeAsync(ms));
const quiet = () => act(() => vi.advanceTimersByTimeAsync(0));

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});
afterEach(() => vi.useRealTimers());

it("opens with one read and writes nothing when there is nothing to move", async () => {
  const s = world();
  const me = await s.browser();
  await passes(60_000);
  expect(me.requests).toEqual(["GET settings/suite/notes.ttl"]);
  await me.change((prefs) => ({ ...prefs, view: "list", showTicked: true }));
  await passes(60_000);
  expect(me.requests).toHaveLength(1);
  await me.close();
});

it("shows this device's copy at once, moves it to the pod once, and another browser sees it", async () => {
  const s = world();
  localStorage.setItem(
    `${kept}${ROOT}me#me`,
    JSON.stringify({ pinned: [a], colours: { [b]: "red" }, order: [b, a], view: "list" }),
  );
  const me = await s.browser();
  expect(me.first).toMatchObject({ pinned: [a], colours: { [b]: "red" } });
  await vi.waitFor(() => expect(me.unsent()).toBe(0));
  expect(me.writes()).toHaveLength(1);
  await me.close();
  const again = await s.browser();
  await passes(60_000);
  expect(again.requests).toEqual(["GET settings/suite/notes.ttl"]);
  await again.close();
  elsewhere();
  const phone = await s.browser();
  await vi.waitFor(() => expect(phone.prefs.pinned).toEqual([a]));
  expect(phone.prefs).toMatchObject({ colours: { [b]: "red" }, order: [b, a], view: "grid" });
  await passes(60_000);
  expect(phone.writes()).toEqual([]);
  await phone.close();
});

it("shows a pin at once and sends quick changes together", async () => {
  const s = world();
  const me = await s.browser();
  await quiet();
  await me.change((prefs) => togglePinned(prefs, a));
  expect(me.prefs.pinned).toEqual([a]);
  await passes(SAVE_DELAY / 2);
  await me.change(colour(b, "red"));
  expect(me.writes()).toEqual([]);
  await passes();
  await vi.waitFor(() => expect(me.unsent()).toBe(0));
  expect(me.writes()).toHaveLength(1);
  await me.close();
});

it("sends what is waiting when the page is hidden, left or closed, even as it goes", async () => {
  const s = world();
  const me = await s.browser();
  await quiet();
  await me.change((prefs) => togglePinned(prefs, a));
  window.dispatchEvent(new window.Event("pagehide"));
  await vi.waitFor(() => expect(me.unsent()).toBe(0));
  const sent = vi
    .mocked(me.session.fetch)
    .mock.calls.find(([url, init]) => String(url) === FILE && init?.method === "PUT");
  expect(sent?.[1]?.keepalive).toBe(true);
  await me.change((prefs) => togglePinned(prefs, b));
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  document.dispatchEvent(new window.Event("visibilitychange"));
  await vi.waitFor(() => expect(me.unsent()).toBe(0));
  await me.change((prefs) => togglePinned(prefs, b));
  await me.close();
  await vi.waitFor(() => expect(me.unsent()).toBe(0));
  expect(me.writes()).toHaveLength(3);
});

it("merges with what another device wrote, also when that happens during the save", async () => {
  const s = world();
  const me = await s.browser("me");
  // Another account stands for another browser: it keeps nothing in common with the first.
  const other = await s.browser("other");
  await quiet();
  await me.change((prefs) => togglePinned(prefs, a));
  await other.change((prefs) => togglePinned(prefs, b));
  await passes();
  await vi.waitFor(() => expect(me.unsent() + other.unsent()).toBe(0));
  await me.podChanged();
  await other.podChanged();
  await vi.waitFor(() => {
    expect(new Set(me.prefs.pinned)).toEqual(new Set([a, b]));
    expect(new Set(other.prefs.pinned)).toEqual(new Set([a, b]));
  });
  await me.close();
  await other.close();
});

/** The document is there already, with one colour in it. */
async function existing(s: ReturnType<typeof world>) {
  const me = await s.browser();
  await quiet();
  await me.change(colour(b, "red"));
  await passes();
  await vi.waitFor(() => expect(me.unsent()).toBe(0));
  await me.close();
}
const held = () => {
  let release!: () => void;
  const until = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { until, release };
};

// The older answer was taken as the truth: the pin vanished here although the pod had it.
it("keeps a pin whose save ends while Notes, opened again, is reading the pod", async () => {
  const s = world();
  await existing(s);
  const put = held();
  const get = held();
  const me = await s.browser("me", async (url, init, pod) => {
    if (url !== FILE || init.method !== "PUT") return undefined;
    await put.until;
    return pod(url, init);
  });
  await quiet();
  await me.change((prefs) => togglePinned(prefs, a));
  await me.close();
  await vi.waitFor(() => expect(me.writes()).toHaveLength(1));
  let first = true;
  const again = await s.browser("me", async (url, init, pod) => {
    if (url !== FILE || init.method || !first) return undefined;
    first = false;
    const old = await pod(url, init);
    await get.until;
    return old;
  });
  await vi.waitFor(() => expect(first).toBe(false));
  await quiet();
  put.release();
  await vi.waitFor(() => expect(me.unsent()).toBe(0));
  get.release();
  await passes(60_000);
  await quiet();
  expect(again.prefs.pinned).toEqual([a]);
  await again.close();
});

it("keeps a pin another window made and saved while this one was reading the pod", async () => {
  const s = world();
  await existing(s);
  const other = await s.browser();
  await quiet();
  const get = held();
  let first = true;
  const me = await s.browser("me", async (url, init, pod) => {
    if (url !== FILE || init.method || !first) return undefined;
    first = false;
    const old = await pod(url, init);
    await get.until;
    return old;
  });
  await vi.waitFor(() => expect(first).toBe(false));
  await quiet();
  await other.change((prefs) => togglePinned(prefs, a));
  await passes();
  await vi.waitFor(() => expect(other.unsent()).toBe(0));
  get.release();
  await passes(60_000);
  await quiet();
  expect(me.prefs.pinned).toEqual([a]);
  await me.close();
  await other.close();
});

it("asks for the version when the server's answer to a write has none", async () => {
  const s = world();
  const silent: Answer = async (url, init, pod) => {
    const response = await pod(url, init);
    if (init.method !== "PUT") return response;
    return new Response(null, { status: response.status });
  };
  const me = await s.browser("me", silent);
  await quiet();
  for (const [index, url] of [a, b, a].entries()) {
    await me.change((prefs) => togglePinned(prefs, url));
    await passes();
    await vi.waitFor(() => expect(me.unsent()).toBe(0));
    expect(me.writes()).toHaveLength(index + 1);
  }
  expect(me.prefs.pinned).toEqual([b]);
  await me.close();
});

it.each([
  ["may not be read", () => new Response(null, { status: 403 })],
  [
    "cannot be understood",
    () => new Response("<<<", { headers: { "content-type": "text/turtle", etag: '"1"' } }),
  ],
  ["has no version", () => new Response("", { headers: { "content-type": "text/turtle" } })],
])("never replaces a document that %s, and keeps the change here", async (_name, answer) => {
  const s = world();
  const me = await s.browser("me", (url, init) =>
    url === FILE && !init.method ? answer() : undefined,
  );
  await quiet();
  await me.change((prefs) => togglePinned(prefs, a));
  await passes(600_000);
  expect(me.writes()).toEqual([]);
  expect(me.prefs.pinned).toEqual([a]);
  expect(me.unsent()).toBe(1);
  // Once it can be read again, what waited goes out.
  me.answer();
  await me.podChanged();
  await passes();
  await vi.waitFor(() => expect(me.unsent()).toBe(0));
  await me.close();
});

it("sends offline changes when the connection returns, or the pod answers again", async () => {
  const s = world();
  const me = await s.browser();
  await quiet();
  me.answer(() => {
    throw new TypeError("Failed to fetch");
  });
  await me.change((prefs) => togglePinned(prefs, a));
  await passes();
  expect(me.prefs.pinned).toEqual([a]);
  expect(me.unsent()).toBe(1);
  me.answer();
  window.dispatchEvent(new window.Event("online"));
  await vi.waitFor(() => expect(me.unsent()).toBe(0));
  me.answer((url, init) =>
    url === FILE && init.method === "PUT" ? new Response(null, { status: 503 }) : undefined,
  );
  await me.change((prefs) => togglePinned(prefs, b));
  await passes();
  await vi.waitFor(() => expect(me.writes().length).toBeGreaterThan(1));
  expect(me.unsent()).toBe(1);
  me.answer();
  await vi.waitFor(async () => {
    await passes(10_000);
    expect(me.unsent()).toBe(0);
  });
  await me.close();
});

it("keeps this device's copy, and writes it again, when the document was deleted", async () => {
  const s = world();
  const me = await s.browser();
  await quiet();
  await me.change((prefs) => togglePinned(prefs, a));
  await passes();
  await vi.waitFor(() => expect(me.unsent()).toBe(0));
  await s.pod.fetch(FILE, { method: "DELETE" });
  await me.podChanged();
  await passes();
  await vi.waitFor(() => expect(me.writes()).toHaveLength(2));
  expect(me.prefs.pinned).toEqual([a]);
  await me.close();
});

it("keeps unsent changes when the account is signed out, and never mixes accounts", async () => {
  const s = world();
  const me = await s.browser();
  await quiet();
  await me.change((prefs) => togglePinned(prefs, a));
  me.answer(() => {
    throw new Error("Sign in to continue");
  });
  await me.close();
  await passes(60_000);
  expect(me.unsent()).toBe(1);
  expect(me.writes()).toEqual([]);
  const other = await s.browser("other");
  await passes(60_000);
  expect(other.prefs.pinned).toEqual([]);
  expect(other.writes()).toEqual([]);
  await other.close();
  const back = await s.browser();
  await vi.waitFor(() => expect(back.unsent()).toBe(0));
  expect(back.writes()).toHaveLength(1);
  await back.close();
});

it("writes nothing into a settings folder that is not proven to be the owner's alone", async () => {
  const s = world();
  const me = await s.browser("me", async (url, init, pod) => {
    if (init.method !== "HEAD") return undefined;
    const response = await pod(url, init);
    return new Response(null, { status: response.status });
  });
  await quiet();
  await me.change((prefs) => togglePinned(prefs, a));
  await passes();
  await vi.waitFor(() => expect(me.requests).toContain("PUT settings/suite/"));
  await passes();
  expect(me.writes()).toEqual([]);
  expect(me.unsent()).toBe(1);
  await me.close();
});

it("works in memory when browser storage is blocked", async () => {
  const s = world();
  vi.spyOn(window.Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("full");
  });
  const me = await s.browser("blocked");
  await quiet();
  await me.change((prefs) => togglePinned(prefs, a));
  await passes();
  await vi.waitFor(() => expect(me.unsent()).toBe(0));
  expect(me.prefs.pinned).toEqual([a]);
  await me.close();
});
