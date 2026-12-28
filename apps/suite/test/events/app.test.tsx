// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import {
  EVENT_STATUS,
  type EventData,
  type Invitation,
  PublicationError,
} from "@jeswr/solid-events";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import type { EventForm, GuestChanges } from "../../src/apps/events/components/event-form";
import { EventsApp } from "../../src/apps/events/components/events-app";
import { eventsHref, readNewEvent, readPlace } from "../../src/apps/events/lib/links";
import { act, deferred, h, mount } from "../drive-ui-dom";

const mocks = vi.hoisted(() => ({
  query: new URLSearchParams(),
  status: "ready",
  events: {} as Record<string, unknown>,
  form: undefined as unknown,
  detail: undefined as unknown,
  error: vi.fn(),
  said: vi.fn(),
  send: vi.fn(),
}));
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => mocks.query,
}));
vi.mock("@/shell/app-frame", () => {
  const box = ({ children }: { children?: ReactNode }) => h("div", null, children);
  const AppFrame = ({ children }: { children?: ReactNode }) =>
    h("div", null, h("nav", { "aria-label": "Suite" }), children);
  return { AppFrame, AppHeading: box, AppSessionGuard: box };
});
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
  usePodSessionState: () => ({
    status: mocks.status,
    session: { webId: "https://host.example/me" },
  }),
}));
vi.mock("../../src/apps/events/state/events-context", () => ({
  EventsProvider: ({ children }: { children: ReactNode }) => children,
  useEvents: () => mocks.events,
}));
vi.mock("../../src/apps/events/state/invited", () => ({
  useInvited: () => ({ rows: [], status: "ready", refresh: vi.fn() }),
}));
vi.mock("../../src/apps/events/state/transport", () => ({ ownEventFetch: () => vi.fn() }));
vi.mock("../../src/apps/events/components/event-form", () => ({
  EventForm: (props: unknown) => {
    mocks.form = props;
    return h("p", null, "The form");
  },
}));
vi.mock("../../src/apps/events/components/event-detail", () => ({
  OrganiserDetail: (props: { event: Invitation }) => {
    mocks.detail = props;
    return h("p", null, `Open: ${props.event.name}`);
  },
}));
vi.mock("../../src/apps/events/components/send-invitations", () => ({
  sendInvitations: mocks.send,
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: Object.assign(mocks.said, { error: mocks.error }),
}));

const event: Invitation = {
  url: "https://host.example/events/e/index.ttl",
  etag: '"one"',
  name: "Supper",
  startDate: new Date("2099-02-01T18:00:00Z"),
  organizer: "https://host.example/me",
  eventStatus: EVENT_STATUS.scheduled,
  visibility: "link",
  guestListVisible: false,
  publication: "published",
  created: new Date(),
  modified: new Date(),
};
const controller = {
  submit: vi.fn(),
  refresh: vi.fn(),
  addressOf: (id: string) => `https://host.example/events/${id}/index.ttl`,
};
const show = (events: Invitation[]) => {
  mocks.events = {
    session: { mode: "demo" },
    controller,
    events,
    loading: false,
    error: false,
    saving: 0,
  };
  return h(EventsApp);
};
beforeEach(() => {
  mocks.query = new URLSearchParams();
  mocks.status = "ready";
  sessionStorage.clear();
  for (const mock of [
    router.push,
    router.replace,
    mocks.said,
    mocks.error,
    mocks.send,
    controller.submit,
    controller.refresh,
  ])
    mock.mockReset();
});

const changes: GuestChanges = { added: [], removed: [], send: true };
async function form() {
  const view = await mount(show([]));
  const create = [...view.host.querySelectorAll("button")].find((button) =>
    button.textContent?.includes("New event"),
  );
  await act(async () => create?.click());
  const { onSave } = mocks.form as Parameters<typeof EventForm>[0];
  return (data: EventData, guests: GuestChanges, isOpen = () => true) =>
    onSave(data, guests, isOpen);
}
const opened = () => {
  const [href] = router.push.mock.lastCall as [string];
  return readPlace(new URL(href, "https://suite.example").searchParams);
};
it("opens a new event once it is saved, and leaves a failure to the form", async () => {
  const save = await form();
  const offline = new Error("offline");
  controller.submit.mockRejectedValueOnce(offline).mockResolvedValueOnce(event);
  await expect(save(event, changes)).rejects.toBe(offline);
  expect(router.push).not.toHaveBeenCalled();
  await save(event, changes);
  expect(opened().event).toBe(event.url);
  expect(mocks.send).toHaveBeenCalledWith(controller, event, [], mocks.events.session);
});
// Each press made an address of its own, so saving again after a lost answer made a second event.
it("saves to one address for as long as the form is open, and to another from the next form", async () => {
  const save = await form();
  controller.submit.mockRejectedValue(new Error("offline"));
  for (const data of [event, { ...event, name: "Dinner" }])
    await expect(save(data, changes)).rejects.toThrow("offline");
  const [first, second] = controller.submit.mock.calls.map((call) => call[3]);
  expect(first).toMatch(/^[\da-f-]{36}$/);
  expect(second).toBe(first);
  await expect((await form())(event, changes)).rejects.toThrow("offline");
  expect(controller.submit.mock.lastCall?.[3]).not.toBe(first);
});
it("stays where the person went after closing the form while it saved", async () => {
  const save = await form();
  controller.submit.mockResolvedValueOnce(event);
  await expect(save(event, changes, () => false)).resolves.toBe(event);
  controller.submit.mockRejectedValueOnce(new PublicationError(true, new Error("offline")));
  await expect(save(event, changes, () => false)).resolves.toBeUndefined();
  expect(router.push).not.toHaveBeenCalled();
});
it.each([
  "failed",
  "saved",
  "newer",
  "both unfinished",
  "failed before typing again",
])("keeps a closed form until its background save is settled (%s)", async (outcome) => {
  const props = () => mocks.form as Parameters<typeof EventForm>[0];
  const view = await mount(show([]));
  const create = () =>
    act(async () => {
      [...view.host.querySelectorAll("button")]
        .find((button) => button.textContent?.includes("New event"))
        ?.click();
    });
  await create();
  const written = { template: { name: "Kitchen choir" }, invitees: [] };
  await act(async () => props().onEdit?.(written));
  const pending = deferred<Invitation>();
  controller.submit.mockReturnValueOnce(pending.promise);
  const saving = props().onSave(event, changes, () => false);
  await act(async () => props().onClose());
  expect(sessionStorage.getItem("events:form:undefined")).toContain("Kitchen choir");
  if (
    outcome === "newer" ||
    outcome === "both unfinished" ||
    outcome === "failed before typing again"
  ) {
    await create();
    expect(props().kept).toBeUndefined();
    if (outcome === "failed before typing again") {
      pending.reject(new Error("offline"));
      await expect(saving).rejects.toThrow("offline");
    }
    await act(async () => props().onEdit?.({ template: { name: "Another night" }, invitees: [] }));
    if (outcome === "both unfinished") {
      pending.reject(new Error("offline"));
      await expect(saving).rejects.toThrow("offline");
    }
    if (outcome !== "newer") {
      await view.unmount();
      // The retry message has gone with the page. Both drafts still have to be there.
      await form();
      expect(props().template?.name).toBe("Another night");
      await act(async () => props().onClose());
      await form();
      expect(props().template?.name).toBe("Kitchen choir");
      await act(async () => props().onClose());
      expect(sessionStorage.getItem("events:form:undefined")).toBeNull();
      return;
    }
    pending.resolve(event);
    await saving;
    expect(sessionStorage.getItem("events:form:undefined")).toContain("Another night");
    expect(sessionStorage.getItem("events:form:undefined")).not.toContain("Kitchen choir");
    return;
  }
  if (outcome === "failed") {
    pending.reject(new Error("offline"));
    await expect(saving).rejects.toThrow("offline");
    await create();
    expect(props().template).toMatchObject(written.template);
    expect(props().kept).toBeDefined();
  } else {
    pending.resolve(event);
    await saving;
    expect(sessionStorage.getItem("events:form:undefined")).toBeNull();
  }
});
it("opens the draft that a failed publication left, instead of offering to make it twice", async () => {
  const save = await form();
  const half = new PublicationError(false, new Error("offline"));
  controller.submit.mockRejectedValueOnce(half);
  await save(event, changes);
  expect(mocks.error).toHaveBeenCalledWith(half.message);
  expect(controller.refresh).toHaveBeenCalledOnce();
  const id = controller.submit.mock.lastCall?.[3] as string;
  expect(opened().event).toBe(controller.addressOf(id));
  expect(opened().view).toBe("drafts");
  expect(mocks.send).not.toHaveBeenCalled();
});
// Reading the list again closed the form, and what was typed in it was gone.
it("keeps an event that is being edited open when it is deleted somewhere else", async () => {
  mocks.query = new URL(
    eventsHref({ view: "upcoming", event: event.url }),
    "https://suite.example",
  ).searchParams;
  const view = await mount(show([event]));
  const editing = (mocks.detail as { onEditing(event: Invitation | undefined): void }).onEditing;
  await act(async () => editing(event));
  await view.render(show([]));
  expect(view.host.textContent).toContain("Open: Supper");
  await act(async () => editing(undefined));
  expect(view.host.textContent).toContain("This event isn't in your pod");
});
// Everything typed was lost with the page, and on a phone opening the camera can close the page.
it("gives back what was being written after a reload, until it is saved, discarded or restarted", async () => {
  type Form = Parameters<typeof EventForm>[0];
  const props = () => mocks.form as Form;
  const template = { name: "Supper", startDate: new Date("2099-02-01T18:00:00Z") };
  const guests = [{ webId: "https://bob.example/#me", displayName: "Bob" }];
  await form();
  expect(props().kept).toBeUndefined();
  await act(async () => props().onEdit?.({ template, invitees: guests }));

  const save = await form();
  expect(props()).toMatchObject({ template, invitees: guests });
  // It goes to the address it had, in case the first one arrived.
  controller.submit.mockResolvedValue(event);
  await save(event, changes);
  await act(async () => props().onEdit?.({ template, invitees: guests }));
  await form();
  const [first] = controller.submit.mock.calls.map((call) => call[3]);
  await act(async () => props().kept?.onRestart());
  expect(props()).toMatchObject({ template: undefined, invitees: undefined, kept: undefined });
  await props().onSave(event, changes, () => true);
  expect(controller.submit.mock.lastCall?.[3]).not.toBe(first);

  await act(async () => props().onEdit?.({ template, invitees: guests }));
  await act(async () => props().onClose());
  await form();
  expect(props().kept).toBeUndefined();
});
it("doesn't give back an event that was published after the person left, or the page was reloaded", async () => {
  type Form = Parameters<typeof EventForm>[0];
  const props = () => mocks.form as Form;
  const written = { template: { name: "Supper" }, invitees: [] };
  for (const outcome of ["saved", "shared in part"]) {
    const save = await form();
    await act(async () => props().onEdit?.(written));
    if (outcome === "saved") controller.submit.mockResolvedValueOnce(event);
    else controller.submit.mockRejectedValueOnce(new PublicationError(true, new Error("offline")));
    // The form is gone by then, so nothing closes it.
    await save(event, changes, () => false);
    await form();
    expect(props().kept).toBeUndefined();
  }
  // Loaded again while it was being published: it is in the list, under the address it was to have.
  await act(async () => props().onEdit?.(written));
  const id = JSON.parse(sessionStorage.getItem("events:form:undefined") as string).id;
  const view = await mount(show([{ ...event, url: controller.addressOf(id) }]));
  const create = [...view.host.querySelectorAll("button")].find((button) =>
    button.textContent?.includes("New event"),
  );
  await act(async () => create?.click());
  expect(props().kept).toBeUndefined();
});
it("leaves what was being written alone while another event is duplicated", async () => {
  type Form = Parameters<typeof EventForm>[0];
  const props = () => mocks.form as Form;
  await form();
  await act(async () => props().onEdit?.({ template: { name: "Supper" }, invitees: [] }));
  mocks.query = new URL(
    eventsHref({ view: "upcoming", event: event.url }),
    "https://suite.example",
  ).searchParams;
  await mount(show([event]));
  const { onDuplicate } = mocks.detail as {
    onDuplicate(event: Invitation, invitees: undefined): void;
  };
  await act(async () => onDuplicate({ ...event, name: "Dinner" }, undefined));
  expect(props().template?.name).toBe("Dinner");
  expect(props().kept).toBeUndefined();
  await act(async () => props().onEdit?.({ template: { name: "Dinner again" }, invitees: [] }));
  // The copy can be recovered too, without displacing the first unfinished form.
  const saved = sessionStorage.getItem("events:form:undefined");
  expect(saved).toContain("Dinner again");
  expect(saved).toContain("Supper");
  await act(async () => props().onClose());
  mocks.query = new URLSearchParams();
  await form();
  expect(props().template?.name).toBe("Supper");
});

// Calendar opens this to invite people to one of its events.
it("fills in a new event from the address, once, and saves nothing by itself", async () => {
  type Form = Parameters<typeof EventForm>[0];
  mocks.query = new URLSearchParams({
    new: "1",
    name: " Supper ",
    start: "2099-02-01T18:00:00Z",
    end: "2099-02-01T20:00:00Z",
    place: "The Blue Door",
    description: "Bring a chair",
  });
  await mount(show([]));
  const { template, copy, kept } = mocks.form as Form;
  expect(template).toMatchObject({
    name: "Supper",
    startDate: new Date("2099-02-01T18:00:00Z"),
    endDate: new Date("2099-02-01T20:00:00Z"),
    location: "The Blue Door",
    description: "Bring a chair",
  });
  expect([copy, kept]).toEqual([undefined, undefined]);
  expect(router.replace).toHaveBeenCalledExactlyOnceWith("/events");
  expect(controller.submit).not.toHaveBeenCalled();
  // A reload loses nothing, although the address no longer says it.
  await form();
  expect((mocks.form as Form).template?.name).toBe("Supper");
  expect((mocks.form as Form).kept).toBeUndefined();
  // Unless that one was published meanwhile.
  const { id } = JSON.parse(sessionStorage.getItem("events:form:undefined") as string);
  mocks.query = new URLSearchParams({ new: "1", name: "Dinner" });
  await mount(show([{ ...event, url: controller.addressOf(id) }]));
  expect((mocks.form as Form).template?.name).toBe("Dinner");
  expect((mocks.form as Form).kept).toBeUndefined();
});
it("opens the next link when nothing was written in the one before", async () => {
  type Form = Parameters<typeof EventForm>[0];
  for (const name of ["Supper", "Dinner"]) {
    mocks.query = new URLSearchParams({ new: "1", name });
    await mount(show([]));
    expect((mocks.form as Form).template?.name).toBe(name);
  }
  expect(mocks.said).not.toHaveBeenCalled();
  await act(async () =>
    (mocks.form as Form).onEdit?.({ template: { name: "Dinner for six" }, invitees: [] }),
  );
  mocks.query = new URLSearchParams({ new: "1", name: "Breakfast" });
  await mount(show([]));
  expect((mocks.form as Form).template?.name).toBe("Dinner for six");
});
it("shows what was being written instead of losing it to a link for another event", async () => {
  type Form = Parameters<typeof EventForm>[0];
  await form();
  await act(async () =>
    (mocks.form as Form).onEdit?.({ template: { name: "Half written" }, invitees: [] }),
  );
  mocks.query = new URLSearchParams({ new: "1", name: "Supper" });
  await mount(show([]));
  expect((mocks.form as Form).template?.name).toBe("Half written");
  expect((mocks.form as Form).kept).toBeDefined();
  expect(mocks.said).toHaveBeenCalledWith(expect.stringContaining("still writing"));
});
it("takes only what makes sense from such an address", () => {
  const read = (fields: Record<string, string>) =>
    readNewEvent(new URLSearchParams({ new: "1", ...fields }));
  expect(readNewEvent(new URLSearchParams({ name: "Supper" }))).toBeUndefined();
  const start = "2099-02-01T18:00:00Z";
  expect(read({ start, end: "2099-02-01T17:00:00Z" })?.endDate).toBeUndefined();
  expect(read({ start, end: "later" })?.endDate).toBeUndefined();
  expect(read({ start: "soon", end: start })?.startDate?.getHours()).toBe(19);
  expect(read({ name: "x".repeat(300) })?.name).toHaveLength(200);
  expect(read({})?.name).toBeUndefined();
  expect(read({ start: "2099-02-01" })?.startDate).toEqual(new Date(2099, 1, 1));
});
// With the pod out of reach there was only a message on an empty page, and no way to another app.
it.each(["loading", "error", "signed-out"])("keeps the suite around it when %s", async (status) => {
  mocks.status = status;
  const { host } = await mount(show([]));
  expect(host.querySelector('nav[aria-label="Suite"]')).not.toBeNull();
});
