// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
/** The card for a task or an event in the demo agent's conversation, on a real demo pod. */
import type { ConversationTurn } from "@jeswr/agent-model";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { Thread, type ThreadRequests } from "../src/apps/agent/components/chat-thread";
import type { AgentClient } from "../src/apps/agent/lib/client";
import { addEntries } from "../src/apps/calendar/state/add-to-calendar";
import { discoverCalendars } from "../src/apps/calendar/state/repository";
import { TaskStore } from "../src/apps/tasks/lib/model/store";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/pod-session";

vi.mock("next/link", () => ({ default: "a" }));

let session: PodSession;
beforeEach(async () => {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(Date.now()) });
  session = {
    mode: "demo",
    webId: DEMO_WEBID,
    storageUrl: DEMO_ROOT,
    fetch: vi.fn(pod.fetch),
    subscribe: () => () => {},
  } as unknown as PodSession;
});
afterEach(cleanup);

const requests = {
  find: () => undefined,
  lookup: () => "missing",
  memories: () => [],
  accounts: [],
} as unknown as ThreadRequests;
const turn = (id: string, role: "owner" | "agent", text: string) =>
  ({
    id: `${DEMO_ROOT}agent/conversations/one/${id}.ttl`,
    role,
    text,
    createdAt: "2026-12-24T10:00:00Z",
    refersToProposal: [],
  }) as unknown as ConversationTurn;
const show = (turns: ConversationTurn[], over: Partial<PodSession> = {}) =>
  render(
    <Thread
      turns={turns}
      pending={[]}
      requests={requests}
      session={{ ...session, ...over } as PodSession}
      client={{} as AgentClient}
      now={Date.parse("2026-12-24T10:00:00Z")}
      waiting={false}
      notice={null}
      retry={() => {}}
      discard={() => {}}
      again={() => {}}
      ask={() => {}}
      repeats={[]}
    />,
  );
const asked = (text: string) => [turn("1", "owner", text), turn("2", "agent", "Here it is.")];
const tasks = async () => {
  const store = new TaskStore({
    storage: DEMO_ROOT,
    webId: DEMO_WEBID,
    fetch: session.fetch,
    ensurePrivateTasksAccess: async () => true,
    ensurePrivateIndexAccess: async () => true,
  });
  const inbox = await store.bootstrapInbox();
  return (await store.listTasks(inbox.tracker.stateStore as string)).map(({ task }) => task);
};
/** Once the card has looked whether it was added before. */
const button = async (name: string) => {
  const found = await screen.findByRole<HTMLButtonElement>("button", { name });
  await waitFor(() => expect(found.disabled).toBe(false), { timeout: 20_000 });
  return found;
};

it("adds the task when the owner presses, once however often it is asked", async () => {
  const conversation = asked("Add a task to buy milk tomorrow");
  show(conversation);
  expect((await screen.findByRole("heading", { name: "Buy milk" })).nextSibling?.textContent).toBe(
    "Task, due Fri 25 Dec",
  );
  expect((await tasks()).some(({ title }) => title === "Buy milk")).toBe(false);
  fireEvent.click(await button("Add to Tasks"));
  const status = await screen.findByText("Added to Tasks");
  // The focus moves in an effect, just after the words appear.
  await waitFor(() => expect(document.activeElement).toBe(status));
  expect(screen.getByRole("link", { name: "Open Tasks" }).getAttribute("href")).toBe(
    "/tasks/inbox",
  );
  cleanup();
  show(conversation);
  // It is found without a press, and takes no focus.
  expect(document.activeElement).not.toBe(await screen.findByText("Already in Tasks"));
  expect(screen.queryByRole("button", { name: "Add to Tasks" })).toBeNull();
  const added = (await tasks()).filter(({ title }) => title === "Buy milk");
  expect(added).toHaveLength(1);
  expect(added[0]).toMatchObject({ allDay: "2026-12-25", state: "open" });
}, 60_000);
it("says when the task may not have been added, and lets the owner try again", async () => {
  show(asked("Add a task to buy milk tomorrow"));
  const add = await button("Add to Tasks");
  const online = vi.mocked(session.fetch).getMockImplementation() as typeof fetch;
  vi.mocked(session.fetch).mockRejectedValue(new Error("offline"));
  fireEvent.click(add);
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Trying again won't add it twice",
  );
  vi.mocked(session.fetch).mockImplementation(online);
  fireEvent.click(await button("Try again"));
  await screen.findByText(/^(?:Added to|Already in) Tasks$/);
  expect((await tasks()).filter(({ title }) => title === "Buy milk")).toHaveLength(1);
}, 60_000);
it("offers an event through the calendar's own button", async () => {
  show(asked("Create an event for lunch with Bob on Monday at 1pm"));
  await screen.findByRole("heading", { name: "Lunch with Bob" });
  const add = await button("Add to calendar");
  await waitFor(() => expect((add as HTMLButtonElement).disabled).toBe(false));
  expect(screen.getByText(/^Event, Mon 28 Dec, \d\d:00 to \d\d:00$/)).toBeTruthy();
});
it("does not offer an event again that is in the calendar, which would undo later edits", async () => {
  const conversation = asked("Create an event for lunch with Bob on Monday at 1pm");
  const { calendars } = await discoverCalendars(session);
  const [target] = calendars;
  if (!target) throw new Error("The demo has a calendar");
  await addEntries(session, calendars, target, [
    { source: conversation[0]?.id as string, name: "Lunch", start: "2026-12-28" },
  ]);
  show(conversation);
  expect(
    await screen.findByText(`Already in ${target.title}`, {}, { timeout: 20_000 }),
  ).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Add to calendar" })).toBeNull();
  expect(screen.getByRole("link", { name: "Open in Calendar" }).getAttribute("href")).toMatch(
    /^\/calendar\/week\?d=2026-12-28&event=/,
  );
}, 60_000);
it("offers nothing before the agent has answered, for other messages, or for a real agent", async () => {
  const conversation = asked("Add a task to buy milk tomorrow");
  show(conversation.slice(0, 1));
  show(asked("What's on tomorrow?"));
  show(conversation, { mode: "extension" });
  await waitFor(() => expect(screen.getAllByText("Here it is.")).toHaveLength(2));
  expect(screen.queryByRole("article")).toBeNull();
});
