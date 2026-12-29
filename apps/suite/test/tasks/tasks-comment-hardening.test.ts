// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Opus 5.5
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TaskComments } from "../../src/apps/tasks/components/detail/comments";
import { act, click, h, mount } from "../drive-ui-dom";
import { webId } from "./pod";
import { frameCache } from "./tasks-frame-fixtures";

let context: { cache: Awaited<ReturnType<typeof frameCache>>["cache"]; webId: string };
vi.mock("../../src/apps/tasks/state/tasks-context", () => ({ useTasks: () => context }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: { error: vi.fn() },
}));

import { toast } from "@jeswr/suite-ui";

beforeEach(() => {
  vi.stubGlobal("HTMLTextAreaElement", window.HTMLTextAreaElement);
  vi.mocked(toast.error).mockClear();
});
function button(name: string, parent: ParentNode = document) {
  const result = [...parent.querySelectorAll("button")].find(
    (node) => node.textContent?.trim() === name,
  );
  if (!result) throw new Error(`Missing ${name}`);
  return result;
}
function field(label = "Comment") {
  const element = [...document.querySelectorAll("label")].find(
    (node) => node.textContent === label,
  );
  const result = element && document.getElementById(element.htmlFor);
  if (!(result instanceof HTMLTextAreaElement)) throw new Error(`Missing ${label}`);
  return result;
}
async function type(value: string, label = "Comment") {
  await act(() => {
    const input = field(label);
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
      input,
      value,
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function _shortcut(label = "Comment", metaKey = false, isComposing = false) {
  await act(() =>
    field(label).dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        ctrlKey: !metaKey,
        metaKey,
        isComposing,
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
}
const settle = () =>
  act(() =>
    vi.waitFor(() =>
      expect(document.querySelector(".tsk-comments")?.getAttribute("aria-busy")).toBe("false"),
    ),
  );
async function setup() {
  const fixture = await frameCache();
  context = { cache: fixture.cache, webId };
  const task = await fixture.store.createTask(fixture.inbox, { state: "open", title: "Discuss" });
  const comments = fixture.store.comments(fixture.inbox, task);
  return {
    ...fixture,
    task,
    comments,
    render: () => mount(h(TaskComments, { stored: task, project: fixture.inbox })),
  };
}
describe("task comment hardening", () => {
  it("renders the pane without comments when the store cannot be constructed", async () => {
    const fixture = await setup();
    fixture.inbox.tracker.stateStore = "bad";
    const { host } = await mount(h(TaskComments, { stored: fixture.task, project: fixture.inbox }));
    expect(host.textContent).toContain("Comments aren't available");
  });
  it("keeps the editor and draft when its comment fails to load on refresh", async () => {
    const fixture = await setup();
    const original = await fixture.comments.create("Original");
    const { host } = await fixture.render();
    await settle();
    await click(button("Edit"));
    await type("My draft", "Edit comment");
    fixture.pod.intercept = (request) =>
      request.url === original.url ? new Response(null, { status: 503 }) : undefined;
    await act(() => window.dispatchEvent(new Event("focus")));
    await settle();
    expect(field("Edit comment").value).toBe("My draft");
    expect(host.textContent).not.toBeNull();
  });
  it("refuses over-long bodies on write and reads them as malformed", async () => {
    const { comments, pod } = await setup();
    await expect(comments.create("x".repeat(10_001))).rejects.toThrow("limited to 10,000");
    const ok = await comments.create("x".repeat(10_000));
    await expect(comments.edit(ok, "y".repeat(10_001))).rejects.toThrow("limited to 10,000");
    const file = pod.files.get(ok.url);
    if (!file) throw new Error("missing");
    pod.seed(ok.url, file.body.replace("x".repeat(10_000), "x".repeat(10_001)));
    expect(await comments.list()).toEqual([]);
  });
  it("reads at most 500 comment resources per listing", async () => {
    const { comments, pod } = await setup();
    const first = await comments.create("seed");
    const file = pod.files.get(first.url);
    if (!file) throw new Error("missing");
    for (let i = 0; i < 520; i++)
      pod.seed(
        first.url.replace(/[^/]+\.ttl$/, `c${String(i).padStart(4, "0")}.ttl`),
        file.body.replaceAll(first.url, "urn:x"),
      );
    pod.requests.length = 0;
    await comments.list();
    expect(
      pod.requests.filter((request) => request.url.endsWith(".ttl")).length,
    ).toBeLessThanOrEqual(500);
  });
  it("keeps the newest comments the listing reports when it caps (sst-fz69)", async () => {
    const { comments, pod } = await setup();
    const first = await comments.create("seed");
    const file = pod.files.get(first.url);
    if (!file) throw new Error("missing");
    const name = (i: number) =>
      first.url.replace(/[^/]+\.ttl$/, `c${String(i).padStart(4, "0")}.ttl`);
    for (let i = 0; i < 510; i++) pod.seed(name(i), file.body.replaceAll(first.url, name(i)));
    // The listing names the oldest first; the last ten are the newest. One reports stat:mtime.
    const container = first.url.replace(/[^/]+\.ttl$/, "");
    const members = [first.url, ...Array.from({ length: 510 }, (_, i) => name(i))];
    const listing = [
      `<${container}> a <http://www.w3.org/ns/ldp#BasicContainer>;`,
      `  <http://www.w3.org/ns/ldp#contains> ${members.map((url) => `<${url}>`).join(", ")}.`,
      ...members
        .slice(1)
        .map((url, i) =>
          i === 509
            ? `<${url}> <http://www.w3.org/ns/posix/stat#mtime> ${1_800_000_000 + i}.`
            : `<${url}> <http://purl.org/dc/terms/modified> "${new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString()}"^^<http://www.w3.org/2001/XMLSchema#dateTime>.`,
        ),
    ].join("\n");
    pod.intercept = (request) =>
      request.method === "GET" && request.url === container
        ? new Response(listing, { headers: { "Content-Type": "text/turtle" } })
        : undefined;
    pod.requests.length = 0;
    await comments.list();
    const read = pod.requests.filter((request) => request.url.endsWith(".ttl")).map((r) => r.url);
    expect(read).toHaveLength(500);
    expect(read).toContain(name(509));
    expect(read).toContain(name(10));
    expect(read).not.toContain(name(9));
    // The seed reports no time: it sorts after every dated member and is left out.
    expect(read).not.toContain(first.url);
  });
  it("reports, once and with a Retry, comments a task delete could not remove (sst-fz69)", async () => {
    const { cache, failures, inbox, store, pod } = await setup();
    const created = await cache.createTask(inbox, { title: "Commented" });
    if (!created) throw new Error("missing");
    const root = await store.comments(inbox, created).create("Gone");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    pod.intercept = (request) =>
      request.method === "DELETE" && request.url === root.url
        ? new Response(null, { status: 503 })
        : undefined;
    expect(await cache.deleteTask(created)).toBe(true);
    expect(failures).toHaveBeenCalledExactlyOnceWith(
      new Error("Couldn't remove the comments of a deleted task"),
      expect.any(Function),
    );
    const other = await cache.createTask(inbox, { title: "Second" });
    if (!other) throw new Error("missing");
    await cache.deleteTask(other);
    expect(failures).toHaveBeenCalledOnce();
    const retry = failures.mock.calls[0]?.[1] as () => void;
    // Still failing: reported again after the Retry.
    retry();
    await vi.waitFor(() => expect(failures).toHaveBeenCalledTimes(2));
    pod.intercept = undefined;
    const again = failures.mock.calls[1]?.[1] as () => void;
    again();
    await vi.waitFor(() => expect(pod.files.has(root.url)).toBe(false));
    expect(store.commentCleanupPending).toEqual([]);
    expect(failures).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
  it("keeps a committed move when only its comments are still moving (int10 590-F9)", async () => {
    const { cache, failures, inbox, store, pod } = await setup();
    const target = await cache.createProject("Target");
    if (!target) throw new Error("missing");
    await cache.loadTasks(target);
    const created = await cache.createTask(inbox, { title: "Moving" });
    if (!created) throw new Error("missing");
    const root = await store.comments(inbox, created).create("Comes along");
    pod.intercept = (request) =>
      request.method === "DELETE" && request.url === root.url
        ? new Response(null, { status: 503 })
        : undefined;
    const moved = await cache.moveTaskToProject(created, target);
    expect(moved?.url.startsWith(target.tracker.stateStore as string)).toBe(true);
    expect(cache.getSnapshot().tasks[target.url]?.items.map((item) => item.url)).toEqual([
      moved?.url,
    ]);
    expect(cache.getSnapshot().tasks[inbox.url]?.items).toEqual([]);
    expect(failures).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: "Some comments are still moving. Retry" }),
      expect.any(Function),
    );
    const retry = failures.mock.calls[0]?.[1] as () => void;
    // A Retry that fails again is quiet; the next one finishes the comments.
    retry();
    await vi.waitFor(() =>
      expect(pod.requests.filter((r) => r.method === "DELETE" && r.url === root.url).length).toBe(
        2,
      ),
    );
    pod.intercept = undefined;
    retry();
    await vi.waitFor(() => expect(pod.files.has(root.url)).toBe(false));
  });
  it("deletes a deleted task's comments and replies but not other tasks'", async () => {
    const { store, inbox, comments, task, pod } = await setup();
    const other = await store.createTask(inbox, { state: "open", title: "Other" });
    const keep = await store.comments(inbox, other).create("Keep");
    const root = await comments.create("Gone");
    const reply = await comments.reply(root, "Gone too");
    await store.deleteTask(task);
    expect(pod.files.has(root.url)).toBe(false);
    expect(pod.files.has(reply.url)).toBe(false);
    expect(pod.files.has(keep.url)).toBe(true);
    expect(store.commentCleanupPending).toEqual([]);
  });
  it("keeps the task delete and retries comment cleanup when a comment DELETE fails", async () => {
    const { store, comments, task, pod } = await setup();
    const root = await comments.create("Gone");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    pod.intercept = (request) =>
      request.method === "DELETE" && request.url === root.url
        ? new Response(null, { status: 503 })
        : undefined;
    await store.deleteTask(task);
    expect(pod.files.has(task.url)).toBe(false);
    expect(pod.files.has(root.url)).toBe(true);
    expect(store.commentCleanupPending).toEqual([task.url]);
    pod.intercept = undefined;
    await store.retryCommentCleanup();
    expect(pod.files.has(root.url)).toBe(false);
    expect(store.commentCleanupPending).toEqual([]);
    warn.mockRestore();
  });
});
