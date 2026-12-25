// AUTHORED-BY Claude Opus 5.6
// Opening Share asked three times over whether a board without rules of its own was private. On an
// ACP pod that made 141 requests, one after the other: ten seconds, and longer on a busy server.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BoardSharingAdapter } from "../src/apps/whiteboard/lib/sharing";
import { createWacPod, overAcp, ROOT } from "./forms-pod";

beforeEach(() => vi.stubGlobal("fetch", async () => new Response(null, { status: 401 })));
afterEach(() => vi.unstubAllGlobals());

it.each([
  ["ACP", overAcp, 100],
  ["WAC", (fetch: typeof globalThis.fetch) => fetch, 50],
])("opens Share for a new board on a pod with %s without asking twice", async (_, serve, most) => {
  const { pod, session, ready } = createWacPod();
  await ready;
  const descriptor = `${ROOT}whiteboards/plan.ttl`;
  const blob = `${ROOT}whiteboards/plan.excalidraw`;
  const put = (url: string, type: string, body: string) =>
    pod.fetch(url, { method: "PUT", headers: { "content-type": type }, body });
  await put(descriptor, "text/turtle", "<> a <https://schema.org/CreativeWork>.");
  await put(blob, "application/json", "{}");
  const send = vi.fn(serve(session().fetch));
  const sharing = new BoardSharingAdapter({ descriptor, blob }, { ...session(), fetch: send });
  const state = await sharing.load(descriptor, new AbortController().signal);
  expect(state).toMatchObject({ canManage: true, general: { mode: "restricted" } });
  expect(sharing.supportsCommenter).toBe(true);
  expect(send.mock.calls.length).toBeLessThan(most);
});
