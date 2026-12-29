// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  answerLeaving,
  LEAVE_QUESTION,
  leaveBy,
  leaveByBack,
  leavingNeedsWarning,
  mayLeave,
  SAVE_WAIT_MS,
  warnBeforeLeaving,
} from "../../src/shell/lib/leave-warning";

const router = vi.fn();
const confirm = vi.fn<(message?: string) => boolean>();
let releases: (() => void)[] = [];
const guard = (unsaved?: () => boolean, options?: { within?: string }) => {
  const release = warnBeforeLeaving(unsaved, options);
  releases.push(release);
  return release;
};
/** Moves through the real jsdom history, which changes the address and reports it later. */
async function move(delta: number) {
  history.go(delta);
  await settled();
}
/**
 * Lets jsdom finish a move, and a return it causes: each is a few timers, one started by the other,
 * so several short waits in a row hold on a busy machine where one longer wait does not.
 */
async function settled() {
  for (let turn = 0; turn < 8; turn += 1) await new Promise((resolve) => setTimeout(resolve, 3));
}

beforeEach(() => {
  history.replaceState({ page: "list" }, "", "/list");
  history.pushState({ page: "form" }, "", "/form");
  history.pushState({ page: "next" }, "", "/next");
  // Next.js listens this way, before any form exists.
  window.addEventListener("popstate", router);
  vi.stubGlobal("confirm", confirm);
});
afterEach(() => {
  for (const release of releases) release();
  releases = [];
  window.removeEventListener("popstate", router);
  vi.unstubAllGlobals();
  vi.useRealTimers();
  Reflect.deleteProperty(window, "navigation");
  router.mockReset();
  confirm.mockReset();
});

it("Back leaves without a question while nothing is unsaved, and after the last release", async () => {
  const release = guard(() => false);
  await move(-1);
  expect(location.pathname).toBe("/form");
  release();
  await move(-1);
  expect(location.pathname).toBe("/list");
  expect(confirm).not.toHaveBeenCalled();
  expect(router).toHaveBeenCalledTimes(2);
});

it("Back asks first, and staying keeps the page and its history entry", async () => {
  await move(-1);
  router.mockClear();
  guard();
  confirm.mockReturnValueOnce(false).mockReturnValueOnce(true);
  await move(-1);
  expect(confirm).toHaveBeenCalledExactlyOnceWith(LEAVE_QUESTION);
  expect(location.pathname).toBe("/form");
  expect(history.state).toEqual({ page: "form" });
  expect(router).not.toHaveBeenCalled();
  await move(-1);
  expect(location.pathname).toBe("/list");
  expect(router).toHaveBeenCalledOnce();
});

it("a return that finds no entry never swallows a later Back", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  guard();
  confirm.mockReturnValueOnce(false).mockReturnValueOnce(true);
  // The history has nothing after this entry, as after Forward to the newest page.
  history.replaceState({ page: "newest" }, "", "/newest");
  window.dispatchEvent(new PopStateEvent("popstate"));
  vi.advanceTimersByTime(1_000);
  window.dispatchEvent(new PopStateEvent("popstate"));
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(router).toHaveBeenCalledOnce();
});

function navigationApi(index: number) {
  const navigation = Object.assign(new EventTarget(), {
    currentEntry: { key: `entry-${index}`, url: `https://suite.example/${index}` },
    traverseTo: vi.fn((_key: string) => ({
      committed: Promise.reject(new Error("Overtaken")),
      finished: Promise.reject(new Error("Overtaken")),
    })),
  });
  Object.defineProperty(window, "navigation", { configurable: true, value: navigation });
  const visit = ({ index, url }: { index: number; url: string }) => {
    const from = navigation.currentEntry;
    navigation.currentEntry = { key: `entry-${index}`, url };
    navigation.dispatchEvent(Object.assign(new Event("currententrychange"), { from }));
    window.dispatchEvent(new PopStateEvent("popstate"));
  };
  return Object.assign(visit, { traverseTo: navigation.traverseTo });
}

it("returns exactly where it was, whichever way and however far the move went", () => {
  const visit = navigationApi(4);
  const release = guard();
  confirm.mockReturnValue(false);
  visit({ index: 5, url: "https://suite.example/5" });
  expect(visit.traverseTo).toHaveBeenLastCalledWith("entry-4");
  visit({ index: 4, url: "https://suite.example/4" });
  visit({ index: 1, url: "https://suite.example/1" });
  expect(visit.traverseTo).toHaveBeenCalledTimes(2);
  expect(visit.traverseTo).toHaveBeenLastCalledWith("entry-4");
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(router).not.toHaveBeenCalled();
  visit({ index: 4, url: "https://suite.example/4" });
  release();
  visit({ index: 0, url: "https://suite.example/0" });
  expect(confirm).toHaveBeenCalledTimes(2);
});

it("returns to the page that was kept when a second Back overtakes the answer", () => {
  const visit = navigationApi(4);
  guard();
  confirm.mockReturnValueOnce(false).mockReturnValueOnce(true);
  visit({ index: 3, url: "https://suite.example/3" });
  // The second Back was under way before the answer, so the return lands one entry short.
  visit({ index: 2, url: "https://suite.example/2" });
  expect(visit.traverseTo.mock.calls).toEqual([["entry-4"], ["entry-4"]]);
  visit({ index: 4, url: "https://suite.example/4" });
  expect(confirm).toHaveBeenCalledOnce();
  expect(router).not.toHaveBeenCalled();
  // The next Back is a new question.
  visit({ index: 3, url: "https://suite.example/3" });
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(router).toHaveBeenCalledOnce();
});

it("does not ask about a move within the same page", () => {
  const visit = navigationApi(4);
  guard();
  visit({ index: 3, url: "https://suite.example/4#access" });
  expect(confirm).not.toHaveBeenCalled();
  expect(router).toHaveBeenCalledOnce();
});

it("knows a move within the page in browsers that do not say what was left", async () => {
  history.pushState({ page: "next" }, "", "/next#access");
  guard();
  await move(-1);
  expect(location.hash).toBe("");
  expect(confirm).not.toHaveBeenCalled();
  expect(router).toHaveBeenCalledOnce();
  confirm.mockReturnValueOnce(false);
  await move(-1);
  expect(confirm).toHaveBeenCalledOnce();
  expect(location.pathname).toBe("/next");
});

it("asks once for a move that loads no page, and only while something is unsaved", () => {
  let unsaved = false;
  const release = guard(() => unsaved);
  guard(() => false);
  expect(mayLeave()).toBe(true);
  expect(confirm).not.toHaveBeenCalled();
  unsaved = true;
  confirm.mockReturnValueOnce(false).mockReturnValueOnce(true);
  expect(mayLeave()).toBe(false);
  expect(mayLeave()).toBe(true);
  release();
  expect(leavingNeedsWarning()).toBe(false);
});

it("closing the page asks only while something is unsaved", () => {
  let unsaved = false;
  guard(() => unsaved);
  const close = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(close()).toBe(false);
  unsaved = true;
  expect(close()).toBe(true);
});

it("asks before the router moves in a browser that ignores the capture phase, as Chrome does", async () => {
  await move(-1);
  window.removeEventListener("popstate", router);
  router.mockClear();
  const add = window.addEventListener.bind(window);
  const spy = vi
    .spyOn(window, "addEventListener")
    .mockImplementation(((...[type, listener]: Parameters<typeof window.addEventListener>) =>
      add(type, listener)) as typeof window.addEventListener);
  vi.resetModules();
  // The browser runs this before any other code of the app, and so before the router starts.
  await import("../../src/instrumentation-client");
  window.addEventListener("popstate", router);
  const page = await import("../../src/shell/lib/leave-warning");
  const release = page.warnBeforeLeaving();
  confirm.mockReturnValue(false);
  await move(-1);
  expect(confirm).toHaveBeenCalledExactlyOnceWith(LEAVE_QUESTION);
  expect(router).not.toHaveBeenCalled();
  expect(location.pathname).toBe("/form");
  release();
  await move(-1);
  expect(router).toHaveBeenCalledOnce();
  spy.mockRestore();
});

it("the phone's Back asks once: its own question stands for the browser's", async () => {
  let answer: (() => void) | undefined;
  const stop = answerLeaving((go) => {
    answer = go;
  });
  guard();
  leaveByBack();
  expect(answer).toBeTypeOf("function");
  expect(location.pathname).toBe("/next");
  answer?.();
  await vi.waitFor(() => expect(location.pathname).toBe("/form"));
  await vi.waitFor(() => expect(router).toHaveBeenCalledOnce());
  expect(confirm).not.toHaveBeenCalled();
  // The answer was for that one move.
  confirm.mockReturnValue(true);
  await move(-1);
  expect(confirm).toHaveBeenCalledOnce();
  stop();
});

it("without the phone's question, its Back still asks through the browser", async () => {
  guard();
  confirm.mockReturnValue(true);
  leaveByBack();
  await vi.waitFor(() => expect(router).toHaveBeenCalledOnce());
  expect(confirm).toHaveBeenCalledOnce();
});

it("work that goes on within its app asks only when Back leaves that app", async () => {
  history.replaceState({ page: "photos" }, "", "/photos");
  history.pushState({ page: "album" }, "", "/photos/a/1");
  history.pushState({ page: "photo" }, "", "/photos/p/1");
  guard(undefined, { within: "/photos" });
  confirm.mockReturnValue(false);
  await move(-1);
  expect(location.pathname).toBe("/photos/a/1");
  leaveByBack();
  await settled();
  expect(location.pathname).toBe("/photos");
  expect(confirm).not.toHaveBeenCalled();
  expect(router).toHaveBeenCalledTimes(2);
  await move(-1);
  await vi.waitFor(() => expect(location.pathname).toBe("/photos"));
  expect(confirm).toHaveBeenCalledOnce();
  expect(router).toHaveBeenCalledTimes(2);
});

it("a page whose name only starts like the app's is outside it", async () => {
  await move(-1);
  confirm.mockReturnValue(true);
  guard(undefined, { within: "/li" });
  await move(-1);
  expect(confirm).toHaveBeenCalledOnce();
});

const deferred = () => {
  let answer!: (saved: boolean) => void;
  const promise = new Promise<boolean>((resolve) => {
    answer = resolve;
  });
  return { promise, answer };
};

it("Back saves work that can be saved and then goes, without a question", async () => {
  const save = deferred();
  let unsaved = true;
  releases.push(warnBeforeLeaving(() => unsaved, { save: () => save.promise }));
  await move(-1);
  // A second Back while saving is no second question.
  await move(-1);
  expect(router).not.toHaveBeenCalled();
  unsaved = false;
  save.answer(true);
  await settled();
  expect(confirm).not.toHaveBeenCalled();
  expect(router).toHaveBeenCalledOnce();
  expect(location.pathname).toBe("/list");
});

it("Back asks when the save fails, and staying keeps the page", async () => {
  await move(-1);
  router.mockClear();
  releases.push(warnBeforeLeaving(() => true, { save: () => Promise.reject(new Error("No")) }));
  confirm.mockReturnValueOnce(false).mockReturnValueOnce(true);
  await move(-1);
  await settled();
  expect(confirm).toHaveBeenCalledOnce();
  expect(location.pathname).toBe("/form");
  expect(router).not.toHaveBeenCalled();
  await move(-1);
  await settled();
  expect(location.pathname).toBe("/list");
  expect(router).toHaveBeenCalledOnce();
});

it("moves by a link once saved, asks when saving fails, and only the last move counts", async () => {
  const go = vi.fn();
  const load = vi.fn();
  const first = deferred();
  const saves = [first.promise, Promise.resolve(true), Promise.resolve(false)];
  releases.push(warnBeforeLeaving(() => true, { save: () => saves.shift() as Promise<boolean> }));
  const stale = vi.fn();
  leaveBy(stale, load);
  leaveBy(go, load);
  first.answer(true);
  await settled();
  expect(stale).not.toHaveBeenCalled();
  expect(go).toHaveBeenCalledOnce();
  leaveBy(go, load);
  await settled();
  expect(go).toHaveBeenCalledOnce();
  expect(load).toHaveBeenCalledOnce();
  // Something else on the page that can't be saved still asks at once.
  guard();
  leaveBy(go, load);
  expect(load).toHaveBeenCalledTimes(2);
});

it("stops waiting for a save that hangs, and asks", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const load = vi.fn();
  releases.push(warnBeforeLeaving(() => true, { save: () => new Promise(() => {}) }));
  leaveBy(vi.fn(), load);
  await vi.advanceTimersByTimeAsync(SAVE_WAIT_MS);
  expect(load).toHaveBeenCalledOnce();
});
