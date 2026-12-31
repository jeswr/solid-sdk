// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { beforeEach, expect, it, vi } from "vitest";
import { act, click, h, mount } from "./drive-ui-dom";

const env = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
const mutations = vi.hoisted(() => ({
  resolveRetry: vi.fn(async () => {}),
  retryDraft: vi.fn(async () => {}),
  saveContact: vi.fn(),
  createLabel: vi.fn(),
  setLabel: vi.fn(),
  emptyTrash: vi.fn(),
}));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("@/lib/session/pod-session", () => ({
  usePodSessionState: () => ({ status: "ready", session: { id: "test" } }),
}));
vi.mock("../src/apps/contacts/components/contact-export", () => ({
  saveContact: mutations.saveContact,
}));
vi.mock("../src/apps/contacts/state/contacts-context", () => ({
  useStarred: () => ({ stars: new Set(), toggle() {} }),
  useAddressBook: () => env.state,
  useGroups: () => [],
  useContactMutations: () => mutations,
}));

import { ContactLabels } from "../src/apps/contacts/components/contact-labels";
import { ContactNotices } from "../src/apps/contacts/components/contact-load-error";
import { ContactTrash } from "../src/apps/contacts/components/contact-trash";
import { AddressBookIndexError } from "../src/apps/contacts/lib/model";

const ROOT = "https://alice.example/contacts/";
const retry = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
  vi.stubGlobal("DocumentFragment", window.DocumentFragment);
  env.state = {
    status: "ready",
    book: { url: `${ROOT}book.ttl` },
    data: { people: [], groups: [], trash: [] },
    retry,
  };
});
const button = (text: string) =>
  [...document.querySelectorAll("button")].find(
    (button) => button.textContent?.trim() === text,
  ) as HTMLButtonElement;

it("says when contacts couldn't be updated and which changes aren't finished", async () => {
  const { host, render } = await mount(h(ContactNotices));
  expect(host.textContent).toBe("");
  Object.assign(env.state, { refreshError: new Error("no"), unfinished: ["“Mira”"] });
  await render(h(ContactNotices, { key: 1 }));
  expect(host.textContent).toContain("these may be out of date");
  expect(host.textContent).toContain("A change to your contacts isn't finished: “Mira”.");
  await click(button("Try again"));
  expect(retry).toHaveBeenCalledTimes(1);
  Object.assign(env.state, { refreshError: undefined, unfinished: ["a", "b", "c", "d"] });
  await render(h(ContactNotices, { key: 2 }));
  expect(host.textContent).toContain(
    "4 changes to your contacts aren't finished: a, b and c and others.",
  );
  // Offline has its own notice.
  Object.assign(env.state, { offline: true });
  await render(h(ContactNotices, { key: 3 }));
  expect(host.textContent).toBe("");
});

it("explains lost access while the last copy remains on screen", async () => {
  env.state.refreshError = { status: 403 };
  const { host } = await mount(h(ContactNotices));
  expect(host.textContent).toContain("You don't have access to refresh these contacts.");
  expect(host.textContent).toContain("They may be out of date.");
  await click(button("Try again"));
  expect(retry).toHaveBeenCalledOnce();
});

it("offers to repair an address book whose lists were moved while it was open", async () => {
  const repair = vi.fn(async () => {});
  env.state = { ...env.state, refreshError: new AddressBookIndexError(repair) };
  const { host } = await mount(h(ContactNotices));
  expect(host.textContent).toContain("keeps a list of your contacts in a different folder");
  await click(button("Repair address book"));
  expect(repair).toHaveBeenCalledOnce();
  await vi.waitFor(() => expect(retry).toHaveBeenCalledOnce());
});

it.each([
  ["access", "You don't have access"],
  ["missing", "restore it before trying again"],
  ["refused", "couldn't be saved"],
])("offers a file and a retry for a paused edit (%s)", async (reason, message) => {
  const data = { name: "Mira", note: "Save me" };
  env.state = { ...env.state, paused: [{ id: "held", data, reason }] };
  const { host } = await mount(h(ContactNotices));
  expect(host.textContent).toContain(message);
  expect(host.textContent).toContain("Your changes to Mira are still on this device");
  await click(button("Save changes as a file"));
  expect(mutations.saveContact).toHaveBeenCalledExactlyOnceWith(data, { id: "test" });
  expect(mutations.retryDraft).not.toHaveBeenCalled();
  await click(button("Try saving again"));
  expect(mutations.retryDraft).toHaveBeenCalledExactlyOnceWith("held");
});

it.each([
  ["Save mine", true],
  ["Use the other version", false],
] as const)("compares a recovered card with a waiting draft before choosing %s", async (choice, mine) => {
  const review = {
    entry: { id: "1" },
    fields: ["jobTitle"],
    mine: { name: "Mira", jobTitle: "Writer" },
    current: { name: "Mira", jobTitle: "Editor" },
  };
  env.state = { ...env.state, bookUrl: ROOT, reviews: [review] };
  const { host } = await mount(h(ContactNotices));
  expect(host.textContent).toContain("Mira");
  await click(button("Review changes"));
  const dialog = () => document.querySelector('[role="alertdialog"]');
  expect(dialog()?.textContent).toContain("Job title");
  expect(dialog()?.textContent).toContain("Yours: Writer");
  expect(dialog()?.textContent).toContain("Changed elsewhere: Editor");
  await click(button("Decide later"));
  expect(mutations.resolveRetry).not.toHaveBeenCalled();
  await click(button("Review changes"));
  await click(button(choice));
  expect(mutations.resolveRetry).toHaveBeenCalledExactlyOnceWith(review, mine);
  expect(dialog()).toBeNull();
});

// The name used to be cleared at once, so a label that failed to save had to be typed again.
it("keeps a new label's name until the label is saved", async () => {
  await mount(h(ContactLabels, { id: `${ROOT}people/mira.ttl#this`, name: "Mira", groups: [] }));
  await act(async () => {
    button("Add label").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
  });
  await click(document.querySelector('[role="menuitem"]') as HTMLElement);
  const input = document.querySelector("form input") as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
      input,
      "Family",
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const submit = () =>
    act(async () => {
      (input.form as HTMLFormElement).dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });
  mutations.createLabel.mockRejectedValueOnce(new Error("offline"));
  await submit();
  expect(input.isConnected).toBe(true);
  expect(input.value).toBe("Family");
  mutations.createLabel.mockResolvedValue(`${ROOT}groups/family.ttl#this`);
  mutations.setLabel.mockResolvedValue(undefined);
  await submit();
  expect(input.isConnected).toBe(false);
  expect(mutations.setLabel).toHaveBeenCalledWith(
    `${ROOT}people/mira.ttl#this`,
    `${ROOT}groups/family.ttl#this`,
    true,
  );
});

// It used to delete whatever the trash held by then, not what the person had agreed to.
it("empties the trash of the contacts the dialog counted", async () => {
  const item = (id: string) => ({
    url: `${ROOT}.trash/${id}.ttl`,
    data: {
      original: `${ROOT}people/${id}.ttl`,
      deletedAt: new Date(),
      labels: [],
      contact: { name: id },
    },
  });
  Object.assign(env.state.data as object, { trash: [item("one")] });
  const { render } = await mount(h(ContactTrash));
  await click(button("Empty trash"));
  Object.assign(env.state, { data: { people: [], groups: [], trash: [item("two"), item("one")] } });
  await render(h(ContactTrash));
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("1 contact is");
  mutations.emptyTrash.mockResolvedValue(undefined);
  await click(
    [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].find(
      (button) => button.textContent === "Empty trash",
    ) as HTMLButtonElement,
  );
  expect(mutations.emptyTrash).toHaveBeenCalledWith([`${ROOT}.trash/one.ttl`]);
});
