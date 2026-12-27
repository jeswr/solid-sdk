// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import {
  createEventsRepository,
  dayDate,
  EVENT_STATUS,
  type GuestList,
  type Invitation,
  type ListedGuest,
  type Reply,
  RSVP_RESPONSE,
  readGuestList,
  readReplies,
} from "@jeswr/solid-events";
import { StorageError } from "@jeswr/storage-client";
import { DataFactory } from "n3";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { GuestListSwitch, SeenGuests } from "../../src/apps/events/components/guest-list";
import {
  bringUpToDate,
  guestsOn,
  type HostedList,
  useHostedList,
  useSeenList,
} from "../../src/apps/events/state/guest-list";
import type { RepliesState } from "../../src/apps/events/state/replies";
import { createDemoPod } from "../../src/lib/demo-pod/pod";
import { act, click, deferred, h, mount } from "../drive-ui-dom";

vi.mock("@jeswr/solid-events", async (original) => ({
  ...(await original<typeof import("@jeswr/solid-events")>()),
  readReplies: vi.fn(),
  readGuestList: vi.fn(),
}));
// Portals are suite-ui's own; these tests need what they contain.
vi.mock("@jeswr/suite-ui", async (original) => {
  const box = ({ children }: { children: ReactNode }) => h("div", null, children);
  return {
    ...(await original<typeof import("@jeswr/suite-ui")>()),
    AlertDialog: ({ open, children }: { open?: boolean; children: ReactNode }) =>
      open ? h("div", { role: "dialog" }, children) : null,
    AlertDialogContent: box,
    AlertDialogHeader: box,
    AlertDialogFooter: box,
    AlertDialogTitle: box,
    AlertDialogDescription: box,
    AlertDialogAction: ({ children, onClick }: { children: ReactNode; onClick(): void }) =>
      h("button", { type: "button", onClick }, children),
    AlertDialogCancel: box,
  };
});
const { yes, no, maybe } = RSVP_RESPONSE;
const SINCE = new Date("2027-01-01T12:00:00Z");
const event: Invitation = {
  url: "https://host.example/events/e/index.ttl",
  etag: '"one"',
  name: "Supper",
  startDate: new Date("2099-02-01T18:00:00Z"),
  organizer: "https://host.example/me",
  eventStatus: EVENT_STATUS.scheduled,
  visibility: "link",
  guestListVisible: true,
  publication: "published",
  created: new Date(),
  modified: new Date(),
};
const reply = (name: string, minutes = 1): Reply => ({
  url: `${event.url}/${name}`,
  event: `${event.url}#it`,
  displayName: name,
  guestKey: name,
  response: yes,
  additionalGuests: 0,
  repliedAt: new Date(+SINCE + minutes * 60_000),
});
const loaded = (patch: Partial<RepliesState> = {}): RepliesState => ({
  status: "ready",
  replies: [],
  invalid: 0,
  missed: 0,
  total: 0,
  nextOffset: null,
  listingLimited: false,
  members: [],
  more: "idle",
  ...patch,
});
beforeEach(() => {
  vi.mocked(readReplies).mockReset();
  vi.mocked(readGuestList).mockReset();
  vi.useFakeTimers({ now: new Date("2027-01-02T12:00:00Z"), toFake: ["Date"] });
  return () => vi.useRealTimers();
});
/** A repository whose list holds what was last written to it. */
function store(list: GuestList | undefined = { since: SINCE, guests: [] }) {
  const state: { list: GuestList | undefined } = { list };
  const updateGuestList = vi.fn(
    async (_: Invitation, guests: (list: GuestList) => readonly ListedGuest[]) => {
      if (state.list) state.list = { ...state.list, guests: [...guests(state.list)] };
      return state.list;
    },
  );
  return { state, controller: { repository: { updateGuestList } } as never, updateGuestList };
}

it("hides old dated rows while a one-off invitation waits for its public list to refresh", () => {
  const every = { name: "Kai", response: RSVP_RESPONSE.yes };
  const one = { name: "Tavi", day: "2027-03-15", response: RSVP_RESPONSE.no };
  expect(guestsOn([every, one], undefined)).toEqual([every]);
  expect(guestsOn([every, one], one.day)).toEqual([every, one]);
});
it("writes every page of answers, and counts the ones from before the list", async () => {
  vi.mocked(readReplies)
    .mockResolvedValueOnce({ ...loaded(), replies: [reply("Bo")], nextOffset: 400 })
    .mockResolvedValueOnce({ ...loaded(), replies: [reply("Early", -5)] });
  const { state, controller } = store();
  const fetch = vi.fn();
  const replies = loaded({ replies: [reply("Cleo")], nextOffset: 200, members: ["m"] });
  expect(await bringUpToDate(controller, fetch, event, replies)).toEqual({
    status: "shown",
    earlier: 1,
  });
  expect(vi.mocked(readReplies).mock.calls.map(([, , options]) => options)).toEqual([
    { offset: 200, members: ["m"] },
    { offset: 400, members: ["m"] },
  ]);
  expect(state.list?.guests).toEqual([
    { name: "Bo", response: yes },
    { name: "Cleo", response: yes },
  ]);
});

it("counts people who last answered before the list opened, not their dates", async () => {
  const weekly = { ...event, repeats: "FREQ=WEEKLY", timeZone: "UTC" };
  const { controller, state } = store();
  const replies = [
    reply("Bo"),
    { ...reply("Cleo"), receivedAt: SINCE },
    reply("Dee", -1),
    { ...reply("Dee"), onDate: dayDate("2099-02-08") },
    { ...reply("Early", -2), onDate: dayDate("2099-02-15") },
    { ...reply("Early", -1), onDate: dayDate("2099-02-22") },
  ];
  expect(await bringUpToDate(controller, vi.fn(), weekly, loaded({ replies }))).toEqual({
    status: "shown",
    earlier: 2,
  });
  expect(state.list?.guests.map(({ name }) => name)).toEqual(["Bo", "Bo", "Dee", "Bo", "Bo"]);
});
it("does not count a removed reply or a later date outside the published list as early", async () => {
  const { controller } = store();
  const weekly = { ...event, repeats: "FREQ=WEEKLY", timeZone: "UTC" };
  const gone = reply("Deleted", -1);
  const replies = [gone, { ...reply("Far"), onDate: dayDate("2099-03-01") }];
  expect(
    await bringUpToDate(
      controller,
      vi.fn(),
      weekly,
      loaded({ replies, deleted: new Set([gone.url]) }),
    ),
  ).toEqual({ status: "shown", earlier: 0 });
});

let hosted: HostedList & { retry(): void };
const fetch = vi.fn();
const reload = vi.fn();
function Host(props: {
  controller: never;
  event: Invitation;
  replies: RepliesState;
  settled?: boolean;
}) {
  hosted = useHostedList(
    props.controller,
    fetch,
    props.event,
    { state: props.replies, reload },
    props.settled ?? true,
  );
  return null;
}
it("follows the replies, and stays away from events that show no list", async () => {
  const { controller, updateGuestList, state } = store();
  const view = await mount(
    h(Host, { controller, event: { ...event, guestListVisible: false }, replies: loaded() }),
  );
  expect(hosted).toMatchObject({ status: "off" });
  for (const patch of [{ publication: "draft" }, { etag: null }] as const)
    await view.render(h(Host, { controller, event: { ...event, ...patch }, replies: loaded() }));
  expect(updateGuestList).not.toHaveBeenCalled();
  await view.render(h(Host, { controller, event, replies: loaded({ status: "loading" }) }));
  await view.render(h(Host, { controller, event, replies: loaded(), settled: false }));
  await view.render(h(Host, { controller, event, replies: loaded({ listingLimited: true }) }));
  expect(updateGuestList).not.toHaveBeenCalled();
  expect(hosted.status).toBe("loading");
  await view.render(h(Host, { controller, event, replies: loaded({ replies: [reply("Bo")] }) }));
  await vi.waitFor(() => expect(hosted.status).toBe("shown"));
  expect(state.list?.guests).toEqual([{ name: "Bo", response: yes }]);
  // Hidden in another tab: it says so, and isn't made again from here.
  state.list = undefined;
  await act(() => hosted.retry());
  await vi.waitFor(() => expect(hosted.status).toBe("missing"));
});
it("tries once more, then says that the list couldn't be updated", async () => {
  const { controller, updateGuestList } = store();
  updateGuestList.mockRejectedValueOnce(new Error("changed"));
  const view = await mount(h(Host, { controller, event, replies: loaded() }));
  await vi.waitFor(() => expect(hosted.status).toBe("shown"));
  expect(updateGuestList).toHaveBeenCalledTimes(2);
  updateGuestList.mockRejectedValue(new Error("offline"));
  await act(() => hosted.retry());
  await vi.waitFor(() => expect(hosted.status).toBe("error"));
  // An answer that arrives after it closed changes nothing.
  const slow = deferred<never>();
  updateGuestList.mockReturnValue(slow.promise);
  await act(() => hosted.retry());
  await view.unmount();
  await act(async () => slow.reject(new Error("late")));
  expect(hosted.status).toBe("loading");
});

// The name of a reply that was just deleted went back onto the list that guests can see.
it.each(["slow", "refused"])("an overtaken update that is %s writes nothing", async (kind) => {
  const { controller, updateGuestList, state } = store();
  const go = deferred<void>();
  const write = updateGuestList.getMockImplementation() as typeof updateGuestList;
  updateGuestList.mockImplementationOnce(async (...args) => {
    await go.promise;
    if (kind === "refused") throw new Error("changed");
    return write(...args);
  });
  const view = await mount(
    h(Host, {
      controller,
      event,
      replies: loaded({ replies: [reply("Bo"), reply("Mallory")] }),
    }),
  );
  await view.render(h(Host, { controller, event, replies: loaded({ replies: [reply("Bo")] }) }));
  await vi.waitFor(() => expect(hosted.status).toBe("shown"));
  await act(async () => go.resolve());
  expect(state.list?.guests).toEqual([{ name: "Bo", response: yes }]);
  expect(hosted.status).toBe("shown");
  expect(updateGuestList).toHaveBeenCalledTimes(2);
});
it.each([
  "overtaken",
  "deleted",
])("doesn't publish stale names if a reply is %s while the list is being serialized", async (reason) => {
  const gone = reply("Mallory");
  const deleted = new Set<string>();
  const prepared = deferred<void>();
  const ready = deferred<void>();
  const writes: string[][] = [];
  const repository = {
    async updateGuestList(
      _: Invitation,
      guests: (list: GuestList) => readonly ListedGuest[],
      ensureCurrent?: () => void,
    ) {
      const list = { since: SINCE, guests: guests({ since: SINCE, guests: [] }) };
      if (list.guests.some(({ name }) => name === "Mallory")) {
        prepared.resolve();
        await ready.promise;
      }
      ensureCurrent?.();
      writes.push(list.guests.map((guest) => guest.name as string));
      return list;
    },
  };
  const update = (replies: Reply[]) =>
    bringUpToDate({ repository } as never, fetch, event, loaded({ replies, deleted }));
  const first = update([reply("Bo"), gone]);
  await prepared.promise;
  if (reason === "overtaken") await update([reply("Bo")]);
  else deleted.add(gone.url);
  ready.resolve();
  if (reason === "overtaken") await expect(first).rejects.toThrow("later update");
  else expect(await first).toEqual({ status: "shown", earlier: 0 });
  expect(writes).toEqual([["Bo"]]);
});
it("leaves out a reply on a later page that the host has deleted", async () => {
  const { controller, state } = store();
  const deleted = new Set<string>();
  vi.mocked(readReplies).mockImplementationOnce(async () => {
    deleted.add(reply("Mallory").url);
    return { ...loaded(), replies: [reply("Bo"), reply("Mallory")] };
  });
  await bringUpToDate(controller, fetch, event, loaded({ nextOffset: 200, deleted }));
  expect(state.list?.guests).toEqual([{ name: "Bo", response: yes }]);
});
it("keeps the list as it is while a reply can't be read, and then reads the replies again", async () => {
  const { controller, updateGuestList } = store();
  // Cleo's older answer; the file with the newer one couldn't be fetched.
  const replies = loaded({ replies: [reply("Cleo")], missed: 1 });
  const view = await mount(h(Host, { controller, event, replies }));
  await vi.waitFor(() => expect(hosted.status).toBe("error"));
  await act(() => hosted.retry());
  expect(reload).toHaveBeenCalledOnce();
  vi.mocked(readReplies).mockResolvedValue({ ...loaded(), missed: 1 });
  await expect(
    bringUpToDate(controller, fetch, event, loaded({ nextOffset: 200 })),
  ).rejects.toThrow("couldn't be read");
  expect(updateGuestList).not.toHaveBeenCalled();
  // Something that isn't a reply stops nothing, or anybody could freeze the list with one.
  await view.render(h(Host, { controller, event, replies: loaded({ invalid: 1 }) }));
  await vi.waitFor(() => expect(hosted.status).toBe("shown"));
});

function Guest({ on = true }: { on?: boolean }) {
  return h(SeenGuests, { list: useSeenList(fetch, event.url, on) });
}
it("shows a guest who's coming, or why there is nothing to see", async () => {
  const read = vi.mocked(readGuestList);
  read.mockResolvedValueOnce({
    since: SINCE,
    guests: [
      { name: "Bo", response: yes },
      { name: "Bo", response: yes },
      { response: yes },
      { response: yes },
      { response: maybe },
      { name: "Zed", response: no },
    ],
  });
  const view = await mount(h(Guest, { on: false }));
  expect(read).not.toHaveBeenCalled();
  await view.render(h(Guest));
  expect(read).toHaveBeenCalledWith(fetch, event.url, DataFactory);
  await vi.waitFor(() => expect(view.host.textContent).toContain("Zed"));
  expect(view.host.querySelector("dl")?.textContent).toBe("Going4Maybe1Can't go1");
  expect(view.host.textContent).toContain("2 others without a name");
  expect(view.host.textContent).toContain("1 guest without a name");
  await view.unmount();

  for (const [answer, words] of [
    [Promise.resolve(undefined), "isn't here yet"],
    [Promise.resolve({ since: SINCE, guests: [] }), "Nobody is on the list yet"],
  ] as const) {
    read.mockReturnValueOnce(answer);
    const other = await mount(h(Guest));
    await vi.waitFor(() => expect(other.host.textContent).toContain(words));
    await other.unmount();
  }
  read.mockRejectedValueOnce(new Error("offline"));
  const failed = await mount(h(Guest));
  await vi.waitFor(() => expect(failed.host.querySelector("button")).not.toBeNull());
  read.mockResolvedValueOnce({ since: SINCE, guests: [{ name: "Bo", response: yes }] });
  await click(failed.host.querySelector("button") as HTMLElement);
  await vi.waitFor(() => expect(failed.host.textContent).toContain("Bo"));
  // Closed before it was read.
  const slow = deferred<undefined>();
  read.mockReturnValueOnce(slow.promise);
  const gone = await mount(h(Guest));
  await gone.unmount();
  await act(async () => slow.resolve(undefined));
});

it("asks before it shows the list, and says who isn't on it", async () => {
  const onShow = vi.fn();
  const onHide = vi.fn();
  const retry = vi.fn();
  const show = (shown: boolean, list: HostedList, answered = 0) =>
    h(GuestListSwitch, {
      shown,
      list: { ...list, retry },
      answered,
      disabled: false,
      onShow,
      onHide,
    });
  const press = async (name: string) => {
    const button = [...document.querySelectorAll("button")]
      .filter((one) => one.textContent === name)
      .at(-1);
    if (!button) throw new Error(`No ${name}`);
    await click(button);
  };
  const off = { status: "off", earlier: 0 } as const;
  const view = await mount(show(false, off, 3));
  expect(view.host.textContent).toContain("Only you see this list");
  await press("Show to guests");
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
    "The 3 people who have already answered won't be on the list unless they answer again",
  );
  expect(onShow).not.toHaveBeenCalled();
  await press("Show to guests");
  expect(onShow).toHaveBeenCalledTimes(1);
  await view.render(show(true, { status: "shown", earlier: 1 }));
  expect(view.host.textContent).toContain("1 person answered before you showed the list, so isn't");
  await view.render(show(true, { status: "shown", earlier: 2 }));
  expect(view.host.textContent).toContain("so aren't on it");
  await press("Hide from guests");
  expect(onHide).toHaveBeenCalledTimes(1);
  await view.render(show(true, { status: "missing", earlier: 0 }));
  await press("Try again");
  expect(onShow).toHaveBeenCalledTimes(2);
  await view.render(show(true, { status: "error", earlier: 0 }));
  await press("Try again");
  expect(retry).toHaveBeenCalledTimes(1);
});

it.each([
  true,
  false,
])("regenerates the list on the latest schedule in an old tab (newer list already written: %s)", async (written) => {
  const real = await vi.importActual<typeof import("@jeswr/solid-events")>("@jeswr/solid-events");
  vi.mocked(readReplies).mockImplementation(real.readReplies);
  const root = "https://host.example/";
  const pod = createDemoPod({ root });
  const tab = () =>
    createEventsRepository({
      fetch: pod.fetch,
      storageRoot: root,
      owner: event.organizer,
      demo: true,
      factory: DataFactory,
    });
  const repository = tab();
  const other = tab();
  const { url: _url, etag: _etag, ...details } = event;
  const old = await repository.create(
    {
      ...details,
      repeats: "FREQ=DAILY;COUNT=5",
      timeZone: "UTC",
    },
    [],
    "e",
  );
  vi.setSystemTime(Date.now() + 60_000);
  await real.appendRsvp(pod.fetch, old, { ...reply("Bo"), repliedAt: new Date() }, "one");
  const state = loaded(await real.readReplies(pod.fetch, old.url));
  const refresh = (repo: typeof repository, version: Invitation) =>
    bringUpToDate({ repository: repo } as never, pod.fetch, version, state);
  await refresh(repository, old);
  const newest = await other.update(old, { ...old, skippedDates: [dayDate("2099-02-01")] });
  if (written) await refresh(other, newest);
  expect(await refresh(repository, old)).toMatchObject({ status: "shown" });
  const publicList = await real.readGuestList(pod.fetch, old.url, DataFactory);
  expect(publicList?.guests.map(({ day }) => day)).toEqual([
    "2099-02-02",
    "2099-02-03",
    "2099-02-04",
    "2099-02-05",
  ]);
});
it("repairs a public PUT that arrived after the other tab restored the first date", async () => {
  const real = await vi.importActual<typeof import("@jeswr/solid-events")>("@jeswr/solid-events");
  vi.mocked(readReplies).mockImplementation(real.readReplies);
  const root = "https://host.example/";
  const pod = createDemoPod({ root });
  const options = {
    fetch: pod.fetch,
    storageRoot: root,
    owner: event.organizer,
    demo: true,
    factory: DataFactory,
  };
  const other = createEventsRepository(options);
  const { url: _url, etag: _etag, ...details } = event;
  const all = await other.create(
    { ...details, repeats: "FREQ=DAILY;COUNT=5", timeZone: "UTC" },
    [],
    "e",
  );
  vi.setSystemTime(Date.now() + 60_000);
  await real.appendRsvp(pod.fetch, all, { ...reply("Bo"), repliedAt: new Date() }, "one");
  const state = loaded(await real.readReplies(pod.fetch, all.url));
  const guests = ({ since }: GuestList) => real.listedGuests(state.replies, all, since);
  const original = await other.updateGuestList(all, guests);
  expect(original?.guests.map(({ day }) => day)).toEqual([
    "2099-02-01",
    "2099-02-02",
    "2099-02-03",
    "2099-02-04",
  ]);
  const skipped = await other.update(all, { ...all, skippedDates: [dayDate("2099-02-01")] });
  let writes = 0;
  const fetch: typeof pod.fetch = async (input, init) => {
    if (init?.method === "PUT" && String(input).endsWith("/guest-list.ttl") && ++writes === 1) {
      const restored = await other.update(skipped, { ...skipped, skippedDates: [] });
      // The current list already says Feb 1–4. Restoring the date doesn't change its version.
      expect(await other.updateGuestList(restored, guests)).toEqual(original);
    }
    return pod.fetch(input, init);
  };
  const repository = createEventsRepository({ ...options, fetch });
  const result = await bringUpToDate({ repository } as never, fetch, skipped, state);
  expect(result.status).toBe("shown");
  expect((await real.readGuestList(pod.fetch, all.url, DataFactory))?.guests).toEqual(
    original?.guests,
  );
  expect(writes).toBe(2);
});
it("stops a refresh when reloading the invitation shows the host hid the list", async () => {
  const updateGuestList = vi.fn().mockRejectedValue(
    new StorageError("precondition-failed", {
      url: event.url,
      method: "PUT",
      status: 412,
    }),
  );
  const read = vi.fn().mockResolvedValue({ ...event, guestListVisible: false });
  const controller = { repository: { updateGuestList, read } } as never;
  await expect(bringUpToDate(controller, fetch, event, loaded())).resolves.toEqual({
    status: "off",
    earlier: 0,
  });
  expect(read).toHaveBeenCalledWith(event.url);
  expect(updateGuestList).toHaveBeenCalledOnce();
  expect(readReplies).not.toHaveBeenCalled();
});
it("works from the host's switch to the guest's page on one pod", async () => {
  const real = await vi.importActual<typeof import("@jeswr/solid-events")>("@jeswr/solid-events");
  vi.mocked(readReplies).mockImplementation(real.readReplies);
  const Root = "https://host.example/";
  const pod = createDemoPod({ root: Root });
  const repository = createEventsRepository({
    fetch: pod.fetch,
    storageRoot: Root,
    owner: `${Root}me`,
    demo: true,
    factory: DataFactory,
  });
  const { url: _url, etag: _etag, ...details } = event;
  const plain = await repository.create(
    { ...details, organizer: `${Root}me`, guestListVisible: false },
    [],
    "e",
  );
  const listed = await repository.showGuestList(plain);
  vi.setSystemTime(Date.now() + 60_000);
  await real.appendRsvp(pod.fetch, listed, { ...reply("Cleo"), repliedAt: new Date() }, "one");
  const { replies } = await real.readReplies(pod.fetch, listed.url);
  await bringUpToDate({ repository } as never, pod.fetch, listed, loaded({ replies }));
  expect((await real.readGuestList(pod.fetch, listed.url, DataFactory))?.guests).toEqual([
    { name: "Cleo", response: yes },
  ]);
  // Another tab can delete a reply without the old tab knowing about it. Even if it
  // refreshes the public document afterwards, its stale snapshot cannot put Cleo back.
  const other = createEventsRepository({
    fetch: pod.fetch,
    storageRoot: Root,
    owner: `${Root}me`,
    demo: true,
    factory: DataFactory,
  });
  // A tab last read before Cleo answered. Its empty snapshot must not clear the name.
  await bringUpToDate({ repository: other } as never, pod.fetch, listed, loaded());
  expect((await real.readGuestList(pod.fetch, listed.url, DataFactory))?.guests).toEqual([
    { name: "Cleo", response: yes },
  ]);
  await other.removeReply(listed, (replies[0] as Reply).url);
  await bringUpToDate({ repository: other } as never, pod.fetch, listed, loaded());
  expect((await real.readGuestList(pod.fetch, listed.url, DataFactory))?.guests).toEqual([]);
  await bringUpToDate({ repository } as never, pod.fetch, listed, loaded({ replies }));
  expect((await real.readGuestList(pod.fetch, listed.url, DataFactory))?.guests).toEqual([]);
  await repository.hideGuestList(listed);
  expect(await real.readGuestList(pod.fetch, listed.url, DataFactory)).toBeUndefined();
});
