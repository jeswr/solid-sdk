// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { expect, it } from "vitest";
import { EventsProvider, useEvents } from "../../src/apps/events/state/events-context";
import type { PodSession } from "../../src/lib/session/pod-session";
import { h, mount } from "../drive-ui-dom";
import { countedPod, repeatedReads, until } from "../open-round-trips";

async function open(session: PodSession) {
  let current: ReturnType<typeof useEvents> | undefined;
  function Consumer() {
    current = useEvents();
    return null;
  }
  const view = await mount(h(EventsProvider, { session, children: h(Consumer) }));
  // Making the samples notifies the app, so its first readings can still be empty.
  await until(() => current?.events.length === 6);
  expect(current?.events.map(({ name }) => name)).toContain("Board games night");
  return { view, error: current?.error, events: current?.events.map(({ url }) => url) ?? [] };
}

it.each([
  "demo",
  "solid",
] as const)("reopens %s invitations in a few round trips, reading each once", async (mode) => {
  const { counted, session } = await countedPod();
  // The first opening finds an empty pod and shows the samples it makes.
  const first = await open(session());
  expect(first).toMatchObject({ error: false });
  await first.view.unmount();
  await new Promise((resolve) => setTimeout(resolve, 300));

  counted.reset();
  const again = await open(session(mode));
  expect(again.events).toEqual(first.events);
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(counted.trips.length).toBeLessThanOrEqual(3);
  expect(repeatedReads(counted.trips)).toEqual([]);
  await again.view.unmount();
});
