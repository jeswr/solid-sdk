// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { SlidesProvider, useSlides } from "../../src/apps/slides/state/slides-context";
import type { PodSession } from "../../src/lib/session/pod-session";
import { h, mount } from "../drive-ui-dom";
import { countedPod, repeatedReads, until } from "../open-round-trips";

async function open(session: PodSession) {
  let current: ReturnType<typeof useSlides> | undefined;
  function Consumer() {
    current = useSlides();
    return null;
  }
  const view = await mount(
    h(SlidesProvider, { session, children: (opening) => (opening ? null : h(Consumer)) }),
  );
  await until(() => current !== undefined);
  return { view, decks: current?.decks.map(({ url }) => url) ?? [] };
}

it.each([
  "demo",
  "solid",
] as const)("reopens %s presentations in a few round trips, reading each once", async (mode) => {
  const { counted, session } = await countedPod();
  // The first opening finds an empty pod: it makes the folder and seeds the samples.
  const first = await open(session());
  expect(first.decks).toHaveLength(2);
  await new Promise((resolve) => setTimeout(resolve, 300));
  await first.view.unmount();

  counted.reset();
  const again = await open(session(mode));
  const content = counted.trips.length;
  expect(again.decks.toSorted()).toEqual(first.decks.toSorted());
  // Registration in the Type Index finishes behind the content.
  await new Promise((resolve) => setTimeout(resolve, 300));
  // Storage discovery adds four on a fresh page; the first opening paid for it here.
  expect(content).toBeLessThanOrEqual(4);
  expect(repeatedReads(counted.trips)).toEqual([]);
  await again.view.unmount();
});
