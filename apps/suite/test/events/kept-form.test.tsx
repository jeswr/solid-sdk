// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type KeptForm, keepForm, keptForm } from "../../src/apps/events/lib/kept-form";
import type { PodSession } from "../../src/lib/session/pod-session";
import { act, h, mount } from "../drive-ui-dom";

vi.mock("../../src/apps/events/state/contacts", () => {
  const contacts = { status: "ready", people: [], withoutAccount: [] };
  return { useContacts: () => contacts, emailsOf: async () => [] };
});
const ME = "https://host.example/me";
const session = { webId: ME, storageUrl: "https://host.example/" } as PodSession;

// After the DOM harness: suite-ui's dialogs pick their effects when they load.
import { EventForm } from "../../src/apps/events/components/event-form";

beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal("FormData", window.FormData);
});
afterEach(() => vi.restoreAllMocks());

const whole: KeptForm = {
  id: "one",
  template: {
    name: "Supper",
    startDate: new Date("2099-02-01T18:00:00Z"),
    endDate: new Date("2099-02-01T21:00:00Z"),
    rsvpDeadline: new Date("2099-01-20T18:00:00Z"),
  },
  invitees: [{ webId: "https://bob.example/#me", displayName: "Bob" }],
};
it("keeps a form for its own account until it is told to forget it", () => {
  keepForm(ME, whole);
  expect(keptForm(ME)).toEqual(whole);
  expect(keptForm("https://bob.example/#me")).toBeUndefined();
  keepForm(ME, { ...whole, template: { name: "Undated" } });
  expect(keptForm(ME)?.template).toEqual({ name: "Undated" });
  keepForm(ME, undefined);
  expect(keptForm(ME)).toBeUndefined();
});
it("starts afresh from something it can't read, and goes on where nothing can be kept", () => {
  for (const text of [
    "not json",
    "null",
    '{"id":"one","template":{}}',
    '{"id":"one","invitees":[]}',
  ]) {
    sessionStorage.setItem(`events:form:${ME}`, text);
    expect(keptForm(ME)).toBeUndefined();
  }
  vi.spyOn(Object.getPrototypeOf(sessionStorage), "setItem").mockImplementation(() => {
    throw new Error("full");
  });
  expect(() => keepForm(ME, whole)).not.toThrow();
});

const type = (field: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(
      field,
      value,
    );
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
const input = (name: string) => document.querySelector<HTMLInputElement>(name) as HTMLInputElement;

it("warns when the browser can't keep a new draft and clears the warning after a successful edit", async () => {
  const onEdit = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
  await mount(h(EventForm, { session, onClose: vi.fn(), onSave: vi.fn(), onEdit }));
  const field = input("[name=name]");
  await type(field, "Choir");
  expect(field.value).toBe("Choir");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Keep this form open");
  await type(field, "Choir practice");
  expect(document.body.textContent).not.toContain("Keep this form open");
});

it("ignores unreadable date controls without losing the rest of a saved form", () => {
  const fields = { day: "2030-01-08", time: "" };
  const repeat = {
    choice: "week",
    every: "week",
    interval: "1",
    by: "date",
    ends: "never",
    count: "",
    until: "",
  };
  const schedule = { start: fields, end: fields, deadline: fields, repeat };
  for (const bad of [
    {},
    { ...schedule, start: null },
    { ...schedule, deadline: { day: "", time: 2 } },
    ...[
      { choice: "elsewhere" },
      { every: "year" },
      { by: "other" },
      { ends: 0 },
      { interval: null },
    ].map((change) => ({ ...schedule, repeat: { ...repeat, ...change } })),
  ]) {
    sessionStorage.setItem(`events:form:${ME}`, JSON.stringify({ ...whole, schedule: bad }));
    expect(keptForm(ME)).toEqual(whole);
  }
});

it("tells of all that a form holds as it is written, and opens with it again", async () => {
  const onEdit = vi.fn();
  const form = { session, onClose: vi.fn(), onSave: vi.fn() };
  const first = await mount(h(EventForm, { ...form, onEdit, invitees: whole.invitees }));
  expect(onEdit).not.toHaveBeenCalled();
  await type(input("[name=name]"), "Supper");
  await type(input("[name=location]"), "The Blue Door");
  await type(input("[name=capacity]"), "12");
  await type(input('[aria-label="End date"]'), "");
  const [{ template, invitees }] = onEdit.mock.lastCall as [KeptForm];
  expect(template).toMatchObject({
    name: "Supper",
    location: "The Blue Door",
    capacity: 12,
    visibility: "invitees",
    guestListVisible: false,
    startDate: expect.any(Date),
    endDate: undefined,
  });
  expect(invitees).toEqual(whole.invitees);
  await first.unmount();

  const onRestart = vi.fn();
  await mount(h(EventForm, { ...form, template, invitees: whole.invitees, kept: { onRestart } }));
  expect(input("[name=name]").value).toBe("Supper");
  expect(input("[name=capacity]").value).toBe("12");
  expect(input('[aria-label="End date"]').value).toBe("");
  expect(document.querySelector("h2")?.textContent).toBe("New event");
  expect(document.body.textContent).toContain("This is what you had written before.");
  const again = [...document.querySelectorAll("button")].find(
    (button) => button.textContent === "Start again",
  );
  await act(async () => again?.click());
  // It is all there is of a written event, so it asks as Cancel does.
  expect(onRestart).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
    "Discard this event?",
  );
  const discard = [...document.querySelectorAll("button")].find(
    (button) => button.textContent === "Discard",
  );
  await act(async () => discard?.click());
  expect(onRestart).toHaveBeenCalledOnce();
});
// After a reload the guests got a message that the host had turned off.
it("keeps the choice not to write to guests, an image address and having no places", async () => {
  const onEdit = vi.fn();
  const form = { session, onClose: vi.fn(), onSave: vi.fn(), onEdit, invitees: whole.invitees };
  const box = () =>
    [...document.querySelectorAll("label")]
      .find((label) => label.textContent?.includes("Solid inbox"))
      ?.querySelector("input") as HTMLInputElement;
  const first = await mount(h(EventForm, form));
  expect(box().checked).toBe(true);
  await act(async () => box().click());
  await type(input("[name=image]"), "https://images.example/a.jpg");
  await type(input("[name=capacity]"), "0");
  keepForm(ME, { ...(onEdit.mock.lastCall?.[0] as KeptForm), id: "one" });
  await first.unmount();
  const { template, send } = keptForm(ME) as KeptForm;
  expect(send).toBe(false);
  await mount(h(EventForm, { ...form, template, kept: { onRestart: vi.fn(), send } }));
  expect(box().checked).toBe(false);
  expect(input("[name=image]").value).toBe("https://images.example/a.jpg");
  expect(input("[name=capacity]").value).toBe("0");
});

it("Host together saves only a private draft, with no link, guest list, Calendar or publication controls", async () => {
  const onSave = vi.fn().mockResolvedValue(undefined);
  await mount(
    h(EventForm, {
      session,
      onClose: vi.fn(),
      onSave,
      together: true,
      template: { name: "Team supper", startDate: new Date("2099-09-08T17:30:00Z") },
    }),
  );
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog?.textContent).toContain("Host together");
  for (const name of [
    "Publish",
    "Guests can see",
    "Add an online link",
    "Anyone with the link",
    "More options",
  ])
    expect(dialog?.textContent).not.toContain(name);
  await act(async () => {
    input("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(onSave.mock.calls[0]?.[0]).toMatchObject({
    publication: "draft",
    guestListVisible: false,
    visibility: "invitees",
    name: "Team supper",
  });
});

it("closing a pending Host together save cannot lose a second draft or reuse its address", async () => {
  const { HostedDraft } = await import("../../src/apps/events/components/hosting-workspace");
  const key = `${ME}\0hosting-new`;
  type Props = React.ComponentProps<typeof HostedDraft>;
  let complete: (value: unknown) => void = () => {};
  const create = vi.fn(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  const created = vi.fn();
  const props = {
    session,
    account: { repo: { create } } as unknown as Props["account"],
    source: true as const,
    close: vi.fn(),
    created,
    submitting: new Set<string>(),
  };
  const first = await mount(h(HostedDraft, props));
  await type(input("[name=name]"), "First draft");
  const one = keptForm(key);
  expect(one?.template.name).toBe("First draft");
  await act(async () => {
    input("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(create).toHaveBeenCalledTimes(1);
  await act(async () =>
    [...document.querySelectorAll("button")].find((b) => b.textContent === "Close")?.click(),
  );
  await first.unmount();
  await mount(h(HostedDraft, props));
  expect(input("[name=name]").value).toBe("");
  await type(input("[name=name]"), "Second draft");
  const two = keptForm(key);
  expect(two?.id).not.toEqual(one?.id);
  const card = {
    url: "https://host.example/hosted/events/id/index.ttl",
    log: { event: { name: "First draft", publication: "draft" } },
  };
  await act(async () => {
    complete(card);
  });
  expect(created).toHaveBeenCalledWith(card, false);
  expect(keptForm(key)?.template.name).toEqual("Second draft");
  expect(input("[name=name]").value).toEqual("Second draft");
  expect(props.submitting.size).toBe(0);
});
