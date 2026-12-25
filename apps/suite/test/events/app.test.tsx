// AUTHORED-BY Claude Opus 5.6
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
import { eventsHref, readPlace } from "../../src/apps/events/lib/links";
import { act, h, mount } from "../drive-ui-dom";

const mocks = vi.hoisted(() => ({
  query: new URLSearchParams(),
  push: vi.fn(),
  events: {} as Record<string, unknown>,
  form: undefined as unknown,
  detail: undefined as unknown,
  error: vi.fn(),
  send: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, replace: vi.fn() }),
  useSearchParams: () => mocks.query,
}));
vi.mock("@/shell/app-frame", () => {
  const box = ({ children }: { children?: ReactNode }) => h("div", null, children);
  return { AppFrame: box, AppHeading: box, AppSessionGuard: box };
});
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
  usePodSessionState: () => ({ status: "ready", session: { webId: "https://host.example/me" } }),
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
  toast: { error: mocks.error },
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
  sessionStorage.clear();
  for (const mock of [mocks.push, mocks.error, mocks.send, controller.submit, controller.refresh])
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
  const [href] = mocks.push.mock.lastCall as [string];
  return readPlace(new URL(href, "https://suite.example").searchParams);
};
it("opens a new event once it is saved, and leaves a failure to the form", async () => {
  const save = await form();
  const offline = new Error("offline");
  controller.submit.mockRejectedValueOnce(offline).mockResolvedValueOnce(event);
  await expect(save(event, changes)).rejects.toBe(offline);
  expect(mocks.push).not.toHaveBeenCalled();
  await save(event, changes);
  expect(opened().event).toBe(event.url);
  expect(mocks.send).toHaveBeenCalledWith(controller, event, []);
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
  expect(mocks.push).not.toHaveBeenCalled();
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
  await act(async () => props().onClose());
  mocks.query = new URLSearchParams();
  await form();
  expect(props().template?.name).toBe("Supper");
});
