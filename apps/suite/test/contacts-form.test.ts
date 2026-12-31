// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3 Astra
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, click, h, mount } from "./drive-ui-dom";

const env = vi.hoisted(() => ({
  params: "",
  contact: undefined as { url: string; data: Record<string, unknown> } | undefined,
  people: [] as { url: string; data: Record<string, unknown> }[],
  groups: [] as { url: string; data: { name: string; members: string[] } }[],
  status: "ready",
}));
const replace = vi.hoisted(() => vi.fn());
const mutations = vi.hoisted(() => ({
  addressBookUrl: "https://alice.demo.pod/contacts/book.ttl",
  create: vi.fn(async (_data: unknown, url: string) => `${url}#this`),
  createLabel: vi.fn(
    async (name: string) => `https://alice.demo.pod/contacts/groups/${name}.ttl#this`,
  ),
  update: vi.fn(),
  setLabel: vi.fn(),
  savePhoto: vi.fn(),
  discardPhoto: vi.fn(async () => {}),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace }),
  useSearchParams: () => new URLSearchParams(env.params),
}));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: { children: ReactNode; href: string }) =>
    createElement("a", props, children),
}));
vi.mock("../src/apps/contacts/state/contacts-context", () => ({
  useContact: (ref: string) => ({
    ...(ref ? { contact: env.contact } : {}),
    status: env.status,
    bookUrl: "https://alice.demo.pod/contacts/book.ttl",
    data: { people: env.people, groups: env.groups },
  }),
  useContactMutations: () => mutations,
}));

import { ContactEditor } from "../src/apps/contacts/components/contact-form";
import {
  type ContactData,
  ContactsWriteError,
  PartialWriteError,
} from "../src/apps/contacts/lib/model";
import { EditConflictError } from "../src/apps/contacts/state/controller";
import { IntentRefusedError } from "../src/apps/contacts/state/intents";

beforeEach(() => {
  vi.clearAllMocks();
  mutations.create.mockImplementation(async (_data, url) => `${url}#this`);
  Object.assign(env, {
    params: "",
    contact: undefined,
    people: [],
    groups: [],
    status: "ready",
  });
  vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
  vi.stubGlobal("DocumentFragment", window.DocumentFragment);
});

const settled = () => act(async () => new Promise((resolve) => setTimeout(resolve, 40)));
async function editor(width: number, contactRef?: string) {
  vi.stubGlobal("matchMedia", () => ({
    matches: width >= 1024,
    addEventListener() {},
    removeEventListener() {},
  }));
  const view = await mount(h(ContactEditor, contactRef ? { contactRef } : null));
  const form = document.querySelector(".con-form") as HTMLFormElement;
  return {
    ...view,
    form,
    field: (name: string) =>
      form.querySelector<HTMLInputElement>(`[name="${name}"]`) as HTMLInputElement,
    button: (text: string) =>
      [...form.querySelectorAll<HTMLButtonElement>("button")].find(
        (button) => button.textContent === text,
      ) as HTMLButtonElement,
  };
}
async function fill(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
async function choose(select: HTMLSelectElement | HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(select), "value")?.set?.call(
      select,
      value,
    );
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
const part = (name: "day" | "month" | "year") =>
  document.getElementById(`con-birthday-${name}`) as HTMLInputElement;
async function submit(form: HTMLFormElement) {
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    // Include RHF's deferred focus pass so it cannot override the chosen field unnoticed.
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}

it.each([375, 1280])("focuses appended errors in visual order at %spx", async (width) => {
  const view = await editor(width);
  await fill(view.field("name"), "Draft");
  await click(view.button("Add email"));
  await click(view.button("Add phone"));
  await fill(view.field("emails.1.value"), "broken");
  await fill(view.field("phones.1.value"), "broken");
  await fill(view.field("webId"), "broken");

  await submit(view.form);
  expect(view.form.querySelector(".con-form-summary")?.textContent).toBe("3 fields need attention");
  // The account now comes before the other details it can fill in.
  expect(
    [...view.form.querySelectorAll<HTMLInputElement>('input[aria-invalid="true"]')].map(
      (field) => field.name,
    ),
  ).toEqual(["webId", "emails.1.value", "phones.1.value"]);
  expect(document.activeElement).toBe(view.field("webId"));
  await fill(view.field("webId"), "https://draft.example/card#me");
  await submit(view.form);
  expect(view.form.querySelector(".con-form-summary")?.textContent).toBe("2 fields need attention");
  expect(document.activeElement).toBe(view.field("emails.1.value"));
  await fill(view.field("emails.1.value"), "draft@example.org");
  await submit(view.form);
  expect(view.form.querySelector(".con-form-summary")?.textContent).toBe("1 field needs attention");
  expect(document.activeElement).toBe(view.field("phones.1.value"));
  await fill(view.field("phones.1.value"), "+1 202 555 0193");
  await fill(view.field("webId"), "broken");
  await submit(view.form);
  expect(document.activeElement).toBe(view.field("webId"));
  expect(mutations.create).not.toHaveBeenCalled();
  expect(mutations.update).not.toHaveBeenCalled();
});

for (const width of [375, 1280]) {
  for (const point of ["email", "phone"] as const) {
    it(`keeps focus after ${point} removal at ${width}px`, async () => {
      const view = await editor(width);
      const add = view.button(`Add ${point}`);
      for (let i = 0; i < 3; i++) await click(add);
      const fields = [0, 1, 2, 3].map((index) => view.field(`${point}s.${index}.value`));
      const remove = async (input: HTMLInputElement, index: number, target: HTMLElement) => {
        const button = view.form.querySelector<HTMLButtonElement>(
          `button[aria-label="Remove ${point} ${index + 1}"]`,
        );
        expect(button).not.toBeNull();
        await act(async () => (button as HTMLButtonElement).focus());
        // A keyboard Enter/Space on a native button dispatches click.
        await click(button as HTMLButtonElement);
        expect(input.isConnected).toBe(false);
        expect(document.activeElement).toBe(target);
      };
      await remove(fields[1] as HTMLInputElement, 1, fields[2] as HTMLInputElement);
      await remove(fields[3] as HTMLInputElement, 2, fields[2] as HTMLInputElement);
      await remove(fields[0] as HTMLInputElement, 0, fields[2] as HTMLInputElement);
      await remove(fields[2] as HTMLInputElement, 0, add);
      expect(view.form.querySelectorAll(`input[name^="${point}s."]`)).toHaveLength(0);
    });
  }
}

// AUTHORED-BY Claude Opus 5.5
it("adds a contact with a birthday and a photo address, labelled and validated (sst-4b1z)", async () => {
  const view = await editor(1280);
  // Few people have a picture's address, so its box waits to be asked for.
  expect(view.field("photo")).toBeNull();
  await click(view.button("Use a link to a photo"));
  expect(document.activeElement).toBe(view.field("photo"));
  expect(view.form.querySelector('label[for="con-photo"]')?.textContent).toBe("Photo address");
  await fill(view.field("name"), "Dated");
  await fill(view.field("photo"), "http://img.example/p.jpg");
  await submit(view.form);
  expect(document.activeElement).toBe(view.field("photo"));
  expect(mutations.create).not.toHaveBeenCalled();
  await fill(part("day"), "21");
  await choose(part("month"), "04");
  await fill(part("year"), "19x90");
  await fill(view.field("photo"), "https://img.example/p.jpg");
  await submit(view.form);
  expect(mutations.create).toHaveBeenCalledWith(
    expect.objectContaining({
      name: "Dated",
      birthday: "1990-04-21",
      photo: "https://img.example/p.jpg",
    }),
    expect.any(String),
  );
});

// AUTHORED-BY Claude Opus 5.6
const BOOK = "https://alice.demo.pod/contacts/";
const person = (id: string, data: Record<string, unknown>) => ({
  url: `${BOOK}people/${id}.ttl`,
  data,
});

it("opens filled in from another app's link, and saves what it was given", async () => {
  env.params =
    "name=Bram+Kerst&email=bram%40example.org&webid=https%3A%2F%2Fbram.example%2Fcard%23me";
  env.people = [
    person("other", { name: "B. Kerst", webId: "https://bram.example/card#me" }),
    person("mail", { name: "Office", emails: ["mailto:bram@example.org"] }),
  ];
  const view = await editor(375);
  expect(view.field("name").value).toBe("Bram Kerst");
  expect(view.field("emails.0.value").value).toBe("bram@example.org");
  expect(view.field("webId").value).toBe("https://bram.example/card#me");
  // Someone already saved is offered instead of a second copy.
  expect(view.form.textContent).toContain("Office already uses this email");
  expect(view.form.textContent).toContain("B. Kerst already has this account");
  await submit(view.form);
  expect(mutations.create).toHaveBeenCalledWith(
    {
      name: "Bram Kerst",
      emails: ["mailto:bram@example.org"],
      // Nobody said what this address is for.
      emailTypes: { "mailto:bram@example.org": [] },
      phones: [],
      webId: "https://bram.example/card#me",
    },
    expect.any(String),
  );
});

it("never fills an existing contact's form from the link", async () => {
  env.params = "name=Mallory&email=mallory%40example.org";
  env.contact = person("mira", { name: "Mira" });
  const view = await editor(375, "mira");
  expect(view.field("name").value).toBe("Mira");
  expect(view.field("emails.0.value")).toBeNull();
});

it("shows no empty email or phone row when editing a contact without one", async () => {
  env.contact = person("mira", { name: "Mira", phones: ["tel:+442079460018"] });
  const view = await editor(1280, "mira");
  expect(view.form.querySelectorAll('input[name^="emails."]')).toHaveLength(0);
  expect(view.form.querySelectorAll('input[name^="phones."]')).toHaveLength(1);
  await click(view.button("Add email"));
  expect(document.activeElement).toBe(view.field("emails.0.value"));
});

it("takes a number typed the local way, and says how it will be saved", async () => {
  vi.spyOn(navigator, "language", "get").mockReturnValue("en-GB");
  vi.stubEnv("TZ", "Europe/London");
  const view = await editor(375);
  expect(view.form.textContent).not.toContain("country code");
  await fill(view.field("name"), "Mira");
  await fill(view.field("phones.0.value"), "0161 496 0000");
  const help = document.getElementById("con-phones.0.value-help");
  expect(help?.textContent).toBe("Will be saved as +44 161 496 0000");
  expect(view.field("phones.0.value").getAttribute("aria-describedby")).toBe(help?.id);
  await submit(view.form);
  expect(mutations.create).toHaveBeenCalledWith(
    expect.objectContaining({ phones: ["tel:+441614960000"] }),
    expect.any(String),
  );
});

it("saves a local number whose country it doesn't know, and says it has no country code", async () => {
  vi.spyOn(navigator, "language", "get").mockReturnValue("pt-PT");
  const view = await editor(375);
  await fill(view.field("name"), "Mira");
  await fill(view.field("phones.0.value"), "912 345 678");
  expect(document.getElementById("con-phones.0.value-help")?.textContent).toMatch(
    /^Saved without a country code/,
  );
  await submit(view.form);
  expect(mutations.create).toHaveBeenCalledWith(
    expect.objectContaining({ phones: ["tel:912345678"] }),
    expect.any(String),
  );
});

// The form used to refuse these: a company has no person's name, and 87121 is a real number.
it("saves a company with a short number and no person's name", async () => {
  const view = await editor(375);
  await submit(view.form);
  expect(view.form.textContent).toContain("Enter a name or an organisation.");
  expect(document.activeElement).toBe(view.field("name"));
  await fill(view.field("organization"), "Ace Plumbing");
  expect(view.field("name").getAttribute("aria-required")).toBe("false");
  await fill(view.field("phones.0.value"), "87121");
  await submit(view.form);
  expect(mutations.create).toHaveBeenCalledWith(
    expect.objectContaining({
      name: "Ace Plumbing",
      organization: "Ace Plumbing",
      phones: ["tel:87121"],
    }),
    expect.any(String),
  );
});

it("saves an extension, and offers to keep anything that isn't a number in the note", async () => {
  const view = await editor(375);
  await fill(view.field("name"), "Mira");
  await fill(view.field("note"), "Works mornings");
  await fill(view.field("phones.0.value"), "+44 20 7946 0018 ext 5");
  await click(view.button("Add phone"));
  await fill(view.field("phones.1.value"), "ask at the desk");
  await click(view.button("Keep it in the note: phone 2"));
  expect(document.activeElement).toBe(view.field("phones.1.value"));
  expect(view.field("phones.1.value").value).toBe("");
  await submit(view.form);
  expect(mutations.create).toHaveBeenCalledWith(
    expect.objectContaining({
      phones: ["tel:+442079460018;ext=5"],
      note: "Works mornings\nPhone: ask at the desk",
    }),
    expect.any(String),
  );
});

it("saves what each number is for, a job title, websites and a birthday without a year", async () => {
  const view = await editor(1280);
  await fill(view.field("name"), "Mira");
  await fill(view.field("jobTitle"), "Producer");
  await fill(view.field("phones.0.value"), "+44 20 7946 0018");
  await choose(view.field("phones.0.kind"), "work");
  expect(document.querySelector('label[for="con-phones.0.kind"]')?.textContent).toBe(
    "Phone 1 Label",
  );
  await click(view.button("Add website"));
  await fill(view.field("websites.0.value"), "mira.example");
  // The month first, as in the United States: the day must not fill itself in.
  await choose(part("month"), "02");
  expect(part("day").value).toBe("");
  await fill(part("day"), "2");
  await fill(part("day"), "");
  expect(part("day").value).toBe("");
  await choose(part("month"), "");
  await fill(part("day"), "29");
  await submit(view.form);
  expect(mutations.create).not.toHaveBeenCalled();
  expect(document.getElementById("con-birthday-error")?.textContent).toContain("Choose a day");
  // The first of the birthday's boxes has the focus.
  expect(document.activeElement).toBe(part("day"));
  await choose(part("month"), "02");
  await submit(view.form);
  expect(mutations.create).toHaveBeenCalledWith(
    expect.objectContaining({
      jobTitle: "Producer",
      phoneTypes: { "tel:+442079460018": ["work"] },
      websites: ["https://mira.example/"],
      birthdayMonthDay: "--02-29",
    }),
    expect.any(String),
  );
});

it("clears a birthday, and keeps the focus in it", async () => {
  env.contact = person("mira", { name: "Mira", birthday: "1990-04-21" });
  const view = await editor(375, "mira");
  expect([part("day").value, part("month").value, part("year").value]).toEqual([
    "21",
    "04",
    "1990",
  ]);
  await click(view.form.querySelector('[aria-label="Clear birthday"]') as Element);
  expect(part("day").value).toBe("");
  expect(document.activeElement?.closest(".con-birthday")).not.toBeNull();
  await submit(view.form);
  expect(mutations.update.mock.calls[0]?.[1]).toEqual({
    birthday: undefined,
    birthdayMonthDay: undefined,
  });
});

it("leaves the other numbers of an old contact without a label when one gets its first", async () => {
  // Every phone used to be written as mobile and every email as home, whatever they were.
  env.contact = person("mira", {
    name: "Mira",
    created: new Date("2026-03-01T00:00:00Z"),
    phones: ["tel:+442079460018", "tel:+442079460019"],
    emails: ["mailto:mira@example.org"],
  });
  const view = await editor(1280, "mira");
  expect(view.field("phones.0.kind").value).toBe("");
  await choose(view.field("phones.1.kind"), "work");
  await submit(view.form);
  expect(mutations.update.mock.calls[0]?.[1]).toEqual({
    phones: ["tel:+442079460018", "tel:+442079460019"],
    phoneTypes: { "tel:+442079460018": [], "tel:+442079460019": ["work"] },
    emailTypes: { "mailto:mira@example.org": [] },
  });
});

it("keeps an explicit Mobile label on a previously unlabelled number", async () => {
  env.contact = person("mira", {
    name: "Mira",
    created: new Date("2026-03-01T00:00:00Z"),
    phones: ["tel:+442079460018"],
  });
  const view = await editor(375, "mira");
  expect(view.field("phones.0.kind").value).toBe("");
  await choose(view.field("phones.0.kind"), "mobile");
  await submit(view.form);
  expect(mutations.update.mock.calls[0]?.[1]).toEqual({
    phones: ["tel:+442079460018"],
    phoneTypes: { "tel:+442079460018": ["mobile", "voice"] },
  });
});

it("changes labels with plain check boxes", async () => {
  const id = `${BOOK}people/mira.ttl#this`;
  env.contact = person("mira", { name: "Mira" });
  env.groups = [
    { url: `${BOOK}groups/family.ttl`, data: { name: "Family", members: [id] } },
    { url: `${BOOK}groups/work.ttl`, data: { name: "Work", members: [] } },
  ];
  mutations.setLabel.mockResolvedValue(undefined);
  const view = await editor(375, "mira");
  const box = (name: string) =>
    [...view.form.querySelectorAll("label")]
      .find((label) => label.textContent === name)
      ?.querySelector("input") as HTMLInputElement;
  expect([box("Family").checked, box("Work").checked]).toEqual([true, false]);
  await act(async () => box("Family").click());
  await act(async () => box("Work").click());
  await submit(view.form);
  expect(mutations.setLabel.mock.calls).toEqual([
    [id, `${BOOK}groups/family.ttl#this`, false],
    [id, `${BOOK}groups/work.ttl#this`, true],
  ]);
  expect(mutations.update).not.toHaveBeenCalled();
});

// Saving: the form used to close at once, so a save that then failed lost what was typed.
const alert = (view: { form: HTMLFormElement }) =>
  [...view.form.querySelectorAll('[role="alert"]')].map((node) => node.textContent).join(" ");
const mira = `${BOOK}people/mira.ttl#this`;
const dialogButton = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].find(
    (button) => button.textContent === text,
  ) as HTMLButtonElement;

it.each([
  375, 1280,
])("finds an existing phone and protects the draft before following it at %spx", async (width) => {
  const reader = vi.fn(() => ["tel:+12025550101"]);
  env.people = [
    person("amir", {
      name: "Amir",
      get phones() {
        return reader();
      },
    }),
  ];
  const view = await editor(width);
  await fill(view.field("phones.0.value"), "+1 (202) 555-0101");
  const match = view.form.querySelector<HTMLAnchorElement>(".con-duplicate a") as HTMLAnchorElement;
  expect(match.textContent).toBe("Amir already uses this phone number");
  const timesRead = reader.mock.calls.length;
  await fill(view.field("note"), "Don't lose this");
  expect(reader).toHaveBeenCalledTimes(timesRead);
  const follow = async () =>
    act(async () => {
      expect(
        match.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })),
      ).toBe(false);
    });
  await follow();
  await click(dialogButton("Keep editing"));
  expect(view.field("note").value).toBe("Don't lose this");
  expect(replace).not.toHaveBeenCalled();
  await follow();
  await click(dialogButton("Discard changes"));
  expect(replace).toHaveBeenCalledExactlyOnceWith(match.getAttribute("href"));
  expect(mutations.create).not.toHaveBeenCalled();
});

it("stays open with what was typed when an edit fails to save, and saves it on the next try", async () => {
  env.contact = person("mira", { name: "Mira", note: "Old" });
  const view = await editor(375, "mira");
  await fill(view.field("name"), "Mira Vance");
  mutations.update.mockRejectedValueOnce(new Error("no"));
  await submit(view.form);
  expect(replace).not.toHaveBeenCalled();
  expect(alert(view)).toContain("aren't saved yet");
  expect(view.field("name").value).toBe("Mira Vance");
  mutations.update.mockResolvedValue(undefined);
  await submit(view.form);
  expect(mutations.update).toHaveBeenLastCalledWith(
    mira,
    { name: "Mira Vance" },
    { name: "Mira", note: "Old" },
  );
  expect(replace).toHaveBeenCalledTimes(1);
});

it("keeps the phone keyboard up until a tap on Save or Cancel completes", async () => {
  const view = await editor(375);
  await fill(view.field("name"), "Robin Dale");
  const press = (name: string) =>
    view
      .button(name)
      .dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  expect(press("Save contact")).toBe(true);
  document.documentElement.setAttribute("data-phone-keyboard", "");
  try {
    expect(press("Cancel")).toBe(false);
    expect(press("Save contact")).toBe(false);
    await click(view.button("Save contact"));
    await settled();
    expect(mutations.create).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledTimes(1);
  } finally {
    document.documentElement.removeAttribute("data-phone-keyboard");
  }
});

it("explains which save was refused beside Save and keeps the contact and labels for retry", async () => {
  env.groups = [{ url: `${BOOK}groups/family.ttl`, data: { name: "Family", members: [] } }];
  const view = await editor(375);
  await fill(view.field("name"), "Mira");
  await fill(view.field("note"), "Keeping this");
  const label = view.form.querySelector<HTMLInputElement>('[type="checkbox"]') as HTMLInputElement;
  await act(async () => label.click());
  const message = () => view.form.querySelector('[data-form-actions] [role="alert"]')?.textContent;
  mutations.create.mockRejectedValueOnce({ status: 403 });
  await submit(view.form);
  expect(message()).toContain("You don't have access to save these changes");
  expect(view.field("note").value).toBe("Keeping this");
  expect(replace).not.toHaveBeenCalled();
  mutations.setLabel.mockRejectedValueOnce({ status: 403 });
  await submit(view.form);
  expect(message()).toContain("The contact is saved. You don't have access to change its labels.");
  expect(label.checked).toBe(true);
  expect(view.field("name").value).toBe("Mira");
  expect(replace).not.toHaveBeenCalled();
  mutations.setLabel.mockResolvedValueOnce(undefined);
  await submit(view.form);
  expect(mutations.create).toHaveBeenCalledTimes(2);
  expect(mutations.setLabel).toHaveBeenCalledTimes(2);
  expect(replace).toHaveBeenCalledTimes(1);
});

it("keeps a draft when a refusal is reported before or part-way through saving the contact", async () => {
  const view = await editor(1280);
  await fill(view.field("name"), "Mira");
  await fill(view.field("note"), "Keep this draft");
  const denied = new ContactsWriteError(403, `${BOOK}people.ttl`, null);
  for (const error of [
    new IntentRefusedError("Mira", "create", "you don't have permission.", denied),
    new PartialWriteError([`${BOOK}people/mira.ttl`], denied),
  ]) {
    mutations.create.mockRejectedValueOnce(error);
    await submit(view.form);
    expect(alert(view)).toContain("You don't have access to save these changes.");
    expect(view.field("note").value).toBe("Keep this draft");
    expect(replace).not.toHaveBeenCalled();
  }
  await submit(view.form);
  expect(mutations.create).toHaveBeenCalledTimes(3);
  expect(new Set(mutations.create.mock.calls.map(([, url]) => url)).size).toBe(1);
  expect(replace).toHaveBeenCalledTimes(1);
});

it("waits for the save, and saves once however often it is asked", async () => {
  env.contact = person("mira", { name: "Mira" });
  const view = await editor(375, "mira");
  await fill(view.field("name"), "Mira Vance");
  let done = () => {};
  mutations.update.mockReturnValue(new Promise<void>((resolve) => (done = resolve)));
  await submit(view.form);
  expect(view.button("Saving…").getAttribute("aria-disabled")).toBe("true");
  await submit(view.form);
  expect(mutations.update).toHaveBeenCalledTimes(1);
  expect(replace).not.toHaveBeenCalled();
  await act(async () => done());
  expect(replace).toHaveBeenCalledTimes(1);
});

it("keeps what is typed while a save is running", async () => {
  env.contact = person("mira", { name: "Mira" });
  const view = await editor(375, "mira");
  await fill(view.field("name"), "Mira Vance");
  let done = () => {};
  mutations.update.mockReturnValueOnce(new Promise<void>((resolve) => (done = resolve)));
  await submit(view.form);
  // Back to the first name: no longer a change to the form, but one to what was just saved.
  await fill(view.field("name"), "Mira");
  await act(async () => done());
  expect(replace).not.toHaveBeenCalled();
  expect(alert(view)).toContain("except for what you changed since");
  mutations.update.mockResolvedValue(undefined);
  await submit(view.form);
  expect(mutations.update).toHaveBeenLastCalledWith(mira, { name: "Mira" }, { name: "Mira Vance" });
  expect(replace).toHaveBeenCalledTimes(1);
});

it("retries a new contact in the same document, and its labels alone once it is saved", async () => {
  env.groups = [{ url: `${BOOK}groups/family.ttl`, data: { name: "Family", members: [] } }];
  const view = await editor(375);
  await fill(view.field("name"), "Mira");
  await act(async () => view.form.querySelector<HTMLInputElement>('[type="checkbox"]')?.click());
  mutations.create.mockRejectedValueOnce(new Error("no"));
  await submit(view.form);
  mutations.setLabel.mockRejectedValueOnce(new Error("no"));
  await submit(view.form);
  const urls = mutations.create.mock.calls.map(([, url]) => url);
  expect(urls).toHaveLength(2);
  expect(urls[0]).toBe(urls[1]);
  expect(replace).not.toHaveBeenCalled();
  expect(alert(view)).toContain("The contact is saved, but its labels aren't");
  mutations.setLabel.mockResolvedValue(undefined);
  mutations.update.mockResolvedValue(undefined);
  await submit(view.form);
  expect(mutations.create).toHaveBeenCalledTimes(2);
  expect(mutations.setLabel).toHaveBeenLastCalledWith(
    `${urls[0]}#this`,
    `${BOOK}groups/family.ttl#this`,
    true,
  );
  expect(replace).toHaveBeenCalledTimes(1);
});

const theirs: ContactData = { name: "Mira", note: "From my phone", phones: ["tel:12345"] };
it("shows both values on a retried add, then saves only my chosen changes", async () => {
  const view = await editor(375);
  await fill(view.field("name"), "Mira");
  await fill(view.field("note"), "First draft");
  mutations.create.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await submit(view.form);
  const url = mutations.create.mock.calls[0]?.[1] as string;
  await fill(view.field("note"), "My new note");
  mutations.create.mockRejectedValueOnce(
    new EditConflictError(["note"], theirs, { url, base: { name: "Mira", note: "First draft" } }),
  );
  await submit(view.form);
  const dialog = document.querySelector('[role="alertdialog"]');
  expect(dialog?.textContent).toContain("Yours: My new note");
  expect(dialog?.textContent).toContain("Changed elsewhere: From my phone");
  expect(replace).not.toHaveBeenCalled();
  await click(dialogButton("Save mine"));
  await settled();
  expect(mutations.update).toHaveBeenCalledWith(
    `${url}#this`,
    { note: "My new note" },
    expect.objectContaining({ note: "From my phone" }),
  );
  expect(mutations.create).toHaveBeenCalledTimes(2);
  expect(replace).toHaveBeenCalledOnce();
});
async function conflicted() {
  env.contact = person("mira", { name: "Mira", note: "Old" });
  const view = await editor(375, "mira");
  await fill(view.field("note"), "Mine");
  mutations.update.mockRejectedValueOnce(new EditConflictError(["note"], theirs));
  await submit(view.form);
  const dialog = document.querySelector('[role="alertdialog"]');
  expect(dialog?.textContent).toContain("Yours: Mine");
  expect(dialog?.textContent).toContain("Changed elsewhere: From my phone");
  expect(replace).not.toHaveBeenCalled();
  mutations.update.mockResolvedValue(undefined);
  return view;
}

// A field changed on another device while the form was open used to be overwritten silently.
it("asks which to keep when a field was changed elsewhere, and saves mine over it", async () => {
  await conflicted();
  await click(dialogButton("Save mine"));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  expect(mutations.update).toHaveBeenLastCalledWith(
    mira,
    { note: "Mine" },
    { name: "Mira", note: "From my phone" },
  );
  expect(replace).toHaveBeenCalledTimes(1);
});

it("takes the other version into the form, which stays open", async () => {
  const view = await conflicted();
  await click(dialogButton("Use the other version"));
  expect(view.field("note").value).toBe("From my phone");
  expect(replace).not.toHaveBeenCalled();
  // The note the form opened with is a change again.
  await fill(view.field("note"), "Old");
  await submit(view.form);
  expect(mutations.update).toHaveBeenLastCalledWith(
    mira,
    { note: "Old" },
    { name: "Mira", note: "From my phone" },
  );
});

it("changes nothing when the person goes back to editing", async () => {
  const view = await conflicted();
  await click(dialogButton("Keep editing"));
  expect(view.field("note").value).toBe("Mine");
  expect(mutations.update).toHaveBeenCalledTimes(1);
  await submit(view.form);
  expect(mutations.update).toHaveBeenLastCalledWith(
    mira,
    { note: "Mine" },
    { name: "Mira", note: "Old" },
  );
});

it.each([
  375, 1280,
])("keeps one version per detail and the rest of the draft at %spx", async (width) => {
  env.contact = person("mira", { name: "Mira", organization: "Old", note: "First" });
  const view = await editor(width, "mira");
  await fill(view.field("organization"), "Mine");
  await fill(view.field("note"), "My words");
  await fill(view.field("jobTitle"), "Writer");
  mutations.update.mockRejectedValueOnce(
    new EditConflictError(["organization", "note"], { ...theirs, organization: "Phone" }),
  );
  await submit(view.form);
  const radios = [
    ...document.querySelectorAll<HTMLInputElement>('[role="alertdialog"] input[type="radio"]'),
  ];
  expect(radios.map((radio) => radio.parentElement?.textContent)).toEqual([
    "Yours: Mine",
    "Changed elsewhere: Phone",
    "Yours: My words",
    "Changed elsewhere: From my phone",
  ]);
  await act(async () => radios[1]?.click());
  expect(dialogButton("Save choices").disabled).toBe(true);
  await act(async () => radios[2]?.click());
  expect(dialogButton("Save choices").disabled).toBe(false);
  await click(dialogButton("Save choices"));
  await settled();
  expect(mutations.update).toHaveBeenLastCalledWith(
    mira,
    { jobTitle: "Writer", note: "My words" },
    { name: "Mira", organization: "Phone", note: "From my phone" },
  );
  expect(replace).toHaveBeenCalledOnce();
});

it("compares the latest typing after an edit collides during a slow save", async () => {
  env.contact = person("mira", { name: "Mira", note: "Old" });
  const view = await editor(375, "mira");
  await fill(view.field("note"), "Mine");
  const pending = Promise.withResolvers<void>();
  mutations.update.mockReturnValueOnce(pending.promise);
  await submit(view.form);
  await fill(view.field("note"), "Still typing");
  const error = new EditConflictError(["note"], theirs);
  await act(async () => pending.reject(error));
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  expect(alert(view)).toContain("compare your latest changes");
  expect(view.field("note").value).toBe("Still typing");
  mutations.update.mockRejectedValueOnce(error);
  await submit(view.form);
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
    "Yours: Still typing",
  );
  await click(dialogButton("Save mine"));
  await settled();
  expect(mutations.update).toHaveBeenLastCalledWith(
    mira,
    { note: "Still typing" },
    { name: "Mira", note: "From my phone" },
  );
});

it("keeps an accepted note exactly as the other device saved it", async () => {
  const note = "  Keep the indentation\nSecond line  ";
  env.contact = person("mira", { name: "Mira", note: "Old" });
  const view = await editor(375, "mira");
  await fill(view.field("note"), "From here");
  await fill(view.field("jobTitle"), "Guide");
  mutations.update.mockRejectedValueOnce(new EditConflictError(["note"], { name: "Mira", note }));
  await submit(view.form);
  await click(dialogButton("Use the other version"));
  expect(view.field("note").value).toBe(note);
  await submit(view.form);
  expect(mutations.update).toHaveBeenLastCalledWith(
    mira,
    { jobTitle: "Guide" },
    { name: "Mira", note },
  );
});

it("doesn't send a birthday taken from elsewhere back over a later change", async () => {
  env.contact = person("mira", { name: "Mira", birthday: "1990-04-21" });
  const view = await editor(375, "mira");
  await fill(part("year"), "1991");
  await fill(view.field("note"), "Keep this");
  mutations.update.mockRejectedValueOnce(
    new EditConflictError(["birthday"], { name: "Mira", birthdayMonthDay: "--04-22" }),
  );
  await submit(view.form);
  await click(dialogButton("Use the other version"));
  expect(part("year").value).toBe("");
  expect(part("day").value).toBe("22");
  await submit(view.form);
  expect(mutations.update).toHaveBeenLastCalledWith(
    mira,
    { note: "Keep this" },
    { name: "Mira", birthdayMonthDay: "--04-22" },
  );
});

it("keeps the form when the contact is deleted or can't be read meanwhile", async () => {
  env.contact = person("mira", { name: "Mira" });
  const view = await editor(375, "mira");
  await fill(view.field("name"), "Mira Vance");
  for (const change of [
    { status: "loading" },
    { status: "error" },
    { status: "ready", contact: undefined },
  ]) {
    Object.assign(env, change);
    await view.render(h(ContactEditor, { contactRef: "mira" }));
    expect(view.field("name").isConnected).toBe(true);
    expect(view.field("name").value).toBe("Mira Vance");
  }
  expect(alert(view)).toContain("This contact was deleted");
});

it.each([
  375, 1280,
])("saves a copy only when asked after a deletion, even if the old card returns at %spx", async (width) => {
  const original = person("mira", {
    name: "Mira",
    note: "Old",
    emails: ["mailto:mira@example.org"],
    birthdayMonthDay: "--05-17",
  });
  const group = { url: `${BOOK}groups/family.ttl`, data: { name: "Family", members: [mira] } };
  env.contact = original;
  env.groups = [group];
  const view = await editor(width, "mira");
  await fill(view.field("note"), "Keep these directions");
  env.contact = undefined;
  env.groups = [{ ...group, data: { name: "Family", members: [] } }];
  await view.render(h(ContactEditor, { contactRef: "mira" }));
  await submit(view.form);
  expect(mutations.update).not.toHaveBeenCalled();
  expect(mutations.create).not.toHaveBeenCalled();
  mutations.create.mockRejectedValueOnce(new ContactsWriteError(403, BOOK, null));
  await click(view.button("Save as new contact"));
  expect(alert(view)).toContain("You don't have access");
  expect(view.field("note").value).toBe("Keep these directions");
  const url = mutations.create.mock.calls[0]?.[1];
  expect(url).toMatch(/\/people\/[\da-f-]+\.ttl$/);
  expect(url).not.toBe(original.url);
  env.contact = original;
  await view.render(h(ContactEditor, { contactRef: "mira" }));
  await submit(view.form);
  expect(mutations.update).not.toHaveBeenCalled();
  expect(mutations.create).toHaveBeenLastCalledWith(
    expect.objectContaining({
      name: "Mira",
      note: "Keep these directions",
      emails: ["mailto:mira@example.org"],
      birthdayMonthDay: "--05-17",
    }),
    url,
  );
  expect(mutations.setLabel).toHaveBeenCalledExactlyOnceWith(
    `${url}#this`,
    `${group.url}#this`,
    true,
  );
  expect(replace).toHaveBeenCalledOnce();
});

it("asks before discarding a change back to the original name during Save", async () => {
  env.contact = person("mira", { name: "Mira" });
  const view = await editor(375, "mira");
  await fill(view.field("name"), "Mira Vance");
  const pending = Promise.withResolvers<void>();
  mutations.update.mockReturnValueOnce(pending.promise);
  await submit(view.form);
  await fill(view.field("name"), "Mira");
  await act(async () => pending.resolve());
  await click(view.button("Cancel"));
  await click(dialogButton("Keep editing"));
  expect(replace).not.toHaveBeenCalled();
  expect(view.field("name").value).toBe("Mira");
});

it("renames a contact that holds an unusual number and email", async () => {
  env.contact = person("mira", {
    name: "Mira",
    phones: ["tel:0123 456"],
    emails: ["mailto:mira@intranet"],
  });
  const view = await editor(375, "mira");
  await fill(view.field("name"), "Mira Vance");
  mutations.update.mockResolvedValue(undefined);
  await submit(view.form);
  expect(mutations.update).toHaveBeenCalledWith(mira, { name: "Mira Vance" }, env.contact?.data);
});

describe("the photo", () => {
  const Old = `${BOOK}photos/11111111-2222-3333-4444-555555555555.jpg`;
  const New = `${BOOK}photos/66666666-7777-8888-9999-000000000000.jpg`;
  const file = (start = "\xff\xd8\xff\xe0", name = "me.jpg") =>
    new File([Uint8Array.from(start, (char) => char.charCodeAt(0))], name, { type: "image/jpeg" });
  const drawn: number[][] = [];
  const bitmap = { width: 400, height: 200, close: vi.fn() };
  beforeEach(() => {
    drawn.length = 0;
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:photo");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => bitmap),
    );
    const canvas = window.HTMLCanvasElement.prototype;
    vi.spyOn(canvas, "getContext").mockReturnValue({
      fillRect() {},
      drawImage: (_image: unknown, ...area: number[]) => void drawn.push(area),
    } as unknown as RenderingContext);
    vi.spyOn(canvas, "toBlob").mockImplementation((done) => done(file()));
  });
  afterEach(() => vi.restoreAllMocks());
  const pick = async (view: Awaited<ReturnType<typeof editor>>, picture = file()) => {
    const input = view.form.querySelector<HTMLInputElement>('input[type="file"]:not([capture])');
    Object.defineProperty(input, "files", { configurable: true, value: [picture] });
    await act(async () => {
      input?.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  };
  const dialogButton = (text: string) =>
    [...document.querySelectorAll<HTMLButtonElement>(".con-crop button")].find(
      (button) => button.textContent === text,
    ) as HTMLButtonElement;
  const text = (view: Awaited<ReturnType<typeof editor>>) =>
    view.form.querySelector(".con-photo")?.textContent ?? "";

  it("is chosen, placed in a square and stored only when the contact is saved", async () => {
    env.contact = person("mira", { name: "Mira", photo: Old });
    const view = await editor(375, "mira");
    // A photo kept here has no address worth showing.
    expect(view.field("photo")).toBeNull();
    expect(text(view)).toContain("Change photo");
    expect(view.form.querySelector("input[capture]")).not.toBeNull();
    await pick(view);
    expect(drawn.at(-1)?.slice(0, 4)).toEqual([100, 0, 200, 200]);
    const square = document.querySelector(".con-crop-square") as HTMLCanvasElement;
    await act(async () => {
      square.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(drawn.at(-1)?.slice(0, 4)).toEqual([110, 0, 200, 200]);
    await click(dialogButton("Use photo"));
    expect(document.querySelector(".con-crop")).toBeNull();
    // No button in the page opened the dialog, so the keyboard goes back to Change photo.
    await settled();
    expect((document.activeElement as HTMLInputElement).type).toBe("file");
    expect(bitmap.close).toHaveBeenCalled();
    expect(mutations.savePhoto).not.toHaveBeenCalled();
    mutations.savePhoto.mockResolvedValue(New);
    mutations.update.mockRejectedValueOnce(new Error("no")).mockResolvedValue(undefined);
    await submit(view.form);
    // Trying again uses the photo that is already stored.
    await submit(view.form);
    expect(mutations.savePhoto).toHaveBeenCalledTimes(1);
    expect(mutations.update).toHaveBeenLastCalledWith(mira, { photo: New }, env.contact?.data);
    expect(replace).toHaveBeenCalledTimes(1);
    await view.unmount();
    expect(mutations.discardPhoto).not.toHaveBeenCalled();
  });
  it("goes with a new contact, and is deleted when the contact isn't saved after all", async () => {
    const view = await editor(375);
    await fill(view.field("name"), "Mira");
    await pick(view);
    await click(dialogButton("Use photo"));
    mutations.savePhoto.mockResolvedValue(New);
    mutations.create.mockRejectedValue(new Error("no"));
    await submit(view.form);
    expect(mutations.create).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Mira", photo: New }),
      expect.any(String),
    );
    await view.unmount();
    expect(mutations.discardPhoto).toHaveBeenCalledWith(New);
  });
  it("is removed on its own, and the address of one elsewhere can be typed instead", async () => {
    env.contact = person("mira", { name: "Mira", photo: Old });
    const view = await editor(375, "mira");
    await click(view.button("Remove photo"));
    expect((document.activeElement as HTMLInputElement).type).toBe("file");
    expect(text(view)).toContain("Choose a photo");
    expect(view.field("photo")).toBeNull();
    await click(view.button("Use a link to a photo"));
    expect(view.field("photo").value).toBe("");
    mutations.update.mockResolvedValue(undefined);
    await submit(view.form);
    expect(mutations.update).toHaveBeenCalledWith(mira, { photo: undefined }, env.contact?.data);
  });
  it("says why a file can't be used, and changes nothing when placing it is cancelled", async () => {
    const view = await editor(375);
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => Promise.reject(new Error("not a picture"))),
    );
    await pick(view, file("hello"));
    expect(text(view)).toContain("That file can't be used as a photo.");
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => bitmap),
    );
    await pick(view);
    expect(text(view)).not.toContain("can't be used");
    await click(dialogButton("Cancel"));
    expect(text(view)).toContain("Choose a photo");
  });
});

describe("labels named while a contact is being made", () => {
  const Family = "https://alice.demo.pod/contacts/groups/family.ttl";
  const enter = (input: HTMLInputElement) =>
    act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
    });
  const box = (form: HTMLFormElement) => form.querySelector("#con-new-label") as HTMLInputElement;
  const choices = (form: HTMLFormElement, name: string) =>
    [...form.querySelectorAll<HTMLInputElement>('.con-label-option input[type="checkbox"]')].filter(
      (input) => input.parentElement?.textContent === name,
    );

  it("does not make or apply a label unticked while the contact is being saved", async () => {
    const view = await editor(390);
    await fill(view.field("name"), "Mira");
    await fill(box(view.form), "Choir");
    const pending = Promise.withResolvers<string>();
    mutations.create.mockReturnValueOnce(pending.promise);
    await submit(view.form);
    const choir = choices(view.form, "Choir")[0] as HTMLInputElement;
    expect(choir.checked).toBe(true);
    await act(() => choir.click());
    expect(choices(view.form, "Choir")).toHaveLength(0);
    await act(() => pending.resolve(mira));
    expect(mutations.createLabel).not.toHaveBeenCalled();
    expect(mutations.setLabel).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalledOnce();
  });

  it("holds just the label being created and lets a later one be unticked", async () => {
    const view = await editor(1280);
    await fill(view.field("name"), "Mira");
    await fill(box(view.form), "Choir");
    await enter(box(view.form));
    await fill(box(view.form), "Work");
    const pending = Promise.withResolvers<string>();
    mutations.createLabel.mockReturnValueOnce(pending.promise);
    await submit(view.form);
    // The controller also shows its proposed label in the book during the request.
    const url = `${BOOK}groups/choir.ttl`;
    env.groups = [{ url, data: { name: "Choir", members: [] } }];
    await view.render(h(ContactEditor));
    expect(choices(view.form, "Choir")).toHaveLength(1);
    const choir = choices(view.form, "Choir")[0] as HTMLInputElement;
    expect(choir.disabled).toBe(true);
    await act(() => choir.click());
    expect(choir.checked).toBe(true);
    await act(() => choices(view.form, "Work")[0]?.click());
    await act(() => pending.resolve(`${url}#this`));
    expect(mutations.createLabel.mock.calls).toEqual([["Choir"]]);
    expect(mutations.setLabel.mock.calls).toEqual([[expect.any(String), `${url}#this`, true]]);
    expect(replace).toHaveBeenCalledOnce();
  });

  it("allows a refused label to be unticked before retrying", async () => {
    const view = await editor(390);
    await fill(view.field("name"), "Mira");
    await fill(box(view.form), "Choir");
    mutations.createLabel.mockRejectedValueOnce(new Error("refused"));
    await submit(view.form);
    const choir = choices(view.form, "Choir")[0] as HTMLInputElement;
    expect(choir.disabled).toBe(false);
    await act(() => choir.click());
    await submit(view.form);
    expect(mutations.createLabel).toHaveBeenCalledOnce();
    expect(mutations.setLabel).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalledOnce();
  });

  it("makes them when the contact is saved, and chooses the one there is", async () => {
    env.groups = [{ url: Family, data: { name: "Family", members: [] } }];
    const view = await editor(1280);
    expect(document.activeElement).toBe(view.field("name"));
    await fill(view.field("name"), "Hazel");
    for (const name of ["family", "Choir", "choir"]) {
      await fill(box(view.form), name);
      await enter(box(view.form));
      expect(box(view.form).value).toBe("");
    }
    expect(mutations.create).not.toHaveBeenCalled();
    await submit(view.form);
    const id = `${mutations.create.mock.calls[0]?.[1]}#this`;
    expect(mutations.createLabel.mock.calls).toEqual([["Choir"]]);
    expect(mutations.setLabel.mock.calls).toEqual([
      [id, `${Family}#this`, true],
      [id, "https://alice.demo.pod/contacts/groups/Choir.ttl#this", true],
    ]);
    expect(replace).toHaveBeenCalledOnce();
  });

  it("takes a name that was typed but not added", async () => {
    const view = await editor(390);
    await fill(view.field("name"), "Hazel");
    await act(async () => box(view.form).focus());
    await fill(box(view.form), "Work");
    await act(async () => view.field("name").focus());
    await submit(view.form);
    expect(mutations.createLabel.mock.calls).toEqual([["Work"]]);
  });

  it.each([
    "Choir",
    "family",
  ])("saves %s straight from New label with the phone keyboard open", async (label) => {
    env.groups = [{ url: Family, data: { name: "Family", members: [] } }];
    env.contact = person("mira", { name: "Mira" });
    const view = await editor(390, "mira");
    const input = box(view.form);
    await act(async () => input.focus());
    await fill(input, ` ${label} `);
    document.documentElement.setAttribute("data-phone-keyboard", "");
    try {
      const save = view.button("Save contact");
      expect(
        save.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true })),
      ).toBe(false);
      expect(document.activeElement).toBe(input);
      await click(save);
      await settled();
      const known = label === "family";
      expect(mutations.createLabel.mock.calls).toEqual(known ? [] : [["Choir"]]);
      expect(mutations.setLabel.mock.calls).toEqual([
        [mira, known ? `${Family}#this` : `${BOOK}groups/Choir.ttl#this`, true],
      ]);
      expect(replace).toHaveBeenCalledOnce();
    } finally {
      document.documentElement.removeAttribute("data-phone-keyboard");
    }
  });

  it("asks before discarding a label-only edit while New label still has focus", async () => {
    env.contact = person("mira", { name: "Mira" });
    const view = await editor(390, "mira");
    await act(async () => box(view.form).focus());
    await fill(box(view.form), "Choir");
    await click(view.button("Cancel"));
    expect(replace).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
      "Discard changes?",
    );
    await click(dialogButton("Keep editing"));
    expect(view.form.textContent + box(view.form).value).toContain("Choir");
  });

  it("keeps an invalid pending label for correction on Save", async () => {
    const view = await editor(390);
    await fill(view.field("name"), "Mira");
    await fill(box(view.form), "Starred");
    await submit(view.form);
    expect(mutations.create).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(box(view.form));
    expect(box(view.form).getAttribute("aria-invalid")).toBe("true");
    expect(box(view.form).value).toBe("Starred");
    expect(replace).not.toHaveBeenCalled();
  });

  it("keeps a label started during a save for the next try", async () => {
    const view = await editor(390);
    await fill(view.field("name"), "Mira");
    const pending = Promise.withResolvers<string>();
    mutations.create.mockReturnValueOnce(pending.promise);
    await submit(view.form);
    await fill(box(view.form), "Work");
    await act(async () => pending.resolve(mira));
    expect(replace).not.toHaveBeenCalled();
    expect(box(view.form).value).toBe("Work");
    await submit(view.form);
    expect(mutations.createLabel.mock.calls).toEqual([["Work"]]);
    expect(replace).toHaveBeenCalledOnce();
  });

  it("refuses the name the stars use, and says what to do instead", async () => {
    const view = await editor(1280);
    await fill(box(view.form), "Starred");
    await enter(box(view.form));
    expect(box(view.form).getAttribute("aria-invalid")).toBe("true");
    expect(view.form.querySelector("#con-new-label-error")?.textContent).toBe(
      "Use the star on their card for this.",
    );
    expect(box(view.form).value).toBe("Starred");
  });

  it("makes only the labels that are missing when a save is tried again", async () => {
    const view = await editor(1280);
    await fill(view.field("name"), "Hazel");
    for (const name of ["Choir", "Work"]) {
      await fill(box(view.form), name);
      await enter(box(view.form));
    }
    mutations.createLabel
      .mockImplementationOnce(
        async (name) => `https://alice.demo.pod/contacts/groups/${name}.ttl#this`,
      )
      .mockRejectedValueOnce(new Error("refused"));
    await submit(view.form);
    expect(view.form.textContent).toContain(
      "The contact is saved, but its labels aren't. Try again.",
    );
    expect(replace).not.toHaveBeenCalled();
    await submit(view.form);
    expect(mutations.create).toHaveBeenCalledOnce();
    expect(mutations.createLabel.mock.calls.map(([name]) => name)).toEqual([
      "Choir",
      "Work",
      "Work",
    ]);
    expect(mutations.setLabel).toHaveBeenCalledTimes(2);
    expect(replace).toHaveBeenCalledOnce();
  });
});
