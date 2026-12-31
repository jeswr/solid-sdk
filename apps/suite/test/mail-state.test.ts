// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
// biome-ignore-all lint/style/noNonNullAssertion: Fixture assertions establish thread identities.
import { expect, it, vi } from "vitest";
import {
  folderIriFromKey,
  MailClient,
  placesOf,
  type ThreadPage,
} from "../src/apps/mail/lib/client";
import { type ChangeResult, documentOf, MailError, type Place } from "../src/apps/mail/lib/model";
import {
  MailProvider,
  mailAccountKey,
  useFolders,
  useMail,
  useMailActions,
  useThreads,
} from "../src/apps/mail/state/mail-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { AccountsContext } from "../src/shell/session/accounts-context";
import type { AccountsContextValue } from "../src/shell/session/accounts-provider";
import { act, deferred, h, mount } from "./drive-ui-dom";
import { mailboxChunks } from "./fixtures/mail-mbox";
import { inArchive } from "./mail/helpers";

const notices = vi.hoisted(() => ({ error: vi.fn(), toast: vi.fn(), dismiss: vi.fn() }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: Object.assign(notices.toast, { error: notices.error, dismiss: notices.dismiss }),
}));
/** The suite's undo history; standalone Mail has none. */
const history = vi.hoisted(() => ({ current: null as { push: ReturnType<typeof vi.fn> } | null }));
vi.mock("../src/shell/undo/provider", () => ({ useOptionalUndo: () => history.current }));
let context: ReturnType<typeof useMail>;
let threads: ReturnType<typeof useThreads>;
let actions: ReturnType<typeof useMailActions>;
function Probe({ pageSize = 50 }: { pageSize?: number }) {
  context = useMail();
  threads = useThreads("inbox", pageSize);
  actions = useMailActions();
  return null;
}
async function settle(predicate: () => boolean) {
  for (let attempt = 0; attempt < 100; attempt++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    if (predicate()) return;
  }
  throw new Error("Mail hook did not settle");
}
async function setup(count = 1, pageSize = 50) {
  notices.error.mockClear();
  notices.toast.mockClear();
  localStorage.clear();
  const pod = createDemoPod({ root: "https://mail.example/" });
  const writer = new MailClient(pod.fetch, pod.root);
  await writer.importMailbox("imported", mailboxChunks(count));
  const session: PodSession = {
    mode: "demo",
    webId: `${pod.root}profile/card#me`,
    displayName: "Reader",
    storageUrl: pod.root,
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  const view = await mount(h(MailProvider, { session, children: h(Probe, { pageSize }) }));
  await settle(
    () =>
      threads.status === "ready" &&
      threads.data?.items.length === Math.min(Math.ceil(count / 5), pageSize),
  );
  return { view, pod, writer };
}
it("ignores stale folder responses after an account switch, and persists the choice", async () => {
  const { view } = await setup();
  const first = deferred<ThreadPage>();
  const second = deferred<ThreadPage>();
  vi.spyOn(context.client, "threads").mockImplementation((account) =>
    account === "first" ? first.promise : second.promise,
  );
  await act(() => context.setAccount("first"));
  await act(() => context.setAccount("second"));
  expect(threads.data).toBeUndefined();
  const page = { items: [], next: null, total: 0 };
  await act(() => second.resolve(page));
  expect(threads.data).toEqual(page);
  await act(() => first.resolve({ ...page, total: 99 }));
  expect(threads.data?.total).toBe(0);
  // Scoped to the pod account; the old shared key is neither written nor read.
  expect(localStorage.getItem(mailAccountKey("https://mail.example/profile/card#me"))).toBe(
    "second",
  );
  expect(localStorage.getItem("suite.mail.account")).toBeNull();
  await view.unmount();
  vi.restoreAllMocks();
});
it("keeps the chosen mail account per pod account and dismisses toasts on a pod account switch", async () => {
  const { view, pod } = await setup();
  const writer = new MailClient(pod.fetch, pod.root);
  await writer.importMailbox("work", mailboxChunks(1));
  await act(() => context.setAccount("work"));
  await view.unmount();
  notices.dismiss.mockClear();
  const session = (webId: string): PodSession => ({
    mode: "demo",
    webId,
    displayName: "Reader",
    storageUrl: pod.root,
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  });
  // The same pod account again: its choice is restored and its toasts stay.
  const same = await mount(
    h(MailProvider, { session: session(`${pod.root}profile/card#me`), children: h(Probe) }),
  );
  await settle(() => context.account === "work");
  expect(notices.dismiss).not.toHaveBeenCalled();
  await same.unmount();
  // Another pod account with a mail account of the same id starts from its own first account.
  const other = await mount(
    h(MailProvider, { session: session(`${pod.root}other#me`), children: h(Probe) }),
  );
  await settle(() => threads.data !== undefined);
  expect(context.account).toBe("imported");
  expect(notices.dismiss).toHaveBeenCalledTimes(1);
  expect(notices.dismiss).toHaveBeenCalledWith();
  await other.unmount();
  const back = await mount(
    h(MailProvider, { session: session(`${pod.root}profile/card#me`), children: h(Probe) }),
  );
  await settle(() => context.account === "work");
  await back.unmount();
});
it("keys the mail account by the active suite account and migrates the older WebID key once", async () => {
  const { view, pod } = await setup();
  await view.unmount();
  const writer = new MailClient(pod.fetch, pod.root);
  await writer.importMailbox("work", mailboxChunks(1));
  const webId = `${pod.root}profile/card#me`;
  localStorage.setItem(mailAccountKey(webId), "work");
  const session: PodSession = {
    mode: "demo",
    webId,
    displayName: "Reader",
    storageUrl: pod.root,
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  const suiteAccount = (id: string, accountWebId = webId) =>
    ({ id, webId: accountWebId, kind: "solid", name: id, storageUrl: pod.root }) as const;
  const within = (active: ReturnType<typeof suiteAccount>) =>
    h(
      AccountsContext.Provider,
      { value: { active } as AccountsContextValue },
      h(MailProvider, { session, children: h(Probe) }),
    );
  const first = await mount(within(suiteAccount("one")));
  await settle(() => context.account === "work");
  expect(localStorage.getItem(mailAccountKey(webId))).toBeNull();
  expect(localStorage.getItem(mailAccountKey(webId, "one"))).toBe("work");
  await first.unmount();
  // A second suite account on the same WebID does not inherit the migrated choice.
  const second = await mount(within(suiteAccount("two")));
  await settle(() => threads.data !== undefined);
  expect(context.account).toBe("imported");
  await act(() => context.setAccount("work"));
  expect(localStorage.getItem(mailAccountKey(webId, "two"))).toBe("work");
  await second.unmount();
  // An active account for another WebID (mid-switch) never takes this session's choice, and
  // with no owning account the choice stays in memory: no WebID-scoped key is read or written.
  localStorage.setItem(mailAccountKey(webId), "work");
  const before = { ...localStorage };
  const stale = await mount(within(suiteAccount("three", "https://other.example/#me")));
  await settle(() => threads.data !== undefined);
  expect(context.account).toBe("imported");
  await act(() => context.setAccount("work"));
  expect(context.account).toBe("work");
  expect({ ...localStorage }).toEqual(before);
  await stale.unmount();
  // Same WebID, other storage (a Solid and an extension account sharing a WebID mid-switch):
  // the choice is not written under that account either.
  const sibling = await mount(
    within({ ...suiteAccount("extension-one"), storageUrl: "https://other.example/" }),
  );
  await settle(() => threads.data !== undefined);
  await act(() => context.setAccount("imported"));
  expect(localStorage.getItem(mailAccountKey(webId, "extension-one"))).toBeNull();
  expect({ ...localStorage }).toEqual(before);
  await sibling.unmount();
  // Without a provider the WebID-scoped key is still used.
  const standalone = await mount(h(MailProvider, { session, children: h(Probe) }));
  await settle(() => context.account === "work");
  await standalone.unmount();
});
it("keeps a newer star intention visible when an earlier conditional write fails", async () => {
  const { view } = await setup();
  const firstWrite = deferred<ChangeResult>();
  const nextWrite = deferred<ChangeResult>();
  const persist = vi
    .spyOn(context.client, "change")
    .mockImplementationOnce(() => firstWrite.promise)
    .mockImplementationOnce(() => nextWrite.promise);
  const row = threads.data!.items[0]!;
  expect(row.starred).toBe(true);
  let first = Promise.resolve<boolean[]>([]);
  let next = Promise.resolve<boolean[]>([]);
  await act(() => {
    first = actions.forRows([row], "star", false);
  });
  expect(threads.data!.items[0]!.starred).toBe(false);
  await act(() => {
    next = actions.forRows([row], "star", true);
  });
  expect(threads.data!.items[0]!.starred).toBe(true);
  await act(() => firstWrite.reject(new Error("conditional write failed")));
  await settle(() => persist.mock.calls.length === 2);
  expect(threads.data!.items[0]!.starred).toBe(true);
  await act(async () => {
    nextWrite.resolve({ done: [], failed: [] });
    await first;
    await next;
  });
  await settle(() => threads.status === "ready");
  expect(threads.data!.items[0]!.starred).toBe(true);
  expect(notices.error).toHaveBeenCalledTimes(1);
  await view.unmount();
  vi.restoreAllMocks();
});
it("puts a move in the suite's undo history, which Ctrl+Z runs", async () => {
  const push = vi.fn((_entry: { label: string; undo: () => Promise<void> }) => "entry");
  history.current = { push };
  try {
    const { view } = await setup();
    const row = threads.data!.items[0]!;
    await act(async () => {
      await actions.move([row], "archive");
    });
    expect(push).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ label: "Archived" }));
    // The history shows its own message.
    expect(notices.toast).not.toHaveBeenCalled();
    await act(async () => {
      await push.mock.calls[0]![0].undo();
    });
    await settle(() => threads.status === "ready" && threads.data?.items.length === 1);
    await view.unmount();
  } finally {
    history.current = null;
  }
});
it("refuses to move a reply from Drafts without touching the received mail", async () => {
  const { view, writer } = await setup();
  const row = threads.data!.items[0]!;
  const received = (await writer.thread(row.iri)).messages[0]!.iri;
  const reply = await writer.saveDraft("imported", {
    inReplyTo: received,
    to: ["reader@example.org"],
    subject: "My draft",
    text: "Not sent",
    cc: [],
  });
  await act(() => actions.move([row], "trash", "drafts"));
  expect(await writer.messagesIn("imported", "inbox" as "trash")).toEqual([received]);
  expect(await writer.messagesIn("imported", "trash")).toEqual([]);
  expect((await writer.draft(reply.iri)).text).toBe("Not sent");
  expect(notices.toast).not.toHaveBeenCalled();
  await view.unmount();
});

it("archives optimistically and Undo restores real Inbox membership", async () => {
  const { view, writer } = await setup();
  const row = threads.data!.items[0]!;
  let done = Promise.resolve(true);
  await act(() => {
    done = actions.move([row], "archive");
  });
  expect(threads.data?.items).toEqual([]);
  await act(async () => {
    await done;
  });
  await settle(() => threads.status === "ready" && threads.data?.items.length === 0);
  const [, options] = notices.toast.mock.calls.at(-1)! as [
    string,
    { action: { onClick: () => void } },
  ];
  await act(() => options.action.onClick());
  await settle(() => threads.status === "ready" && threads.data?.items.length === 1);
  expect(
    (await writer.threads("imported", folderIriFromKey(writer.root("imported"), "archive"))).total,
  ).toBe(0);
  await view.unmount();
});

it.each([
  "archive",
  "message",
  "inbox",
])("retains Undo after repeated conflicts on the %s document, including partial writes", async (failing) => {
  const { view, writer } = await setup();
  const row = threads.data!.items[0]!;
  const message = (await writer.thread(row.iri)).messages[0]!;
  const inbox = folderIriFromKey(writer.root("imported"), "inbox");
  const archive = folderIriFromKey(writer.root("imported"), "archive");
  for (const label of message.labels)
    if (label !== inbox) await writer.label(message.iri, label, false);
  const save = context.client.store.save.bind(context.client.store);
  const failureUrl = documentOf(
    failing === "archive" ? archive : failing === "message" ? message.iri : inbox,
  );
  const failure = vi
    .spyOn(context.client.store, "save")
    .mockImplementation((doc, dataset) =>
      doc.url === failureUrl ? Promise.reject(new MailError("conflict", 412)) : save(doc, dataset),
    );
  await act(async () => {
    await actions.move([row], "archive");
  });
  expect(notices.error).toHaveBeenCalledOnce();
  expect((await writer.thread(row.iri)).messages[0]?.labels).toEqual([
    failing === "inbox" ? archive : inbox,
  ]);
  expect((await writer.threads("imported", archive)).total).toBe(failing === "inbox" ? 1 : 0);
  expect(await writer.search("imported", "Garden")).toHaveLength(1);
  const [text, options] = notices.toast.mock.calls.at(-1)! as [
    string,
    { action: { onClick: () => void } },
  ];
  expect(text).toBe("Some mail couldn't be moved");
  failure.mockRestore();
  await act(() => options.action.onClick());
  await settle(() => !context.patches.some((patch) => patch.confirmedAt === undefined));
  expect((await writer.thread(row.iri)).messages[0]?.labels).toEqual([inbox]);
  expect((await writer.threads("imported", inbox)).total).toBe(1);
  expect((await writer.threads("imported", archive)).total).toBe(0);
  expect(await writer.messagesIn("imported", "archive" as "trash")).toEqual([]);
  await view.unmount();
});

it("keeps existing rows visible while loading another page", async () => {
  const { writer, view } = await setup(6, 1);
  const page = deferred<ThreadPage>();
  vi.spyOn(context.client, "threads").mockImplementation(() => page.promise);
  await act(() => threads.loadMore());
  expect(threads.status).toBe("loading");
  expect(threads.data?.items).toHaveLength(1);
  const expanded = await writer.threads(
    "imported",
    folderIriFromKey(writer.root("imported"), "inbox"),
    0,
    2,
  );
  await act(() => page.resolve(expanded));
  expect(threads.data?.items).toHaveLength(2);
  await view.unmount();
  vi.restoreAllMocks();
});

it.each([
  "before Undo",
  "during the conditional save",
])("Undo leaves a message moved by another device %s and restores the others", async (when) => {
  const { view, writer } = await setup(2);
  const row = threads.data!.items[0]!;
  const [moved, other] = (await writer.thread(row.iri)).messages.map((message) => message.iri);
  await act(() => actions.move([row], "archive", "inbox"));
  const [, options] = notices.toast.mock.calls.at(-1)! as [
    string,
    { action: { onClick: () => void } },
  ];
  const moveAgain = () => writer.file([{ iri: moved!, places: ["trash"] }]);
  const save = context.client.store.save.bind(context.client.store);
  let attempts = 0;
  const writes = vi.spyOn(context.client.store, "save").mockImplementation(async (doc, dataset) => {
    if (
      doc.url === documentOf(moved!) &&
      ++attempts === 1 &&
      when === "during the conditional save"
    )
      await moveAgain();
    return save(doc, dataset);
  });
  if (when === "before Undo") await act(moveAgain);
  await act(() => options.action.onClick());
  await settle(() => !context.patches.some((patch) => patch.confirmedAt === undefined));
  expect((await writer.filed(row.iri)).map(({ labels }) => placesOf(labels))).toEqual([
    ["trash"],
    ["inbox"],
  ]);
  expect(await writer.messagesIn("imported", "trash")).toEqual([moved]);
  expect(await writer.messagesIn("imported", "inbox" as "trash")).toEqual([other]);
  expect(await writer.messagesIn("imported", "archive" as "trash")).toEqual([]);
  expect(attempts).toBe(when === "before Undo" ? 0 : 1);
  expect(notices.error).not.toHaveBeenCalled();
  writes.mockRestore();
  await view.unmount();
});

it("keeps a provisional Inbox listing when another device has already returned the mail there", async () => {
  const { view, writer } = await setup();
  const row = threads.data!.items[0]!;
  const { iri } = (await writer.thread(row.iri)).messages[0]!;
  await act(() => actions.move([row], "archive"));
  const [, options] = notices.toast.mock.calls.at(-1)! as [
    string,
    { action: { onClick: () => void } },
  ];
  const save = context.client.store.save.bind(context.client.store);
  let attempts = 0;
  const writes = vi.spyOn(context.client.store, "save").mockImplementation(async (doc, dataset) => {
    if (doc.url === documentOf(iri) && ++attempts === 1)
      await writer.file([{ iri, places: ["inbox", "spam"] }]);
    return save(doc, dataset);
  });
  await act(() => options.action.onClick());
  await settle(() => !context.patches.some((patch) => patch.confirmedAt === undefined));
  expect(attempts).toBe(1);
  expect(placesOf((await writer.filed(row.iri))[0]!.labels)).toEqual(["inbox", "spam"]);
  expect(await writer.messagesIn("imported", "inbox" as "trash")).toEqual([iri]);
  expect(await writer.messagesIn("imported", "spam")).toEqual([iri]);
  expect(await writer.messagesIn("imported", "archive" as "trash")).toEqual([]);
  writes.mockRestore();
  await view.unmount();
});

it("a retry of Undo's folder save cannot remove mail filed there again", async () => {
  const { view, writer } = await setup();
  const row = threads.data!.items[0]!;
  const { iri } = (await writer.thread(row.iri)).messages[0]!;
  const archive = documentOf(folderIriFromKey(writer.root("imported"), "archive"));
  await act(() => actions.move([row], "archive"));
  const [, options] = notices.toast.mock.calls.at(-1)! as [
    string,
    { action: { onClick: () => void } },
  ];
  const save = context.client.store.save.bind(context.client.store);
  let interrupted = false;
  const writes = vi.spyOn(context.client.store, "save").mockImplementation(async (doc, dataset) => {
    if (!interrupted && doc.url === archive) {
      interrupted = true;
      await writer.file([{ iri, places: ["archive"] }]);
      throw new MailError("conflict", 412);
    }
    return save(doc, dataset);
  });
  await act(() => options.action.onClick());
  await settle(() => !context.patches.some((patch) => patch.confirmedAt === undefined));
  expect(interrupted).toBe(true);
  expect(placesOf((await writer.filed(row.iri))[0]!.labels)).toEqual(["archive"]);
  expect(await writer.messagesIn("imported", "inbox" as "trash")).toEqual([]);
  expect(await writer.messagesIn("imported", "archive" as "trash")).toEqual([iri]);
  writes.mockRestore();
  await view.unmount();
});

it("Undo checks the whole placement, even when a message is still in Archive", async () => {
  const { view, writer } = await setup();
  const row = threads.data!.items[0]!;
  const { iri } = (await writer.thread(row.iri)).messages[0]!;
  await act(() => actions.move([row], "archive"));
  const [, options] = notices.toast.mock.calls.at(-1)! as [
    string,
    { action: { onClick: () => void } },
  ];
  await writer.file([{ iri, places: ["archive", "spam"] }]);
  await act(() => options.action.onClick());
  await settle(() => !context.patches.some((patch) => patch.confirmedAt === undefined));
  expect(placesOf((await writer.filed(row.iri))[0]!.labels)).toEqual(["archive", "spam"]);
  expect(await writer.messagesIn("imported", "inbox" as "trash")).toEqual([]);
  await view.unmount();
});

it("Archive Undo preserves every original membership in a mixed thread", async () => {
  const { view, writer } = await setup(4);
  const row = threads.data!.items[0]!;
  const ids = (await writer.thread(row.iri)).messages.map((message) => message.iri);
  const inbox = folderIriFromKey(writer.root("imported"), "inbox");
  await writer.file(inArchive([ids[0]!, ids[1]!]));
  await writer.label(ids[0]!, inbox, true); // Already in Archive AND Inbox.
  await writer.label(ids[2]!, inbox, false); // Never in either system folder.
  const before = (await writer.thread(row.iri)).messages.map((message) =>
    [...message.labels].sort(),
  );
  notices.toast.mockClear();
  await act(async () => {
    await actions.move([row], "archive");
  });
  const [, options] = notices.toast.mock.calls.at(-1)! as [
    string,
    { action: { onClick: () => void } },
  ];
  await act(() => options.action.onClick());
  await settle(() => !context.patches.some((patch) => patch.confirmedAt === undefined));
  expect(
    (await writer.thread(row.iri)).messages.map((message) => [...message.labels].sort()),
  ).toEqual(before);
  await view.unmount();
});

it("suppresses Undo and changes nothing for already archived mail", async () => {
  const { view, writer } = await setup();
  const row = threads.data!.items[0]!;
  const ids = (await writer.thread(row.iri)).messages.map((message) => message.iri);
  await writer.file(inArchive(ids));
  const writes = vi.spyOn(context.client.store, "save");
  notices.toast.mockClear();
  await act(async () => {
    await actions.move([row], "archive");
  });
  expect(writes).not.toHaveBeenCalled();
  expect(notices.toast).not.toHaveBeenCalled();
  expect((await writer.thread(row.iri)).messages[0]?.labels).not.toContain(
    folderIriFromKey(writer.root("imported"), "inbox"),
  );
  await view.unmount();
  vi.restoreAllMocks();
});

/** Leaves the message listed where it was, as a tab closed half way through a move does. */
async function interrupted(client: MailClient, iri: string, from: Place, to: Place) {
  const save = client.store.save.bind(client.store);
  const old = documentOf(folderIriFromKey(client.root("imported"), from));
  const spy = vi
    .spyOn(client.store, "save")
    .mockImplementation((doc, dataset) =>
      doc.url === old ? Promise.reject(new MailError("http", 500)) : save(doc, dataset),
    );
  expect((await client.file([{ iri, places: [to] }])).failed).toHaveLength(1);
  spy.mockRestore();
  expect(await client.messagesIn("imported", from as "trash")).toContain(iri);
}
const conversationIn = async (client: MailClient, iri: string) =>
  (await client.thread(iri)).messages.map((message) => placesOf(message.labels).join());

it("finishes an interrupted move when the person repeats it", async () => {
  const { view, writer } = await setup();
  const row = threads.data!.items[0]!;
  const iri = (await writer.thread(row.iri)).messages[0]!.iri;
  await interrupted(writer, iri, "inbox", "archive");
  notices.toast.mockClear();
  await act(async () => {
    expect(await actions.move([row], "archive", "inbox")).toBe(true);
  });
  expect(await writer.messagesIn("imported", "inbox" as "trash")).toEqual([]);
  // There was nothing to undo: the message itself had moved already.
  expect(notices.toast).not.toHaveBeenCalled();
  await writer.file([{ iri, places: ["trash"] }]);
  await interrupted(writer, iri, "trash", "inbox");
  await act(async () => {
    expect(await actions.move([row], "inbox", "trash")).toBe(true);
  });
  expect(await writer.messagesIn("imported", "trash")).toEqual([]);
  expect(await conversationIn(writer, row.iri)).toEqual(["inbox"]);
  await view.unmount();
});

it("empties Trash past mail that has left it, and says when nothing was deleted", async () => {
  const { view, writer } = await setup(4);
  const row = threads.data!.items[0]!;
  const [back, gone] = (await writer.thread(row.iri)).messages.map((message) => message.iri);
  await writer.file([
    { iri: back!, places: ["trash"] },
    { iri: gone!, places: ["trash"] },
  ]);
  await interrupted(writer, back!, "trash", "inbox");
  await act(async () => {
    expect(await actions.empty("imported", "trash")).toBe(true);
  });
  expect(notices.toast).toHaveBeenLastCalledWith("Trash emptied");
  expect(await writer.messagesIn("imported", "trash")).toEqual([]);
  const left = (await writer.thread(row.iri)).messages.map((message) => message.iri);
  expect(left).toContain(back);
  expect(left).not.toContain(gone);
  await writer.file([{ iri: back!, places: ["trash"] }]);
  await interrupted(writer, back!, "trash", "inbox");
  await act(async () => {
    expect(await actions.deleteForever([row], "trash")).toBe(true);
  });
  expect(notices.toast).toHaveBeenLastCalledWith(
    "Nothing was deleted. This mail isn't in Trash any more.",
  );
  expect(await writer.messagesIn("imported", "trash")).toEqual([]);
  expect((await writer.thread(row.iri)).messages.map((message) => message.iri)).toEqual(left);
  await view.unmount();
});

it("puts back and deletes only what is in the folder the person is in", async () => {
  const { view, writer } = await setup(4);
  const row = threads.data!.items[0]!;
  const iris = (await writer.thread(row.iri)).messages.map((message) => message.iri);
  const places: Place[] = ["spam", "archive", "trash", "inbox"];
  await writer.file(iris.map((iri, index) => ({ iri, places: [places[index]!] })));
  await act(async () => {
    await actions.move([row], "inbox", "spam");
  });
  expect(await conversationIn(writer, row.iri)).toEqual(["inbox", "archive", "trash", "inbox"]);
  await writer.file([{ iri: iris[0]!, places: ["spam"] }]);
  await act(async () => {
    await actions.deleteForever([row], "spam");
  });
  expect(notices.toast).toHaveBeenLastCalledWith("Deleted for good");
  expect(await conversationIn(writer, row.iri)).toEqual(["archive", "trash", "inbox"]);
  await view.unmount();
});

it("labels conversations with one message and an Undo that leaves the rest as it was", async () => {
  const { view, writer } = await setup(4);
  const row = threads.data!.items[0]!;
  const label = await writer.createLabel("imported", "Trip plans");
  const iris = (await writer.thread(row.iri)).messages.map((message) => message.iri);
  // One message has the label already, and keeps it when the others lose it again.
  await writer.label(iris[0]!, label, true);
  const having = async () =>
    (await writer.thread(row.iri)).messages.map((message) => message.labels.includes(label));
  await act(async () => {
    expect(await actions.label([row], label, true, "Trip plans")).toBe(true);
  });
  expect(await having()).toEqual(iris.map(() => true));
  const [text, options] = notices.toast.mock.calls.at(-1)! as [
    string,
    { action: { onClick: () => void } },
  ];
  expect(text).toBe("Labelled “Trip plans”");
  await act(async () => {
    expect(await actions.label([row], label, true, "Trip plans")).toBe(true);
  });
  expect(notices.toast).toHaveBeenLastCalledWith("Already labelled “Trip plans”");
  await act(() => options.action.onClick());
  await settle(() => !context.patches.some((patch) => patch.confirmedAt === undefined));
  expect(await having()).toEqual(iris.map((_, index) => index === 0));
  await view.unmount();
});

it("never shows the empty mailbox of a guessed account before the real one is known", async () => {
  // A full Inbox first said "No mail yet", aloud as well, until the accounts were read.
  localStorage.clear();
  const pod = createDemoPod({ root: "https://mail.example/" });
  await new MailClient(pod.fetch, pod.root).importMailbox("work", mailboxChunks(1));
  const session: PodSession = {
    mode: "demo",
    webId: `${pod.root}profile/card#me`,
    displayName: "Reader",
    storageUrl: pod.root,
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  const counts: number[] = [];
  const Watch = () => {
    const { data } = useThreads("inbox");
    if (data) counts.push(data.items.length);
    return h(Probe);
  };
  const view = await mount(h(MailProvider, { session, children: h(Watch) }));
  await settle(() => threads.status === "ready");
  expect(context.account).toBe("work");
  expect(new Set(counts)).toEqual(new Set([1]));
  await view.unmount();
});
it("shows the mail after a retry when the accounts could not be read at first", async () => {
  localStorage.clear();
  const pod = createDemoPod({ root: "https://mail.example/" });
  await new MailClient(pod.fetch, pod.root).importMailbox("work", mailboxChunks(1));
  let connected = false;
  const session: PodSession = {
    mode: "demo",
    webId: `${pod.root}profile/card#me`,
    displayName: "Reader",
    storageUrl: pod.root,
    fetch: async (...request) => {
      if (!connected) throw new TypeError("Failed to fetch");
      return pod.fetch(...request);
    },
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  const view = await mount(h(MailProvider, { session, children: h(Probe) }));
  await settle(() => threads.status === "error");
  connected = true;
  await act(() => threads.retry());
  await settle(() => threads.status === "ready");
  expect(context.account).toBe("work");
  expect(threads.data?.items).toHaveLength(1);
  await view.unmount();
});

it("snoozes a selection optimistically and undoes every message without marking any read", async () => {
  const { view, writer } = await setup(6);
  const rows = threads.data!.items;
  const before = await Promise.all(rows.map((row) => writer.filed(row.iri)));
  let saved = Promise.resolve(false);
  await act(() => {
    saved = actions.snooze(rows, new Date(Date.now() + 3600000));
  });
  expect(threads.data?.items).toEqual([]);
  await act(async () => {
    expect(await saved).toBe(true);
  });
  await settle(() => threads.status === "ready" && threads.data?.items.length === 0);
  const [, options] = notices.toast.mock.calls.at(-1)!;
  expect(
    (await writer.threads("imported", folderIriFromKey(writer.root("imported"), "snoozed"))).total,
  ).toBe(2);
  await act(() => options.action.onClick());
  await settle(() => threads.data?.items.length === 2);
  expect(await Promise.all(rows.map((row) => writer.filed(row.iri)))).toEqual(before);
  await view.unmount();
});
it("restores a failed snooze, naming the conversation and keeping other successes", async () => {
  const { view, writer } = await setup(6);
  const rows = threads.data!.items;
  const failure = rows[0]!;
  const first = (await writer.filed(failure.iri))[0]!;
  const save = context.client.store.save.bind(context.client.store);
  vi.spyOn(context.client.store, "save").mockImplementation(async (loaded) => {
    if (loaded.url === documentOf(first.iri)) throw new MailError("forbidden", 403);
    return save(loaded);
  });
  await act(async () => {
    expect(await actions.snooze(rows, new Date(Date.now() + 3600000))).toBe(false);
  });
  await settle(() => threads.data?.items.length === 1);
  expect(threads.data?.items[0]?.iri).toBe(failure.iri);
  expect(notices.error.mock.calls.at(-1)?.[0]).toContain(failure.subject);
  expect(notices.error.mock.calls.at(-1)?.[0]).toContain("You don't have access");
  expect((await writer.filed(failure.iri)).every((m) => !m.snoozedUntil)).toBe(true);
  await view.unmount();
});

it.each([
  "timer",
  "pageshow",
  "focus",
  "visibilitychange",
])("returns snoozed mail and its unread count without a reload on %s", async (signal) => {
  const { view, pod, writer } = await setup(1);
  const item = threads.data!.items[0]!;
  const [one] = await writer.filed(item.iri);
  await view.unmount();
  const until = new Date(Date.now() + 120000);
  await writer.change(new Map([[one!.iri, { snoozedUntil: until, read: false }]]));
  let folders: ReturnType<typeof useFolders>["data"];
  let snoozed: ReturnType<typeof useThreads>["data"];
  function Watching() {
    folders = useFolders().data;
    threads = useThreads("inbox");
    snoozed = useThreads("snoozed").data;
    return null;
  }
  const session: PodSession = {
    mode: "demo",
    webId: `${pod.root}me`,
    displayName: "Reader",
    storageUrl: pod.root,
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  const watching = await mount(h(MailProvider, { session, children: h(Watching) }));
  try {
    const flush = async () => {
      for (let i = 0; i < 4; i++)
        await act(async () => {
          await vi.advanceTimersByTimeAsync(10);
        });
    };
    await flush();
    const counts = () => folders?.slice(0, 2).map((f) => [f.key, f.total, f.unread]);
    expect(counts()).toEqual([
      ["inbox", 0, 0],
      ["snoozed", 1, 1],
    ]);
    expect(threads.data?.items).toHaveLength(0);
    expect(snoozed?.items[0]?.iri).toBe(item.iri);
    await act(async () => {
      if (signal === "timer") await vi.advanceTimersByTimeAsync(125000);
      else {
        vi.setSystemTime(+until + 1);
        (signal === "visibilitychange" ? document : window).dispatchEvent(new Event(signal));
      }
    });
    await flush();
    expect(counts()).toEqual([
      ["inbox", 1, 1],
      ["snoozed", 0, 0],
    ]);
    expect(snoozed?.items).toHaveLength(0);
    expect(watching.host.querySelector('[role="status"]')?.textContent).toContain(
      "back in your Inbox",
    );
    expect(threads.data?.items[0]).toMatchObject({
      iri: item.iri,
      unread: true,
      snoozedUntil: until,
    });
    if (signal === "pageshow" || signal === "visibilitychange") {
      // The last snooze has already fired. Correct a fast clock while the page is away.
      await act(async () => {
        vi.setSystemTime(+until - 120000);
        (signal === "visibilitychange" ? document : window).dispatchEvent(new Event(signal));
      });
      await flush();
      expect(counts()).toEqual([
        ["inbox", 0, 0],
        ["snoozed", 1, 1],
      ]);
      expect(threads.data?.items).toHaveLength(0);
      expect(snoozed?.items[0]?.iri).toBe(item.iri);
      expect(watching.host.querySelector('[role="status"]')?.textContent).toBe("");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(125000);
      });
      await flush();
      expect(threads.data?.items[0]?.iri).toBe(item.iri);
      expect(counts()).toEqual([
        ["inbox", 1, 1],
        ["snoozed", 0, 0],
      ]);
    }
  } finally {
    await watching.unmount();
    vi.useRealTimers();
  }
});

it("keeps a new reply awake after opening the bulk snooze chooser and undoes the other row", async () => {
  const { view, writer } = await setup(6);
  try {
    const selected = threads.data!.items;
    const changed = selected.find((row) => row.subject.endsWith("2"))!;
    const other = selected.find((row) => row !== changed)!;
    const before = await writer.filed(changed.iri);
    expect(before).toHaveLength(1);
    const reader = await context.client.thread(changed.iri);
    await act(async () => {
      await writer.importMailbox("imported", mailboxChunks(7));
    });
    const arrived = await context.client.filed(changed.iri);
    expect(arrived).toHaveLength(2);
    const until = new Date(Date.now() + 3600000);
    await act(async () => {
      expect(await actions.snooze(selected, until)).toBe(false);
    });
    expect(await writer.filed(changed.iri)).toEqual(arrived);
    expect((await writer.filed(other.iri)).every((m) => m.snoozedUntil?.getTime() === +until)).toBe(
      true,
    );
    expect(notices.error.mock.calls.at(-1)?.[0]).toContain(changed.subject);
    await settle(() => threads.data?.items.length === 1 && threads.data.items[0]?.count === 2);
    expect(threads.data?.items[0]?.iri).toBe(changed.iri);
    const [, options] = notices.toast.mock.calls.at(-1)!;
    await act(() => options.action.onClick());
    await settle(
      () =>
        threads.data?.items.length === 2 &&
        context.patches.every((p) => p.confirmedAt !== undefined),
    );
    expect((await writer.filed(other.iri)).every((m) => !m.snoozedUntil)).toBe(true);
    // The reader opened before the delivery carries the same snapshot as the original list.
    expect(reader.inboxMessages).toEqual(before.map((m) => m.iri));
    await act(async () => {
      expect(await actions.snooze([reader], until)).toBe(false);
    });
    expect(await writer.filed(changed.iri)).toEqual(arrived);
  } finally {
    await view.unmount();
  }
});

it.each([
  "before Undo",
  "during the conditional save",
])("Undo Move to Inbox preserves a snooze set by another device %s", async (when) => {
  const { view, writer } = await setup(2);
  try {
    const row = threads.data!.items[0]!;
    const archive = folderIriFromKey(writer.root("imported"), "archive");
    await act(() => actions.move([row], "archive", "inbox"));
    const archived = (await writer.threads("imported", archive)).items[0]!;
    await act(() => actions.move([archived], "inbox", "archive"));
    const [, options] = notices.toast.mock.calls.at(-1)!;
    const [changed, unchanged] = await writer.filed(row.iri);
    const until = new Date(Date.now() + 3600000);
    const reschedule = () => writer.change(new Map([[changed!.iri, { snoozedUntil: until }]]));
    const save = context.client.store.save.bind(context.client.store);
    let attempts = 0;
    vi.spyOn(context.client.store, "save").mockImplementation(async (doc, data) => {
      if (doc.url === documentOf(changed!.iri) && ++attempts === 1 && when !== "before Undo")
        await reschedule();
      return save(doc, data);
    });
    if (when === "before Undo") await act(reschedule);
    await act(() => options.action.onClick());
    await settle(() => context.patches.every((p) => p.confirmedAt !== undefined));
    const [kept, restored] = await writer.filed(row.iri);
    expect(kept?.snoozedUntil).toEqual(until);
    expect(placesOf(kept!.labels)).toEqual(["inbox"]);
    expect(placesOf(restored!.labels)).toEqual(["archive"]);
    const folder = (await writer.store.load(documentOf(archive))).mailbox.folder(archive);
    expect([...folder.messageIris]).toEqual([unchanged!.iri]);
    expect(attempts).toBe(when === "before Undo" ? 0 : 1);
    expect(notices.error).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
  }
});

it("offers Undo after losing a successful snooze response, even on the immediate Undo", async () => {
  const { view, writer } = await setup();
  try {
    const row = threads.data!.items[0]!;
    const before = await writer.filed(row.iri);
    const save = context.client.store.save.bind(context.client.store);
    const writes = vi.spyOn(context.client.store, "save").mockImplementation(async (doc) => {
      await save(doc);
      throw new MailError("http", 0);
    });
    const until = new Date(Date.now() + 3600000);
    await act(async () => {
      expect(await actions.snooze([row], until)).toBe(true);
    });
    expect((await writer.filed(row.iri))[0]?.snoozedUntil).toEqual(until);
    expect(notices.error).not.toHaveBeenCalled();
    const [, options] = notices.toast.mock.calls.at(-1)!;
    await act(() => options.action.onClick());
    await settle(() => context.patches.every((p) => p.confirmedAt !== undefined));
    expect(await writer.filed(row.iri)).toEqual(before);
    expect(notices.error).not.toHaveBeenCalled();
    expect(writes).toHaveBeenCalledTimes(2);
  } finally {
    await view.unmount();
  }
});

it("reports a failed snooze rollback and offers Undo only for messages still changed", async () => {
  const { view, writer } = await setup(3);
  try {
    const row = threads.data!.items[0]!;
    const before = await writer.filed(row.iri);
    const save = context.client.store.save.bind(context.client.store);
    const blocked = documentOf(before[0]!.iri);
    const stuck = documentOf(before[1]!.iri);
    let writes = 0;
    const attempted = vi.spyOn(context.client.store, "save").mockImplementation(async (doc) => {
      if (doc.url === blocked || (doc.url === stuck && ++writes === 2))
        throw new MailError("forbidden", 403);
      return save(doc);
    });
    const until = new Date(Date.now() + 3600000);
    await act(async () => {
      expect(await actions.snooze([row], until)).toBe(false);
    });
    expect((await writer.filed(row.iri)).map((m) => m.snoozedUntil)).toEqual([
      undefined,
      until,
      undefined,
    ]);
    const warning = notices.error.mock.calls.at(-1)?.[0];
    expect(warning).toContain(row.subject);
    expect(warning).toContain("You don't have access");
    expect(warning).toContain("put back");
    const [label, options] = notices.toast.mock.calls.at(-1)!;
    expect(label).toContain("Some");
    expect(options.action.label).toBe("Undo");
    attempted.mockClear();
    await act(() => options.action.onClick());
    await settle(() => context.patches.every((p) => p.confirmedAt !== undefined));
    expect(attempted.mock.calls.map(([doc]) => doc.url)).toEqual([stuck]);
    expect(await writer.filed(row.iri)).toEqual(before);
  } finally {
    await view.unmount();
  }
});

it("keeps Undo for other conversations when an entire rollback request fails", async () => {
  const { view, writer } = await setup(6);
  try {
    const rows = threads.data!.items;
    const partial = rows.find((row) => row.count === 5)!;
    const ok = rows.find((row) => row.count === 1)!;
    const before = await writer.filed(partial.iri);
    const change = context.client.change.bind(context.client);
    const changes = vi
      .spyOn(context.client, "change")
      .mockImplementationOnce(change)
      .mockRejectedValueOnce(new MailError("http", 503));
    const save = context.client.store.save.bind(context.client.store);
    vi.spyOn(context.client.store, "save").mockImplementation(async (doc) => {
      if (doc.url === documentOf(before[0]!.iri)) throw new MailError("forbidden", 403);
      return save(doc);
    });
    const until = new Date(Date.now() + 3600000);
    await act(async () => {
      expect(await actions.snooze(rows, until)).toBe(false);
    });
    expect((await writer.filed(ok.iri))[0]?.snoozedUntil).toEqual(until);
    expect(changes).toHaveBeenCalledTimes(2);
    const problem = notices.error.mock.calls.at(-1)?.[0];
    expect(problem).toContain(partial.subject);
    expect(problem).not.toContain(ok.subject);
    expect(problem).toContain("You don't have access");
    expect(problem).toContain("put back");
    expect(problem).toContain("Can't reach your storage");
    const [, options] = notices.toast.mock.calls.at(-1)!;
    await act(() => options.action.onClick());
    await settle(() => context.patches.every((p) => p.confirmedAt !== undefined));
    expect((await writer.filed(ok.iri))[0]?.snoozedUntil).toBeUndefined();
    expect(await writer.filed(partial.iri)).toEqual(before);
    expect(changes.mock.lastCall?.[0].size).toBe(5);
  } finally {
    await view.unmount();
  }
});

it("keeps another device's choice if the snooze menu was already open", async () => {
  const { view, writer } = await setup();
  const row = threads.data!.items[0]!;
  const [one] = await writer.filed(row.iri);
  const changed = new Date(Date.now() + 3600000);
  await act(async () => {
    await writer.change(new Map([[one!.iri, { snoozedUntil: changed }]]));
    expect(await actions.snooze([row], new Date(+changed + 100000))).toBe(false);
  });
  expect((await writer.filed(row.iri))[0]?.snoozedUntil).toEqual(changed);
  expect(notices.error.mock.calls.at(-1)?.[0]).toContain(row.subject);
  await view.unmount();
});
it("rolls back only the written members when one message of a conversation won't save", async () => {
  const { view, writer } = await setup(5);
  const row = threads.data!.items[0]!;
  const before = await writer.filed(row.iri);
  expect(before).toHaveLength(5);
  const save = context.client.store.save.bind(context.client.store);
  const writes = vi.spyOn(context.client.store, "save").mockImplementation(async (doc) => {
    if (doc.url === documentOf(before[1]!.iri)) throw new MailError("forbidden", 403);
    return save(doc);
  });
  await act(async () => {
    expect(await actions.snooze([row], new Date(Date.now() + 3600000))).toBe(false);
  });
  await settle(() => threads.data?.items.length === 1);
  expect(writes).toHaveBeenCalledTimes(9);
  expect(await writer.filed(row.iri)).toEqual(before);
  expect(notices.error.mock.calls.at(-1)?.[0]).toContain(row.subject);
  await view.unmount();
});
it("lets a reader change or cancel a snooze and undo each change, including Archive", async () => {
  const { view, writer } = await setup(3);
  const row = threads.data!.items[0]!;
  const target = new Date(Date.now() + 3600000);
  const later = new Date(+target + 123456);
  const current = async () =>
    (await writer.threads("imported", folderIriFromKey(writer.root("imported"), "snoozed")))
      .items[0]!;
  const undo = async () => {
    const [, options] = notices.toast.mock.calls.at(-1)!;
    await act(() => options.action.onClick());
    await settle(() => context.patches.every((patch) => patch.confirmedAt !== undefined));
  };
  await act(async () => {
    expect(await actions.snooze([row], new Date(0))).toBe(false);
    expect(await actions.snooze([row], target)).toBe(true);
  });
  expect((await current()).snoozedUntil).toEqual(target);
  await act(async () => {
    expect(await actions.snooze([await current()], later)).toBe(true);
  });
  expect((await current()).snoozedUntil).toEqual(later);
  await undo();
  expect((await current()).snoozedUntil).toEqual(target);
  await act(async () => {
    expect(await actions.snooze([await current()], null)).toBe(true);
  });
  expect(await current()).toBeUndefined();
  await undo();
  expect((await current()).snoozedUntil).toEqual(target);
  await act(async () => {
    expect(await actions.move([await current()], "archive", "snoozed")).toBe(true);
  });
  expect(await current()).toBeUndefined();
  await undo();
  expect((await current()).snoozedUntil).toEqual(target);
  await view.unmount();
});

it("keeps the whole conversation snoozed if Undo fails on one of its messages", async () => {
  const { view, writer } = await setup(4);
  const row = threads.data!.items[0]!;
  const when = new Date(Date.now() + 3600000);
  await act(async () => {
    expect(await actions.snooze([row], when)).toBe(true);
  });
  const before = await writer.filed(row.iri);
  expect(before.every((m) => m.snoozedUntil?.getTime() === when.getTime())).toBe(true);
  const save = context.client.store.save.bind(context.client.store);
  vi.spyOn(context.client.store, "save").mockImplementation(async (doc) => {
    if (doc.url === documentOf(before[1]!.iri)) throw new MailError("forbidden", 403);
    return save(doc);
  });
  const [, options] = notices.toast.mock.calls.at(-1)!;
  await act(() => options.action.onClick());
  await settle(() => notices.error.mock.calls.length > 0);
  expect(notices.error.mock.calls.at(-1)?.[0]).toContain(row.subject);
  expect(await writer.filed(row.iri)).toEqual(before);
  expect(threads.data?.items).toHaveLength(0);
  await view.unmount();
});
