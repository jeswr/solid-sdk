// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import {
  type TasksContextValue,
  TasksProvider,
  useTasks,
} from "../../src/apps/tasks/state/tasks-context";
import { DEMO_ROOT } from "../../src/lib/demo-pod/constants";
import type { PodSession } from "../../src/lib/session/pod-session";
import { act, h, mount } from "../drive-ui-dom";
import { openSession, repeatedReads, settled } from "../open-session";

const inboxUrl = `${DEMO_ROOT}tasks/projects/inbox.ttl`;

async function open(session: PodSession) {
  let current: TasksContextValue | undefined;
  const statuses: string[] = [];
  function Consumer() {
    current = useTasks();
    statuses.push(`${current.status}:${current.projects.length}`);
    return null;
  }
  const view = await mount(h(TasksProvider, { session, children: h(Consumer) }));
  return { ...view, statuses, tasks: () => current as TasksContextValue };
}

it("reopens to its tasks in few round trips, reading nothing twice and writing nothing", async () => {
  const { visit } = await openSession();
  const first = visit();
  const opened = await open(first.session);
  await act(async () => {
    // A slow machine can list the projects before the Inbox among them.
    const inbox = await vi.waitFor(() => {
      expect(opened.tasks().status).toBe("ready");
      const inbox = opened.tasks().projects.find((project) => project.url === inboxUrl);
      expect(inbox).toBeDefined();
      return inbox;
    });
    if (!inbox) throw new Error("Missing Inbox");
    for (let index = 0; index < 20; index++)
      await opened.tasks().createTask(inbox, { title: `Task ${index}` });
    await settled(first.counted);
  });
  await opened.unmount();

  const { session, counted } = visit();
  const reopened = await open(session);
  await act(async () => {
    await vi.waitFor(() => expect(reopened.tasks().views).toHaveLength(20));
  });
  expect(counted.trips.length).toBeLessThanOrEqual(7);
  await act(() => settled(counted));
  // Only the Inbox is read again, by the listing, to show the revision the checks passed on.
  expect(repeatedReads(counted.trips)).toEqual([`GET ${inboxUrl}`]);
  expect(counted.trips.flat().filter((request) => !/^(GET|HEAD) /.test(request))).toEqual([]);
});

it("shows no project until the privacy checks pass, and the same error when they fail", async () => {
  const { visit, hooks } = await openSession();
  const first = visit();
  const opened = await open(first.session);
  await act(() => settled(first.counted));
  await opened.unmount();
  // The listing reads fine; only the access check on the Inbox is refused.
  hooks.intercept = (method, url) =>
    method === "HEAD" && url === inboxUrl ? new Response(null, { status: 200 }) : undefined;
  const { session, counted } = visit();
  const refused = await open(session);
  await act(() => settled(counted));
  expect(refused.tasks().status).toBe("error");
  expect(refused.tasks().error).toMatchObject({ status: 403, url: inboxUrl });
  expect(refused.statuses.every((status) => status.endsWith(":0"))).toBe(true);
});

it("opens on an empty pod: the Inbox is created and then listed", async () => {
  const { visit } = await openSession({ seeded: false });
  const { session, counted } = visit();
  await session.fetch(`${DEMO_ROOT}profile/card`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: "",
  });
  const opened = await open(session);
  await act(() => settled(counted));
  expect(opened.tasks().status).toBe("ready");
  expect(opened.tasks().projects.map((project) => project.url)).toEqual([inboxUrl]);
});

// Reloading straight after a change lost it without a word.
it("asks before the page closes only while a change is on its way to the pod", async () => {
  const { visit } = await openSession();
  const opened = await open(visit().session);
  const leaving = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  await act(async () => {
    await vi.waitFor(() => expect(opened.tasks().status).toBe("ready"));
  });
  expect(leaving()).toBe(false);
  let created: Promise<unknown> | undefined;
  await act(async () => {
    created = opened.tasks().createProject("Garden");
  });
  const during = leaving();
  await act(async () => {
    await created;
  });
  expect([during, leaving()]).toEqual([true, false]);
  await opened.unmount();
});
