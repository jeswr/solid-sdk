// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import {
  BookmarksProvider,
  useBookmarkSnapshot,
} from "../src/apps/bookmarks/state/bookmarks-context";
import type { PodSession } from "../src/lib/session/pod-session";
import { h, mount } from "./drive-ui-dom";
import { countedPod, repeatedReads, until } from "./open-round-trips";

async function open(session: PodSession) {
  let current: ReturnType<typeof useBookmarkSnapshot> | undefined;
  function Consumer() {
    current = useBookmarkSnapshot();
    return null;
  }
  const view = await mount(
    h(BookmarksProvider, { session, fallback: () => null, children: h(Consumer) }),
  );
  await until(() => current?.status === "ready");
  return { view, snapshot: () => current as ReturnType<typeof useBookmarkSnapshot> };
}

// Four of these are storage discovery.
it.each([
  ["demo", 9],
  ["solid", 8],
] as const)("reopens a %s bookmark library in a few round trips", async (mode, most) => {
  const { counted, session } = await countedPod();
  // The first opening finds an empty pod: it makes the folder and seeds the samples.
  const first = await open(session());
  const saved = first.snapshot().items.map(({ id }) => id);
  expect(saved.length).toBeGreaterThan(0);
  await new Promise((resolve) => setTimeout(resolve, 500));
  await first.view.unmount();

  counted.reset();
  const again = await open(session(mode));
  const content = counted.trips.length;
  expect(again.snapshot().items.map(({ id }) => id)).toEqual(saved);
  await until(() => again.snapshot().registration === "registered");
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(repeatedReads(counted.trips)).toEqual([]);
  expect(content).toBeLessThanOrEqual(most);
  await again.view.unmount();
});
