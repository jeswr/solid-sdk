// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { serialize } from "@jeswr/rdf-serialize";
import { Contact } from "@jeswr/solid-task-model/contacts";
import { DataFactory, Parser, Store } from "n3";
import { type ComponentProps, StrictMode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, click, deferred, h, mount } from "./drive-ui-dom";

const env = vi.hoisted(() => ({
  params: "",
  replace: vi.fn(),
  session: {} as Record<string, unknown>,
  contact: undefined as { url: string; data: Record<string, unknown> } | undefined,
  others: [] as { url: string; data: Record<string, unknown> }[],
  create: vi.fn(),
  update: vi.fn(),
  savePhoto: vi.fn(),
  discardPhoto: vi.fn(),
  previewPhoto: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(env.params),
  useRouter: () => ({ replace: env.replace, push: vi.fn() }),
}));
vi.mock("next/link", () => ({
  default: ({ prefetch, ...props }: ComponentProps<"a"> & { prefetch?: boolean }) => (
    <a {...props} data-prefetch={prefetch === false ? "off" : undefined} />
  ),
}));
vi.mock("@/lib/session/pod-session", () => ({
  usePodSessionState: () => ({ status: "ready", session: env.session }),
}));
vi.mock("../src/apps/contacts/state/contacts-context", () => {
  const book = () => ({
    status: "ready",
    bookUrl: "https://pod.example/contacts/book.ttl",
    data: {
      people: env.contact ? [env.contact, ...env.others] : [],
      groups: [],
      incomplete: false,
    },
  });
  return {
    useAddressBook: book,
    useContact: (ref: string) => ({ ...book(), contact: ref ? env.contact : undefined }),
    useContactMutations: () => ({
      addressBookUrl: "https://pod.example/contacts/book.ttl",
      create: env.create,
      update: env.update,
      savePhoto: env.savePhoto,
      discardPhoto: env.discardPhoto,
      photos: { subscribe: env.previewPhoto, get: () => undefined },
    }),
  };
});

import { ContactEditor } from "../src/apps/contacts/components/contact-form";
import { ContactProfile } from "../src/apps/contacts/components/contact-profile";
import { contactFormDefaults, emptyAddress } from "../src/apps/contacts/lib/form-schema";
import {
  listed,
  MAX_FROM_PROFILE,
  profileAdditions,
  profileContact,
} from "../src/apps/contacts/lib/profile-contact";
import { decodeContactRef } from "../src/apps/contacts/state/data";
import { PROFILE_PHOTO_BYTES, profilePhoto } from "../src/apps/contacts/state/profile-photo";
import { clearScanned, handScanned, scanned } from "../src/apps/contacts/state/scanned";

const session = () => env.session as unknown as Parameters<typeof profilePhoto>[0];
const ME = "https://bob.example/profile/card#me";
const PREFIXES = `@prefix v: <http://www.w3.org/2006/vcard/ns#>. @prefix f: <http://xmlns.com/foaf/0.1/>.
@prefix s: <https://schema.org/>. @prefix x: <http://www.w3.org/2001/XMLSchema#>. `;
const read = (body: string) =>
  profileContact(ME, new Store(new Parser({ baseIRI: ME }).parse(`${PREFIXES}<${ME}> ${body}.`)));
const PIXEL = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  ),
  (character) => character.charCodeAt(0),
);

describe("what a public profile says, as contact details", () => {
  it("reads vCard details, with what each is for", () => {
    const found =
      read(`v:fn "Bob Meadow"; v:organization-name "Meadow Works"; v:title "Illustrator";
      v:hasEmail [ a v:Work; v:value <mailto:bob@meadow.example> ], <mailto:b@home.example>;
      v:hasTelephone [ a v:Cell; v:value <tel:+12025550188> ];
      v:hasAddress [ a v:Home; v:street-address "1 Mill Lane"; v:locality "Ely"; v:postal-code "CB7" ];
      v:url <https://meadow.example/>; v:bday "1990-05-21"^^x:date;
      v:hasPhoto <https://meadow.example/bob.png>`);
    expect(found).toMatchObject({
      name: "Bob Meadow",
      organization: "Meadow Works",
      jobTitle: "Illustrator",
      phones: ["tel:+12025550188"],
      addresses: [{ kind: "home", street: "1 Mill Lane", locality: "Ely", postalCode: "CB7" }],
      websites: ["https://meadow.example/"],
      birthday: "1990-05-21",
      photo: "https://meadow.example/bob.png",
    });
    expect([...(found.emails ?? [])].sort()).toEqual([
      "mailto:b@home.example",
      "mailto:bob@meadow.example",
    ]);
    expect(found.emailTypes?.["mailto:bob@meadow.example"]).toEqual(["work"]);
    expect(found).not.toHaveProperty("webId");
  });
  it("reads FOAF and schema.org names, pages and pictures, and a role as the job title", () => {
    expect(
      read(`f:name "Bob"; f:homepage <https://bob.example/home>; s:url <https://b.example/>;
        f:img <https://bob.example/me.jpg>; v:role "Gardener"; v:bday "--05-21"`),
    ).toMatchObject({
      name: "Bob",
      jobTitle: "Gardener",
      websites: ["https://bob.example/home", "https://b.example/"],
      photo: "https://bob.example/me.jpg",
    });
    expect(read(`s:name "Bob"; s:image <https://bob.example/s.jpg>`)).toEqual({
      name: "Bob",
      emailTypes: {},
      phoneTypes: {},
      photo: "https://bob.example/s.jpg",
    });
  });
  it("never takes the account, or its document, for a website", () => {
    expect(
      read(`f:homepage <${ME}>; v:url <https://bob.example/profile/card>, <https://bob.example/>`)
        .websites,
    ).toEqual(["https://bob.example/"]);
  });
  it("leaves out what the form wouldn't accept, or what isn't what it says it is", () => {
    const long = "x".repeat(3000);
    expect(
      read(`v:fn <https://bob.example/not-text>; f:name "\u202E\u200B "; v:organization-name <https://x.example/>;
        v:title "${long}"; v:role "\u202Eevil\\nline";
        v:hasEmail <mailto:nobody>, <mailto:${long}@x.example>, <javascript:alert(1)>;
        v:hasTelephone <tel:call-me>; v:hasAddress [ v:locality "  " ], [ v:locality "${long}" ];
        v:url <javascript:alert(1)>, <https://user:pass@x.example/>, <https://x.example/${long}>;
        f:homepage "https://text.example/"; v:bday "yesterday";
        v:hasPhoto <http://plain.example/p.png>; f:img <data:image/png;base64,AAAA>`),
    ).toEqual({ name: "", jobTitle: "evil line", emailTypes: {}, phoneTypes: {} });
  });
  it("copes with values of the wrong kind everywhere", () => {
    const nothing = { name: "", emailTypes: {}, phoneTypes: {} };
    for (const wrong of ['"text"', "<https://x.example/#link>", "[]"])
      expect(
        read(
          ["v:hasEmail", "v:hasTelephone", "v:hasAddress", "v:bday", "v:title", "v:hasName"]
            .map((predicate) => `${predicate} ${wrong}`)
            .join("; "),
        ),
      ).toEqual(wrong === '"text"' ? { ...nothing, jobTitle: "text" } : nothing);
  });
  it("takes a bounded number of each", () => {
    const many = (make: (i: number) => string) =>
      Array.from({ length: 50 }, (_, i) => make(i)).join(", ");
    const found = read(`v:hasEmail ${many((i) => `<mailto:b${i}@x.example>`)};
      v:hasTelephone ${many((i) => `<tel:+120255501${10 + i}>`)};
      v:url ${many((i) => `<https://x.example/${i}>`)};
      v:hasAddress ${many((i) => `[ v:locality "Town ${i}"; v:street-address "a\\n${"b\\n".repeat(20)}" ]`)}`);
    for (const field of ["emails", "phones", "websites", "addresses"] as const)
      expect(found[field]).toHaveLength(MAX_FROM_PROFILE);
    expect(found.addresses?.[0]?.street?.split("\n").length).toBeLessThanOrEqual(8);
  });
});

describe("what a profile adds to the form", () => {
  const found = {
    name: "Bob M.",
    organization: "Meadow Works",
    jobTitle: "Illustrator",
    birthdayMonthDay: "--05-21",
    emails: ["mailto:Bob@meadow.example", "mailto:b@home.example"],
    phones: ["tel:+12025550188"],
    websites: ["https://meadow.example/"],
    addresses: [{ locality: "Ely" }],
    photo: "https://meadow.example/bob.png",
  };
  it("fills a new contact's empty rows first", () => {
    const { fields, rows, added, photo } = profileAdditions(contactFormDefaults(), found, {});
    expect(fields).toEqual({
      name: "Bob M.",
      organization: "Meadow Works",
      jobTitle: "Illustrator",
      birthday: "--05-21",
    });
    expect(rows.emails.blanks.map(({ index, row }) => [index, row.value])).toEqual([
      [0, "Bob@meadow.example"],
    ]);
    expect(rows.emails.rest.map(({ value }) => value)).toEqual(["b@home.example"]);
    expect(rows.phones.blanks).toHaveLength(1);
    expect(rows.addresses.rest).toHaveLength(1);
    expect(photo).toBe("https://meadow.example/bob.png");
    expect(listed(added)).toBe(
      "name, organisation, job title, birthday, 2 emails, phone number, address and website",
    );
  });
  it("changes nothing that is filled in, and adds nothing twice", () => {
    const current = {
      ...contactFormDefaults(),
      name: "Bobby",
      organization: "Mine",
      jobTitle: "Mine",
      birthday: "1990-01-01",
      emails: [
        { value: "bob@MEADOW.example", kind: "home", types: [] },
        { value: "b@home.example", kind: "", types: [] },
      ],
      // The same number, as it is dialled at home.
      phones: [
        { value: "(202) 555-0188", kind: "", types: [] },
        { value: "not a number", kind: "", types: [] },
      ],
      websites: [{ value: "meadow.example" }, { value: "not a page" }],
      addresses: [{ ...emptyAddress(), locality: " ely " }],
      photo: "https://pod.example/p.png",
    };
    const { fields, added, photo } = profileAdditions(current, found, { region: "US" });
    expect(fields).toEqual({});
    expect(added).toEqual([]);
    expect(photo).toBeUndefined();
    const chosen = profileAdditions({ ...current, photo: "" }, found, { region: "US" }, true);
    expect(chosen.photo).toBeUndefined();
  });
  it("leaves alone an empty row someone gave a label, and uses empty address and website rows", () => {
    const { rows } = profileAdditions(
      {
        ...contactFormDefaults(),
        emails: [{ value: "", kind: "work", types: [] }],
        addresses: [{ ...emptyAddress(), kind: "home" }, emptyAddress()],
        websites: [{ value: " " }],
      },
      found,
      {},
    );
    expect(rows.emails.blanks).toEqual([]);
    expect(rows.emails.rest).toHaveLength(2);
    expect(rows.addresses.blanks.map(({ index }) => index)).toEqual([1]);
    expect(rows.websites.blanks).toHaveLength(1);
  });
  it("keeps within the addresses a contact can have", () => {
    const addresses = Array.from({ length: 16 }, (_, i) => ({
      ...emptyAddress(),
      locality: `Town ${i}`,
    }));
    const { rows } = profileAdditions({ ...contactFormDefaults(), addresses }, found, {});
    expect(rows.addresses).toEqual({ blanks: [], rest: [] });
  });
  it("counts space for addresses after matching existing ones and filling empty rows", () => {
    const addresses = Array.from({ length: 15 }, (_, i) => ({
      ...emptyAddress(),
      locality: `Town ${i}`,
    }));
    const profile = {
      name: "",
      addresses: [{ locality: " town 0 " }, { locality: "Ely" }, { locality: "York" }],
    };
    const fill = (extra: number) =>
      profileAdditions(
        {
          ...contactFormDefaults(),
          addresses: [...addresses, ...Array.from({ length: extra }, emptyAddress)],
        },
        profile,
        {},
      );
    const ely = { ...emptyAddress(), locality: "Ely" };
    expect(fill(0).rows.addresses).toEqual({ blanks: [], rest: [ely] });
    expect(fill(1).rows.addresses).toEqual({ blanks: [{ index: 15, row: ely }], rest: [] });
    expect(fill(1).added).toEqual(["address"]);
    expect(fill(2).rows.addresses).toEqual({ blanks: [], rest: [] });
  });
});

const turtle = (body: string) =>
  new Response(`${PREFIXES}<${ME}> ${body}.`, { headers: { "content-type": "text/turtle" } });
const PROFILE = `f:name "Bob Meadow"; v:organization-name "Meadow Works"; v:hasEmail <mailto:bob@meadow.example>`;
let publicFetch = vi.fn<typeof fetch>();
let ownFetch = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
  const media = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("matchMedia", media);
  publicFetch = vi.fn<typeof fetch>(async () => turtle(PROFILE));
  ownFetch = vi.fn<typeof fetch>(async () => new Response(null, { status: 404 }));
  env.params = "";
  env.contact = undefined;
  env.others = [];
  env.session = {
    mode: "solid",
    webId: "https://pod.example/profile/card#me",
    storageUrl: "https://pod.example/",
    displayName: "Alice",
    fetch: ownFetch,
    publicFetch,
  };
  env.replace.mockReset();
  env.create.mockReset().mockImplementation(async (_data, url: string) => `${url}#this`);
  env.update.mockReset().mockResolvedValue(undefined);
  env.savePhoto.mockReset().mockResolvedValue("https://pod.example/contacts/photos/1.png");
  env.discardPhoto.mockReset().mockResolvedValue(undefined);
  env.previewPhoto.mockReset().mockReturnValue(() => {});
  clearScanned(session());
});

async function settle(test: () => void) {
  for (let i = 0; ; i++) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    try {
      test();
      return;
    } catch (error) {
      if (i === 100) throw error;
    }
  }
}
const field = (host: Element, name: string) =>
  host.querySelector<HTMLInputElement>(`[name="${name}"]`);
const value = (host: Element, name: string) => field(host, name)?.value;
const button = (host: Element, text: string) =>
  [...host.querySelectorAll("button")].find((item) => item.textContent?.trim() === text) as
    | HTMLButtonElement
    | undefined;
const status = (host: Element) =>
  host.querySelector('.con-profile-fill [role="status"]')?.textContent;
const FILL = "Fill in from their profile";
async function type(host: Element, name: string, text: string) {
  await act(() => {
    const input = field(host, name) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function newContact(account = ME) {
  const view = await mount(h(ContactEditor));
  await type(view.host, "webId", account);
  return view;
}

describe("Fill in from their profile, in the form", () => {
  it("does not open a saved contact for the next account", async () => {
    let active = true;
    env.session.active = () => active;
    const save = deferred<string>();
    env.create.mockReturnValueOnce(save.promise);
    const { host } = await newContact();
    await type(host, "name", "Mira");
    await click(button(host, "Save contact") as HTMLButtonElement);
    await settle(() => expect(env.create).toHaveBeenCalledOnce());
    active = false;
    await act(() => save.resolve(`${env.create.mock.calls[0]?.[1]}#this`));
    expect(env.replace).not.toHaveBeenCalled();
  });

  it("is offered for a whole address only, after the job title, and asks nobody until pressed", async () => {
    const { host } = await newContact("https:/");
    expect(button(host, FILL)).toBeUndefined();
    await type(host, "webId", ME);
    expect(button(host, FILL)).toBeDefined();
    const names = [...host.querySelectorAll("input[name]")].map((item) =>
      item.getAttribute("name"),
    );
    expect(names.slice(0, 5)).toEqual([
      "name",
      "organization",
      "jobTitle",
      "webId",
      "emails.0.value",
    ]);
    await settle(() => expect(host.textContent).toContain("Asks bob.example"));
    expect(publicFetch).not.toHaveBeenCalled();
  });
  it("fills in what is empty, keeps what was typed and the focus, and saves it", async () => {
    const { host } = await newContact();
    await type(host, "name", "Bobby");
    const press = button(host, FILL) as HTMLButtonElement;
    press.focus();
    await click(press);
    await settle(() =>
      expect(status(host)).toBe(
        "Filled in organisation and email from bob.example. Check it, then save.",
      ),
    );
    expect(document.activeElement).toBe(press);
    expect(value(host, "name")).toBe("Bobby");
    expect(value(host, "organization")).toBe("Meadow Works");
    expect(value(host, "emails.0.value")).toBe("bob@meadow.example");
    expect(field(host, "emails.1.value")).toBeNull();
    expect(publicFetch.mock.calls[0]?.[1]?.credentials).toBe("omit");
    expect(ownFetch).not.toHaveBeenCalled();
    await click(press);
    await settle(() =>
      expect(status(host)).toBe(
        "Their profile at bob.example says nothing that isn't here already.",
      ),
    );
    await click(button(host, "Save contact") as Element);
    await settle(() => expect(env.create).toHaveBeenCalled());
    expect(env.create.mock.calls[0]?.[0]).toMatchObject({
      name: "Bobby",
      organization: "Meadow Works",
      emails: ["mailto:bob@meadow.example"],
      webId: ME,
    });
  });
  it.each([
    ["can't be read", async () => new Response(null, { status: 404 })],
    [
      "says nothing about them",
      async () =>
        new Response("<https://other.example/#x> a <https://other.example/#Y>.", {
          headers: { "content-type": "text/turtle" },
        }),
    ],
  ])("says so when the profile %s", async (_, answer) => {
    publicFetch.mockImplementation(answer);
    const { host } = await newContact();
    await click(button(host, FILL) as Element);
    await settle(() =>
      expect(status(host)).toBe("No public profile could be read at bob.example."),
    );
  });
  it("keeps typed details when the profile refuses access and can ask again", async () => {
    publicFetch.mockResolvedValueOnce(new Response(null, { status: 403 }));
    const { host } = await newContact();
    await type(host, "name", "My name for Bob");
    await click(button(host, FILL) as Element);
    await settle(() => expect(status(host)).toBe("You don't have access to this profile."));
    expect(value(host, "name")).toBe("My name for Bob");
    await click(button(host, FILL) as Element);
    await settle(() => expect(value(host, "organization")).toBe("Meadow Works"));
    expect(value(host, "name")).toBe("My name for Bob");
  });
  it("ignores an old answer even after the same account is typed again", async () => {
    const slow = deferred<Response>();
    publicFetch.mockImplementationOnce(() => slow.promise);
    const { host } = await newContact();
    await click(button(host, FILL) as Element);
    await type(host, "webId", "");
    await type(host, "webId", ME);
    await act(() => slow.resolve(turtle(PROFILE)));
    expect(status(host)).toBe("");
    expect(value(host, "organization")).toBe("");
    await click(button(host, FILL) as Element);
    await settle(() => expect(value(host, "organization")).toBe("Meadow Works"));
    expect(publicFetch).toHaveBeenCalledTimes(2);
  });
  it("drops an answer for an account that was changed meanwhile, and one after leaving", async () => {
    const slow = deferred<Response>();
    publicFetch.mockImplementationOnce(() => slow.promise);
    const { host, unmount } = await newContact();
    await click(button(host, FILL) as Element);
    expect(status(host)).toBe("Reading their profile at bob.example…");
    // A second press while reading asks once.
    await click(button(host, FILL) as Element);
    expect(publicFetch).toHaveBeenCalledTimes(1);
    await type(host, "webId", "https://carol.example/#me");
    expect(status(host)).toBe("");
    await act(() => slow.resolve(turtle(PROFILE)));
    await settle(() => expect(value(host, "name")).toBe(""));
    await type(host, "webId", ME);
    expect(status(host)).toBe("");
    // The button works again.
    const later = deferred<Response>();
    publicFetch.mockImplementationOnce(() => later.promise);
    await click(button(host, FILL) as Element);
    await unmount();
    await act(() => later.resolve(turtle(PROFILE)));
  });
  it.each([
    "",
    "https://mine.example/new.png",
  ])("keeps the change to ‘%s’ while a profile photo is uploading", async (replacement) => {
    const dataset = new Store();
    new Contact(ME, dataset, DataFactory).photo = "https://bob.example/bob.png";
    publicFetch
      .mockResolvedValueOnce(
        new Response(await serialize([...dataset]), { headers: { "content-type": "text/turtle" } }),
      )
      .mockResolvedValueOnce(new Response(PIXEL));
    const upload = deferred<string>();
    env.savePhoto.mockReturnValueOnce(upload.promise);
    const { host } = await newContact();
    await type(host, "name", "Bob");
    await click(button(host, FILL) as Element);
    await settle(() => expect(button(host, "Remove photo")).toBeDefined());
    await click(button(host, "Save contact") as Element);
    await settle(() => expect(env.savePhoto).toHaveBeenCalledOnce());
    await click(button(host, "Remove photo") as Element);
    if (replacement) {
      await click(button(host, "Use a link to a photo") as Element);
      await type(host, "photo", replacement);
    }
    const obsolete = "https://pod.example/contacts/photos/old.png";
    await act(() => upload.resolve(obsolete));
    expect(env.create).not.toHaveBeenCalled();
    expect(env.update).not.toHaveBeenCalled();
    expect(env.replace).not.toHaveBeenCalled();
    expect(env.discardPhoto).toHaveBeenCalledExactlyOnceWith(obsolete);
    expect(host.querySelector('[data-form-actions] [role="alert"]')?.textContent).toContain(
      "Save again",
    );
    expect(value(host, "photo") ?? "").toBe(replacement);
    await click(button(host, "Save contact") as Element);
    await settle(() => expect(env.create).toHaveBeenCalledOnce());
    expect(env.create.mock.calls[0]?.[0].photo).toBe(replacement || undefined);
    expect(env.savePhoto).toHaveBeenCalledOnce();
    expect(env.replace).toHaveBeenCalledOnce();
  });
  it("stores their picture with the contact", async () => {
    publicFetch.mockImplementation(async (input) =>
      String(input).endsWith("bob.png")
        ? new Response(PIXEL)
        : turtle(`${PROFILE}; v:hasPhoto <https://bob.example/bob.png>`),
    );
    const { host } = await newContact();
    await click(button(host, FILL) as Element);
    await settle(() => expect(status(host)).toContain("name, organisation, email and photo"));
    expect(field(host, "photo")).toBeNull();
    await click(button(host, "Save contact") as Element);
    await settle(() => expect(env.create).toHaveBeenCalled());
    expect(env.savePhoto).toHaveBeenCalledTimes(1);
    expect(env.create.mock.calls[0]?.[0].photo).toBe("https://pod.example/contacts/photos/1.png");
  });
  it("keeps a link to the picture when it can't be read, unless there is one by then", async () => {
    const picture = deferred<Response>();
    publicFetch.mockImplementation((input) =>
      String(input).endsWith("bob.png")
        ? picture.promise
        : Promise.resolve(turtle(`${PROFILE}; v:hasPhoto <https://bob.example/bob.png>`)),
    );
    const { host } = await newContact();
    await click(button(host, FILL) as Element);
    await settle(() => expect(status(host)).toContain("Getting their photo…"));
    expect(value(host, "name")).toBe("Bob Meadow");
    await act(() => picture.resolve(new Response("not a picture")));
    await settle(() => expect(status(host)).toContain("a link to their photo from bob.example"));
    expect(value(host, "photo")).toBe("https://bob.example/bob.png");
  });
  it("says when only the picture was refused and leaves its link for review", async () => {
    const dataset = new Store();
    const person = new Contact(ME, dataset, DataFactory);
    person.photo = "https://images.example/portrait.png";
    publicFetch
      .mockResolvedValueOnce(
        new Response(await serialize([...dataset]), { headers: { "content-type": "text/turtle" } }),
      )
      .mockResolvedValueOnce(new Response("No", { status: 403 }));
    const { host } = await newContact();
    await type(host, "name", "My name for Bob");
    await click(button(host, FILL) as Element);
    await settle(() => expect(value(host, "photo")).toBe(person.photo));
    expect(publicFetch).toHaveBeenCalledTimes(1);
    expect(status(host)).toContain("a link to their photo");
    await click(button(host, "Get photo from images.example") as Element);
    await settle(() => expect(status(host)).toContain("You don't have access to their photo."));
    expect(status(host)).toContain("a link to their photo");
    expect(value(host, "photo")).toBe(person.photo);
    expect(value(host, "name")).toBe("My name for Bob");
    expect(env.savePhoto).not.toHaveBeenCalled();
  });
  async function fillWithLink(url: string) {
    const dataset = new Store();
    const person = new Contact(ME, dataset, DataFactory);
    person.name = "Bob";
    person.photo = url;
    publicFetch.mockResolvedValueOnce(
      new Response(await serialize([...dataset]), { headers: { "content-type": "text/turtle" } }),
    );
    const { host } = await newContact();
    await click(button(host, FILL) as Element);
    await settle(() => expect(value(host, "photo")).toBe(url));
    expect(publicFetch).toHaveBeenCalledTimes(1);
    expect(ownFetch).not.toHaveBeenCalled();
    expect(env.previewPhoto).not.toHaveBeenCalled();
    return host;
  }
  it.each([
    "images.example",
    "bob.example:8443",
    "pod.example",
  ])("keeps a link to %s without fetching or previewing it before Save", async (site) => {
    const url = `https://${site}/face.png`;
    const host = await fillWithLink(url);
    expect(button(host, `Get photo from ${site}`)).toBeDefined();
    await click(button(host, "Save contact") as Element);
    await settle(() => expect(env.create).toHaveBeenCalled());
    expect(env.create.mock.calls[0]?.[0].photo).toBe(url);
    expect(env.savePhoto).not.toHaveBeenCalled();
    expect(publicFetch).toHaveBeenCalledTimes(1);
    expect(ownFetch).not.toHaveBeenCalled();
  });
  it("asks the named photo site only after a click and stores the picture instead of the link", async () => {
    const url = "https://images.example/bob.png";
    const host = await fillWithLink(url);
    publicFetch.mockResolvedValueOnce(new Response(PIXEL));
    await click(button(host, "Get photo from images.example") as Element);
    await settle(() => expect(field(host, "photo")).toBeNull());
    expect(publicFetch.mock.calls[1]).toEqual([
      url,
      expect.objectContaining({
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
      }),
    ]);
    await click(button(host, "Save contact") as Element);
    await settle(() => expect(env.create).toHaveBeenCalled());
    expect(env.savePhoto).toHaveBeenCalledTimes(1);
    expect(env.create.mock.calls[0]?.[0].photo).toBe("https://pod.example/contacts/photos/1.png");
  });
  it("withdraws the offer if the link changes, even while fetching", async () => {
    const host = await fillWithLink("https://images.example/bob.png");
    const pending = deferred<Response>();
    publicFetch.mockReturnValueOnce(pending.promise);
    await click(button(host, "Get photo from images.example") as Element);
    const replacement = "https://mine.example/p.png";
    await type(host, "photo", replacement);
    expect(button(host, "Get photo from images.example")).toBeUndefined();
    await act(() => pending.resolve(new Response(PIXEL)));
    await settle(() => expect(status(host)).not.toContain("Getting"));
    expect(value(host, "photo")).toBe(replacement);
    await click(button(host, "Save contact") as Element);
    await settle(() => expect(env.create).toHaveBeenCalled());
    expect(env.create.mock.calls[0]?.[0].photo).toBe(replacement);
    expect(env.savePhoto).not.toHaveBeenCalled();
  });
  it("leaves out a picture that comes after the account was changed, or a photo was chosen", async () => {
    const pictures = [deferred<Response>(), deferred<Response>()];
    let asked = 0;
    publicFetch.mockImplementation((input) =>
      String(input).endsWith("bob.png")
        ? (pictures[asked++] as (typeof pictures)[number]).promise
        : Promise.resolve(turtle(`${PROFILE}; v:hasPhoto <https://bob.example/bob.png>`)),
    );
    const { host } = await newContact();
    await click(button(host, FILL) as Element);
    await settle(() => expect(asked).toBe(1));
    await type(host, "webId", "https://carol.example/#me");
    await act(() => pictures[0]?.resolve(new Response(PIXEL)));
    await settle(() => expect(button(host, "Use a link to a photo")).toBeDefined());
    await type(host, "webId", ME);
    await click(button(host, FILL) as Element);
    await settle(() => expect(asked).toBe(2));
    await click(button(host, "Use a link to a photo") as Element);
    await type(host, "photo", "https://mine.example/p.png");
    await act(() => pictures[1]?.resolve(new Response(PIXEL)));
    await settle(() => expect(status(host)).toContain("nothing that isn't here already"));
    expect(value(host, "photo")).toBe("https://mine.example/p.png");
  });
  it("fills in once by itself when it was opened for that, and saves only what was added", async () => {
    env.params = "fill=profile";
    env.contact = {
      url: "https://pod.example/contacts/people/bob.ttl",
      data: { name: "Bob", webId: ME, emails: ["mailto:own@x.example"] },
    };
    const { host } = await mount(h(StrictMode, null, h(ContactEditor, { contactRef: "bob" })));
    await settle(() => expect(status(host)).toContain("Filled in organisation and email"));
    expect(publicFetch).toHaveBeenCalledTimes(1);
    expect(value(host, "emails.0.value")).toBe("own@x.example");
    expect(value(host, "emails.1.value")).toBe("bob@meadow.example");
    await click(button(host, "Save contact") as Element);
    await settle(() => expect(env.update).toHaveBeenCalled());
    const patch = env.update.mock.calls[0]?.[1];
    expect(patch).toMatchObject({
      organization: "Meadow Works",
      emails: ["mailto:own@x.example", "mailto:bob@meadow.example"],
    });
    expect(patch).not.toHaveProperty("name");
  });
  it("keeps a cleared organisation and the result message across the 1024px layout change", async () => {
    const listeners = new Set<() => void>();
    let wide = false;
    vi.stubGlobal("DocumentFragment", window.DocumentFragment);
    vi.stubGlobal("matchMedia", (query: string) => ({
      get matches() {
        return wide && query === "(min-width: 1024px)";
      },
      addEventListener: (_: string, run: () => void) => listeners.add(run),
      removeEventListener: (_: string, run: () => void) => listeners.delete(run),
    }));
    env.params = "fill=profile";
    env.contact = {
      url: "https://pod.example/contacts/people/bob.ttl",
      data: { name: "Bob", webId: ME },
    };
    const { host } = await mount(h(StrictMode, null, h(ContactEditor, { contactRef: "bob" })));
    await settle(() => expect(value(host, "organization")).toBe("Meadow Works"));
    const summary = status(host);
    expect(summary).toContain("Filled in organisation");
    await type(host, "organization", "");
    for (const next of [true, false]) {
      await act(() => {
        wide = next;
        for (const run of [...listeners]) run();
      });
      const form = document.querySelector(
        wide ? ".con-form-sheet" : ".con-form-page",
      ) as HTMLElement;
      expect(form).not.toBeNull();
      await settle(() => expect(status(form)).toBe(summary));
      expect(value(form, "organization")).toBe("");
      expect(value(form, "emails.0.value")).toBe("bob@meadow.example");
      expect(publicFetch).toHaveBeenCalledTimes(1);
    }
  });
});

describe("Add these to the contact, on the card", () => {
  const book = "https://pod.example/contacts/book.ttl";
  const card = async (data: Record<string, unknown>) => {
    env.contact = { url: "https://pod.example/contacts/people/bob.ttl", data };
    const view = await mount(
      h(ContactProfile, {
        webId: ME,
        contactName: "Bob Meadow",
        contactUrl: env.contact.url,
        onOpen: () => {},
      }),
    );
    await click(button(view.host, "Show profile details") as Element);
    await settle(() => expect(view.host.querySelector(".con-profile-card")).not.toBeNull());
    return view.host.querySelector(".con-profile-add");
  };
  async function follow(link: HTMLAnchorElement) {
    link.addEventListener("click", (event) => event.preventDefault(), { once: true });
    await act(() => link.click());
    env.params = link.search;
  }
  it("adds the preview once, even if the public profile now says something else", async () => {
    const link = (await card({ name: "Bob Meadow", webId: ME })) as HTMLAnchorElement;
    expect(link.closest("section")?.textContent).toContain("Meadow Works");
    const changed = new Store();
    new Contact(ME, changed, DataFactory).organization = "Replaced on the server";
    publicFetch.mockResolvedValueOnce(
      new Response(await serialize([...changed]), { headers: { "content-type": "text/turtle" } }),
    );
    await follow(link);
    const editor = () => h(StrictMode, null, h(ContactEditor, { contactRef: "bob" }));
    const first = await mount(editor());
    await settle(() => expect(status(first.host)).toContain("Filled in"));
    expect(value(first.host, "organization")).toBe("Meadow Works");
    expect(publicFetch).toHaveBeenCalledTimes(1);
    await first.unmount();
    const again = await mount(editor());
    await settle(() => expect(status(again.host)).toContain("no longer available"));
    expect(value(again.host, "organization")).toBe("");
    expect(publicFetch).toHaveBeenCalledTimes(1);
    await click(button(again.host, FILL) as Element);
    await settle(() => expect(value(again.host, "organization")).toBe("Replaced on the server"));
    expect(publicFetch).toHaveBeenCalledTimes(2);
  });
  it.each([
    "url",
    "account",
    "session",
  ])("doesn't give a preview to a different %s", async (changed) => {
    const link = (await card({ name: "Bob Meadow", webId: ME })) as HTMLAnchorElement;
    await follow(link);
    env.contact = {
      url: changed === "url" ? second.url : "https://pod.example/contacts/people/bob.ttl",
      data: { name: "Bob Meadow", webId: changed === "account" ? "https://new.example/#me" : ME },
    };
    if (changed === "session") env.session = { ...env.session };
    const { host } = await mount(h(ContactEditor, { contactRef: "bob" }));
    await settle(() => expect(status(host)).toContain("no longer available"));
    expect(value(host, "organization")).toBe("");
    expect(publicFetch).toHaveBeenCalledTimes(1);
  });
  it("opens the form to fill in what the contact lacks", async () => {
    const link = await card({ name: "Bob Meadow", webId: ME });
    expect(link?.textContent).toBe("Add these to the contact");
    expect(link?.getAttribute("href")).toMatch(
      /^\/contacts\/c\/[^/]+\/edit\?fill=profile&preview=[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/,
    );
    expect(link?.getAttribute("data-prefetch")).toBe("off");
  });
  it("offers a profile with just a website, address, birthday and photo without fetching the photo", async () => {
    const dataset = new Store();
    const profile = new Contact(ME, dataset, DataFactory);
    profile.setWebsites(["https://meadow.example/illustration"]);
    profile.setAddresses([{ locality: "Ely", country: "GB" }]);
    profile.birthdayMonthDay = "--05-21";
    profile.photo = "https://images.example/portrait.png";
    publicFetch.mockResolvedValueOnce(
      new Response(await serialize([...dataset]), {
        headers: { "content-type": "text/turtle" },
      }),
    );
    const link = await card({ name: "Bob Meadow", webId: ME });
    expect(link?.textContent).toBe("Add these to the contact");
    const preview = link?.closest("section") as HTMLElement;
    expect(preview.textContent).toContain("meadow.example/illustration");
    expect(preview.textContent).toContain("Ely");
    expect(preview.textContent).toContain("Birthday");
    expect(preview.textContent).toContain("21");
    expect(preview.textContent).toContain("Photo");
    expect(preview.querySelector("img")).toBeNull();
    expect(preview.textContent).not.toContain("images.example");
    expect(publicFetch).toHaveBeenCalledTimes(1);
    expect(ownFetch).not.toHaveBeenCalled();
  });
  const second = {
    url: "https://pod.example/contacts/people/work.ttl",
    data: {
      name: "Bob Meadow",
      webId: ME,
      emails: ["mailto:work@example.org"],
      phones: ["tel:+12025550101"],
    },
  };
  it("distinguishes matching cards even when their first email and phone are shared", async () => {
    const shared = "mailto:office@example.org";
    const switchboard = "tel:+12025550100";
    env.others = [
      {
        ...second,
        data: {
          ...second.data,
          jobTitle: "Editor",
          emails: [shared, ...second.data.emails],
          phones: [switchboard, ...second.data.phones],
        },
      },
    ];
    const add = (await card({
      name: "Bob Meadow",
      webId: ME,
      emails: [shared, "mailto:home@example.org"],
      phones: [switchboard],
    })) as HTMLButtonElement;
    await click(add);
    const links = document
      .getElementById(add.getAttribute("aria-controls") as string)
      ?.querySelectorAll("a");
    expect(links).toHaveLength(2);
    expect(links?.[0]?.textContent).toContain("home@example.org");
    expect(links?.[0]?.textContent).toContain("+1 202 555 0100");
    expect(links?.[1]?.textContent).toContain("Editor");
    expect(links?.[1]?.textContent).toContain("work@example.org");
    expect(links?.[1]?.textContent).toContain("+1 202 555 0101");
    expect(
      decodeContactRef(book, new URL(links?.[1]?.href as string).pathname.split("/")[3] as string),
    ).toBe(second.url);
  });
  it("lets someone choose between matching cards and saves only to the chosen one", async () => {
    env.others = [
      second,
      {
        url: "https://pod.example/contacts/people/other.ttl",
        data: { name: "Bob Meadow", webId: "https://other.example/#me" },
      },
      {
        url: "https://pod.example/contacts/people/else.ttl",
        data: { name: "Bob Else", webId: ME },
      },
    ];
    const first = { name: "Bob Meadow", webId: ME, emails: ["mailto:home@example.org"] };
    const add = (await card(first)) as HTMLButtonElement;
    expect(add.tagName).toBe("BUTTON");
    expect(add.getAttribute("aria-expanded")).toBe("false");
    const choices = document.getElementById(
      add.getAttribute("aria-controls") as string,
    ) as HTMLElement;
    expect(choices.hidden).toBe(true);
    await click(add);
    expect(choices.hidden).toBe(false);
    const links = choices.querySelectorAll("a");
    expect(links).toHaveLength(2);
    expect(links[0]?.textContent).toContain("this contact");
    expect(links[0]?.textContent).toContain("home@example.org");
    expect(links[1]?.textContent).toContain("work@example.org");
    expect(links[1]?.textContent).toContain("+1 202 555 0101");
    const ref = (link: HTMLAnchorElement) => new URL(link.href).pathname.split("/")[3] as string;
    expect([...links].map((link) => decodeContactRef(book, ref(link)))).toEqual([
      env.contact?.url,
      second.url,
    ]);
    expect([...links].map((link) => link.dataset.prefetch)).toEqual(["off", "off"]);
    expect(env.replace).not.toHaveBeenCalled();
    expect(env.update).not.toHaveBeenCalled();
    await click(add);
    expect(choices.hidden).toBe(true);
    await click(add);
    const target = links[1] as HTMLAnchorElement;
    await follow(target);
    env.contact = second;
    env.others = [];
    const { host } = await mount(h(ContactEditor, { contactRef: ref(target) }));
    await settle(() => expect(value(host, "emails.1.value")).toBe("bob@meadow.example"));
    expect(publicFetch).toHaveBeenCalledTimes(1);
    expect(value(host, "emails.0.value")).toBe("work@example.org");
    await click(button(host, "Save contact") as Element);
    await settle(() => expect(env.update).toHaveBeenCalledTimes(1));
    expect(env.update.mock.calls[0]?.[0]).toBe(`${second.url}#this`);
    expect(env.update.mock.calls[0]?.[1].emails).toEqual([
      "mailto:work@example.org",
      "mailto:bob@meadow.example",
    ]);
    expect(first.emails).toEqual(["mailto:home@example.org"]);
  });
  it("still offers the second contact when the first already has everything", async () => {
    env.others = [second];
    const add = (await card({
      name: "Bob Meadow",
      webId: ME,
      organization: "Meadow Works",
      emails: ["mailto:bob@meadow.example"],
    })) as HTMLButtonElement;
    await click(add);
    const choices = document.getElementById(
      add.getAttribute("aria-controls") as string,
    ) as HTMLElement;
    expect(choices.querySelector("li")?.textContent).toContain("Already up to date");
    expect(choices.querySelectorAll("a")).toHaveLength(1);
    expect(choices.querySelector("a")?.textContent).toContain("work@example.org");
  });
  it("says when access is refused on the card and offers to try again", async () => {
    publicFetch.mockResolvedValueOnce(new Response(null, { status: 403 }));
    const { host } = await mount(
      h(ContactProfile, {
        contactName: "Bob Meadow",
        contactUrl: second.url,
        webId: ME,
        onOpen: () => {},
      }),
    );
    await click(button(host, "Show profile details") as Element);
    await settle(() =>
      expect(host.textContent).toContain("You don't have access to this profile."),
    );
    await click(button(host, "Show profile details") as Element);
    await settle(() => expect(host.textContent).toContain("Meadow Works"));
  });
  it.each([
    true,
    false,
  ])("keeps a live status and follows focus only if it stayed on the lookup button (%s)", async (stay) => {
    const response = deferred<Response>();
    publicFetch.mockReturnValueOnce(response.promise);
    const { host } = await mount(
      h(ContactProfile, {
        contactName: "Bob Meadow",
        contactUrl: second.url,
        webId: ME,
        onOpen: vi.fn(),
      }),
    );
    const lookup = button(host, "Show profile details") as HTMLButtonElement;
    const open = host.querySelector("a") as HTMLAnchorElement;
    const live = host.querySelector('[role="status"]') as HTMLElement;
    lookup.focus();
    await click(lookup);
    expect(document.activeElement).toBe(lookup);
    if (!stay) open.focus();
    const waiting = live.textContent;
    await act(() => response.resolve(turtle(PROFILE)));
    await settle(() => expect(host.querySelector(".con-profile-card")).not.toBeNull());
    const result = host.querySelector(".con-profile-card");
    expect(document.activeElement).toBe(stay ? result : open);
    expect(host.querySelector('[role="status"]')).toBe(live);
    expect(live.textContent).toBe("Profile details loaded for Bob Meadow.");
    expect(waiting).toContain("Loading");
    expect(button(host, "Show profile details")).toBeUndefined();
  });
  it("keeps a profile lookup that finished after sign-out off the card", async () => {
    let active = true;
    env.session.active = () => active;
    const reply = deferred<Response>();
    publicFetch.mockReturnValueOnce(reply.promise);
    const { host } = await mount(
      h(ContactProfile, { contactName: "Bob", contactUrl: second.url, webId: ME, onOpen: vi.fn() }),
    );
    await click(button(host, "Show profile details") as HTMLButtonElement);
    expect(publicFetch).toHaveBeenCalledOnce();
    active = false;
    await act(() => reply.resolve(new Response(null, { status: 403 })));
    expect(host.textContent).not.toContain("You don't have access");
  });
  it("ignores repeated lookup presses and keeps focus on a refusal", async () => {
    const response = deferred<Response>();
    publicFetch.mockReturnValue(response.promise);
    const { host } = await mount(
      h(ContactProfile, {
        contactName: "Bob Meadow",
        contactUrl: second.url,
        webId: ME,
        onOpen: vi.fn(),
      }),
    );
    const lookup = button(host, "Show profile details") as HTMLButtonElement;
    lookup.focus();
    await click(lookup);
    await click(lookup);
    expect(publicFetch).toHaveBeenCalledTimes(1);
    expect(lookup.getAttribute("aria-disabled")).toBe("true");
    await act(() => response.resolve(new Response(null, { status: 403 })));
    await settle(() => expect(host.textContent).toContain("You don't have access"));
    expect(document.activeElement).toBe(lookup);
    expect(lookup.getAttribute("aria-disabled")).not.toBe("true");
  });
  it("isn't there when the contact has it all, or isn't in the address book", async () => {
    expect(
      await card({
        name: "Bob Meadow",
        webId: ME,
        organization: "Meadow",
        emails: ["mailto:bob@meadow.example"],
      }),
    ).toBeNull();
    expect(await card({ name: "Someone else", webId: ME })).toBeNull();
  });
  it("never offers the other card by itself when the open one no longer matches", async () => {
    env.others = [second];
    expect(await card({ name: "A new name", webId: ME })).toBeNull();
  });
});

describe("a contact read from a code", () => {
  const details = { data: { name: "Petra Lane", emails: ["mailto:petra@example.org"] } };
  it.each([
    "",
    "scan=another",
    "name=Brendan&email=brendan%40example.org",
  ])("never carries an interrupted scan into a different new contact link (%s)", async (params) => {
    const id = handScanned(session(), details);
    env.params = params;
    const { host } = await mount(h(ContactEditor));
    expect(value(host, "name")).toBe(params.startsWith("name") ? "Brendan" : "");
    expect(value(host, "emails.0.value")).toBe(
      params.startsWith("name") ? "brendan@example.org" : "",
    );
    expect(scanned(session(), id)).toBe(details);
  });
  it("lets only one new contact read the scan even if the link is opened twice", async () => {
    const id = handScanned(session(), details);
    env.params = `scan=${id}`;
    const first = await mount(h(StrictMode, null, h(ContactEditor)));
    const second = await mount(h(ContactEditor));
    expect(value(first.host, "name")).toBe("Petra Lane");
    expect(value(second.host, "name")).toBe("");
    env.params = "name=Brendan";
    await first.render(h(StrictMode, null, h(ContactEditor)));
    expect(value(first.host, "name")).toBe("Brendan");
  });
  it("expires abandoned links, including when background timers are paused", () => {
    vi.useFakeTimers();
    try {
      const id = handScanned(session(), details);
      const next = handScanned(session(), details);
      expect(scanned(session(), next)).toBe(details);
      expect(scanned(session(), id)).toBeUndefined();
      vi.setSystemTime(Date.now() + 300_000);
      expect(scanned(session(), next)).toBeUndefined();
      const last = handScanned(session(), details);
      vi.advanceTimersByTime(300_000);
      expect(scanned(session(), last)).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
  it("keeps a scan out of a different session, even for the same account", async () => {
    const first = session();
    const id = handScanned(first, details);
    env.params = `scan=${id}`;
    env.session = { ...env.session };
    const { host } = await mount(h(ContactEditor));
    expect(value(host, "name")).toBe("");
    expect(value(host, "emails.0.value")).toBe("");
    expect(scanned(session(), id)).toBeUndefined();
    expect(scanned(first, id)).toBe(details);
  });
  it("leaves a newer scan in place when the previous form closes", async () => {
    const id = handScanned(session(), details);
    env.params = `scan=${id}`;
    const view = await mount(h(ContactEditor));
    const next = { data: { name: "New contact" } };
    const newer = handScanned(session(), next);
    clearScanned(session(), id);
    await view.unmount();
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(scanned(session(), newer)).toBe(next);
  });
  it("starts a new contact that can be saved at once", async () => {
    const id = handScanned(session(), details);
    env.params = `scan=${id}`;
    expect(scanned(session(), id)).toBe(details);
    const { host, unmount } = await mount(h(StrictMode, null, h(ContactEditor)));
    expect(value(host, "name")).toBe("Petra Lane");
    expect(value(host, "emails.0.value")).toBe("petra@example.org");
    await settle(() => expect(scanned(session(), id)).toBeUndefined());
    expect(value(host, "name")).toBe("Petra Lane");
    await click(button(host, "Save contact") as Element);
    await settle(() => expect(env.create).toHaveBeenCalled());
    expect(env.create.mock.calls[0]?.[0]).toMatchObject(details.data);
    await unmount();
    await settle(() => expect(scanned(session(), id)).toBeUndefined());
  });
  it("is warned about on leaving, and doesn't come back for the next new contact", async () => {
    const id = handScanned(session(), details);
    env.params = `scan=${id}`;
    const view = await mount(h(ContactEditor));
    await click(button(view.host, "Cancel") as Element);
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
      "Discard changes?",
    );
    expect(env.replace).not.toHaveBeenCalled();
    await view.unmount();
    await settle(() => expect(scanned(session(), id)).toBeUndefined());
    const { host } = await mount(h(ContactEditor));
    expect(value(host, "name")).toBe("");
  });
  it("isn't put into a contact that is being edited", async () => {
    const id = handScanned(session(), details);
    env.params = `scan=${id}`;
    env.contact = { url: "https://pod.example/contacts/people/bob.ttl", data: { name: "Bob" } };
    const { host } = await mount(h(ContactEditor, { contactRef: "bob" }));
    expect(value(host, "name")).toBe("Bob");
    expect(scanned(session(), id)).toBe(details);
  });
});

describe("reading the picture of a profile", () => {
  it("asks another site without credentials, and the user's own storage with their account", async () => {
    publicFetch.mockResolvedValue(new Response(PIXEL));
    ownFetch.mockResolvedValue(new Response(PIXEL));
    expect((await profilePhoto(session(), "https://bob.example/p.png"))?.type).toBe("image/png");
    expect(publicFetch.mock.calls[0]?.[1]).toMatchObject({
      credentials: "omit",
      redirect: "error",
    });
    expect(ownFetch).not.toHaveBeenCalled();
    expect(await profilePhoto(session(), "https://pod.example/p.png")).toBeDefined();
    expect(ownFetch).toHaveBeenCalledTimes(1);
    env.session = { ...env.session, mode: "demo", publicFetch: undefined };
    ownFetch.mockResolvedValue(new Response(PIXEL));
    expect(await profilePhoto(session(), "https://bob.demo.pod/p.png")).toBeDefined();
    expect(publicFetch).toHaveBeenCalledTimes(1);
  });
  it.each([
    ["is missing", () => new Response(null, { status: 404 })],
    ["is refused", () => new Response(null, { status: 403 })],
    ["is empty", () => new Response(null, { status: 204 })],
    ["isn't a picture", () => new Response("<svg onload=alert(1)>")],
    ["is too large", () => new Response(new Uint8Array(PROFILE_PHOTO_BYTES + 1))],
  ])("gives none when it %s", async (_, answer) => {
    publicFetch.mockResolvedValue(answer());
    expect(await profilePhoto(session(), "https://bob.example/p.png")).toBeUndefined();
  });
  it("reports a refused photo even if closing the error response fails", async () => {
    const cancel = vi.fn().mockRejectedValue(new Error("Connection closed"));
    publicFetch.mockResolvedValueOnce(
      new Response(new ReadableStream({ cancel }), { status: 403 }),
    );
    const denied = vi.fn();
    expect(await profilePhoto(session(), "https://bob.example/p.png", denied)).toBeUndefined();
    expect(denied).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledOnce();
  });
  it("stops an oversized download even when the stream can't be cancelled cleanly", async () => {
    const cancel = vi.fn().mockRejectedValue(new Error("Connection closed"));
    publicFetch.mockResolvedValue(
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(PROFILE_PHOTO_BYTES));
            controller.enqueue(new Uint8Array(1));
          },
          cancel,
        }),
      ),
    );
    expect(await profilePhoto(session(), "https://bob.example/p.png")).toBeUndefined();
    expect(cancel).toHaveBeenCalledOnce();
  });
  it("stops waiting for one that never comes", async () => {
    vi.useFakeTimers();
    try {
      publicFetch.mockImplementation(() => new Promise(() => {}));
      const waiting = profilePhoto(session(), "https://bob.example/p.png");
      await vi.advanceTimersByTimeAsync(8000);
      expect(await waiting).toBeUndefined();
      expect(publicFetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
