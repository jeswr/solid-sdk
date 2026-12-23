// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Sonnet 5.5

import { EVENT_STATUS, type Invitation, UnshareError } from "@jeswr/solid-events";
import { expect, it, vi } from "vitest";
import { EventDeletionError, EventsController } from "../../src/apps/events/state/controller";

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
    addInvitees: vi.fn(),
    removeInvitee: vi.fn(),
    remove: vi.fn(),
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
it("puts a deleted draft back at its own address with its guests", async () => {
  const { repository, controller } = fixture();
  await controller.refresh();
  const guest = { webId: "https://g.example/me", event: `${event.url}#it`, invitedAt: new Date() };
  const draft = { ...event, publication: "draft" as const };
  repository.create.mockResolvedValueOnce(draft);
  expect(controller.restore(draft, [guest])).toBe(event.url);
  await controller.settled();
  const { url: _url, etag: _etag, ...data } = draft;
  expect(repository.create).toHaveBeenCalledWith(
    data,
    [guest],
    new URL(event.url).pathname.split("/").at(-2),
  );
});
