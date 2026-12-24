// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
// Forms that show their own errors, left before the answer came: comments, diary settings and
// Mail's addresses.
import type { Editor } from "@tiptap/react";
import { act, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import type { DocumentPersistence } from "../src/apps/docs/editor/persistence";
import { useDocumentComments } from "../src/apps/docs/hooks/use-document-comments";
import { type DocumentComment, DocumentCommentStore } from "../src/apps/docs/lib/model/comments";
import { ResourceWriteError } from "../src/apps/docs/lib/model/errors";
import { createDiaryPreferencesStore } from "../src/apps/health/lib/data/diary-preferences";
import { DiaryModeProvider, useDiaryMode } from "../src/apps/health/state/diary-mode-context";
import { MailSettings } from "../src/apps/mail/components/settings";
import { MailClient } from "../src/apps/mail/lib/client";
import { TaskComments } from "../src/apps/tasks/components/detail/comments";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/types";
import { ownUnsaved } from "../src/shell/lib/unsaved";
import { storage, webId } from "./tasks/pod";
import { frameCache } from "./tasks/tasks-frame-fixtures";
import { clearMessages, messages, shown, tryAgain } from "./unsaved-toasts";

const mocks = vi.hoisted(() => ({
  tasks: {} as object,
  mail: {} as object,
  health: {} as object,
}));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("../src/apps/tasks/state/tasks-context", () => ({ useTasks: () => mocks.tasks }));
vi.mock("../src/apps/mail/state/mail-context", () => ({ useMail: () => mocks.mail }));
vi.mock("../src/apps/health/state/health-context", () => ({ useHealth: () => mocks.health }));

beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(() => {
  cleanup();
  clearMessages();
  vi.restoreAllMocks();
});
const signOut = () => ownUnsaved(() => undefined)();
const click = (name: string | RegExp) =>
  act(async () => void fireEvent.click(screen.getByRole("button", { name })));
const write = (label: string, value: string) =>
  act(async () => void fireEvent.change(screen.getByLabelText(label), { target: { value } }));

describe("Tasks comments", () => {
  async function open() {
    const { pod, cache, store, inbox } = await frameCache();
    const stored = await store.createTask(inbox, { state: "open", title: "Discuss" });
    const comments = store.comments(inbox, stored);
    await comments.create("First");
    mocks.tasks = {
      cache,
      webId,
      groupSession: { webId, storageUrl: storage },
    };
    const gate = Promise.withResolvers<void>();
    const at = { status: 503 as number | undefined };
    const page = render(<TaskComments stored={stored} project={inbox} />);
    await screen.findByText("First");
    pod.intercept = async (request) => {
      if (request.method === "GET" || request.method === "HEAD") return undefined;
      await gate.promise;
      return at.status ? new Response(null, { status: at.status }) : undefined;
    };
    return { pod, page, comments, at, fail: () => act(async () => gate.resolve()) };
  }
  const text = async (comments: Awaited<ReturnType<typeof open>>["comments"]) =>
    (await comments.list())[0]?.root.text;

  it("keeps an edit that failed, and saves it on request", async () => {
    const { page, comments, at, fail } = await open();
    await click("Edit");
    await write("Edit comment", "Second");
    await click("Save");
    page.unmount();
    expect(messages()).toEqual([]);
    await fail();
    await vi.waitFor(() => expect(messages()).toEqual(["We couldn't save your edited comment."]));
    expect(shown("edited comment")?.description).toBe("You wrote: Second");
    at.status = undefined;
    tryAgain("edited comment");
    await vi.waitFor(() => expect(messages()).toContain("Saved your edited comment"));
    expect(await text(comments)).toBe("Second");
  });
  it("doesn't replace a comment that changed meanwhile", async () => {
    const { page, comments, at, fail } = await open();
    await click("Edit");
    await write("Edit comment", "Second");
    await click("Save");
    page.unmount();
    await fail();
    await vi.waitFor(() => expect(messages()).toHaveLength(1));
    at.status = undefined;
    const [thread] = await comments.list();
    if (!thread) throw new Error("No comment");
    await comments.edit(thread.root, "From the phone");
    tryAgain("edited comment");
    await vi.waitFor(() => expect(messages().join()).toContain("changed somewhere else"));
    expect(shown("changed somewhere else")?.action).toBeUndefined();
    expect(await text(comments)).toBe("From the phone");
  });
  it("deletes once, also when the first answer was lost", async () => {
    const { pod, page, comments, fail } = await open();
    const [thread] = await comments.list();
    if (!thread) throw new Error("No comment");
    await click("Delete");
    page.unmount();
    await fail();
    await vi.waitFor(() => expect(messages()).toEqual(["We couldn't delete your comment."]));
    pod.intercept = async () => new Response(null, { status: 503 });
    tryAgain("delete your comment");
    await vi.waitFor(() => expect(messages()).toEqual(["We couldn't delete your comment."]));
    pod.intercept = async () => new Response(null, { status: 404 });
    tryAgain("delete your comment");
    await vi.waitFor(() => expect(messages()).toContain("Deleted your comment"));
  });
  it("has the words of a reply, and says where a new comment is", async () => {
    const { page, fail } = await open();
    await click("Reply");
    await write("Reply", "An answer");
    await act(async () => void fireEvent.submit(screen.getByLabelText("Reply")));
    page.unmount();
    await fail();
    await vi.waitFor(() => expect(messages()).toEqual(["We couldn't save your reply."]));
    expect(shown("reply")).toMatchObject({ description: "You wrote: An answer" });
    // It may have arrived: sending it again could leave two.
    expect(shown("reply")?.action).toBeUndefined();
    signOut();
    expect(messages()).toEqual([]);
  });
  it("says that a new comment is kept", async () => {
    const { page, fail } = await open();
    await write("Comment", "Kept words");
    await act(async () => void fireEvent.submit(screen.getByLabelText("Comment")));
    page.unmount();
    await fail();
    await vi.waitFor(() => expect(messages()).toEqual(["We couldn't save your comment."]));
    expect(shown("your comment")?.description).toContain("still there");
  });
});

describe("Docs comments", () => {
  const webId = "https://pod.example/profile#me";
  const resource = "https://pod.example/docs/plan.ttl";
  const root = { url: "https://pod.example/docs/plan/comments/one.ttl", kind: "root" };
  async function open(method: "edit" | "delete" | "reply" | "setResolved") {
    const session = {
      mode: "demo",
      webId,
      storageUrl: "https://pod.example/",
      fetch: async () => new Response(null, { status: 404 }),
    } as unknown as PodSession;
    const runtime = {
      stored: { url: resource },
      online: true,
      readOnly: true,
      session,
    } as unknown as DocumentPersistence;
    vi.spyOn(DocumentCommentStore.prototype, "list").mockResolvedValue([]);
    const answer = Promise.withResolvers<never>();
    const call = vi
      .spyOn(DocumentCommentStore.prototype, method)
      .mockReturnValueOnce(answer.promise);
    const hook = renderHook(() => useDocumentComments(runtime, null as Editor | null));
    await act(async () => hook.result.current.controls.props.toggle());
    const actions = hook.result.current.sidebar?.props.actions;
    return { hook, actions, call, fail: () => act(async () => answer.reject(new TypeError("x"))) };
  }
  const comment = root as unknown as DocumentComment;

  it("stays with its own error while the document is open", async () => {
    const { actions, fail } = await open("edit");
    void actions.edit(comment, "New words");
    await fail();
    expect(messages()).toEqual([]);
  });
  it("saves an edit on request, unless the comment changed", async () => {
    const { hook, actions, call, fail } = await open("edit");
    void actions.edit(comment, "New words");
    hook.unmount();
    await fail();
    expect(messages()).toEqual(["We couldn't save your edited comment."]);
    expect(shown("edited")?.description).toBe("You wrote: New words");
    call.mockRejectedValueOnce(new TypeError("offline"));
    tryAgain("edited comment");
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(shown("couldn't save your edited")?.action).toBeDefined());
    call.mockRejectedValueOnce(new ResourceWriteError(root.url, 412));
    tryAgain("edited comment");
    await waitFor(() => expect(messages().join()).toContain("changed somewhere else"));
    expect(shown("changed somewhere else")?.action).toBeUndefined();
  });
  it("deletes on request, also when it is already gone", async () => {
    const { hook, actions, call, fail } = await open("delete");
    void actions.delete(comment);
    hook.unmount();
    await fail();
    // Still there, but refused: it can be tried again.
    call.mockRejectedValueOnce(new ResourceWriteError(root.url, 503));
    tryAgain("delete your comment");
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(shown("couldn't delete your comment")?.action).toBeDefined());
    call.mockRejectedValueOnce(new ResourceWriteError(root.url, 410));
    tryAgain("delete your comment");
    await waitFor(() => expect(messages()).toContain("Deleted your comment"));
  });
  it("says when the second try worked", async () => {
    const { hook, actions, call, fail } = await open("edit");
    void actions.edit(comment, "New words");
    hook.unmount();
    await fail();
    call.mockResolvedValueOnce(undefined as never);
    tryAgain("edited comment");
    await waitFor(() => expect(messages()).toContain("Saved your edited comment"));
    expect(call).toHaveBeenLastCalledWith(comment, "New words", webId);
  });
  it("doesn't offer to send a reply twice or to resolve later", async () => {
    const reply = await open("reply");
    void reply.actions.reply(comment, "An answer", []);
    reply.hook.unmount();
    await reply.fail();
    expect(shown("your reply")).toMatchObject({ description: "You wrote: An answer" });
    expect(shown("your reply")?.action).toBeUndefined();
    for (const [resolved, what] of [
      [true, "resolved comment"],
      [false, "reopened comment"],
    ] as const) {
      const resolve = await open("setResolved");
      void resolve.actions.resolve(comment, resolved);
      resolve.hook.unmount();
      await resolve.fail();
      expect(shown(`your ${what}`)?.action).toBeUndefined();
    }
    signOut();
    expect(messages()).toEqual([]);
  });
});

describe("Mail addresses", () => {
  const root = "https://own.demo.pod/";
  it("adds the address on request", async () => {
    const client = new MailClient(createDemoPod({ root }).fetch, root);
    const invalidate = vi.fn();
    const session = { webId: `${root}profile#me`, storageUrl: root };
    mocks.mail = { client, session, account: "personal", invalidate };
    const page = render(<MailSettings />);
    await screen.findByText("No addresses yet.");
    const answer = Promise.withResolvers<never>();
    const edit = vi.spyOn(client, "editOwnerAddresses").mockReturnValueOnce(answer.promise);
    await write("Add an address", "sam@example.org");
    await click("Add address");
    page.unmount();
    await act(async () => answer.reject(new TypeError("offline")));
    expect(messages()).toEqual(["We couldn't save your list of addresses."]);
    edit.mockRejectedValueOnce(new TypeError("offline"));
    tryAgain("list of addresses");
    await waitFor(() => expect(edit).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(shown("couldn't save")?.action).toBeDefined());
    tryAgain("couldn't save");
    await waitFor(() => expect(messages()).toContain("Saved your list of addresses"));
    expect(await client.ownerAddresses("personal")).toEqual(["sam@example.org"]);
    expect(invalidate).toHaveBeenCalled();
  });
});

describe("Health diary settings", () => {
  it("says that they were not saved, without replacing newer ones later", async () => {
    const root = "https://diary-left.test/";
    const pod = createDemoPod({ root });
    const gate = Promise.withResolvers<void>();
    const session = {
      webId: `${root}profile#me`,
      storageUrl: root,
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        if (!["GET", "HEAD", undefined].includes(init?.method)) {
          await gate.promise;
          throw new TypeError("offline");
        }
        return pod.fetch(input, init);
      },
    };
    mocks.health = { session, boot: { status: "ready" } };
    const hook = renderHook(() => useDiaryMode(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <DiaryModeProvider>{children}</DiaryModeProvider>
      ),
    });
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    const { save, preferences } = hook.result.current;
    let saving!: Promise<void>;
    act(() => {
      saving = save({ ...preferences, enabled: !preferences.enabled });
    });
    hook.unmount();
    gate.resolve();
    await saving;
    expect(messages()).toEqual(["We couldn't save your diary settings."]);
    expect(shown("diary settings")).toMatchObject({
      description: "Open Health and make the change again.",
      action: undefined,
    });
    const stored = createDiaryPreferencesStore(pod.fetch, root, session.webId);
    expect(await stored.read()).toEqual(preferences);
    signOut();
    expect(messages()).toEqual([]);
  });

  it("says that they were saved when only their privacy couldn't be confirmed", async () => {
    const root = "https://diary-saved.test/";
    const pod = createDemoPod({ root });
    // Nothing can be checked, or taken back, once the settings are written.
    let written = false;
    const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      if (written) return new Response(null, { status: 503 });
      written = init?.method === "PUT" && String(input).endsWith("diary-settings.ttl");
      return pod.fetch(input, init);
    };
    mocks.health = {
      session: { webId: `${root}profile#me`, storageUrl: root, fetch },
      boot: { status: "ready" },
    };
    const hook = renderHook(() => useDiaryMode(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <DiaryModeProvider>{children}</DiaryModeProvider>
      ),
    });
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    const { save, preferences } = hook.result.current;
    let saving!: Promise<void>;
    act(() => {
      saving = save(preferences);
    });
    hook.unmount();
    await saving;
    expect(messages()).toEqual(["We couldn't check who can see your diary settings."]);
    expect(shown("diary settings")?.description).toMatch(/^Saved, but /);
  });
});
