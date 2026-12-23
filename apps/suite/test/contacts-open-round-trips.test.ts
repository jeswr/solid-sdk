// AUTHORED-BY Claude Opus 5.6
import { afterEach, expect, it, vi } from "vitest";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, h, mount } from "./drive-ui-dom";
import { openSession, repeatedReads, settled } from "./open-session";

const mocks = vi.hoisted(() => ({
  // One object per session: the provider starts again whenever this changes.
  state: { status: "ready", session: undefined as PodSession | undefined },
}));
vi.mock("@/lib/session/pod-session", () => ({
  usePodSessionState: () => mocks.state,
}));

import { ContactsProvider, useContacts } from "../src/apps/contacts/state/contacts-context";
import { DEMO_ROOT } from "../src/lib/demo-pod/constants";

afterEach(() => localStorage.clear());

async function open(session: PodSession) {
  mocks.state = { status: "ready", session };
  let current: ReturnType<typeof useContacts> | undefined;
  function Consumer() {
    current = useContacts();
    return null;
  }
  const view = await mount(h(ContactsProvider, { children: h(Consumer) }));
  return { ...view, contacts: () => current as ReturnType<typeof useContacts> };
}

it("opens the address book in few round trips, reading nothing twice", async () => {
  const { visit } = await openSession();
  const { session, counted } = visit();
  const app = await open(session);
  await act(async () => {
    await vi.waitFor(() => expect(app.contacts().status).toBe("ready"));
  });
  expect(app.contacts().contacts).toHaveLength(40);
  expect(app.contacts().data.groups).toHaveLength(3);
  expect(app.contacts().data.flat.length).toBeGreaterThan(0);
  // 40 people read twelve at a time are four of these.
  expect(counted.trips.length).toBeLessThanOrEqual(8);
  await act(() => settled(counted));
  expect(repeatedReads(counted.trips)).toEqual([]);
});

it("reports an address book whose people index is missing instead of an empty one", async () => {
  const { visit, hooks } = await openSession();
  hooks.intercept = (method, url) =>
    method === "GET" && url === `${DEMO_ROOT}contacts/people.ttl`
      ? new Response(null, { status: 404 })
      : undefined;
  const { session } = visit();
  const app = await open(session);
  await act(async () => {
    await vi.waitFor(() => expect(app.contacts().status).toBe("error"));
  });
  expect(app.contacts().contacts).toEqual([]);
});
