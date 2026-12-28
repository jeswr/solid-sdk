// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { BackLayerProvider, useBackLayer } from "@jeswr/suite-ui";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  render,
} from "../../../../packages/suite-ui/node_modules/@testing-library/react";
import {
  openLayer,
  openSharedLayer,
  settleAfterLoad,
  watchLayers,
} from "../../src/shell/lib/back-layer";

const router = vi.fn();
let releases: (() => void)[] = [];
/** A layer that closes when asked, unless it refuses. */
function layer(refuses = () => false) {
  const close = vi.fn(() => {
    if (!refuses()) release();
  });
  const release = openLayer(close);
  releases.push(release);
  return { close, release };
}
const later = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
async function move(delta: number) {
  history.go(delta);
  await later();
}
const place = () => `${location.pathname}${location.search}`;

/** The Navigation API over a list of entries, with moves that arrive a little later. */
function navigationApi(paths: string[]) {
  let serial = 0;
  const entry = (path: string, state: unknown = null) => ({
    key: `entry-${serial++}`,
    url: `https://suite.example${path}`,
    path,
    state,
    get index() {
      return list.indexOf(this);
    },
  });
  type Entry = ReturnType<typeof entry>;
  const list: Entry[] = [];
  for (const path of paths) list.push(entry(path));
  let current = list.at(-1) as Entry;
  const go = (next: Entry, navigationType: string) => {
    const from = current;
    current = next;
    navigation.dispatchEvent(
      Object.assign(new Event("currententrychange"), { from, navigationType }),
    );
    if (navigationType === "traverse")
      window.dispatchEvent(new PopStateEvent("popstate", { state: next.state }));
  };
  const navigation = Object.assign(new EventTarget(), {
    entries: () => list,
    traverseTo: vi.fn((key: string) => {
      const to = list.find((item) => item.key === key) as Entry;
      setTimeout(() => go(to, "traverse"));
      return {
        committed: Promise.reject<void>(new Error("Overtaken")),
        finished: Promise.reject<void>(new Error("Overtaken")),
      };
    }),
  });
  Object.defineProperty(navigation, "currentEntry", { get: () => current });
  Object.defineProperty(window, "navigation", { configurable: true, value: navigation });
  vi.stubGlobal("location", {
    get href() {
      return current.url;
    },
    get pathname() {
      return new URL(current.url).pathname;
    },
  });
  const rewrite = (path: string) => {
    current.path = path;
    current.url = `https://suite.example${path}`;
  };
  const push = (path: string, state: unknown = null) => {
    list.splice(current.index + 1);
    const next = entry(path, state);
    list.push(next);
    go(next, "push");
  };
  vi.stubGlobal("history", {
    get state() {
      return current.state;
    },
    pushState: (state: unknown) => push(current.path, state),
    replaceState: (state: unknown, _title: string, url: string) => {
      const { pathname, search } = new URL(url, "https://suite.example");
      current.state = state;
      rewrite(`${pathname}${search}`);
      go(current, "replace");
    },
  });
  watchLayers();
  return {
    navigation,
    push,
    list,
    at: () => [current.path, current.index],
    replaceState: (state: unknown) => {
      current.state = state;
    },
    rewrite,
    visit: async (delta: number) => {
      go(list[current.index + delta] as Entry, "traverse");
      await later();
    },
  };
}

beforeEach(() => {
  history.pushState({ page: "home" }, "", "/home");
  history.pushState({ page: "drive" }, "", "/drive?sort=name");
  watchLayers();
  window.addEventListener("popstate", router);
});
afterEach(async () => {
  cleanup();
  for (const release of releases) release();
  releases = [];
  await later();
  window.removeEventListener("popstate", router);
  Reflect.deleteProperty(window, "navigation");
  vi.unstubAllGlobals();
  vi.useRealTimers();
  router.mockReset();
});

it("Back closes the layer and leaves the page alone, and the next Back leaves the page", async () => {
  const { close } = layer();
  await later();
  await move(-1);
  expect(close).toHaveBeenCalledOnce();
  expect(place()).toBe("/drive?sort=name");
  expect(router).not.toHaveBeenCalled();
  await move(-1);
  expect(place()).toBe("/home");
  expect(router).toHaveBeenCalledOnce();
});

it("a page that loads on a layer's entry goes back to the page's own, so one Back leaves it", async () => {
  history.pushState({ suiteLayer: { depth: 1, path: "/drive" } }, "");
  const loading = vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
  settleAfterLoad();
  await later();
  expect(history.state).toHaveProperty("suiteLayer");
  window.dispatchEvent(new Event("load"));
  loading.mockRestore();
  await later();
  expect(history.state).toEqual({ page: "drive" });
  expect(router).not.toHaveBeenCalled();
  await move(-1);
  expect(place()).toBe("/home");
});

it("a page that has loaded already is put right at once", async () => {
  history.pushState({ suiteLayer: { depth: 1, path: "/drive" } }, "");
  settleAfterLoad();
  await later();
  expect(history.state).toEqual({ page: "drive" });
});

it("closing by its button takes the history entry away, unseen by the router", async () => {
  const { close, release } = layer();
  await later();
  release();
  release();
  await later();
  expect(history.state).toEqual({ page: "drive" });
  expect(router).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  await move(-1);
  expect(place()).toBe("/home");
});

it("a layer that is gone at once leaves no entry, and one that swaps in keeps the entry", async () => {
  layer().release();
  await later();
  expect(history.state).toEqual({ page: "drive" });
  const first = layer();
  await later();
  const entry = history.length;
  first.release();
  const second = layer();
  await later();
  expect(history.length).toBe(entry);
  await move(-1);
  expect(second.close).toHaveBeenCalledOnce();
  expect(first.close).not.toHaveBeenCalled();
});

it("Back closes the top layer first, and closing both takes both entries", async () => {
  const lower = layer();
  await later();
  const upper = layer();
  await later();
  await move(-1);
  expect(upper.close).toHaveBeenCalledOnce();
  expect(lower.close).not.toHaveBeenCalled();
  const again = layer();
  await later();
  again.release();
  lower.release();
  await later();
  expect(history.state).toEqual({ page: "drive" });
});

it("a layer that refuses to close gets its entry back", async () => {
  let unsaved = true;
  const { close } = layer(() => unsaved);
  await later();
  await move(-1);
  expect(history.state).toMatchObject({ suiteLayer: { depth: 1 } });
  unsaved = false;
  await move(-1);
  expect(close).toHaveBeenCalledTimes(2);
  expect(place()).toBe("/drive?sort=name");
});

it("after a link inside a layer led elsewhere, Back returns to the page and skips the layer", async () => {
  const { release } = layer();
  await later();
  history.pushState({ page: "docs" }, "", "/docs");
  release();
  await later();
  expect(place()).toBe("/docs");
  await move(-1);
  expect(history.state).toEqual({ page: "drive" });
  expect(router).toHaveBeenCalledOnce();
});

it("a layer whose entry became another page's takes nothing away", async () => {
  const { release } = layer();
  await later();
  history.replaceState(history.state, "", "/docs");
  release();
  await later();
  expect(place()).toBe("/docs");
});

it("lets the router follow a Back that also changes the page's address", async () => {
  const { close } = layer();
  await later();
  history.replaceState(history.state, "", "/drive?sort=date");
  history.pushState({ page: "docs" }, "", "/docs");
  router.mockReset();
  await move(-3);
  expect(close).toHaveBeenCalledOnce();
  expect(place()).toBe("/home");
  expect(router).toHaveBeenCalledOnce();
});

it("a choice made in the layer keeps the page's new address, however the layer closes", async () => {
  const { release } = layer();
  await later();
  history.replaceState({ ...history.state, page: "by date" }, "", "/drive?sort=date");
  release();
  await later();
  expect(place()).toBe("/drive?sort=date");
  expect(history.state).toEqual({ page: "by date" });
  expect(router).not.toHaveBeenCalled();
  await move(-1);
  expect(place()).toBe("/home");
});

it("a choice whose address is written while the closed layer's entry is going stays", async () => {
  // On a slow phone the filter was applied, but Media's address went back to the one without it.
  const api = navigationApi(["/home", "/drive"]);
  const { release } = layer();
  await later();
  const traverse = api.navigation.traverseTo.getMockImplementation() as (key: string) => {
    committed: Promise<void>;
    finished: Promise<void>;
  };
  api.navigation.traverseTo.mockImplementationOnce((key) => {
    const move = traverse(key);
    history.replaceState({ page: "by date" }, "", "/drive?sort=date");
    return move;
  });
  release();
  await later();
  await later();
  expect(api.at()).toEqual(["/drive?sort=date", 1]);
  expect(history.state).toEqual({ page: "by date" });
  expect(router).not.toHaveBeenCalled();
});

it("a choice made in the upper layer keeps the lower layer's entry", async () => {
  const lower = layer();
  await later();
  const upper = layer();
  await later();
  history.replaceState(history.state, "", "/drive?sort=date");
  upper.release();
  await later();
  expect(place()).toBe("/drive?sort=date");
  expect(history.state).toMatchObject({ suiteLayer: { depth: 1 } });
  await move(-1);
  expect(lower.close).toHaveBeenCalledOnce();
});

it("Back keeps the choice too, where the browser names the address that was left", async () => {
  const api = navigationApi(["/home", "/drive"]);
  const { close } = layer();
  await later();
  api.rewrite("/drive?sort=date");
  await api.visit(-1);
  expect(close).toHaveBeenCalledOnce();
  expect(api.at()).toEqual(["/drive?sort=date", 1]);
  expect(router).not.toHaveBeenCalled();
});

const shared = (options: { always?: boolean; page?: boolean } = {}) => {
  const release = openSharedLayer(vi.fn(), { always: false, page: false, ...options });
  if (release) releases.push(release);
  return !!release;
};
const screen = (small: boolean) =>
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: small && query.includes("coarse") }));

it("shared menus and dialogs are layers on small and touch screens only, unless always", () => {
  screen(false);
  expect(shared()).toBe(false);
  expect(shared({ always: true, page: true })).toBe(true);
  screen(true);
  expect(shared()).toBe(true);
});

it("a dialog that its page's address opened is no layer, and one that a press opened is", async () => {
  screen(true);
  document.body.click();
  history.pushState({ page: "note" }, "", "/notes/n/1");
  expect(shared({ page: true })).toBe(false);
  expect(shared()).toBe(true);
  await later();
  // Over the menu, the page is still the same one.
  document.body.click();
  expect(shared({ page: true })).toBe(true);
});

it("a removal that never arrives does not swallow a later Back", async () => {
  const go = vi.spyOn(history, "go").mockImplementation(() => {});
  const { release } = layer();
  await later();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  release();
  vi.advanceTimersByTime(0);
  // Another layer meanwhile waits for the move to end.
  const next = layer();
  vi.advanceTimersByTime(0);
  vi.advanceTimersByTime(1_000);
  vi.useRealTimers();
  go.mockRestore();
  await move(-1);
  expect(next.close).toHaveBeenCalledOnce();
});

it("knows its entries by the browser's names when the app rewrites their state", async () => {
  const api = navigationApi(["/home", "/drive"]);
  const { release } = layer();
  await later();
  expect(api.at()).toEqual(["/drive", 2]);
  api.replaceState(null);
  release();
  await later();
  expect(api.at()).toEqual(["/drive", 1]);
  expect(router).not.toHaveBeenCalled();
});

it("Forward passes the entry of a closed layer, or stays when nothing follows it", async () => {
  const api = navigationApi(["/home", "/drive"]);
  const { release } = layer();
  await later();
  api.push("/docs");
  release();
  await later();
  await api.visit(-1);
  expect(api.at()).toEqual(["/drive", 1]);
  await api.visit(1);
  expect(api.at()).toEqual(["/docs", 3]);
  await api.visit(-1);
  api.list.splice(3);
  await api.visit(1);
  expect(api.at()).toEqual(["/drive", 1]);
});

it("keeps a page that opened while the closed layer's entry was being removed", async () => {
  const api = navigationApi(["/home", "/drive"]);
  const { release } = layer();
  await later();
  const traverse = api.navigation.traverseTo.getMockImplementation() as (key: string) => {
    committed: Promise<void>;
    finished: Promise<void>;
  };
  api.navigation.traverseTo.mockImplementationOnce((key) => {
    const move = traverse(key);
    // The move back has started; the page opens before it lands.
    api.push("/docs");
    return move;
  });
  release();
  await later();
  await later();
  expect(api.at()).toEqual(["/docs", 3]);
  expect(router).not.toHaveBeenCalled();
});

it("a page that opened instead of the removal stays without another move", async () => {
  const api = navigationApi(["/home", "/drive"]);
  const { release } = layer();
  await later();
  api.navigation.traverseTo.mockClear();
  api.navigation.traverseTo.mockImplementationOnce(() => ({
    committed: Promise.resolve(),
    finished: Promise.resolve(),
  }));
  release();
  await vi.waitFor(() => expect(api.navigation.traverseTo).toHaveBeenCalledOnce());
  api.push("/docs");
  window.dispatchEvent(new PopStateEvent("popstate"));
  await later();
  expect(api.at()).toEqual(["/docs", 3]);
  expect(api.navigation.traverseTo).toHaveBeenCalledOnce();
});

it("the hook follows `open` and always calls the newest `close`", async () => {
  const old = vi.fn();
  const close = vi.fn();
  function Preview(props: { open: boolean; close: () => void }) {
    useBackLayer(props.open, props.close, { always: true });
    return null;
  }
  const view = render(<Preview open={false} close={old} />, {
    wrapper: ({ children }) => (
      <BackLayerProvider value={openSharedLayer}>{children}</BackLayerProvider>
    ),
  });
  await later();
  expect(history.state).toEqual({ page: "drive" });
  view.rerender(<Preview open close={old} />);
  view.rerender(<Preview open close={close} />);
  await later();
  await move(-1);
  expect(close).toHaveBeenCalledOnce();
  expect(old).not.toHaveBeenCalled();
  view.rerender(<Preview open={false} close={close} />);
  await later();
  expect(history.state).toEqual({ page: "drive" });
});

it("a layer that opens while the page under it is being left stays, over the page before it", async () => {
  const { close } = layer();
  // The move arrives before the layer has an entry, so it cannot be meant for the layer.
  window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
  expect(close).not.toHaveBeenCalled();
  expect(router).toHaveBeenCalledOnce();
  await later();
  // It has an entry from then on.
  await move(-1);
  expect(close).toHaveBeenCalledOnce();
  expect(router).toHaveBeenCalledOnce();
  expect(place()).toBe("/drive?sort=name");
});

it("does without the browser's entries where a push does not move them, as in WebKitGTK", async () => {
  vi.resetModules();
  const own = await import("../../src/shell/lib/back-layer");
  const traverseTo = vi.fn();
  const currentEntry = { key: "page", index: 0, url: location.href };
  vi.stubGlobal(
    "navigation",
    Object.assign(new EventTarget(), { currentEntry, entries: () => [currentEntry], traverseTo }),
  );
  history.pushState(null, "", "/music");
  const close = vi.fn(() => release());
  const release = own.openLayer(close);
  await later();
  await move(-1);
  expect(close).toHaveBeenCalledOnce();
  expect(place()).toBe("/music");
  const again = own.openLayer(vi.fn());
  await later();
  again();
  await later();
  await later();
  expect(place()).toBe("/music");
  expect(traverseTo).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

it("a plain link in the layer loads its page: no move of the history cancels that", async () => {
  const api = navigationApi(["/home", "/drive"]);
  const { release } = layer();
  await later();
  expect(api.at()).toEqual(["/drive", 2]);
  const navigate = (sameDocument: boolean, navigationType: string) =>
    api.navigation.dispatchEvent(
      Object.assign(new Event("navigate"), { destination: { sameDocument }, navigationType }),
    );
  navigate(true, "push");
  navigate(false, "traverse");
  vi.useFakeTimers();
  navigate(false, "push");
  navigate(false, "replace");
  release();
  vi.advanceTimersByTime(2_000);
  expect(api.navigation.traverseTo).not.toHaveBeenCalled();
  // It was a download: the page is still here, and the closed layer's entry goes after all.
  vi.advanceTimersByTime(1_500);
  expect(api.navigation.traverseTo).toHaveBeenCalledOnce();
  vi.useRealTimers();
  await later();
  expect(api.at()).toEqual(["/drive", 1]);
});
