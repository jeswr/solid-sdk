// AUTHORED-BY Claude Opus 5.6
import { EVENT_STATUS, type Invitation } from "@jeswr/solid-events";
import { beforeEach, expect, it, vi } from "vitest";
import type { PodSession } from "../../src/lib/session/pod-session";
import { act, click, h, mount } from "../drive-ui-dom";

vi.mock("../../src/apps/events/state/contacts", () => {
  const contacts = {
    status: "ready",
    people: [{ webId: "https://cleo.example/me", displayName: "Cleo" }],
    withoutAccount: [
      { displayName: "Amir Vale", emails: ["amir@example.org"] },
      { displayName: "Paper Only" },
    ],
  };
  return { useContacts: () => contacts, emailsOf: async () => [] };
});

// After the DOM harness: suite-ui's dialogs pick their effects when they load.
import { toast } from "@jeswr/suite-ui";
import { EventForm } from "../../src/apps/events/components/event-form";
import { GuestsDialog } from "../../src/apps/events/components/guests-dialog";

const session = {
  webId: "https://host.example/me",
  storageUrl: "https://host.example/",
} as PodSession;
vi.mock("../../src/apps/events/state/events-context", () => ({
  useEvents: () => ({ session, controller: {} }),
}));
const event: Invitation = {
  url: "https://host.example/events/e/index.ttl",
  etag: '"one"',
  name: "Supper",
  startDate: new Date("2099-02-01T18:00:00Z"),
  organizer: session.webId,
  eventStatus: EVENT_STATUS.scheduled,
  visibility: "link",
  guestListVisible: false,
  publication: "published",
  created: new Date(),
  modified: new Date(),
};
const change = (input: Element | null, value: string) =>
  act(() => {
    (input as HTMLInputElement).focus();
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(
      input,
      value,
    );
    input?.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
/** Look somebody up in the picker, and choose the one row found. */
async function choose(name: string) {
  await change(document.querySelector('[role="combobox"]'), name);
  const options = document.querySelectorAll('[role="option"]');
  expect(options).toHaveLength(1);
  await click(options[0] as Element);
}
const button = (label: string) => {
  const found = [...document.querySelectorAll("button")].find(
    (node) => node.textContent?.trim() === label,
  );
  if (!found) throw new Error(`Missing ${label}`);
  return found;
};
const instead = () => document.querySelector(".su-instead") as HTMLElement;
beforeEach(() => {
  vi.stubGlobal("FormData", window.FormData);
});

it("finds a contact without an account, opens the event to its link and offers to email them", async () => {
  const success = vi.spyOn(toast, "success");
  const save = vi.fn(async (data) => ({ ...event, ...data }));
  const onClose = vi.fn();
  await mount(h(EventForm, { session, onClose, onSave: save }));
  await change(document.querySelector("#ev-name"), "Supper");
  await choose("Cleo");
  await choose("Amir");
  expect(instead().textContent).toContain("Amir Vale has no Solid account yet");
  await click(button("Let anyone with the link open it"));
  expect(document.querySelector<HTMLInputElement>('input[value="link"]')?.checked).toBe(true);
  expect(document.body.textContent).toContain("you can email the invitation to Amir Vale.");
  // Whoever was chosen before is still a guest.
  expect(document.querySelector('[aria-label="Selected people"]')?.textContent).toContain("Cleo");
  await click(button("Publish"));
  await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ visibility: "link", publication: "published" }),
    expect.objectContaining({
      added: [expect.objectContaining({ webId: "https://cleo.example/me" })],
    }),
    expect.any(Function),
  );
  const [said, options] = success.mock.lastCall as unknown as [
    string,
    { action: { label: string; onClick(): void } },
  ];
  expect(said).toBe("'Supper' is published");
  expect(options.action.label).toBe("Email invitation");
  const opened: string[] = [];
  const press = vi.spyOn(window.HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    opened.push(this.href);
  });
  options.action.onClick();
  press.mockRestore();
  expect(opened).toEqual([expect.stringMatching(/^mailto:amir%40example\.org\?/)]);
});
it("sends the invitation of a link event by email, and explains one for guests only", async () => {
  const dialog = (about: Invitation) =>
    h(GuestsDialog, { event: about, invitees: [], onChange: vi.fn(), onClose: vi.fn() });
  const view = await mount(dialog(event));
  await choose("Amir");
  const link = instead().querySelector("a") as HTMLAnchorElement;
  expect(link.textContent).toBe("Email invitation");
  expect(link.href).toMatch(/^mailto:amir%40example\.org\?subject=Invitation/);
  await choose("Paper");
  expect(instead().querySelector("a")?.href).toMatch(/^mailto:\?subject=Invitation/);
  await view.render(dialog({ ...event, publication: "draft" }));
  expect(instead().textContent).toContain("publish the event, then send them its link");
  await view.render(dialog({ ...event, visibility: "invitees" }));
  expect(instead().textContent).toContain("To invite Paper Only, choose");
  expect(instead().querySelector("a")).toBeNull();
});
// Fifty guests had to be pasted in one by one.
it("adds everyone in a pasted list at once, and leaves any other text to the field", async () => {
  const onEdit = vi.fn();
  await mount(h(EventForm, { session, onClose: vi.fn(), onSave: vi.fn(), onEdit }));
  await choose("Cleo");
  const paste = async (text: string) => {
    const event = Object.assign(new window.Event("paste", { bubbles: true, cancelable: true }), {
      clipboardData: { getData: () => text },
    });
    await act(async () => void document.querySelector('[role="combobox"]')?.dispatchEvent(event));
    return event.defaultPrevented;
  };
  const people = ["https://cleo.example/me", "https://dee.example/me", "https://eli.example/me"];
  expect(await paste(`${people.join(",\n")}\n${people[1]}`)).toBe(true);
  expect(onEdit.mock.lastCall?.[0].invitees).toMatchObject(people.map((webId) => ({ webId })));
  const said = () =>
    [...document.querySelectorAll('[role="status"]')].map((node) => node.textContent).join();
  expect(said()).toContain("Added 2 people.");
  expect(await paste(people.join(" "))).toBe(true);
  expect(said()).toContain("Everyone in that list is here already.");
  for (const text of ["https://fay.example/me", "Fay https://fay.example/me", "Fay and Gus"])
    expect(await paste(text)).toBe(false);
});
it("knows the people in a pasted list who are in Contacts, and stores no made-up names", async () => {
  const save = vi.fn(async (data) => ({ ...event, ...data }));
  await mount(h(EventForm, { session, onClose: vi.fn(), onSave: save }));
  await change(document.querySelector("#ev-name"), "Supper");
  const pasted = Object.assign(new window.Event("paste", { bubbles: true, cancelable: true }), {
    clipboardData: { getData: () => "https://dee.example/me https://cleo.example/me" },
  });
  await act(async () => void document.querySelector('[role="combobox"]')?.dispatchEvent(pasted));
  const chosen = document.querySelector('[aria-label="Selected people"]')?.textContent;
  expect(chosen).toContain("Cleo");
  expect(chosen).toContain("dee.example");
  await click(button("Save draft"));
  await vi.waitFor(() => expect(save).toHaveBeenCalled());
  const { added } = (save.mock.lastCall as unknown as [unknown, { added: object[] }])[1];
  expect(added[0]).not.toHaveProperty("displayName");
  expect(added[1]).toMatchObject({ webId: "https://cleo.example/me", displayName: "Cleo" });
});
it("still knows whom to email the link to when the form is picked up again", async () => {
  const onEdit = vi.fn();
  const form = { session, onClose: vi.fn(), onSave: vi.fn(), onEdit };
  const first = await mount(h(EventForm, form));
  await choose("Amir");
  await click(button("Let anyone with the link open it"));
  const { toEmail, template } = onEdit.mock.lastCall?.[0] ?? {};
  await first.unmount();
  const kept = { onRestart: vi.fn(), toEmail: JSON.parse(JSON.stringify(toEmail)) };
  await mount(h(EventForm, { ...form, template, kept }));
  expect(document.body.textContent).toContain("you can email the invitation to Amir Vale.");
  // Not offered a second time, though a reload made another object of the same contact.
  await choose("Amir");
  expect(document.querySelector(".su-instead")?.textContent ?? "").not.toContain("Email them");
});
