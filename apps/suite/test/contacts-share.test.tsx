// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import decodeQR from "qr/decode.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, click, deferred, h, mount } from "./drive-ui-dom";

const env = vi.hoisted(() => ({
  session: {
    webId: "https://me.example/card#me",
    displayName: "Me Myself",
    active: vi.fn(() => true),
  },
  readProfile: vi.fn(),
  saveBlob: vi.fn(),
  toast: Object.assign(vi.fn(), { error: vi.fn() }),
}));
vi.mock("@/lib/session/pod-session", () => ({
  usePodSessionState: () => ({ status: "ready", session: env.session }),
}));
vi.mock("@/lib/profile/display-name", () => ({ readProfile: env.readProfile }));
vi.mock("@/lib/native/save-file", () => ({ saveBlob: env.saveBlob }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<object>()),
  toast: env.toast,
}));

import { Contact } from "@jeswr/solid-task-model/contacts";
import { DataFactory, Store } from "n3";
import { ContactShare, ShareMine } from "../src/apps/contacts/components/contact-share";
import { previewContacts, readContacts } from "../src/apps/contacts/lib/import-export";
import type { ContactData, Snapshot } from "../src/apps/contacts/lib/model";
import {
  codeText,
  MOST_BYTES,
  sharedContact,
  shareOptions,
} from "../src/apps/contacts/lib/share-card";
import { qrPath } from "../src/apps/forms/lib/qr";

const zoe: ContactData = {
  name: "Zoë van der Berg",
  phones: ["tel:+12025550101", "tel:+12025550142;ext=12", "tel:*100%23"],
  phoneTypes: {
    "tel:+12025550101": ["mobile"],
    "tel:+12025550142;ext=12": ["work", "fax"],
    "tel:*100%23": [],
  },
  emails: ["mailto:zoe@example.org", "mailto:z@work.example"],
  emailTypes: { "mailto:zoe@example.org": [], "mailto:z@work.example": ["work"] },
  websites: ["https://zoe.example/a,b;c?d=e"],
  organization: "Berg; Søn, Ltd",
  jobTitle: "Head of R&D, Europe",
  webId: "https://zoe.example/profile/card#me",
  birthday: "1980-01-02",
  addresses: [
    {
      street: "Flat 2; rear\n10 High Street",
      locality: "Leeds",
      postalCode: "LS1 1AA",
      kind: "home",
    },
    { locality: "Antwerpen", country: "BE" },
  ],
  note: "Owes me a book",
  photo: "https://zoe.example/me.jpg",
  created: new Date("2026-01-01T00:00:00Z"),
};
const everything = (data: ContactData) =>
  sharedContact(data, new Set(shareOptions(data).map(({ key }) => key)));
const usual = (data: ContactData) =>
  sharedContact(
    data,
    new Set(shareOptions(data).flatMap(({ key, usual }) => (usual ? [key] : []))),
  );
const textOf = (data: ContactData) => {
  const result = codeText(data);
  if ("problem" in result) throw new Error(result.problem);
  return result.text;
};
const imported = (text: string) => {
  const { rows, skipped } = previewContacts(readContacts(text), []);
  expect([rows.length, skipped, rows[0]?.warnings]).toEqual([1, 0, []]);
  // The import gives an empty list for what a card doesn't say.
  return Object.fromEntries(
    Object.entries(rows[0]?.data ?? {}).filter(
      ([, value]) => value !== undefined && !(Array.isArray(value) && !value.length),
    ),
  );
};
/** What a camera reads: the drawn squares as a picture, eight pixels each, through a decoder. */
function scan(size: number, path: string): string {
  const scale = 8;
  const width = size * scale;
  const data = new Uint8Array(width * width * 4).fill(255);
  for (const [, x, y] of path.matchAll(/M(\d+) (\d+)h1v1h-1z/g))
    for (let row = Number(y) * scale; row < (Number(y) + 1) * scale; row++)
      for (let column = Number(x) * scale; column < (Number(x) + 1) * scale; column++)
        data.fill(0, (row * width + column) * 4, (row * width + column) * 4 + 3);
  return decodeQR({ width, height: width, data });
}

describe("what can be shared of a contact", () => {
  it("offers every detail, with addresses and the birthday off, and never the note or photo", () => {
    expect(shareOptions(zoe).map(({ key, usual }) => [key, usual])).toEqual([
      ["phones:tel:+12025550101", true],
      ["phones:tel:+12025550142;ext=12", true],
      ["phones:tel:*100%23", true],
      ["emails:mailto:zoe@example.org", true],
      ["emails:mailto:z@work.example", true],
      ["websites:https://zoe.example/a,b;c?d=e", true],
      ["organization", true],
      ["webId", true],
      ["birthday", false],
      ["addresses:0", false],
      ["addresses:1", false],
    ]);
    expect(shareOptions({ name: "Bo" })).toEqual([]);
    expect(shareOptions({ name: "Bo", jobTitle: "Baker", webId: "not a link" })).toEqual([
      { key: "organization", usual: true, field: "organization", jobTitle: "Baker" },
    ]);
  });
  it("keeps only what is ticked", () => {
    expect(sharedContact(zoe, new Set())).toEqual({ name: zoe.name });
    expect(sharedContact(zoe, new Set(["phones:tel:+12025550142;ext=12", "addresses:1"]))).toEqual({
      name: zoe.name,
      phones: ["tel:+12025550142;ext=12"],
      phoneTypes: { "tel:+12025550142;ext=12": ["work", "fax"] },
      addresses: [{ locality: "Antwerpen", country: "BE" }],
    });
    const { note, photo, created, ...rest } = zoe;
    expect(everything(zoe)).toEqual(rest);
    expect(usual(zoe)).not.toHaveProperty("birthday");
    expect(usual(zoe)).not.toHaveProperty("addresses");
    expect(everything({ name: "Bo", jobTitle: "Baker", birthdayMonthDay: "--02-29" })).toEqual({
      name: "Bo",
      jobTitle: "Baker",
      birthdayMonthDay: "--02-29",
    });
    expect(everything({ name: "Bo", organization: "Bakery" })).toEqual({
      name: "Bo",
      organization: "Bakery",
    });
  });

  it.each<ContactData>([
    { name: "Work LTD", organization: "Work Ltd" },
    { name: "Pilot", jobTitle: "Pilot" },
    { name: "  MAILTO:Alice@Example.org ", emails: ["mailto:alice@example.org"] },
    { name: "020 7946 0123 ext. 12", phones: ["tel:+442079460123;ext=12"] },
    { name: "tel:*100%23", phones: ["tel:*100%23"] },
    { name: "example.org", websites: ["https://example.org/"] },
    { name: "https://example.org/me", webId: "https://example.org/me" },
    { name: "2000-01-11", birthday: "2000-01-11" },
    { name: "--01-11", birthdayMonthDay: "--01-11" },
    { name: "1 Cow Lane", addresses: [{ street: "1 Cow Lane", kind: "home" }] },
  ])("requires a different name when $name repeats a detail left out", (data) => {
    expect(sharedContact(data, new Set(), "GB").name).toBe("");
    expect(everything(data).name).toBe(data.name);
    expect(sharedContact({ ...data, name: "Ali" }, new Set())).toEqual({ name: "Ali" });
  });
});

describe("the text in the code", () => {
  it("is a version 3 card with the name in parts, loud types and whole lines", () => {
    const lines = textOf(everything(zoe)).split("\r\n");
    expect(lines).toEqual([
      "BEGIN:VCARD",
      "VERSION:3.0",
      "FN:Zoë van der Berg",
      "N:Berg;Zoë van der;;;",
      "EMAIL:zoe@example.org",
      "EMAIL;TYPE=WORK:z@work.example",
      "TEL;TYPE=CELL:+12025550101",
      "TEL;TYPE=WORK,FAX:+12025550142 ext. 12",
      "TEL:*100#",
      "URL;TYPE=webid:https://zoe.example/profile/card#me",
      "URL:https://zoe.example/a,b;c?d=e",
      "ADR;TYPE=HOME:;;Flat 2\\; rear,10 High Street;Leeds;;LS1 1AA;",
      "ADR:;;;Antwerpen;;;BE",
      "BDAY:1980-01-02",
      "ORG:Berg\\; Søn\\, Ltd",
      "TITLE:Head of R&D\\, Europe",
      "END:VCARD",
      "",
    ]);
  });
  it.each<[string, ContactData]>([
    ["everything", everything(zoe)],
    ["the usual", usual(zoe)],
    ["only a name", { name: "Cher" }],
    ["a name with a title after it", { name: "Amir Vale , PhD" }],
    ["a company", { name: "Berg, Ltd", organization: "Berg, Ltd" }],
    ["a day without a year", { name: "Bo", birthdayMonthDay: "--02-29" }],
    [
      "a line longer than files fold at",
      { name: "Bo", websites: [`https://bo.example/${"long/".repeat(30)}`] },
    ],
  ])("comes back through import as it was: %s", (_, contact) => {
    const { emailTypes, phoneTypes, ...rest } = contact;
    const text = textOf(contact);
    expect(text).not.toMatch(/\n[ \t]/);
    expect(imported(text)).toEqual({
      ...rest,
      ...(emailTypes && { emailTypes }),
      ...(phoneTypes && { phoneTypes }),
    });
  });
  it("gives a company no last name", () => {
    expect(textOf({ name: "Berg Ltd", organization: "Berg Ltd" })).toContain("\r\nN:;;;;\r\n");
  });
  it("says so when it is too much, counting bytes, and when something can't be written", () => {
    const room = MOST_BYTES - new TextEncoder().encode(textOf({ name: "é" })).length;
    // The name is in the card twice.
    const longest = { name: `é${"é".repeat(Math.floor(room / 4))}` };
    expect(new TextEncoder().encode(textOf(longest)).length).toBeGreaterThan(MOST_BYTES - 4);
    expect(codeText({ name: `${longest.name}é` })).toEqual({
      problem: expect.stringMatching(/too much for one code/),
    });
    expect(codeText({ name: "Bo", websites: ["no address"] })).toEqual({
      problem: expect.stringMatching(/can't be put in a code/),
    });
  });
  it("is what a camera reads from the drawn code, at the usual size and the largest", () => {
    for (const contact of [everything(zoe), { name: "Zoë ".repeat(50).trim() }]) {
      const text = textOf(contact);
      const { size, path } = qrPath(text);
      expect(scan(size, path)).toBe(text);
    }
  });
});

const dialog = () => document.querySelector<HTMLElement>("[role=dialog]") as HTMLElement;
const box = (words: string) => {
  const label = [...dialog().querySelectorAll("label")].find((l) => l.textContent?.includes(words));
  return label?.querySelector("input") as HTMLInputElement;
};
const button = (name: string) =>
  [...dialog().querySelectorAll("button")].find((b) => b.textContent === name) as HTMLElement;
const drawn = () => {
  const svg = dialog().querySelector("svg[role=img]");
  if (!svg) return undefined;
  const size = Number(svg.getAttribute("viewBox")?.split(" ")[2]);
  return scan(size, svg.querySelector("path")?.getAttribute("d") ?? "");
};

describe("the share dialog", () => {
  const share = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    env.session.active.mockReturnValue(true);
    env.saveBlob.mockResolvedValue(true);
    share.mockResolvedValue(undefined);
    Object.assign(navigator, { canShare: () => true, share });
  });

  it("keeps an unticked email out of the code, title and files even if it supplied the name", async () => {
    const email = "private@example.org";
    const source = readContacts(`BEGIN:VCARD\r\nVERSION:3.0\r\nEMAIL:${email}\r\nEND:VCARD\r\n`);
    const [row] = previewContacts(source, []).rows;
    expect(row?.data.name).toBe(email);
    await mount(h(ContactShare, { data: row?.data as ContactData, onClose: vi.fn() }));
    expect(drawn()).toContain(email);
    await click(box(email));
    const blocked = () => {
      expect(drawn()).toBeUndefined();
      expect(button("Share")).toBeUndefined();
      expect(button("Save file").hasAttribute("disabled")).toBe(true);
    };
    blocked();
    await click(box(email));
    expect(drawn()).toContain(email);
    await click(box(email));
    const field = box("Name to share");
    const name = async (value: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(
          field,
          value,
        );
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    await name("   ");
    blocked();
    await name(email.toUpperCase());
    blocked();
    await name("  Alex West  ");
    expect(imported(drawn() as string)).toEqual({ name: "Alex West" });
    await click(button("Share"));
    const [sent] = share.mock.calls[0] as [{ files: File[]; title: string }];
    expect(sent.title).toBe("Alex West");
    await click(button("Save file"));
    const [file] = env.saveBlob.mock.calls[0] as [Blob];
    for (const text of [drawn(), await file.text(), await sent.files[0]?.text()]) {
      expect(text).toContain("FN:Alex West");
      expect(text).not.toContain(email);
    }
    await click(box(email));
    expect(drawn()).toContain("FN:Alex West");
    expect(row?.data.name).toBe(email);
  });

  it("puts what is ticked in the code, the shared file and the saved one", async () => {
    const { host } = await mount(h(ContactShare, { data: zoe, onClose: vi.fn() }));
    expect(host.ownerDocument.activeElement).toBe(dialog());
    expect(dialog().querySelector("h2")?.textContent).toBe(`Share ${zoe.name}`);
    expect(dialog().querySelector("svg[role=img]")?.getAttribute("aria-label")).toBe(
      `QR code with the details of ${zoe.name}`,
    );
    expect(dialog().textContent).not.toContain("Owes me");
    expect(box("Birthday").checked).toBe(false);
    expect(box("Home address").checked).toBe(false);
    expect(imported(drawn() as string)).toEqual(usual(zoe));

    await click(box("zoe@example.org"));
    await click(box("Birthday"));
    const expected = {
      ...usual(zoe),
      emails: ["mailto:z@work.example"],
      emailTypes: { "mailto:z@work.example": ["work"] },
      birthday: zoe.birthday,
    };
    expect(imported(drawn() as string)).toEqual(expected);
    await click(button("Share"));
    const [handed] = share.mock.calls[0] as [{ files: File[]; title: string }];
    expect(handed.title).toBe(zoe.name);
    expect(imported((await handed.files[0]?.text()) as string)).toEqual(expected);
    await click(button("Save file"));
    const [file, name, type] = env.saveBlob.mock.calls[0] as [Blob, string, string];
    expect([name, type]).toEqual(["contact.vcf", "text/vcard"]);
    expect(imported(await file.text())).toEqual(expected);
    expect(env.toast).toHaveBeenCalledWith("Saved contact.vcf");
  });

  it("keeps the reviewed addresses in the code and file if the address book changes", async () => {
    const show = (data: ContactData) => h(ContactShare, { data, onClose: vi.fn() });
    const view = await mount(show(zoe));
    await click(box("Home address"));
    const chosen = { ...usual(zoe), addresses: zoe.addresses?.slice(0, 1) };
    expect(imported(drawn() as string)).toEqual(chosen);
    const updated = {
      ...zoe,
      name: "New name",
      emails: ["mailto:private@example.org"],
      addresses: [{ locality: "Private address" }],
    };
    await view.render(show(updated));
    expect(dialog().querySelector("h2")?.textContent).toBe(`Share ${zoe.name}`);
    expect(box("Home address").checked).toBe(true);
    expect(imported(drawn() as string)).toEqual(chosen);
    await click(button("Save file"));
    const [file] = env.saveBlob.mock.calls[0] as [Blob];
    expect(imported(await file.text())).toEqual(chosen);
    await view.unmount();
    await mount(show(updated));
    expect(imported(drawn() as string)).toEqual(usual(updated));
  });

  it("draws no code when there is too much, says why, and draws one again after unticking", async () => {
    const address = { street: "A long street name indeed ".repeat(9).trim(), locality: "Leeds" };
    const data = { name: "Bo", addresses: [address, address, address] };
    await mount(h(ContactShare, { data, onClose: vi.fn() }));
    const boxes = [...dialog().querySelectorAll("input")];
    for (const input of boxes) await click(input);
    expect(drawn()).toBeUndefined();
    expect(dialog().querySelector("[role=status]")?.textContent).toMatch(/too much for one code/);
    // A file has room for all of it.
    expect(button("Save file")).toBeDefined();
    await click(boxes[0] as Element);
    await click(boxes[1] as Element);
    expect(drawn()).toContain("ADR:");
    expect(dialog().querySelector("[role=status]")?.textContent).toBe("");
  });

  it.each([
    "Share",
    "Save file",
  ])("keeps late %s notices out of the next account", async (action) => {
    const pending = deferred<boolean>();
    const start = action === "Share" ? share : env.saveBlob;
    start.mockReturnValueOnce(pending.promise);
    await mount(h(ContactShare, { data: { name: "Bo" }, onClose: vi.fn() }));
    await click(button(action));
    expect(start).toHaveBeenCalledOnce();
    env.session.active.mockReturnValue(false);
    await act(() => (action === "Share" ? pending.reject(new Error("no")) : pending.resolve(true)));
    expect(env.toast.error).not.toHaveBeenCalled();
    expect(env.toast).not.toHaveBeenCalled();
  });

  it("offers no Share where the device can't, and says when sharing or saving failed", async () => {
    share.mockRejectedValueOnce(new Error("no"));
    env.saveBlob.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error("no"));
    const view = await mount(h(ContactShare, { data: { name: "Bo" }, onClose: vi.fn() }));
    await click(button("Share"));
    expect(env.toast.error).toHaveBeenCalledWith(
      "Could not share this contact. Save the file instead.",
    );
    // Closing the device's own sheet is an answer, not a failure.
    share.mockRejectedValueOnce(Object.assign(new Error("closed"), { name: "AbortError" }));
    await click(button("Share"));
    await click(button("Save file"));
    expect(env.toast).not.toHaveBeenCalled();
    expect(env.toast.error).toHaveBeenCalledTimes(1);
    await click(button("Save file"));
    expect(env.toast.error).toHaveBeenLastCalledWith(
      "Could not save this contact. Please try again.",
    );
    await view.unmount();
    Object.assign(navigator, { canShare: undefined });
    await mount(h(ContactShare, { data: { name: "Bo" }, onClose: vi.fn() }));
    expect(button("Share")).toBeUndefined();
    expect(button("Save file")).toBeDefined();
  });

  const mine = (people: Snapshot<ContactData>[], loading = false) =>
    h(ShareMine, { people, loading, onClose: vi.fn() });
  const own = {
    url: "https://pod.example/me.ttl",
    data: { ...zoe, webId: env.session.webId },
  } as Snapshot<ContactData>;

  it.each([
    false,
    true,
  ])("waits for a choice between my cards, even after reordering (%s)", async (reverse) => {
    const card = (kind: string) => ({
      ...own,
      url: `https://pod.example/${kind}.ttl`,
      data: { name: "Sam", webId: env.session.webId, emails: [`mailto:${kind}@example.org`] },
    });
    const cards = [card("private"), card("work")];
    if (reverse) cards.reverse();
    const view = await mount(mine(cards));
    expect(drawn()).toBeUndefined();
    expect(button("Save file")).toBeUndefined();
    expect(dialog().textContent).toContain("Which card");
    const choose = [...dialog().querySelectorAll("button")].find((item) =>
      item.textContent?.includes("work@example.org"),
    ) as HTMLButtonElement;
    expect(choose.textContent).toContain("Sam");
    await view.render(mine([...cards].reverse()));
    expect(drawn()).toBeUndefined();
    await click(choose);
    const reviewed = drawn() as string;
    expect(reviewed).toContain("work@example.org");
    expect(reviewed).not.toContain("private@example.org");
    expect(dialog().textContent).not.toContain("private@example.org");
    await view.render(mine([card("private")]));
    expect(drawn()).toBe(reviewed);
    await click(button("Save file"));
    const [file] = env.saveBlob.mock.calls[0] as [Blob];
    expect(await file.text()).toContain("work@example.org");
    expect(await file.text()).not.toContain("private@example.org");
    expect(env.readProfile).not.toHaveBeenCalled();
  });

  it("does not pick the first matching card while the others are still loading", async () => {
    const view = await mount(mine([own], true));
    expect(drawn()).toBeUndefined();
    await view.render(mine([own, { ...own, url: "https://pod.example/work.ttl" }]));
    expect(dialog().textContent).toContain("Which card");
    expect(drawn()).toBeUndefined();
  });

  it("shows the person's own card, once the address book is read", async () => {
    const view = await mount(mine([], true));
    expect(dialog().textContent).toContain("Reading your details…");
    await view.render(mine([own]));
    expect(dialog().textContent).toContain("from your own card in Contacts");
    expect(dialog().textContent).not.toContain("Owes me");
    expect(imported(drawn() as string)).toEqual({ ...usual(zoe), webId: env.session.webId });
    expect(env.readProfile).not.toHaveBeenCalled();
    await click(box("zoe@example.org"));
    const reviewed = drawn();
    expect(reviewed).not.toContain("zoe@example.org");
    await view.render(
      mine([{ ...own, data: { ...own.data, emails: ["mailto:new@example.org"] } }]),
    );
    expect(drawn()).toBe(reviewed);
    await view.render(mine([]));
    expect(drawn()).toBe(reviewed);
    expect(env.readProfile).not.toHaveBeenCalled();
  });
  it("does not offer a QR code for an account that has just signed out", async () => {
    const profile = deferred<{ dataset: Store }>();
    env.readProfile.mockReturnValueOnce(profile.promise);
    await mount(mine([]));
    expect(env.readProfile).toHaveBeenCalledOnce();
    env.session.active.mockReturnValue(false);
    await act(() => profile.resolve({ dataset: new Store() }));
    expect(drawn()).toBeUndefined();
  });
  it("shows the person's profile when they aren't in their address book", async () => {
    const dataset = new Store();
    const card = new Contact(env.session.webId, dataset, DataFactory);
    card.organization = "Northbank";
    card.setEmails(["mailto:me@example.org"], { "mailto:me@example.org": ["work"] });
    const profile = deferred<{ dataset: Store }>();
    env.readProfile.mockReturnValue(profile.promise);
    await mount(mine([]));
    expect(dialog().textContent).toContain("Reading your details…");
    await act(async () => profile.resolve({ dataset }));
    expect(env.readProfile).toHaveBeenCalledWith(env.session, env.session.webId);
    expect(dialog().textContent).toContain("from your Solid profile");
    expect(imported(drawn() as string)).toEqual({
      name: "Me Myself",
      organization: "Northbank",
      emails: ["mailto:me@example.org"],
      emailTypes: { "mailto:me@example.org": ["work"] },
      webId: env.session.webId,
    });
  });
  it("still has a name and account when the profile can't be read, and says how to add more", async () => {
    env.readProfile.mockRejectedValue(new Error("offline"));
    await mount(mine([]));
    expect(dialog().textContent).toContain("add yourself as a contact with your Solid account");
    expect(imported(drawn() as string)).toEqual({ name: "Me Myself", webId: env.session.webId });
  });
  it("explains refused profile access while offering the person's own name and account", async () => {
    env.readProfile.mockRejectedValueOnce({ status: 403 });
    await mount(mine([]));
    expect(dialog().textContent).toContain("You don't have access");
    expect(imported(drawn() as string)).toEqual({ name: "Me Myself", webId: env.session.webId });
  });
});
