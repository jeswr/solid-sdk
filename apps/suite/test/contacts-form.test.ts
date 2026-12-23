// AUTHORED-BY Codex GPT-6.1-Sol
import { createElement, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { act, click, h, mount } from "./drive-ui-dom";

const env = vi.hoisted(() => ({
  params: "",
  contact: undefined as { url: string; data: Record<string, unknown> } | undefined,
  people: [] as { url: string; data: Record<string, unknown> }[],
  groups: [] as { url: string; data: { name: string; members: string[] } }[],
}));
const mutations = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), setLabel: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(env.params),
}));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: { children: ReactNode; href: string }) =>
    createElement("a", props, children),
}));
vi.mock("../src/apps/contacts/state/contacts-context", () => ({
  useContact: (ref: string) => ({
    ...(ref ? { contact: env.contact } : {}),
    status: "ready",
    book: { url: "https://alice.demo.pod/contacts/book.ttl" },
    data: { people: env.people, groups: env.groups },
  }),
  useContactMutations: () => mutations,
}));

import { ContactEditor } from "../src/apps/contacts/components/contact-form";

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(env, { params: "", contact: undefined, people: [], groups: [] });
  vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
  vi.stubGlobal("DocumentFragment", window.DocumentFragment);
});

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
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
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
  expect(document.activeElement).toBe(view.field("emails.1.value"));
  await fill(view.field("emails.1.value"), "draft@example.org");
  await submit(view.form);
  expect(document.activeElement).toBe(view.field("phones.1.value"));
  await fill(view.field("phones.1.value"), "+1 202 555 0193");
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
  expect(view.field("birthday").type).toBe("date");
  expect(view.form.querySelector('label[for="con-birthday"]')?.textContent).toBe("Birthday");
  expect(view.form.querySelector('label[for="con-photo"]')?.textContent).toBe("Photo address");
  await fill(view.field("name"), "Dated");
  await fill(view.field("photo"), "http://img.example/p.jpg");
  await submit(view.form);
  expect(document.activeElement).toBe(view.field("photo"));
  expect(mutations.create).not.toHaveBeenCalled();
  await fill(view.field("birthday"), "1990-04-21");
  await fill(view.field("photo"), "https://img.example/p.jpg");
  mutations.create.mockResolvedValue(undefined);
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
  mutations.create.mockResolvedValue(undefined);
  await submit(view.form);
  expect(mutations.create).toHaveBeenCalledWith(
    {
      name: "Bram Kerst",
      emails: ["mailto:bram@example.org"],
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
  const view = await editor(375);
  expect(view.form.textContent).not.toContain("country code");
  await fill(view.field("name"), "Mira");
  await fill(view.field("phones.0.value"), "0161 496 0000");
  const help = document.getElementById("con-phones.0.value-help");
  expect(help?.textContent).toBe("Will be saved as +441614960000");
  expect(view.field("phones.0.value").getAttribute("aria-describedby")).toBe(help?.id);
  mutations.create.mockResolvedValue(undefined);
  await submit(view.form);
  expect(mutations.create).toHaveBeenCalledWith(
    expect.objectContaining({ phones: ["tel:+441614960000"] }),
    expect.any(String),
  );
});

it("explains the country code only once a number needs it", async () => {
  vi.spyOn(navigator, "language", "get").mockReturnValue("pt-PT");
  const view = await editor(375);
  await fill(view.field("name"), "Mira");
  await fill(view.field("phones.0.value"), "912 345 678");
  await submit(view.form);
  expect(view.form.textContent).toContain("Start with + and the country code");
  expect(mutations.create).not.toHaveBeenCalled();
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
