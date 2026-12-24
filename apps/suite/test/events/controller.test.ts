// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Sonnet 5.5

import {
  AddressTakenError,
  EVENT_STATUS,
  type EventData,
  type Invitation,
  InviteesError,
  PublicationError,
  RepliesClosedError,
  UnshareError,
} from "@jeswr/solid-events";
import { expect, it, vi } from "vitest";
import {
  EventChangedError,
  EventDeletionError,
  EventsController,
  explain,
} from "../../src/apps/events/state/controller";

const event: Invitation = {
  url: "https://host.example/events/e/index.ttl",
  etag: '"one"',
  name: "Supper",
  startDate: new Date("2027-02-01T18:00:00Z"),
  organizer: "https://host.example/me",
  eventStatus: EVENT_STATUS.scheduled,
  visibility: "link",
  guestListVisible: false,
  publication: "published",
  created: new Date(),
  modified: new Date(),
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function fixture() {
  const repository = {
    base: "https://host.example/events/",
    list: vi.fn().mockResolvedValue([event]),
    create: vi.fn().mockResolvedValue(event),
    update: vi.fn().mockResolvedValue(event),
    invitees: vi.fn(),
    notify: vi.fn(),
    registerInTypeIndex: vi.fn(),
    reshare: vi.fn(),
    unshare: vi.fn(),
    openToLink: vi.fn(),
    isShared: vi.fn(),
    addInvitees: vi.fn(),
    removeInvitee: vi.fn(),
    remove: vi.fn(),
    read: vi.fn().mockRejectedValue(new Error("offline")),
  };
  const failure = vi.fn();
  return { repository, failure, controller: new EventsController(repository, failure) };
}
it("loads and notifies subscribers; preserves known invitations on refresh failure", async () => {
  const { repository, controller } = fixture();
  const listener = vi.fn();
  const unsubscribe = controller.subscribe(listener);
  expect(controller.snapshot()).toMatchObject({ loading: true, events: [] });
  await controller.refresh();
  expect(controller.snapshot()).toMatchObject({ loading: false, error: false, events: [event] });
  repository.list.mockRejectedValueOnce(new Error("offline"));
  await controller.refresh();
  expect(controller.snapshot()).toMatchObject({ error: true, events: [event] });
  expect(listener).toHaveBeenCalledTimes(2);
  unsubscribe();
  await controller.refresh();
  expect(listener).toHaveBeenCalledTimes(2);
});
it("paints a new invitation before the pod returns and uses its stable URL", async () => {
  const { repository, controller } = fixture();
  repository.list.mockResolvedValue([]);
  await controller.refresh();
  const pending = deferred<Invitation>();
  repository.create.mockReturnValue(pending.promise);
  const url = controller.save(event);
  expect(controller.snapshot()).toMatchObject({ saving: 1, events: [{ name: event.name, url }] });
  const saved = { ...event, url, etag: '"saved"' };
  repository.list.mockResolvedValue([saved]);
  pending.resolve(saved);
  await controller.settled();
  await vi.waitFor(() =>
    expect(controller.snapshot()).toMatchObject({ saving: 0, events: [saved] }),
  );
});
it("reports a Type Index registration warning once the saved invitation is confirmed", async () => {
  const { repository } = fixture();
  const warn = vi.fn();
  const controller = new EventsController(repository, vi.fn(), warn);
  await controller.refresh();
  repository.create.mockResolvedValueOnce({
    ...event,
    registrationWarning: "Not in your Type Index",
  });
  controller.save(event);
  await controller.settled();
  expect(warn).toHaveBeenCalledWith("Not in your Type Index");
  warn.mockClear();
  controller.save(event);
  await controller.settled();
  expect(warn).not.toHaveBeenCalled();
});
it("a failed earlier edit never erases a newer queued edit", async () => {
  const { repository, controller, failure } = fixture();
  await controller.refresh();
  const first = deferred<Invitation>();
  const second = deferred<Invitation>();
  repository.update.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  controller.save({ ...event, name: "First" }, [], event);
  await Promise.resolve();
  controller.save({ ...event, name: "Second" }, [], event);
  const cause = new Error("failure");
  first.reject(cause);
  await vi.waitFor(() => expect(failure).toHaveBeenCalledOnce());
  // The failure itself is passed on, so the app can explain a publication failure.
  expect(failure).toHaveBeenCalledWith(cause);
  expect(controller.snapshot().events[0]?.name).toBe("Second");
  const final = { ...event, name: "Second", etag: '"two"' };
  repository.list.mockResolvedValue([final]);
  second.resolve(final);
  await controller.settled();
  expect(controller.snapshot()).toMatchObject({ saving: 0, events: [final] });
});
it("serialises edits using the confirmed version and ignores stale refreshes", async () => {
  const { repository, controller } = fixture();
  await controller.refresh();
  const oldRead = deferred<Invitation[]>();
  repository.list.mockReturnValueOnce(oldRead.promise);
  const reading = controller.refresh();
  const updated = { ...event, name: "New", etag: '"two"' };
  repository.update
    .mockResolvedValueOnce(updated)
    .mockResolvedValueOnce({ ...updated, name: "Newest" });
  controller.save(updated, [], event);
  controller.save({ ...updated, name: "Newest" }, [], event);
  repository.list.mockResolvedValue([{ ...updated, name: "Newest" }]);
  oldRead.resolve([event]);
  await reading;
  await controller.settled();
  expect(repository.update.mock.calls[1]?.[0].etag).toBe('"two"');
  expect(controller.snapshot().events[0]?.name).toBe("Newest");
});
it("fences disposed account reads while completing queued writes", async () => {
  const { repository, controller, failure } = fixture();
  const loading = deferred<Invitation[]>();
  repository.list.mockReturnValue(loading.promise);
  const pending = controller.refresh();
  const listener = vi.fn();
  controller.subscribe(listener);
  controller.save(event);
  controller.dispose();
  loading.resolve([event]);
  await pending;
  await controller.settled();
  expect(repository.create).toHaveBeenCalledOnce();
  expect(failure).not.toHaveBeenCalled();
  expect(listener).toHaveBeenCalledTimes(1);
  controller.activate();
  repository.list.mockResolvedValue([event]);
  await controller.refresh();
  expect(controller.snapshot().events).toEqual([event]);
});

it("can update a supplied invitation before the initial list has returned", async () => {
  const { repository, controller } = fixture();
  controller.save({ ...event, name: "Revised" }, [], event);
  await controller.settled();
  expect(repository.update).toHaveBeenCalledWith(
    event,
    expect.objectContaining({ name: "Revised" }),
    undefined,
  );
});
it.each([
  "resolve",
  "reject",
] as const)("ignores an in-flight write that %ss after disposal", async (outcome) => {
  const { repository, controller, failure } = fixture();
  const pending = deferred<Invitation>();
  repository.create.mockReturnValue(pending.promise);
  controller.save(event);
  await vi.waitFor(() => expect(repository.create).toHaveBeenCalledOnce());
  controller.dispose();
  if (outcome === "resolve") pending.resolve(event);
  else pending.reject(new Error("offline"));
  await controller.settled();
  expect(failure).toHaveBeenCalledTimes(outcome === "reject" ? 1 : 0);
  expect(repository.list).not.toHaveBeenCalled();
});
it("ignores stale or disposed read errors while completing saves after disposal", async () => {
  const { repository, controller } = fixture();
  const old = deferred<Invitation[]>();
  repository.list.mockReturnValueOnce(old.promise);
  const first = controller.refresh();
  await controller.refresh();
  old.reject(new Error("old failure"));
  await first;
  expect(controller.snapshot().error).toBe(false);
  const disposed = deferred<Invitation[]>();
  repository.list.mockReturnValueOnce(disposed.promise);
  const second = controller.refresh();
  controller.dispose();
  disposed.reject(new Error("late failure"));
  await second;
  controller.save(event);
  await controller.settled();
  expect(repository.create).toHaveBeenCalledOnce();
});

it("finishes both queued saves after unmount, uses the confirmed ETag and reports late failures", async () => {
  const { repository, controller, failure } = fixture();
  await controller.refresh();
  const first = deferred<Invitation>();
  repository.update.mockReturnValueOnce(first.promise).mockRejectedValueOnce(new Error("offline"));
  controller.save({ ...event, name: "One" }, [], event);
  controller.save({ ...event, name: "Two" }, [], event);
  const listener = vi.fn();
  controller.subscribe(listener);
  controller.dispose();
  first.resolve({ ...event, name: "One", etag: '"two"' });
  await controller.settled();
  expect(repository.update).toHaveBeenCalledTimes(2);
  expect(repository.update.mock.calls[1]?.[0].etag).toBe('"two"');
  expect(failure).toHaveBeenCalledOnce();
  expect(listener).not.toHaveBeenCalled();
});
it("refreshes a remounted controller when an old controller's save settles, fencing its stale list", async () => {
  const { repository, controller } = fixture();
  const pending = deferred<Invitation>();
  repository.create.mockReturnValue(pending.promise);
  controller.save(event);
  controller.dispose();
  const remounted = new EventsController(repository, vi.fn());
  const other = fixture();
  other.repository.base = "https://other.example/events/";
  other.controller.activate();
  remounted.activate();
  remounted.activate();
  repository.list.mockResolvedValue([]);
  await remounted.refresh();
  expect(remounted.snapshot().events).toEqual([]);
  const stale = deferred<Invitation[]>();
  repository.list.mockReturnValueOnce(stale.promise);
  const reading = remounted.refresh();
  repository.list.mockResolvedValue([event]);
  pending.resolve(event);
  await controller.settled();
  await vi.waitFor(() => expect(remounted.snapshot().events).toEqual([event]));
  stale.resolve([]);
  await reading;
  expect(remounted.snapshot().events).toEqual([event]);
  expect(other.repository.list).not.toHaveBeenCalled();
  remounted.dispose();
  other.controller.dispose();
});
it("confirms a saved invitation whose registration warning has no listener", async () => {
  const { repository } = fixture();
  const controller = new EventsController(repository, vi.fn());
  await controller.refresh();
  repository.create.mockResolvedValueOnce({
    ...event,
    registrationWarning: "Not in your Type Index",
  });
  controller.save(event);
  await controller.settled();
  expect(controller.snapshot()).toMatchObject({ saving: 0, error: false });
});
it("reshares from the confirmed version behind queued edits and reports failures (sst-9j7g)", async () => {
  const { repository, controller, failure } = fixture();
  await controller.refresh();
  const edit = deferred<Invitation>();
  repository.update.mockReturnValueOnce(edit.promise);
  controller.save({ ...event, name: "Dinner" }, [], event);
  const confirmed = { ...event, name: "Dinner", etag: '"two"' };
  const shared = { ...confirmed, etag: '"two"' };
  repository.reshare.mockResolvedValueOnce(shared);
  const done = controller.reshare(event);
  expect(controller.snapshot().saving).toBe(2);
  expect(repository.reshare).not.toHaveBeenCalled();
  edit.resolve(confirmed);
  await expect(done).resolves.toBe(true);
  expect(repository.reshare).toHaveBeenCalledWith(confirmed);
  const error = new Error("refused");
  repository.reshare.mockRejectedValueOnce(error);
  await expect(controller.reshare(event)).resolves.toBe(false);
  expect(failure).toHaveBeenCalledWith(error);
  expect(controller.snapshot().saving).toBe(0);
});
it("reshares a supplied invitation before the initial list has returned (sst-9j7g)", async () => {
  const { repository, controller } = fixture();
  repository.reshare.mockResolvedValueOnce(event);
  await expect(controller.reshare(event)).resolves.toBe(true);
  expect(repository.reshare).toHaveBeenCalledWith(event);
});
it("stops sharing through the repository, queued like reshare (sst-4dzw)", async () => {
  const { repository, controller, failure } = fixture();
  await controller.refresh();
  const draft = { ...event, publication: "draft" as const, etag: '"three"' };
  repository.unshare.mockResolvedValueOnce(draft);
  await expect(controller.unshare(event)).resolves.toBe(true);
  expect(repository.unshare).toHaveBeenCalledWith(event);
  const error = new Error("refused");
  repository.unshare.mockRejectedValueOnce(error);
  await expect(controller.unshare(event)).resolves.toBe(false);
  expect(failure).toHaveBeenCalledWith(error);
});
it("opens with a listing already under way, unless it is empty, failed or overtaken", async () => {
  const opened = fixture();
  await opened.controller.refresh(Promise.resolve([event]));
  expect(opened.controller.snapshot()).toMatchObject({ loading: false, events: [event] });
  expect(opened.repository.list).not.toHaveBeenCalled();
  // A later refresh never goes back to the opening's listing.
  const newer = { ...event, name: "Newer" };
  opened.repository.list.mockResolvedValue([newer]);
  await opened.controller.refresh(Promise.resolve([event]));
  expect(opened.controller.snapshot().events).toEqual([newer]);
  for (const first of [Promise.resolve([]), Promise.reject(new Error("offline"))]) {
    const { repository, controller } = fixture();
    await controller.refresh(first);
    expect(repository.list).toHaveBeenCalledOnce();
    expect(controller.snapshot()).toMatchObject({ error: false, events: [event] });
  }
});
it("changes the guest list behind queued edits, and says when it could not", async () => {
  const { repository, controller, failure } = fixture();
  await controller.refresh();
  const newer = { ...event, etag: '"two"' };
  repository.update.mockResolvedValueOnce(newer);
  controller.save({ ...event, name: "Dinner" }, [], event);
  const guest = { webId: "https://g.example/me", event: `${event.url}#it`, invitedAt: new Date() };
  repository.addInvitees.mockResolvedValueOnce([guest]);
  await expect(controller.invite(event, [guest])).resolves.toEqual([guest]);
  expect(repository.addInvitees).toHaveBeenCalledWith(newer, [guest]);
  repository.removeInvitee.mockResolvedValueOnce([]);
  await expect(controller.uninvite(event, guest.webId)).resolves.toEqual([]);
  expect(repository.removeInvitee.mock.lastCall?.[1]).toBe(guest.webId);
  const error = new Error("refused");
  repository.addInvitees.mockRejectedValueOnce(error);
  await expect(controller.invite(event, [guest])).resolves.toBeUndefined();
  expect(failure).toHaveBeenCalledWith(error);
});
it("deletes an event from the list only once the pod has, and explains a failure", async () => {
  const { repository, controller, failure } = fixture();
  await controller.refresh();
  expect(controller.saved(event.url)).toEqual(event);
  repository.remove.mockRejectedValueOnce(new Error("offline"));
  await expect(controller.remove(event)).resolves.toBe(false);
  expect(failure).toHaveBeenLastCalledWith(expect.any(EventDeletionError));
  const unsure = new UnshareError(false, new Error("offline"));
  repository.remove.mockRejectedValueOnce(unsure);
  await expect(controller.remove(event)).resolves.toBe(false);
  expect(failure).toHaveBeenLastCalledWith(unsure);
  expect(controller.snapshot().events).toEqual([event]);
  repository.list.mockResolvedValue([]);
  await expect(controller.remove(event)).resolves.toBe(true);
  expect(controller.saved(event.url)).toBeUndefined();
  expect(controller.snapshot().events).toEqual([]);
});
const guestOf = (id: string) => ({
  webId: `https://${id}.example/me`,
  event: `${event.url}#it`,
  invitedAt: new Date(),
});
// Undo used to work once: when its request failed, the event and its guest list were lost.
it("puts a deleted draft back at its own address with its guests, as often as it takes", async () => {
  const { repository, controller, failure } = fixture();
  await controller.refresh();
  const guest = guestOf("g");
  const draft = { ...event, publication: "draft" as const };
  repository.create.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(draft);
  await expect(controller.restore(draft, [guest])).resolves.toBe(false);
  // The offer to undo says so itself, and is still there.
  expect(failure).not.toHaveBeenCalled();
  repository.list.mockResolvedValue([draft]);
  await expect(controller.restore(draft, [guest])).resolves.toBe(true);
  expect(controller.saved(event.url)).toEqual(draft);
  const { url: _url, etag: _etag, ...data } = draft;
  expect(repository.create.mock.calls).toEqual([
    [data, [guest], "e", undefined],
    [data, [guest], "e", undefined],
  ]);
});
it("keeps the last known version of an event that couldn't be read just now", async () => {
  const { repository, controller } = fixture();
  const other = { ...event, url: "https://host.example/events/other/index.ttl" };
  repository.list.mockResolvedValue([event, other]);
  await controller.refresh();
  // One failed read used to drop the event, which closed the form it was open in.
  repository.list.mockImplementation(async (onUnread: (folder: string) => void) => {
    onUnread("https://host.example/events/e/");
    onUnread("https://host.example/events/never-read/");
    return [];
  });
  await controller.refresh();
  expect(controller.snapshot().events).toEqual([event]);
});
// The version to change was looked up when saving, so a form opened before somebody else's change
// silently overwrote it.
it("refuses to save over a change made elsewhere since the form was opened", async () => {
  const { repository, controller, failure } = fixture();
  await controller.refresh();
  const theirs = { ...event, location: "New hall", etag: '"theirs"' };
  repository.list.mockResolvedValue([theirs]);
  await controller.refresh();
  const nobody = { added: [guestOf("tavi")], removed: ["https://cleo.example/me"] };
  await expect(
    controller.submit({ ...event, name: "Dinner" }, nobody, event),
  ).rejects.toBeInstanceOf(EventChangedError);
  controller.save({ ...event, name: "Dinner" }, [], event);
  await controller.settled();
  expect(failure).toHaveBeenCalledWith(expect.any(EventChangedError));
  await expect(controller.uninvite(event, "https://cleo.example/me")).resolves.toBeUndefined();
  for (const change of [repository.update, repository.addInvitees, repository.removeInvitee])
    expect(change).not.toHaveBeenCalled();
  expect(controller.snapshot().events).toEqual([theirs]);
  // The server says the same of a change that hasn't been read here yet.
  for (const refusal of [
    { code: "precondition-failed" },
    { status: 412 },
    // Deleted meanwhile.
    { status: 404 },
  ]) {
    repository.update.mockRejectedValueOnce(Object.assign(new Error("no"), refusal));
    await expect(
      controller.submit(theirs, { added: [], removed: [] }, theirs),
    ).rejects.toBeInstanceOf(EventChangedError);
  }
});
it("follows its own saves from the version that was opened, but nobody else's", async () => {
  const { repository, controller } = fixture();
  await controller.refresh();
  const versions = ['"two"', '"three"', '"one"'];
  for (const etag of versions) {
    repository.update.mockResolvedValueOnce({ ...event, etag });
    await controller.submit(event, { added: [], removed: [] }, { ...event, etag: '"one"' });
  }
  expect(repository.update.mock.calls.map(([current]) => current.etag)).toEqual([
    '"one"',
    '"two"',
    '"three"',
  ]);
  // Saved over from somewhere else in between.
  repository.list.mockResolvedValue([{ ...event, etag: '"theirs"' }]);
  await controller.refresh();
  await expect(
    controller.submit(event, { added: [], removed: [] }, { ...event, etag: '"two"' }),
  ).rejects.toBeInstanceOf(EventChangedError);
});
it("changes guests before the details, and saves no details when that fails", async () => {
  const { repository, controller, failure } = fixture();
  await controller.refresh();
  const saved = { ...event, name: "Dinner", etag: '"two"' };
  repository.update.mockResolvedValue(saved);
  const changes = { added: [guestOf("tavi")], removed: ["https://cleo.example/me"] };
  const refused = new InviteesError("remove", false, new Error("offline"));
  repository.removeInvitee.mockRejectedValueOnce(refused);
  await expect(controller.submit(saved, changes, event)).rejects.toBe(refused);
  expect(repository.addInvitees).not.toHaveBeenCalled();
  expect(repository.update).not.toHaveBeenCalled();
  // The form explains it, not a message elsewhere.
  expect(failure).not.toHaveBeenCalled();
  await expect(controller.submit(saved, changes, event)).resolves.toEqual(saved);
  expect(repository.removeInvitee).toHaveBeenLastCalledWith(event, "https://cleo.example/me");
  expect(repository.addInvitees).toHaveBeenCalledWith(event, changes.added);
  expect(repository.update).toHaveBeenCalledWith(event, saved, undefined);
});
it("resolves a new event to what was saved, at the address it was given", async () => {
  const { repository, controller } = fixture();
  const url = controller.addressOf("picnic");
  expect(url).toBe("https://host.example/events/picnic/index.ttl");
  repository.create.mockResolvedValueOnce({ ...event, url });
  const guest = guestOf("tavi");
  await expect(
    controller.submit(event, { added: [guest], removed: [] }, undefined, "picnic"),
  ).resolves.toMatchObject({ url });
  expect(repository.create).toHaveBeenCalledWith(event, [guest], "picnic", undefined);
  await controller.submit(event, { added: [], removed: [] });
  expect(repository.create.mock.lastCall?.[2]).toMatch(/^[\da-f-]{36}$/);
});
it("explains what went wrong in its own words where it can", () => {
  const cause = new Error("offline");
  for (const error of [
    new PublicationError(false, cause),
    new RepliesClosedError(cause),
    new UnshareError(false, cause),
    new InviteesError("add", true, cause),
    new EventDeletionError(cause),
    new EventChangedError(),
    new AddressTakenError(),
  ])
    expect(explain(error)).toBe(error.message);
  for (const error of [cause, undefined])
    expect(explain(error)).toBe("Couldn't save the event. Check your connection and try again.");
});

/** A pod that saves what it is sent: a new version each time, and at first without an answer. */
function forgetful(repository: ReturnType<typeof fixture>["repository"], lost: number) {
  const pod = { stored: event as Invitation, version: 1 };
  repository.list.mockImplementation(async () => [pod.stored]);
  repository.read.mockImplementation(async () => pod.stored);
  const save = (data: EventData) => {
    pod.stored = { ...pod.stored, ...data, etag: `"v${++pod.version}"` };
    if (lost-- > 0) throw new Error("offline");
    return pod.stored;
  };
  repository.update.mockImplementation(async (current: Invitation, data: EventData) => {
    if (current.etag !== pod.stored.etag) throw Object.assign(new Error("no"), { status: 412 });
    return save(data);
  });
  repository.unshare.mockImplementation(async () => save({ ...pod.stored, publication: "draft" }));
  repository.reshare.mockImplementation(async (current: Invitation) => current);
  return pod;
}
const nobody = { added: [], removed: [] };
const at = (minute: number) => new Date(Date.UTC(2026, 11, 1, 12, minute));
// A save whose answer was lost was taken for somebody else's change by every save after it.
it("takes an edit for saved when only the answer was lost", async () => {
  const { repository, controller } = fixture();
  const pod = forgetful(repository, 1);
  await controller.refresh();
  const dinner = { ...event, name: "Dinner", modified: at(1) };
  expect(await controller.submit(dinner, nobody, event)).toBe(pod.stored);
  expect(pod.stored.name).toBe("Dinner");
  expect(repository.update).toHaveBeenCalledOnce();
  expect(repository.reshare).not.toHaveBeenCalled();
});
it("saves again over its own lost save, once it can be read, and over nobody else's", async () => {
  const { repository, controller } = fixture();
  const pod = forgetful(repository, 1);
  await controller.refresh();
  repository.list.mockRejectedValue(new Error("offline"));
  const read = vi.fn(async () => pod.stored);
  repository.read.mockRejectedValue(new Error("offline"));
  const dinner = { ...event, name: "Dinner", modified: at(1) };
  await expect(controller.submit(dinner, nobody, event)).rejects.toThrow("offline");
  repository.read.mockImplementation(read);
  const lunch = { ...event, name: "Lunch", modified: at(2) };
  await expect(controller.submit(lunch, nobody, event)).resolves.toMatchObject({ name: "Lunch" });
  expect(pod.stored.name).toBe("Lunch");
  // It has been answered since, so the same words are somebody else's now.
  pod.stored = { ...pod.stored, ...dinner, etag: '"theirs"' };
  await expect(
    controller.submit({ ...lunch, modified: at(3) }, nobody, event),
  ).rejects.toBeInstanceOf(EventChangedError);
  expect(pod.stored.name).toBe("Dinner");
});
it("lets the guests in when the answer to publishing was lost, or closes it again as a draft", async () => {
  const draft = { ...event, publication: "draft" as const };
  const published = { ...event, modified: at(1) };
  const landed = fixture();
  forgetful(landed.repository, 1).stored = draft;
  await landed.controller.refresh();
  await expect(landed.controller.submit(published, nobody, draft)).resolves.toMatchObject({
    publication: "published",
    modified: at(1),
  });
  expect(landed.repository.reshare).toHaveBeenCalledOnce();
  const changed = fixture();
  const pod = forgetful(changed.repository, 1);
  pod.stored = draft;
  await changed.controller.refresh();
  changed.repository.read.mockRejectedValueOnce(new Error("offline"));
  await expect(changed.controller.submit(published, nobody, draft)).rejects.toThrow("offline");
  const again = { ...draft, name: "Dinner", modified: at(2) };
  await changed.controller.submit(again, nobody, draft);
  expect(changed.repository.unshare).toHaveBeenCalledOnce();
  expect(pod.stored).toMatchObject({ name: "Dinner", publication: "draft" });
  expect(changed.repository.reshare).not.toHaveBeenCalled();
});
// The event was marked published and invitations went out, but nobody could open it.
it("lets the guests in on a later try when that failed after publishing", async () => {
  const { repository, controller } = fixture();
  const draft = { ...event, publication: "draft" as const };
  const pod = forgetful(repository, 1);
  pod.stored = draft;
  await controller.refresh();
  repository.reshare.mockRejectedValueOnce(new Error("offline"));
  const published = { ...event, modified: at(1) };
  await expect(controller.submit(published, nobody, draft)).rejects.toThrow("offline");
  await expect(
    controller.submit({ ...published, modified: at(2) }, nobody, draft),
  ).resolves.toMatchObject({ publication: "published" });
  expect(repository.reshare).toHaveBeenCalledTimes(2);
});
// "Try again" on an old message put a cancelled event back on.
it("doesn't save old details again over what was saved after they failed", async () => {
  const { repository, controller } = fixture();
  const pod = forgetful(repository, 0);
  await controller.refresh();
  const dinner = { ...event, name: "Dinner", modified: at(1) };
  repository.update.mockRejectedValueOnce(new Error("offline"));
  await expect(controller.submit(dinner, nobody, event)).rejects.toThrow("offline");
  await controller.submit({ ...event, location: "New hall", modified: at(2) }, nobody, event);
  await expect(controller.submit(dinner, nobody, event)).rejects.toBeInstanceOf(EventChangedError);
  expect(pod.stored).toMatchObject({ name: "Supper", location: "New hall" });
});
it("doesn't take an event for saved when the failure says what is wrong with it", async () => {
  const { repository, controller } = fixture();
  await controller.refresh();
  const half = new PublicationError(false, new Error("offline"));
  repository.update.mockRejectedValueOnce(half);
  repository.read.mockResolvedValue(event);
  await expect(controller.submit(event, nobody, event)).rejects.toBe(half);
  expect(repository.read).not.toHaveBeenCalled();
});
// Deleting again after a deletion that stopped half way read a guest list that was gone, and Undo
// then brought the event back without its guests.
it("remembers the guests that a deletion took before it stopped, until they are back", async () => {
  const { repository, controller, failure } = fixture();
  await controller.refresh();
  const [cleo, tavi, maya] = [guestOf("cleo"), guestOf("tavi"), guestOf("maya")];
  repository.invitees.mockResolvedValue([cleo, tavi]);
  expect(await controller.guestsToKeep(event)).toEqual([cleo, tavi]);
  repository.remove.mockRejectedValue(new Error("offline"));
  const told = vi.fn();
  await expect(controller.remove(event, [cleo, tavi], told)).resolves.toBe(false);
  expect(told).toHaveBeenCalledWith(expect.any(EventDeletionError));
  expect(failure).not.toHaveBeenCalled();
  const { webId: _, ...rest } = guestOf("ann");
  const ann = { ...rest, displayName: "Ann" };
  repository.invitees.mockResolvedValue([maya, tavi, ann]);
  await controller.remove(event, [maya, tavi, ann]);
  expect(await controller.guestsToKeep(event)).toEqual([cleo, tavi, maya, ann]);
  // Somebody taken off on purpose stays off.
  repository.removeInvitee.mockResolvedValue([tavi]);
  await controller.uninvite(event, maya.webId);
  await controller.submit(event, { added: [], removed: [cleo.webId] }, event);
  repository.invitees.mockResolvedValue([]);
  expect(await controller.guestsToKeep(event)).toEqual([tavi, ann]);
  await controller.restore(event, [tavi, ann]);
  expect(await controller.guestsToKeep(event)).toEqual([]);
});
it("stores a chosen photo with the event, and says when guests can't see it yet", async () => {
  const { repository } = fixture();
  const warn = vi.fn();
  const controller = new EventsController(repository, vi.fn(), warn);
  await controller.refresh();
  const cover = new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])]);
  repository.update.mockResolvedValueOnce({ ...event, etag: '"two"', coverWarning: "Not shared" });
  await controller.submit(event, { added: [], removed: [], cover }, event);
  const [, data, photo] = repository.update.mock.lastCall ?? [];
  expect(photo).toBe(cover);
  expect(data.image).toMatch(/^https:\/\/host\.example\/events\/e\/cover-[\da-f]{32}\.png$/);
  expect(warn).toHaveBeenCalledWith("Not shared");
  await controller.restore(event, [], cover);
  expect(repository.create.mock.lastCall?.slice(1)).toEqual([[], "e", cover]);
});
it("shares a photo again when the event was saved but the answer was lost", async () => {
  const { repository, controller } = fixture();
  await controller.refresh();
  const cover = new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])]);
  let stored = event;
  repository.update.mockImplementationOnce(async (current, data) => {
    stored = { ...current, ...data, etag: '"two"' };
    throw new Error("offline");
  });
  const changes = { added: [], removed: [], cover };
  await expect(controller.submit(event, changes, event)).rejects.toThrow();
  repository.read.mockImplementation(async () => stored);
  repository.update.mockImplementation(async (current) => current);
  await controller.submit(event, changes, event);
  expect(repository.update).toHaveBeenCalledTimes(2);
  expect(repository.update.mock.lastCall?.[2]).toBe(cover);
});
it("opens an event to its link through the repository, and says when that failed", async () => {
  const { repository, controller, failure } = fixture();
  await controller.refresh();
  const opened = { ...event, etag: '"two"' };
  repository.openToLink.mockResolvedValueOnce(opened).mockRejectedValueOnce(new Error("offline"));
  repository.list.mockResolvedValue([opened]);
  await expect(controller.openToLink(event)).resolves.toBe(true);
  expect(repository.openToLink).toHaveBeenCalledWith(event);
  await expect(controller.openToLink(opened)).resolves.toBe(false);
  expect(failure).toHaveBeenCalledOnce();
});
