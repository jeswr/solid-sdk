// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { TaskComments } from "../../src/apps/tasks/components/detail/comments";
import { TaskCommentStore } from "../../src/apps/tasks/lib/model/comments";
import { memberName } from "../../src/apps/tasks/lib/views/member-name";
import { dropSentDraft } from "../../src/apps/tasks/state/session-draft";
import { SessionContext } from "../../src/lib/session/shell-pod-session";
import { act, click, deferred, h, mount } from "../drive-ui-dom";
import { webId } from "./pod";
import { frameCache } from "./tasks-frame-fixtures";

let context: { cache: Awaited<ReturnType<typeof frameCache>>["cache"]; webId: string };
vi.mock("../../src/apps/tasks/state/tasks-context", () => ({ useTasks: () => context }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: { error: vi.fn(), success: vi.fn() },
}));

import { toast } from "@jeswr/suite-ui";

beforeEach(() => {
  vi.stubGlobal("HTMLTextAreaElement", window.HTMLTextAreaElement);
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.success).mockClear();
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
async function shortcut(label = "Comment", metaKey = false, isComposing = false) {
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
/** Press Undo in the message that the last delete showed. */
async function undoDelete() {
  const [message, options] = vi.mocked(toast.success).mock.lastCall as unknown as [
    string,
    { action: { label: string; onClick: () => void } },
  ];
  expect([message, options.action.label]).toEqual(["Deleted comment", "Undo"]);
  await act(async () => options.action.onClick());
}
describe("task comment UI", () => {
  // Deleting a comment was the one delete in Tasks that could not be undone.
  it("Undo brings back a deleted comment and a deleted reply", async () => {
    const fixture = await setup();
    const root = await fixture.comments.create("Root");
    await fixture.comments.reply(root, "Answer");
    const { host } = await fixture.render();
    await settle();
    await click(button("Delete", host.querySelectorAll(".tsk-comment-message")[1] as Element));
    await settle();
    expect(host.textContent).not.toContain("Answer");
    await undoDelete();
    await vi.waitFor(() => expect(host.textContent).toContain("Answer"));
    await click(button("Delete"));
    await settle();
    expect(host.textContent).not.toContain("Root");
    await undoDelete();
    await vi.waitFor(() => expect(host.textContent).toContain("Root"));
    const [thread] = await fixture.comments.list();
    expect(thread?.root).toMatchObject({ text: "Root", deleted: false, created: root.created });
    expect(thread?.replies.map(({ text }) => text)).toEqual(["Answer"]);
  });

  it("Undo says so when the comment can't come back, and can be tried again", async () => {
    const fixture = await setup();
    const root = await fixture.comments.create("Root");
    const { host } = await fixture.render();
    await settle();
    await click(button("Delete"));
    await settle();
    fixture.pod.intercept = (request) =>
      request.method === "PUT" ? new Response(null, { status: 503 }) : undefined;
    await undoDelete();
    await vi.waitFor(() =>
      expect(toast.error).toHaveBeenLastCalledWith("Couldn't bring the comment back", {
        action: { label: "Try again", onClick: expect.any(Function) },
      }),
    );
    fixture.pod.intercept = undefined;
    fixture.pod.seed(root.url, fixture.pod.files.get(root.url)?.body ?? "");
    await undoDelete();
    await vi.waitFor(() =>
      expect(toast.error).toHaveBeenLastCalledWith(
        "This comment changed since, so it was not brought back",
        undefined,
      ),
    );
    expect(host.textContent).not.toContain("Root");
  });

  it("loads only on mount and supports Comment, Reply, Edit and Delete by keyboard", async () => {
    const fixture = await setup();
    expect(
      fixture.pod.requests.some((request) => request.url.startsWith(fixture.comments.container)),
    ).toBe(false);
    const { host } = await fixture.render();
    await settle();
    expect(host.textContent).toContain("No comments yet");
    expect(button("Comment").disabled).toBe(true);
    await act(() => field().focus());
    await type("Root");
    await shortcut();
    await settle();
    expect((await fixture.comments.list())[0]?.root.text).toBe("Root");
    expect(field().value).toBe("");
    await vi.waitFor(() => expect(document.activeElement).toBe(field()));
    const reply = button("Reply");
    await click(reply);
    expect(document.activeElement).toBe(field("Reply"));
    await type("Answer", "Reply");
    await shortcut("Reply", true);
    await settle();
    expect((await fixture.comments.list())[0]?.replies[0]?.text).toBe("Answer");
    await vi.waitFor(() => expect(document.activeElement).toBe(reply));
    await click(button("Edit"));
    expect(document.activeElement).toBe(field("Edit comment"));
    await type("Changed", "Edit comment");
    await click(button("Save"));
    await settle();
    expect((await fixture.comments.list())[0]?.root.text).toBe("Changed");
    await click(button("Delete"));
    await settle();
    expect(host.textContent).toContain("[Comment deleted]");
    expect(host.textContent).toContain("Answer");
    expect(document.activeElement).toBe(host.querySelector("h3"));
    expect(host.querySelector("time")?.getAttribute("datetime")).toBeTruthy();
  });

  it("returns focus after sending even when a frame comes before the controls are enabled", async () => {
    // The Reply button and the box are disabled while saving; focusing them then was lost.
    const frame = globalThis.requestAnimationFrame;
    onTestFinished(() => void vi.stubGlobal("requestAnimationFrame", frame));
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callback(0);
      return 0;
    });
    const fixture = await setup();
    await fixture.render();
    await settle();
    await act(() => field().focus());
    await type("Root");
    await shortcut();
    await settle();
    expect(document.activeElement).toBe(field());
    const reply = button("Reply");
    await click(reply);
    await type("Answer", "Reply");
    await shortcut("Reply", true);
    await settle();
    expect(document.activeElement).toBe(reply);
  });

  it("uses the assignment name helper, plain text and safe http(s) links, with own-only controls", async () => {
    const fixture = await setup();
    const other = new TaskCommentStore(
      fixture.inbox,
      fixture.task,
      "https://bob.test/profile#me",
      fixture.pod.fetch,
    );
    await other.create(
      "<img src=x onerror=alert(1)> javascript:alert(1) data:text/html,bad https://example.org/path http://example.org/ <https://>",
    );
    const { host } = await fixture.render();
    await settle();
    expect(host.textContent).toContain(memberName("https://bob.test/profile#me"));
    expect(memberName("invalid")).toBe("invalid");
    // Path-based pods on one host stay distinguishable (int10 590-F6).
    expect(memberName("https://pod.example/alice/profile/card#me")).toBe("pod.example/alice");
    expect(memberName("https://pod.example/bob/profile/card#me")).toBe("pod.example/bob");
    expect(memberName("https://pod.example/jos%C3%A9/profile/card#me")).toBe("pod.example/josé");
    expect(memberName("https://pod.example/%E0%A4%A/card#me")).toBe("pod.example/%E0%A4%A");
    expect(memberName("https://alice.pod.example/profile/card#me")).toBe("alice.pod.example");
    expect(memberName("https://alice.example/#me")).toBe("alice.example");
    expect(memberName("https://alice.example/me")).toBe("alice.example");
    expect(host.textContent).toContain("<img src=x onerror=alert(1)>");
    expect(host.querySelector("img")).toBeNull();
    expect([...host.querySelectorAll("a")].map((node) => node.href)).toEqual([
      "https://example.org/path",
      "http://example.org/",
    ]);
    for (const link of host.querySelectorAll("a")) {
      expect(link.target).toBe("_blank");
      expect(link.rel).toBe("noopener noreferrer");
    }
    expect(
      [...host.querySelectorAll("button")].some((node) =>
        ["Edit", "Delete"].includes(node.textContent ?? ""),
      ),
    ).toBe(false);
  });

  // The reopened form used to keep the sent words, so Send posted them twice.
  it.each([
    ["clears the form opened meanwhile", "", ""],
    ["keeps other words typed meanwhile", "Something else", "Something else"],
  ])("when a comment is saved after its pane has gone, %s", async (_, typed, left) => {
    sessionStorage.clear();
    const fixture = await setup();
    const first = await fixture.render();
    await settle();
    await type("Sent once");
    const gate = deferred<undefined>();
    fixture.pod.intercept = (request) =>
      request.method === "PUT" && request.url.startsWith(fixture.comments.container)
        ? gate.promise
        : undefined;
    await shortcut();
    await first.unmount();
    const { host } = await fixture.render();
    await settle();
    expect(field().value).toBe("Sent once");
    if (typed) await type(typed);
    await act(() => gate.resolve(undefined));
    await act(() =>
      vi.waitFor(async () => {
        expect(await fixture.comments.list()).toHaveLength(1);
        expect(field().value).toBe(left);
      }),
    );
    if (typed) expect(sessionStorage.length).toBe(1);
    else {
      await act(() => vi.waitFor(() => expect(host.textContent).toContain("Sent once")));
      expect(sessionStorage.length).toBe(0);
    }
    sessionStorage.clear();
  });
  it("ignores another task's comment being saved", async () => {
    const fixture = await setup();
    await fixture.render();
    await settle();
    await type("Mine");
    await act(() => dropSentDraft("another task", { text: "" }));
    expect(field().value).toBe("Mine");
    sessionStorage.clear();
  });
  it("shows loading and inline listing errors with Retry", async () => {
    const fixture = await setup();
    const gate = deferred<Response | undefined>();
    fixture.pod.intercept = (request) =>
      request.url === fixture.comments.container ? gate.promise : undefined;
    const { host } = await fixture.render();
    expect(host.textContent).toContain("Loading comments…");
    await act(() => gate.resolve(new Response(null, { status: 503 })));
    await settle();
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    fixture.pod.intercept = undefined;
    await click(button("Retry"));
    await settle();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.textContent).toContain("No comments yet");
  });

  it("keeps denied drafts and shows the permission toast", async () => {
    const fixture = await setup();
    const { host } = await fixture.render();
    await settle();
    fixture.pod.intercept = (request) =>
      request.method === "PUT" ? new Response(null, { status: 403 }) : undefined;
    await type("Draft");
    await shortcut();
    await settle();
    expect(field().value).toBe("Draft");
    expect(toast.error).toHaveBeenCalledWith("You don't have permission to do that");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "You don't have permission",
    );
    fixture.pod.intercept = undefined;
    await click(button("Comment"));
    await settle();
    expect((await fixture.comments.list())[0]?.root.text).toBe("Draft");
  });

  it("retains the opening revision and draft across focus refreshes and conflicts until Reload", async () => {
    const fixture = await setup();
    const original = await fixture.comments.create("Original");
    const { host } = await fixture.render();
    await settle();
    await click(button("Edit"));
    await type("My draft", "Edit comment");
    await fixture.comments.edit(original, "Remote edit");
    await act(() => window.dispatchEvent(new Event("focus")));
    await settle();
    expect(field("Edit comment").value).toBe("My draft");
    expect(button("Edit").disabled).toBe(true);
    await click(button("Edit"));
    const before = fixture.pod.mutations().filter((request) => request.method === "PUT").length;
    await click(button("Save"));
    await settle();
    expect(fixture.pod.mutations().filter((request) => request.method === "PUT")).toHaveLength(
      before,
    );
    expect(field("Edit comment").value).toBe("My draft");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "This comment changed; try again.",
    );
    expect((await fixture.comments.list())[0]?.root.text).toBe("Remote edit");
    await click(button("Reload"));
    await settle();
    expect(host.querySelector("textarea")?.value).toBe("");
    expect(host.textContent).toContain("Remote edit");
    await click(button("Edit"));
    expect(field("Edit comment").value).toBe("Remote edit");
  });

  it("disables every Edit button while an editor is open so a changed draft cannot switch comments", async () => {
    const fixture = await setup();
    await fixture.comments.create("First", webId, new Date("2026-11-01T10:00:00Z"));
    await fixture.comments.create("Second", webId, new Date("2026-11-01T10:01:00Z"));
    const { host } = await fixture.render();
    await settle();
    const edits = [...host.querySelectorAll("button")].filter(
      (entry) => entry.textContent === "Edit",
    );
    expect(edits).toHaveLength(2);
    await click(edits[0] as HTMLButtonElement);
    await type("Unsaved draft", "Edit comment");
    expect(edits.every((entry) => entry.disabled)).toBe(true);
    await click(edits[1] as HTMLButtonElement);
    expect(field("Edit comment").value).toBe("Unsaved draft");
    await click(button("Cancel"));
    expect(edits.every((entry) => !entry.disabled)).toBe(true);
    await click(edits[1] as HTMLButtonElement);
    expect(field("Edit comment").value).toBe("Second");
  });

  it("hides empty tombstones while keeping their replies visible", async () => {
    const fixture = await setup();
    const root = await fixture.comments.create("Root");
    await fixture.comments.delete(root);
    const { host } = await fixture.render();
    await settle();
    expect(host.textContent).toContain("No comments yet");
    expect(host.textContent).not.toContain("[Comment deleted]");
    const reply = await fixture.comments.reply(root, "Late reply");
    await act(() => window.dispatchEvent(new Event("focus")));
    await settle();
    expect(host.textContent).toContain("[Comment deleted]");
    expect(host.textContent).toContain("Late reply");
    await fixture.comments.delete(reply);
    await act(() => window.dispatchEvent(new Event("focus")));
    await settle();
    expect(host.textContent).toContain("No comments yet");
  });

  it.each([
    false,
    true,
  ])("clears the editor when its root is deleted (replies: %s)", async (hasReply) => {
    const fixture = await setup();
    const root = await fixture.comments.create("First", webId, new Date("2026-11-01T10:00:00Z"));
    if (hasReply) await fixture.comments.reply(root, "Answer");
    await fixture.comments.create("Second", webId, new Date("2026-11-01T10:01:00Z"));
    const { host } = await fixture.render();
    await settle();
    await click(button("Edit"));
    await type("Unsaved draft", "Edit comment");
    await click(button("Delete"));
    await settle();
    expect(
      [...host.querySelectorAll("label")].some((label) => label.textContent === "Edit comment"),
    ).toBe(false);
    expect(button("Edit").disabled).toBe(false);
    await click(button("Edit"));
    expect(field("Edit comment").value).toBe(hasReply ? "Answer" : "Second");
  });

  it.each([
    "missing root",
    "tombstoned root",
    "missing reply",
    "hidden reply",
  ])("clears the editor when a refresh finds a %s", async (change) => {
    const fixture = await setup();
    const root = await fixture.comments.create("Root", webId, new Date("2026-11-01T10:00:00Z"));
    const reply = await fixture.comments.reply(root, "Answer");
    await fixture.comments.create("Second", webId, new Date("2026-11-01T10:01:00Z"));
    const { host } = await fixture.render();
    await settle();
    const edits = [...host.querySelectorAll("button")].filter(
      (entry) => entry.textContent === "Edit",
    );
    const edited = change.includes("reply") ? reply : root;
    await click(edits[change.includes("reply") ? 1 : 0] as HTMLButtonElement);
    await type("Unsaved draft", "Edit comment");
    if (change === "tombstoned root") await fixture.comments.delete(root);
    else if (change === "hidden reply") fixture.pod.files.delete(root.url);
    else fixture.pod.files.delete(edited.url);
    await act(() => window.dispatchEvent(new Event("focus")));
    await settle();
    expect(
      [...host.querySelectorAll("label")].some((label) => label.textContent === "Edit comment"),
    ).toBe(false);
    const remaining = [...host.querySelectorAll("button")].filter(
      (entry) => entry.textContent === "Edit",
    );
    expect(remaining.length).toBeGreaterThan(0);
    expect(remaining.every((entry) => !entry.disabled)).toBe(true);
    await click(remaining[0] as HTMLButtonElement);
    expect(field("Edit comment").value).not.toBe("Unsaved draft");
  });

  it("lists a reply whose root is gone, deletable but not editable (sst-sqg8)", async () => {
    const fixture = await setup();
    const root = await fixture.comments.create("Root");
    const reply = await fixture.comments.reply(root, "Left behind");
    fixture.pod.files.delete(root.url);
    const { host } = await fixture.render();
    await settle();
    expect(host.textContent).toContain("[Comment deleted]");
    expect(host.textContent).toContain("Left behind");
    const labels = [...host.querySelectorAll("button")].map((entry) => entry.textContent);
    expect(labels).not.toContain("Edit");
    expect(labels).not.toContain("Reply");
    await click(button("Delete"));
    await settle();
    expect(fixture.pod.files.has(reply.url)).toBe(false);
    expect(host.textContent).toContain("No comments yet");
  });

  it("clears the editor after a successful deletion even if refreshing fails", async () => {
    const fixture = await setup();
    const root = await fixture.comments.create("Root");
    await fixture.render();
    await settle();
    await click(button("Edit"));
    let deleted = false;
    fixture.pod.intercept = (request) => {
      if (request.method === "PUT" && request.url === root.url) deleted = true;
      if (deleted && request.method === "GET" && request.url === fixture.comments.container)
        return new Response(null, { status: 503 });
    };
    await click(button("Delete"));
    await settle();
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    expect(document.querySelector("label")?.textContent).not.toBe("Edit comment");
    expect(button("Edit").disabled).toBe(false);
  });

  it("discards the hidden editor when write access is lost and restored", async () => {
    const fixture = await setup();
    await fixture.comments.create("Root");
    await fixture.render();
    await settle();
    await click(button("Edit"));
    await type("Unsaved draft", "Edit comment");
    fixture.pod.intercept = (request) =>
      request.method === "HEAD" && request.url === fixture.inbox.tracker.stateStore
        ? new Response(null, { headers: { "WAC-Allow": 'user="read"' } })
        : undefined;
    await act(() => window.dispatchEvent(new Event("focus")));
    await settle();
    expect(document.querySelector("textarea")).toBeNull();
    fixture.pod.intercept = undefined;
    await act(() => window.dispatchEvent(new Event("focus")));
    await settle();
    expect(button("Edit").disabled).toBe(false);
    await click(button("Edit"));
    expect(field("Edit comment").value).toBe("Root");
  });

  it.each([
    'user="read"',
    'user="read append"',
  ])("hides all mutation controls for a project reporting %s", async (allow) => {
    const fixture = await setup();
    await fixture.comments.create("Visible comment");
    fixture.pod.intercept = (request) =>
      request.method === "HEAD" && request.url === fixture.inbox.tracker.stateStore
        ? new Response(null, { headers: { "WAC-Allow": allow } })
        : undefined;
    const { host } = await fixture.render();
    await settle();
    expect(host.textContent).toContain("Visible comment");
    expect(host.querySelector("textarea")).toBeNull();
    expect(
      [...host.querySelectorAll("button")].some((node) =>
        ["Comment", "Reply", "Edit", "Delete"].includes(node.textContent ?? ""),
      ),
    ).toBe(false);
  });

  it("guards composition and duplicate submissions; Escape cancels a reply and restores focus", async () => {
    const fixture = await setup();
    await fixture.comments.create("Root");
    await fixture.render();
    await settle();
    const reply = button("Reply");
    await click(reply);
    await type("Draft", "Reply");
    const before = fixture.pod.mutations().length;
    await shortcut("Reply", false, true);
    expect(fixture.pod.mutations()).toHaveLength(before);
    const bubbled = vi.fn();
    window.addEventListener("keydown", bubbled);
    await act(() =>
      field("Reply").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
    );
    window.removeEventListener("keydown", bubbled);
    expect(bubbled).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(document.activeElement).toBe(reply));
    const gate = deferred<Response | undefined>();
    fixture.pod.intercept = (request) => (request.method === "PUT" ? gate.promise : undefined);
    await type("Submit once");
    await shortcut();
    await shortcut();
    expect(button("Comment").disabled).toBe(true);
    await act(() => gate.resolve(undefined));
    await settle();
    expect(await fixture.comments.list()).toHaveLength(2);
  });

  it("names the author of a comment from their profile", async () => {
    const fixture = await setup();
    const bob = "https://bob.test/profile#me";
    await new TaskCommentStore(fixture.inbox, fixture.task, bob, fixture.pod.fetch).create("Hello");
    const profile = `<${bob}> <http://xmlns.com/foaf/0.1/name> "Bob Meadow" .`;
    const publicFetch = vi.fn(
      async () => new Response(profile, { headers: { "content-type": "text/turtle" } }),
    );
    const session = { webId, storageUrl: "https://alice.test/", fetch: publicFetch, publicFetch };
    const { host } = await mount(
      h(
        SessionContext,
        { value: { status: "ready", session } as never },
        h(TaskComments, { stored: fixture.task, project: fixture.inbox }),
      ),
    );
    await vi.waitFor(() => expect(host.textContent).toContain("Bob Meadow"));
    expect(host.querySelector(`[title="${bob}"]`)?.textContent).toBe("Bob Meadow");
  });
});
