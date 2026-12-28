// AUTHORED-BY Claude Opus 5.6
// biome-ignore-all lint/style/noNonNullAssertion: The fixture establishes these entries.
import { expect, it, vi } from "vitest";
import { folderIriFromKey, MailClient, type ThreadRow } from "../src/apps/mail/lib/client";
import { documentOf, MailError } from "../src/apps/mail/lib/model";
import {
  MailProvider,
  useFolders,
  useMail,
  useMailActions,
  useMailSearch,
  useThreads,
} from "../src/apps/mail/state/mail-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { leavingNeedsWarning } from "../src/shell/lib/leave-warning";
import { act, h, mount } from "./drive-ui-dom";

const notices = vi.hoisted(() => ({
  error: vi.fn(),
  toast: vi.fn(),
  dismiss: vi.fn(),
  unsaved: vi.fn(),
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: Object.assign(notices.toast, { error: notices.error, dismiss: notices.dismiss }),
}));
vi.mock("../src/shell/lib/unsaved", () => ({ reportUnsaved: notices.unsaved }));

let context: ReturnType<typeof useMail>;
let threads: ReturnType<typeof useThreads>;
let folders: ReturnType<typeof useFolders>;
let found: ReturnType<typeof useMailSearch>;
let actions: ReturnType<typeof useMailActions>;
let folder = "inbox";
let pageSize = 100;
function Probe() {
  context = useMail();
  threads = useThreads(folder, pageSize);
  folders = useFolders();
  found = useMailSearch("Subject");
  actions = useMailActions();
  return null;
}
const unread = (key: string) => folders.data?.find((entry) => entry.key === key)?.unread;
const items = () => threads.data!.items;

const MESSAGES = 60;
async function setup() {
  vi.clearAllMocks();
  folder = "inbox";
  pageSize = 100;
  const pod = createDemoPod({ root: "https://bulk.example/" });
  const other = new MailClient(pod.fetch, pod.root);
  async function* mailbox() {
    const messages = Array.from({ length: MESSAGES }, (_, i) =>
      [
        "From a@example.org Thu Jan 01 00:00:00 2026",
        `Message-ID: <m${i}@example.org>`,
        `From: Person ${i} <p${i}@example.org>`,
        `Date: ${new Date(Date.UTC(2026, 0, 1, i)).toUTCString()}`,
        `Subject: Subject ${i}`,
        "X-Gmail-Labels: Inbox,Unread",
        "",
        `Hello ${i}`,
        "",
      ].join("\n"),
    );
    yield new TextEncoder().encode(messages.join("\n"));
  }
  await other.importMailbox("imported", mailbox());
  const requests = { get: 0, put: 0 };
  /** Lets a test hold every save, or answer one itself. */
  let gate: Promise<void> | undefined;
  let answer: ((url: string, method: string) => Response | undefined) | undefined;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const method = init?.method ?? "GET";
    if (method === "GET") requests.get++;
    else {
      requests.put++;
      await gate;
    }
    return answer?.(String(input), method) ?? pod.fetch(input, init);
  };
  const session: PodSession = {
    mode: "demo",
    webId: `${pod.root}profile/card#me`,
    displayName: "Reader",
    storageUrl: pod.root,
    fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  const view = await mount(h(MailProvider, { session, children: h(Probe) }));
  await settled();
  const take = () => {
    const { get, put } = requests;
    requests.get = requests.put = 0;
    return { get, put };
  };
  const opened = take();
  return {
    view,
    pod,
    other,
    opened,
    take,
    hold() {
      let release = () => {};
      gate = new Promise((resolve) => {
        release = () => {
          gate = undefined;
          resolve();
        };
      });
      return release;
    },
    respond(respond: typeof answer) {
      answer = respond;
    },
    async stored(key: string) {
      const page = await other.threads(
        "imported",
        folderIriFromKey(other.root("imported"), key),
        0,
        100,
      );
      return page.items.map((row) => row.subject);
    },
  };
}
const pause = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
/** Everything is saved and read again. */
async function settled() {
  for (let quiet = 0, tries = 0; quiet < 5; tries++) {
    if (tries > 1000) throw new Error("Mail did not settle");
    await pause(20);
    const ready = [threads, folders, found].every(({ status }) => status === "ready");
    quiet = ready && !leavingNeedsWarning() ? quiet + 1 : 0;
  }
}
const subjects = (rows: readonly ThreadRow[]) => rows.map((row) => row.subject);
const undo = () => {
  const [, options] = notices.toast.mock.calls.at(-1) as [
    string,
    { action: { onClick: () => void } },
  ];
  options.action.onClick();
};

it("archives 25 conversations with one save for each document and without reading all mail again", async () => {
  const { take, opened, stored, view } = await setup();
  // Every message and conversation once, not once for the list and again for the counts.
  expect(opened.get).toBeLessThan(MESSAGES * 2 + 20);
  const moving = items().slice(0, 25);
  await act(() => actions.move(moving, "archive", "inbox"));
  await settled();
  const { get, put } = take();
  // 25 messages, the list of the Inbox and the list of the Archive. It was 75, and 2,687 reads.
  expect(put).toBe(27);
  expect(get).toBeLessThan(10);
  expect(await stored("archive")).toEqual(subjects(moving));
  expect(await stored("inbox")).toHaveLength(MESSAGES - 25);
  expect(items()).toHaveLength(MESSAGES - 25);
  expect(unread("archive")).toBe(25);
  await act(() => actions.forRows(items(), "read", true));
  await settled();
  expect(take()).toMatchObject({ put: MESSAGES - 25 });
  expect(unread("inbox")).toBe(0);
  expect(notices.error).not.toHaveBeenCalled();
  await view.unmount();
});

it("shows a move and its counts at once, and undoes it while it is still being saved", async () => {
  const { hold, stored, view } = await setup();
  const before = subjects(items());
  const moving = items().slice(0, 10);
  const release = hold();
  let done: Promise<boolean> = Promise.resolve(false);
  await act(() => {
    done = actions.move(moving, "trash", "inbox");
  });
  expect(items()).toHaveLength(MESSAGES - 10);
  expect([unread("inbox"), unread("trash")]).toEqual([MESSAGES - 10, 10]);
  expect(found.data).toHaveLength(MESSAGES - 10);
  // Closing the page now would lose what isn't saved.
  expect(leavingNeedsWarning()).toBe(true);
  await pause(0);
  expect(notices.toast).toHaveBeenLastCalledWith(
    "10 conversations moved to Trash",
    expect.anything(),
  );
  await act(undo);
  expect(subjects(items())).toEqual(before);
  expect([unread("inbox"), unread("trash")]).toEqual([MESSAGES, 0]);
  await act(async () => {
    release();
    await done;
  });
  await settled();
  expect(leavingNeedsWarning()).toBe(false);
  expect(subjects(items())).toEqual(before);
  expect(await stored("inbox")).toEqual(before);
  expect(await stored("trash")).toEqual([]);
  expect(notices.toast).toHaveBeenCalledTimes(1);
  await view.unmount();
});

it("offers Undo at once behind a slow save, and puts rows back after the list was read again", async () => {
  const { hold, view } = await setup();
  const release = hold();
  const [first, second, ...rest] = items();
  await act(() => void actions.forRows([first!], "star", true));
  await act(() => void actions.move([second!], "spam", "inbox"));
  expect(notices.toast).not.toHaveBeenCalled();
  await pause(200);
  expect(notices.toast).toHaveBeenLastCalledWith("Moved to Spam", expect.anything());
  await act(release);
  await settled();
  expect(subjects(items())).toEqual(subjects([first!, ...rest]));
  const again = hold();
  await act(undo);
  // Nothing is saved yet, and the list was loaded without it.
  expect(subjects(items())).toEqual(subjects([first!, second!, ...rest]));
  await act(again);
  await settled();
  expect(subjects(items())).toEqual(subjects([first!, second!, ...rest]));
  await view.unmount();
});

it("puts back only the conversations that couldn't be moved, and says so once", async () => {
  const { respond, stored, view } = await setup();
  const moving = items().slice(0, 5);
  const stuck = (await context.client.filed(moving[2]!.iri))[0]!.iri;
  respond((url, method) =>
    method === "PUT" && url === documentOf(stuck) ? new Response(null, { status: 403 }) : undefined,
  );
  await act(async () => {
    expect(await actions.move(moving, "archive", "inbox")).toBe(false);
  });
  expect(notices.error.mock.calls).toEqual([
    ["1 of the 5 conversations couldn't be changed. You don't have access to this"],
  ]);
  await settled();
  expect(subjects(items())).toContain(moving[2]!.subject);
  expect(items()).toHaveLength(MESSAGES - 4);
  expect(await stored("inbox")).toHaveLength(MESSAGES - 4);
  respond((_url, method) => (method === "PUT" ? new Response(null, { status: 500 }) : undefined));
  notices.error.mockClear();
  await act(() => actions.forRows(items().slice(0, 3), "read", true));
  expect(notices.error.mock.calls).toEqual([
    ["The 3 conversations couldn't be changed. Can't reach your storage. Try again."],
  ]);
  respond(undefined);
  await settled();
  expect(
    items()
      .slice(0, 3)
      .every((row) => row.unread),
  ).toBe(true);
  await view.unmount();
});

it("loses nothing when another tab changes the same mail during the move", async () => {
  const { pod, other, stored, respond, view } = await setup();
  const moving = items().slice(0, 5);
  const inbox = folderIriFromKey(other.root("imported"), "inbox");
  const mine = (await other.filed(moving[0]!.iri))[0]!.iri;
  const elsewhere = (await other.filed(items()[9]!.iri))[0]!.iri;
  // The other tab saves the same message and the same list just before this one does.
  let raced: Promise<unknown> | undefined;
  const send = pod.fetch;
  vi.spyOn(pod, "fetch").mockImplementation(async (input, init) => {
    if (init?.method === "PUT" && String(input).includes("archive") && !raced) {
      raced = Promise.all([
        other.star(mine, true),
        other.file([{ iri: elsewhere, places: ["trash"] }]),
      ]);
      // Its own requests pass straight through.
      vi.mocked(pod.fetch).mockImplementation(send);
      await raced;
    }
    return send(input, init);
  });
  respond(undefined);
  await act(async () => {
    expect(await actions.move(moving, "archive", "inbox")).toBe(true);
  });
  await settled();
  expect(raced).toBeDefined();
  expect(await stored("archive")).toEqual(subjects(moving));
  expect(await stored("trash")).toHaveLength(1);
  expect(await stored("starred")).toEqual([moving[0]!.subject]);
  expect(await other.messagesIn("imported", "trash")).toEqual([elsewhere]);
  const list = await other.store.load(documentOf(inbox));
  expect([...list.mailbox.folder(inbox).messageIris]).toHaveLength(MESSAGES - 6);
  expect(notices.error).not.toHaveBeenCalled();
  await view.unmount();
});

it("checks the folder listings when the window comes back, and reads only what changed", async () => {
  const { pod, other, take, view } = await setup();
  // The pod says nothing of changes made elsewhere, as most servers don't.
  const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
  await act(() => window.dispatchEvent(new Event("focus")));
  await pause(100);
  await settled();
  take();
  const { iri } = (await other.filed(items()[4]!.iri))[0]!;
  const silent = vi.spyOn(context.client.store, "changed").mockImplementation(() => {});
  now.mockReturnValue(Date.now() + 60_000);
  const loaded = await other.store.load(documentOf(iri));
  loaded.mailbox.message(iri).subjectLine = "Changed elsewhere";
  await other.store.save(loaded);
  now.mockReturnValue(Date.now() + 60_000);
  await act(() => window.dispatchEvent(new Event("focus")));
  await pause(100);
  await settled();
  expect(items()[4]!.subject).toBe("Changed elsewhere");
  expect(take().get).toBeLessThan(15);
  silent.mockRestore();
  now.mockRestore();
  expect(pod).toBeDefined();
  await view.unmount();
});

it("takes deleted mail off the list at once, and empties a folder in one go", async () => {
  const { hold, stored, view } = await setup();
  await act(() => actions.move(items().slice(0, 12), "trash", "inbox"));
  folder = "trash";
  await act(() => context.invalidate());
  await settled();
  expect(items()).toHaveLength(12);
  const release = hold();
  let done: Promise<unknown> = Promise.resolve();
  await act(() => {
    done = actions.deleteForever(items().slice(0, 8), "trash");
  });
  expect(items()).toHaveLength(4);
  expect([unread("trash"), unread("inbox")]).toEqual([4, MESSAGES - 12]);
  expect(leavingNeedsWarning()).toBe(true);
  await act(async () => {
    release();
    await done;
  });
  expect(notices.toast).toHaveBeenLastCalledWith("8 conversations deleted for good");
  await settled();
  const again = hold();
  await act(() => {
    done = actions.empty("imported", "trash");
  });
  expect(items()).toEqual([]);
  await act(async () => {
    again();
    await done;
  });
  await settled();
  expect(await stored("trash")).toEqual([]);
  expect(await stored("inbox")).toHaveLength(MESSAGES - 12);
  await act(async () => {
    expect(await actions.empty("imported", "trash")).toBe(true);
  });
  await view.unmount();
});

it("adds and removes a label on many conversations at once", async () => {
  const { other, take, view } = await setup();
  const travel = await other.createLabel("imported", "Travel");
  await act(() => context.invalidate());
  await settled();
  take();
  const rows = items().slice(0, 20);
  await act(() => actions.label(rows, travel, true));
  await settled();
  expect(take().put).toBe(21);
  expect(unread("label:Travel")).toBe(20);
  folder = "label:Travel";
  await act(() => context.invalidate());
  await settled();
  expect(subjects(items())).toEqual(subjects(rows));
  await act(() => void actions.label(items().slice(0, 5), travel, false));
  expect(items()).toHaveLength(15);
  await settled();
  expect(items()).toHaveLength(15);
  await view.unmount();
});

it("tells the shell what couldn't be saved after the person has left Mail", async () => {
  const { hold, respond, stored, view } = await setup();
  const release = hold();
  const moving = items().slice(0, 2);
  let done: Promise<boolean> = Promise.resolve(true);
  await act(() => {
    done = actions.move(moving, "archive", "inbox");
  });
  await view.unmount();
  respond((_url, method) => (method === "PUT" ? new Response(null, { status: 500 }) : undefined));
  release();
  expect(await done).toBe(false);
  expect(notices.error).not.toHaveBeenCalled();
  const unsaved = notices.unsaved.mock.calls[0]?.[1];
  expect(unsaved).toMatchObject({ app: "Mail", what: "mail", act: "move" });
  expect(await unsaved.retry()).toMatchObject({ app: "Mail" });
  respond(undefined);
  expect(await unsaved.retry()).toBeUndefined();
  expect(await stored("archive")).toEqual(subjects(moving));
});

it("reports a stored message that vanished as a failure of its conversation", async () => {
  const { view } = await setup();
  vi.spyOn(context.client, "filed").mockRejectedValue(new MailError("not-found", 404));
  await act(async () => {
    expect(await actions.move(items().slice(0, 1), "archive", "inbox")).toBe(false);
    expect(await actions.deleteForever(items().slice(0, 1), "trash")).toBe(false);
  });
  expect(notices.error).toHaveBeenCalledWith("This item isn't here any more");
  await settled();
  expect(items()).toHaveLength(MESSAGES);
  vi.restoreAllMocks();
  await view.unmount();
});

it("marks a folder as read, and Undo makes unread again only what was", async () => {
  const { other, view, stored } = await setup();
  const [first] = items();
  await act(() => actions.forRows([first!], "read", true));
  await settled();
  expect(unread("inbox")).toBe(MESSAGES - 1);
  // Also what the list hasn't come to yet.
  pageSize = 10;
  await view.render(h(MailProvider, { session: context.session, children: h(Probe) }));
  await settled();
  expect([items().length, threads.data!.total]).toEqual([10, MESSAGES]);
  await act(async () => {
    expect(await actions.markAllRead(threads.loadAll)).toBe(true);
  });
  await settled();
  expect(unread("inbox")).toBe(0);
  expect(notices.toast).toHaveBeenLastCalledWith(
    `${MESSAGES - 1} conversations marked as read`,
    expect.anything(),
  );
  await act(undo);
  await settled();
  expect(unread("inbox")).toBe(MESSAGES - 1);
  const page = await other.threads(
    "imported",
    folderIriFromKey(other.root("imported"), "inbox"),
    0,
    100,
  );
  expect(page.items.filter((row) => !row.unread).map((row) => row.iri)).toEqual([first!.iri]);
  expect(await stored("inbox")).toHaveLength(MESSAGES);
  await view.unmount();
});

it("moves and empties a whole folder, also what the list hasn't come to", async () => {
  const { hold, stored, view } = await setup();
  pageSize = 10;
  await view.render(h(MailProvider, { session: context.session, children: h(Probe) }));
  await settled();
  let all: ThreadRow[] = [];
  await act(async () => {
    all = await threads.loadAll();
  });
  expect(all).toHaveLength(MESSAGES);
  const release = hold();
  let done: Promise<boolean> = Promise.resolve(false);
  await act(() => {
    done = actions.move(all, "trash", "inbox");
  });
  // The next ones don't take their place while they are being moved.
  expect(items()).toHaveLength(0);
  expect(unread("trash")).toBe(MESSAGES);
  await act(async () => {
    release();
    await done;
  });
  await settled();
  expect(await stored("trash")).toHaveLength(MESSAGES);
  folder = "trash";
  await view.render(h(MailProvider, { session: context.session, children: h(Probe) }));
  await settled();
  expect(threads.data!.total).toBe(MESSAGES);
  await act(async () => {
    expect(await actions.empty("imported", "trash")).toBe(true);
  });
  await settled();
  expect([items().length, threads.data!.total, unread("trash")]).toEqual([0, 0, 0]);
  expect(await stored("trash")).toEqual([]);
  await view.unmount();
});
