// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { type Reply, type ReplyList, RSVP_RESPONSE, readReplies } from "@jeswr/solid-events";
import { beforeEach, expect, it, vi } from "vitest";
import { ContactsModel } from "../../src/apps/contacts/lib/model/book";
import { type Contacts, emailsOf, useContacts } from "../../src/apps/events/state/contacts";
import { allRead, useReplies } from "../../src/apps/events/state/replies";
import type { PodSession } from "../../src/lib/session/pod-session";
import { act, deferred, h, mount } from "../drive-ui-dom";
import { countedPod } from "../open-round-trips";

vi.mock("@jeswr/solid-events", async (original) => ({
  ...(await original<typeof import("@jeswr/solid-events")>()),
  readReplies: vi.fn(),
}));
const read = vi.mocked(readReplies);
beforeEach(() => read.mockReset());
const reply = (id: string) =>
  ({
    url: `https://h.example/${id}`,
    event: "https://h.example/e#it",
    displayName: id,
    response: RSVP_RESPONSE.yes,
    additionalGuests: 0,
    repliedAt: new Date(),
  }) as Reply;
const page = (patch: Partial<ReplyList> = {}): ReplyList => ({
  replies: [],
  invalid: 0,
  missed: 0,
  total: 0,
  nextOffset: null,
  listingLimited: false,
  members: [],
  ...patch,
});
const seen = new Map<string, ReturnType<typeof useReplies>>();
function Probe({ fetch, url, on }: { fetch: typeof globalThis.fetch; url: string; on?: boolean }) {
  seen.set(url, useReplies(fetch, url, on));
  return null;
}
const at = (url: string) => {
  const value = seen.get(url);
  if (!value) throw new Error("Not mounted");
  return value;
};

it("reads three events at a time, and none for a guest who may not", async () => {
  const pending = Array.from({ length: 5 }, () => deferred<ReplyList>());
  for (const { promise } of pending) read.mockReturnValueOnce(promise);
  const fetch = vi.fn();
  const urls = ["a", "b", "c", "d", "e"];
  await mount(h("div", null, ...urls.map((url) => h(Probe, { key: url, fetch, url }))));
  await mount(h(Probe, { fetch, url: "private", on: false }));
  expect(read).toHaveBeenCalledTimes(3);
  await act(async () => pending[0]?.resolve(page({ replies: [reply("one")] })));
  expect(at("a").state).toMatchObject({ status: "ready", replies: [{ displayName: "one" }] });
  expect(read).toHaveBeenCalledTimes(4);
  await act(async () => {
    for (const { resolve } of pending) resolve(page());
  });
  expect(urls.every((url) => allRead(at(url).state))).toBe(true);
  expect(read).toHaveBeenCalledTimes(5);
});
it("pages, keeps what is loaded when a page fails, and shows a sent reply at once", async () => {
  const fetch = vi.fn();
  read.mockResolvedValueOnce(page({ replies: [reply("one")], nextOffset: 200, members: ["m"] }));
  await mount(h(Probe, { fetch, url: "p" }));
  expect(allRead(at("p").state)).toBe(false);
  const slow = deferred<ReplyList>();
  read.mockReturnValueOnce(slow.promise);
  await act(() => at("p").loadMore());
  await act(() => at("p").loadMore());
  expect(read).toHaveBeenCalledTimes(2);
  await act(async () => slow.reject(new Error("offline")));
  expect(at("p").state).toMatchObject({ more: "error", replies: [{ displayName: "one" }] });
  read.mockResolvedValueOnce(page({ replies: [reply("two")], invalid: 1 }));
  await act(() => at("p").loadMore());
  expect(read).toHaveBeenLastCalledWith(fetch, "p", { offset: 200, members: ["m"] });
  expect(at("p").state.replies.map((row) => row.displayName)).toEqual(["one", "two"]);
  expect(allRead(at("p").state)).toBe(false);
  await act(() => at("p").loadMore());
  expect(read).toHaveBeenCalledTimes(3);
  await act(() => at("p").add(reply("three")));
  await act(() => at("p").add(reply("three")));
  expect(at("p").state.replies).toHaveLength(3);
});
it("keeps a confirmed reply when a read that started before the POST finishes later", async () => {
  const early = deferred<ReplyList>();
  const previous = reply("previous");
  const dated = { ...reply("host"), onDate: new Date("2030-03-28") };
  const removed = reply("removed");
  const other = reply("another");
  const stored = { ...other, receivedAt: new Date() };
  read.mockResolvedValueOnce(page({ replies: [previous] })).mockReturnValueOnce(early.promise);
  await mount(h(Probe, { fetch: vi.fn(), url: "series" }));
  await act(() => at("series").reload());
  await act(() => {
    at("series").add(dated);
    at("series").add(removed);
    at("series").add(other);
    at("series").remove(removed);
  });
  await act(async () => early.resolve(page({ replies: [stored, removed] })));
  expect(at("series").state.replies).toHaveLength(2);
  expect(at("series").state.replies).toEqual(expect.arrayContaining([stored, dated]));
  // A new reading may confirm that those files have since gone.
  read.mockResolvedValueOnce(page());
  await act(() => at("series").reload());
  expect(at("series").state.replies).toEqual([]);
});
it("shows a failed reading, reads again, and drops answers that a newer reading overtook", async () => {
  const fetch = vi.fn();
  read.mockRejectedValueOnce(new Error("offline"));
  await mount(h(Probe, { fetch, url: "f" }));
  expect(at("f").state.status).toBe("error");
  const first = deferred<ReplyList>();
  const second = deferred<ReplyList>();
  const third = deferred<ReplyList>();
  read.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  await act(() => at("f").reload());
  expect(at("f").state.status).toBe("loading");
  await act(() => at("f").reload());
  read.mockReturnValueOnce(third.promise);
  await act(() => at("f").reload());
  await act(async () => {
    first.resolve(page({ replies: [reply("old")] }));
    second.reject(new Error("old failure"));
  });
  expect(at("f").state.status).toBe("loading");
  await act(async () =>
    third.resolve(page({ replies: [reply("new")], nextOffset: 1, members: ["m"] })),
  );
  expect(at("f").state.replies).toMatchObject([{ displayName: "new" }]);
  for (const settle of ["resolve", "reject"] as const) {
    const more = deferred<ReplyList>();
    read.mockReturnValueOnce(more.promise);
    await act(() => at("f").loadMore());
    read.mockResolvedValueOnce(page({ nextOffset: 1, members: ["m"] }));
    await act(async () => at("f").reload());
    await act(async () =>
      settle === "resolve" ? more.resolve(page()) : more.reject(new Error("late")),
    );
    expect(at("f").state).toMatchObject({ more: "idle", replies: [] });
  }
});

let contacts: Contacts;
function People({ session, on }: { session: PodSession; on: boolean }) {
  contacts = useContacts(session, on);
  return null;
}
it("offers contacts who have a WebID by name, read once per session from this pod alone", async () => {
  const { session, counted } = await countedPod();
  const mine = session();
  const model = new ContactsModel(mine.fetch, mine.storageUrl);
  for (const name of ["Zed Last", "Ann First"])
    await model.createContact(await model.loadAddressBook(model.bookUrl), {
      name,
      webId: `https://${name.slice(0, 3).toLowerCase()}.example/me`,
      emails: name === "Ann First" ? ["ann@example.org", "other@example.org"] : [],
    });
  await model.createContact(await model.loadAddressBook(model.bookUrl), {
    name: "Myself",
    webId: mine.webId,
  });
  for (const name of ["Paper Two", "Paper One"])
    await model.createContact(await model.loadAddressBook(model.bookUrl), {
      name,
      emails: [`${name.slice(-3).toLowerCase()}@example.org`],
    });
  counted.reset();
  const view = await mount(h(People, { session: mine, on: false }));
  expect(counted.trips).toHaveLength(0);
  await view.render(h(People, { session: mine, on: true }));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(contacts.status).toBe("ready");
  });
  const names = contacts.people.map(({ displayName }) => displayName as string);
  expect(names).toEqual(expect.arrayContaining(["Ann First", "Zed Last"]));
  expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  expect(contacts.people.some(({ webId }) => webId === mine.webId)).toBe(false);
  // Somebody without an account can't be a guest, but is known, so that this can be said.
  expect(contacts.withoutAccount.filter(({ displayName }) => /^Paper/.test(displayName))).toEqual([
    { displayName: "Paper One", emails: ["one@example.org"] },
    { displayName: "Paper Two", emails: ["two@example.org"] },
  ]);
  await view.unmount();
  const trips = counted.trips.length;
  await mount(h(People, { session: mine, on: true }));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(contacts.status).toBe("ready");
  });
  expect(
    await emailsOf(mine, ["https://ann.example/me", "https://zed.example/me", undefined]),
  ).toEqual(["ann@example.org"]);
  expect(counted.trips).toHaveLength(trips);
  const unreadable = { ...mine, fetch: async () => new Response(null, { status: 500 }) };
  expect(await emailsOf(unreadable as PodSession, ["https://ann.example/me"])).toEqual([]);
});
it("says when contacts cannot be read, tries again next time, and ignores a late answer", async () => {
  const { session } = await countedPod();
  const mine = session();
  let failing = true;
  const flaky = {
    ...mine,
    fetch: (async (input, init) =>
      failing ? new Response(null, { status: 500 }) : mine.fetch(input, init)) as typeof fetch,
  } as PodSession;
  const view = await mount(h(People, { session: flaky, on: true }));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(contacts.status).toBe("error");
  });
  await view.unmount();
  failing = false;
  for (const _ of [1, 2]) await (await mount(h(People, { session: flaky, on: true }))).unmount();
  await mount(h(People, { session: flaky, on: true }));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(contacts.status).toBe("ready");
  });
  failing = true;
  const other = { ...flaky, fetch: ((...args) => flaky.fetch(...args)) as typeof fetch };
  await (await mount(h(People, { session: other as PodSession, on: true }))).unmount();
  await new Promise((resolve) => setTimeout(resolve, 50));
});

// It came back on screen, and from there onto the list that guests can see.
it("never shows a deleted reply again, even from a reading that began before", async () => {
  const [early, more] = [deferred<ReplyList>(), deferred<ReplyList>()];
  const both = page({ replies: [reply("bo"), reply("mallory")], nextOffset: 200 });
  read.mockResolvedValueOnce(both).mockReturnValueOnce(early.promise);
  await mount(h(Probe, { fetch: vi.fn(), url: "party" }));
  const names = () => at("party").state.replies.map(({ displayName }) => displayName);
  await vi.waitFor(() => expect(names()).toEqual(["bo", "mallory"]));
  await act(async () => at("party").reload());
  await act(async () => at("party").remove(reply("mallory")));
  expect(names()).toEqual(["bo"]);
  await act(async () => early.resolve(both));
  expect(names()).toEqual(["bo"]);
  read.mockReturnValueOnce(more.promise);
  await act(async () => at("party").loadMore());
  await act(async () => more.resolve(page({ replies: [reply("mallory"), reply("cleo")] })));
  expect(names()).toEqual(["bo", "cleo"]);
  // What guests see is checked again, also after one that wasn't loaded.
  const before = at("party").state.replies;
  await act(async () => at("party").remove(reply("elsewhere")));
  expect(at("party").state.replies).not.toBe(before);
});
