// AUTHORED-BY GPT-6.3 Astra
import { Fragment } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { Composer } from "../../src/apps/tasks/components/composer/composer";
import { UnreadTasks } from "../../src/apps/tasks/components/unread-tasks";
import { TaskStore } from "../../src/apps/tasks/lib/model/store";
import { TasksProvider, useTasks } from "../../src/apps/tasks/state/tasks-context";
import { DEMO_ROOT, DEMO_WEBID } from "../../src/lib/demo-pod/constants";
import { ConnectionContext } from "../../src/shell/sync/connection-state";
import { EditContext } from "../../src/shell/sync/edit-context";
import { openEdits } from "../../src/shell/sync/edit-session";
import { act, h, mount } from "../drive-ui-dom";
import { openSession, settled } from "../open-session";

vi.mock("next/navigation", () => ({
  usePathname: () => "/tasks/inbox",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.stubGlobal("matchMedia", window.matchMedia);
for (const name of [
  "HTMLFormElement",
  "HTMLButtonElement",
  "DocumentFragment",
  "ShadowRoot",
  "Document",
] as const)
  vi.stubGlobal(name, window[name]);

const warning = "This device can’t save tasks offline. Reconnect to add a task.";
const edits: ReturnType<typeof openEdits>[] = [];
afterEach(() => {
  for (const queue of edits.splice(0)) queue.close();
  vi.restoreAllMocks();
});

function Form() {
  const tasks = useTasks();
  const inbox = tasks.projects.find(({ url }) => url === tasks.inboxUrl);
  if (!inbox || tasks.tasks[inbox.url]?.status !== "ready") return null;
  return h(
    Fragment,
    null,
    h(UnreadTasks, { empty: true }),
    h(Composer, { project: inbox, onClose: vi.fn() }),
  );
}

async function setup(queue: "missing" | "blocked" | "available" | "another account") {
  const { session, counted } = (await openSession()).visit();
  const id = "demo";
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  // jsdom requires its own signal for listeners on the demo window.
  vi.stubGlobal("AbortController", window.AbortController);
  vi.stubGlobal("AbortSignal", window.AbortSignal);
  const shell =
    queue === "missing"
      ? null
      : openEdits(
          {
            id,
            name: "Alice",
            kind: "demo",
            storageUrl: DEMO_ROOT,
            webId: queue === "another account" ? "https://other.example/#me" : DEMO_WEBID,
          },
          session.fetch,
          () => true,
        );
  if (shell) {
    edits.push(shell);
    await shell.outbox.ready;
    if (queue === "blocked") {
      const failed = Promise.reject(new Error("Cannot open storage"));
      void failed.catch(() => {});
      Object.defineProperty(shell.outbox, "ready", { value: failed });
    }
  }
  const render = (connected: boolean) =>
    h(
      ConnectionContext,
      {
        value: { getSnapshot: () => (connected ? "online" : "offline"), subscribe: () => () => {} },
      },
      h(EditContext, { value: shell }, h(TasksProvider, { session, children: h(Form) })),
    );
  const view = await mount(render(true));
  await act(() => settled(counted));
  const input = await vi.waitFor(() => {
    const field = view.host.querySelector<HTMLTextAreaElement>(
      ".tsk-composer textarea[placeholder]",
    );
    if (!field) throw new Error("Missing form");
    return field;
  });
  expect(view.host.textContent).not.toContain(warning);
  const connect = async (connected: boolean) => {
    online.mockReturnValue(connected);
    await view.render(render(connected));
  };
  await connect(false);
  const type = async () =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
        input,
        "Buy milk",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  return { ...view, shell, input, type, connect, counted, session };
}

it.each([
  "missing",
  "blocked",
  "another account",
] as const)("explains the offline limit before typing with the demo queue %s and keeps the draft on reconnect", async (queue) => {
  const { host, input, type, connect } = await setup(queue);
  expect(input.value).toBe("");
  expect(host.textContent).not.toContain("You can still add a task");
  const description = input.getAttribute("aria-describedby");
  expect(document.getElementById(description ?? "")?.textContent).toBe(warning);
  await type();
  const add = input.form?.querySelector<HTMLButtonElement>('button[type="submit"]');
  expect(add?.disabled).toBe(true);
  await act(() => input.form?.requestSubmit());
  expect(input.value).toBe("Buy milk");
  await connect(true);
  expect(add?.disabled).toBe(false);
  expect(host.textContent).not.toContain(warning);
  expect(input.hasAttribute("aria-describedby")).toBe(false);
  expect(input.value).toBe("Buy milk");
  await act(() => input.form?.requestSubmit());
  await act(() => vi.waitFor(() => expect(input.value).toBe("")));
});

it("keeps a pasted list separate from the typed task while the demo queue is unavailable", async () => {
  const { input, type, connect, host } = await setup("missing");
  await type();
  await act(() => {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { getData: () => "Apples\nOranges" } });
    input.dispatchEvent(event);
  });
  const review = host.querySelector<HTMLTextAreaElement>('[aria-label="Pasted tasks"]');
  expect(review?.value).toBe("Apples\nOranges");
  const add = [...host.querySelectorAll("button")].find(
    (node) => node.textContent === "Add pasted tasks",
  );
  expect(add?.disabled).toBe(true);
  await connect(true);
  expect(add?.disabled).toBe(false);
  expect(input.value).toBe("Buy milk");
  expect(review?.value).toBe("Apples\nOranges");
  await act(() => add?.click());
  await act(() => vi.waitFor(() => expect(review?.isConnected).toBe(false)));
  expect(input.value).toBe("Buy milk");
});

it("accepts a demo task offline and sends it once on reconnect", async () => {
  const { host, input, type, connect, shell, counted, session } = await setup("available");
  expect(host.textContent).not.toContain(warning);
  expect(host.textContent).toContain("You can still add a task");
  await type();
  await act(() => input.form?.requestSubmit());
  await act(() => vi.waitFor(() => expect(input.value).toBe("")));
  expect(shell?.outbox.pending()).toHaveLength(1);
  const url = shell?.outbox.pending()[0]?.url;
  if (!url) throw new Error("Missing task address");
  counted.reset();
  await connect(true);
  await act(() => shell?.connect(null));
  await act(() => vi.waitFor(() => expect(shell?.outbox.pending()).toEqual([]), { timeout: 5000 }));
  expect(counted.trips.flat().filter((request) => request === `PUT ${url}`)).toHaveLength(1);
  const store = new TaskStore({ fetch: session.fetch, webId: DEMO_WEBID, storage: DEMO_ROOT });
  expect((await store.readTask(url)).task.title).toBe("Buy milk");
});
