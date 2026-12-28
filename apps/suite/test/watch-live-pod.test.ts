// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
// With the real @jeswr/pod-notifications: watch-live.test.ts replaces it, and so could not see
// that looking never slowed or paused unless the server had answered a subscription with 401.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  LOOK_EVERY_MS,
  QUIET_AFTER_MS,
  QUIET_EVERY_MS,
  watchLive,
} from "../src/lib/session/watch-live";

const ROOT = "https://pod.example/bea/";
const DESCRIPTION = `${ROOT}.well-known/solid`;
const topic = `${ROOT}docs/plan/comments/`;
const SPACE = "http://www.w3.org/ns/pim/space#";
let ends: (() => void)[] = [];
let hidden = false;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  hidden = false;
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
});
afterEach(() => {
  for (const end of ends) end();
  ends = [];
  vi.useRealTimers();
  vi.restoreAllMocks();
});
/** Time passes and the requests made meanwhile are answered. */
async function pass(ms: number) {
  for (let left = ms; left > 0; left -= 250) {
    await vi.advanceTimersByTimeAsync(Math.min(left, 250));
    await new Promise((resolve) => setImmediate(resolve));
  }
}
/** A pod without push. It describes its storage or, as some do, doesn't. */
function watch(describes: boolean) {
  let members = 1;
  let requests = 0;
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    requests++;
    const url = input instanceof Request ? input.url : String(input);
    const links = ['<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"'];
    if (url === ROOT) links.push(`<${SPACE}Storage>; rel="type"`);
    if (describes)
      links.push(`<${DESCRIPTION}>; rel="http://www.w3.org/ns/solid/terms#storageDescription"`);
    const body =
      url === DESCRIPTION
        ? `<${ROOT}> a <${SPACE}Storage> .`
        : url === topic
          ? `<${topic}> <http://www.w3.org/ns/ldp#contains> ${Array.from({ length: members }, (_, index) => `<${topic}${index}>`).join(", ")} .`
          : "";
    const response = new Response(init?.method === "HEAD" ? null : body, {
      headers: { "content-type": "text/turtle", etag: `"${members}"`, link: links.join(", ") },
    });
    Object.defineProperty(response, "url", { value: url });
    return response;
  });
  const changed = vi.fn();
  ends.push(watchLive({ mode: "solid", fetch, subscribe: () => () => {} }, topic, changed));
  return {
    changed,
    post: () => members++,
    requests: () => requests,
  };
}
it.each([
  true,
  false,
])("asks for nothing while the page is in the background (describes itself: %s)", async (describes) => {
  const pod = watch(describes);
  await pass(4 * LOOK_EVERY_MS);
  expect(pod.changed).toHaveBeenCalled();
  hidden = true;
  await pass(LOOK_EVERY_MS);
  const [requests, told] = [pod.requests(), pod.changed.mock.calls.length];
  await pass(10 * 60_000);
  expect(pod.requests()).toBe(requests);
  expect(pod.changed).toHaveBeenCalledTimes(told);
  // It looks at once when the person comes back.
  pod.post();
  hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  await pass(500);
  expect(pod.changed.mock.calls.length).toBeGreaterThan(told);
});
it("shows what somebody adds within one look", async () => {
  const pod = watch(true);
  await pass(4 * LOOK_EVERY_MS);
  pod.changed.mockClear();
  pod.post();
  await pass(LOOK_EVERY_MS + 500);
  expect(pod.changed).toHaveBeenCalledWith(`${topic}1`);
  // Nothing has changed since, so nothing is told.
  pod.changed.mockClear();
  await pass(4 * LOOK_EVERY_MS);
  expect(pod.changed).not.toHaveBeenCalled();
});
it("looks less often after a while where the pod can't say whether anything has changed", async () => {
  const pod = watch(false);
  await pass(QUIET_AFTER_MS + QUIET_EVERY_MS);
  pod.changed.mockClear();
  await pass(6 * QUIET_EVERY_MS);
  expect(pod.changed.mock.calls.length).toBeGreaterThanOrEqual(5);
  expect(pod.changed.mock.calls.length).toBeLessThanOrEqual(7);
});
