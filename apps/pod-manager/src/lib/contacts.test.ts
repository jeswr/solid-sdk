import { buildPerson, parsePerson } from "@jeswr/solid-task-model/contacts";
import { readResource, writeResource } from "./pod-data.js";
import { describe, it, expect, vi } from "vitest";
import { MissingEtagError } from "./errors.js";
import {
  parseContact,
  buildContact,
  contactsStore,
  CONTACT_CLASS,
  stripScheme,
  toMailto,
  toTel,
} from "./contacts.js";
import {
  createMemoryPod,
  TEST_POD_ROOT,
  TEST_WEBID,
} from "./integrations/core/testing.js";

const url = `${TEST_POD_ROOT}contacts/c.ttl`;

describe("uri helpers", () => {
  it("wraps and strips mailto:", () => {
    expect(toMailto("a@b.com")).toBe("mailto:a@b.com");
    expect(stripScheme("mailto:a@b.com")).toBe("a@b.com");
    expect(toMailto("  ")).toBeUndefined();
  });
  it("wraps and strips tel:, normalising the number", () => {
    expect(toTel("+1 (555) 123-4567")).toBe("tel:+15551234567");
    expect(stripScheme("tel:+15551234567")).toBe("+15551234567");
    expect(toTel(undefined)).toBeUndefined();
  });
});

describe("buildContact / parseContact round-trip", () => {
  it("preserves name, email, phone and note", () => {
    const ds = buildContact(url, {
      fn: "Ada Lovelace",
      email: "ada@example.com",
      phone: "+44 20 7946 0958",
      note: "Met at conference",
    });
    const c = parseContact(url, ds);
    expect(c?.fn).toBe("Ada Lovelace");
    expect(c?.email).toBe("ada@example.com");
    expect(c?.phone).toBe("+442079460958");
    expect(c?.note).toBe("Met at conference");
  });

  it("stamps vcard:Individual and serialises emails as mailto: IRIs", () => {
    const ds = buildContact(url, { fn: "X", email: "x@y.z" });
    expect([...ds].some((q) => q.object.value === CONTACT_CLASS)).toBe(true);
    expect([...ds].some((q) => q.object.value === "mailto:x@y.z")).toBe(true);
  });

  it("preserves a contact WebID (vcard:url) for the people-picker", () => {
    const webId = "https://ada.example/profile/card#me";
    const ds = buildContact(url, { fn: "Ada", webId });
    expect([...ds].some((q) => q.object.value === webId)).toBe(true);
    expect(parseContact(url, ds)?.webId).toBe(webId);
  });

  it("handles a contact with only a name", () => {
    const ds = buildContact(url, { fn: "Nameless Only" });
    const c = parseContact(url, ds);
    expect(c?.fn).toBe("Nameless Only");
    expect(c?.email).toBeUndefined();
    expect(c?.phone).toBeUndefined();
  });

  it("returns undefined for a non-contact document", () => {
    const ds = buildContact(url, { fn: "X" });
    expect(parseContact(`${TEST_POD_ROOT}contacts/other.ttl`, ds)).toBeUndefined();
  });
});

describe("contactsStore (I/O)", () => {
  it("creates, updates and deletes a contact", async () => {
    const pod = createMemoryPod();
    const store = contactsStore({ podRoot: TEST_POD_ROOT, webId: TEST_WEBID, fetchImpl: pod.fetch });
    const { url: created, etag } = await store.create({ fn: "Grace", email: "grace@navy.mil" }, "Grace");
    let items = await store.list();
    expect(items).toHaveLength(1);
    expect(items[0].data.email).toBe("grace@navy.mil");

    await store.update(created, { fn: "Grace Hopper", email: "grace@navy.mil" }, etag);
    const reread = await store.read(created);
    expect(reread?.data.fn).toBe("Grace Hopper");

    await store.remove(created);
    items = await store.list();
    expect(items).toHaveLength(0);
  });
});

describe("contact organizations", () => {
  it("keeps organization separate from notes and omits missing or blank names", () => {
    const contact = { fn: "Ada", organization: "Analytical Engines", note: "Conference" };
    expect(parseContact(url, buildContact(url, contact))).toMatchObject(contact);
    for (const organization of [" ", undefined]) {
      const parsed = parseContact(url, buildContact(url, { ...contact, organization }));
      expect(parsed?.fn).toBe("Ada");
      expect(parsed?.organization).toBeUndefined();
    }
  });

  it("updates a DAV #this contact in place without dropping other values", async () => {
    const fetchImpl = createMemoryPod().fetch;
    const store = contactsStore({ podRoot: TEST_POD_ROOT, webId: TEST_WEBID, fetchImpl });
    const card = {
      name: "Ada", organization: "Engine Co.", note: "Keep",
      emails: ["mailto:a@example.org", "mailto:b@example.org"], phones: ["tel:+44123"],
      webId: "https://ada.example/profile#me", inAddressBook: `${TEST_POD_ROOT}contacts/index.ttl#this`,
    };
    await writeResource(url, buildPerson(url, card), { fetchImpl, createOnly: true });
    const first = (await store.read(url))!;
    expect(first?.data).toEqual({
      fn: card.name, organization: card.organization, note: card.note, email: "a@example.org",
      phone: "+44123", webId: card.webId,
    });
    const read = async () => parsePerson(url, (await readResource(url, fetchImpl)).dataset);
    const { organization: old, ...rest } = first.data;
    const renamed = await store.update(url, { ...rest, fn: "Ada L." }, first.etag);
    expect(await read()).toMatchObject({ ...card, name: "Ada L.", organization: old });
    const updated = await store.update(url, { ...rest, organization: "New" }, renamed.etag);
    expect(await read()).toMatchObject({ ...card, organization: "New" });
    await expect(store.update(url, first.data, first.etag)).rejects.toMatchObject({ status: 412 });
    await store.update(url, {
      ...rest, organization: undefined, email: "new@example.org", phone: undefined, webId: undefined,
    }, updated.etag);
    const cleared = await read();
    expect(cleared).toMatchObject({ name: "Ada", emails: ["mailto:new@example.org", "mailto:b@example.org"], note: "Keep" });
    expect(cleared?.organization).toBeUndefined();
    expect(cleared?.phones).toBeUndefined();
    expect(cleared?.webId).toBeUndefined();
  });
});

it("refuses a save without a version tag even if the caller omits the ETag argument", async () => {
  const pod = createMemoryPod();
  await writeResource(url, buildContact(url, { fn: "Original" }), { fetchImpl: pod.fetch, createOnly: true });
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    const response = await pod.fetch(input, init);
    response.headers.delete("etag");
    return response;
  });
  const store = contactsStore({ podRoot: TEST_POD_ROOT, webId: TEST_WEBID, fetchImpl });
  const initial = await store.read(url);
  expect(initial?.etag).toBeNull();
  await expect(store.update(url, { fn: "New" })).rejects.toBeInstanceOf(MissingEtagError);
  expect(fetchImpl.mock.calls.map(([, init]) => init?.method ?? "GET")).toEqual(["GET", "GET"]);
});
