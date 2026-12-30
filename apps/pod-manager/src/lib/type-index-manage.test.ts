// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate; see docs/MODEL-PROVENANCE.md
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { describe, it, expect } from "vitest";
import { Parser, Store } from "n3";
import {
  listAllRegistrations,
  addRegistration,
  removeRegistration,
} from "./type-index-manage.js";

const WEBID = "https://alice.example/profile/card#me";
const PUBLIC_INDEX = "https://alice.example/settings/publicTypeIndex.ttl";
const PRIVATE_INDEX = "https://alice.example/settings/privateTypeIndex.ttl";
const EVENT = "http://schema.org/Event";
const CONTACT = "http://www.w3.org/2006/vcard/ns#Individual";

const PROFILE = `
@prefix solid: <http://www.w3.org/ns/solid/terms#>.
@prefix foaf: <http://xmlns.com/foaf/0.1/>.
<${WEBID}> a foaf:Person ;
  solid:publicTypeIndex <${PUBLIC_INDEX}> ;
  solid:privateTypeIndex <${PRIVATE_INDEX}> .
`;

const PUBLIC_TTL = `
@prefix solid: <http://www.w3.org/ns/solid/terms#>.
@prefix schema: <http://schema.org/>.
<> a solid:TypeIndex, solid:ListedDocument .
<#reg-events> a solid:TypeRegistration ;
  solid:forClass schema:Event ;
  solid:instanceContainer <https://alice.example/calendar/> .
`;

const PRIVATE_TTL = `
@prefix solid: <http://www.w3.org/ns/solid/terms#>.
@prefix vcard: <http://www.w3.org/2006/vcard/ns#>.
<> a solid:TypeIndex, solid:UnlistedDocument .
<#reg-contacts> a solid:TypeRegistration ;
  solid:forClass vcard:Individual ;
  solid:instanceContainer <https://alice.example/contacts/> .
`;

/** A tiny in-memory index server keyed by document URL, with ETags + If-Match. */
function indexPod(seed: Record<string, string>) {
  const store = new Map<string, { body: string; v: number }>();
  for (const [k, v] of Object.entries(seed)) store.set(k, { body: v, v: 1 });
  const strip = (u: string) => (u.includes("#") ? u.slice(0, u.indexOf("#")) : u);
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = strip(typeof input === "string" ? input : input.toString());
    const method = (init?.method ?? "GET").toUpperCase();
    const cur = store.get(url);
    if (method === "GET") {
      if (!cur) return new Response("nf", { status: 404 });
      return new Response(cur.body, {
        status: 200,
        headers: { "content-type": "text/turtle", etag: `"v${cur.v}"` },
      });
    }
    if (method === "PUT") {
      const ifMatch = new Headers(init?.headers).get("if-match");
      if (ifMatch && (!cur || `"v${cur.v}"` !== ifMatch)) {
        return new Response("precondition", { status: 412 });
      }
      store.set(url, { body: String(init?.body ?? ""), v: (cur?.v ?? 0) + 1 });
      return new Response(null, { status: 205, headers: { etag: `"v${(cur?.v ?? 0) + 1}"` } });
    }
    return new Response("nope", { status: 405 });
  }) as typeof fetch;
  const dataset = (url: string) => {
    const body = store.get(strip(url))?.body ?? "";
    const s = new Store();
    if (body.trim()) s.addQuads(new Parser({ baseIRI: strip(url) }).parse(body));
    return s;
  };
  return { fetch: fetchImpl, dataset, get: (u: string) => store.get(strip(u))?.body };
}

function profileDataset(): import("@rdfjs/types").DatasetCore {
  const s = new Store();
  s.addQuads(new Parser().parse(PROFILE));
  return s;
}

describe("listAllRegistrations", () => {
  it("enumerates registrations across both indexes, tagged with kind + subject", async () => {
    const pod = indexPod({ [PUBLIC_INDEX]: PUBLIC_TTL, [PRIVATE_INDEX]: PRIVATE_TTL });
    const out = await listAllRegistrations(WEBID, profileDataset(), pod.fetch);

    expect(out.publicIndex).toBe(PUBLIC_INDEX);
    expect(out.privateIndex).toBe(PRIVATE_INDEX);
    expect(out.registrations).toHaveLength(2);

    const ev = out.registrations.find((r) => r.forClass === EVENT);
    expect(ev?.indexKind).toBe("public");
    expect(ev?.container).toBe("https://alice.example/calendar/");
    expect(ev?.subject).toBe(`${PUBLIC_INDEX}#reg-events`);

    const ct = out.registrations.find((r) => r.forClass === CONTACT);
    expect(ct?.indexKind).toBe("private");
  });

  it("tolerates a missing index (404) without failing", async () => {
    const pod = indexPod({ [PUBLIC_INDEX]: PUBLIC_TTL }); // private absent
    const out = await listAllRegistrations(WEBID, profileDataset(), pod.fetch);
    expect(out.registrations).toHaveLength(1);
    expect(out.registrations[0].indexKind).toBe("public");
  });
});

describe("addRegistration", () => {
  it("adds a new container registration (read-modify-write)", async () => {
    const pod = indexPod({ [PUBLIC_INDEX]: PUBLIC_TTL });
    const res = await addRegistration({
      indexUrl: PUBLIC_INDEX,
      registration: { forClass: CONTACT, container: "https://alice.example/contacts/" },
      fetchImpl: pod.fetch,
    });
    expect(res.added).toBe(true);

    const after = await listAllRegistrations(WEBID, profileDataset(), pod.fetch);
    expect(after.registrations.some((r) => r.forClass === CONTACT)).toBe(true);
  });

  it("normalises a container target to a trailing slash", async () => {
    const pod = indexPod({ [PUBLIC_INDEX]: PUBLIC_TTL });
    await addRegistration({
      indexUrl: PUBLIC_INDEX,
      registration: { forClass: CONTACT, container: "https://alice.example/contacts" }, // no slash
      fetchImpl: pod.fetch,
    });
    const after = await listAllRegistrations(WEBID, profileDataset(), pod.fetch);
    const ct = after.registrations.find((r) => r.forClass === CONTACT);
    expect(ct?.container).toBe("https://alice.example/contacts/");
  });

  it("is idempotent for an identical entry", async () => {
    const pod = indexPod({ [PUBLIC_INDEX]: PUBLIC_TTL });
    const res = await addRegistration({
      indexUrl: PUBLIC_INDEX,
      registration: { forClass: EVENT, container: "https://alice.example/calendar/" },
      fetchImpl: pod.fetch,
    });
    expect(res.added).toBe(false);
  });

  it("rejects when neither or both of container/instance are given", async () => {
    const pod = indexPod({ [PUBLIC_INDEX]: PUBLIC_TTL });
    await expect(
      addRegistration({ indexUrl: PUBLIC_INDEX, registration: { forClass: EVENT }, fetchImpl: pod.fetch }),
    ).rejects.toThrow(TypeError);
    await expect(
      addRegistration({
        indexUrl: PUBLIC_INDEX,
        registration: { forClass: EVENT, container: "https://a/", instance: "https://a/x" },
        fetchImpl: pod.fetch,
      }),
    ).rejects.toThrow(TypeError);
  });

  it("supports an instance (single resource) registration", async () => {
    const pod = indexPod({ [PUBLIC_INDEX]: PUBLIC_TTL });
    await addRegistration({
      indexUrl: PUBLIC_INDEX,
      registration: { forClass: "http://schema.org/ImageObject", instance: "https://alice.example/p.ttl" },
      fetchImpl: pod.fetch,
    });
    const after = await listAllRegistrations(WEBID, profileDataset(), pod.fetch);
    const img = after.registrations.find((r) => r.forClass === "http://schema.org/ImageObject");
    expect(img?.instance).toBe("https://alice.example/p.ttl");
    expect(img?.container).toBeUndefined();
  });
});

describe("removeRegistration", () => {
  it("removes every triple about the registration subject", async () => {
    const pod = indexPod({ [PUBLIC_INDEX]: PUBLIC_TTL });
    const res = await removeRegistration({
      indexUrl: PUBLIC_INDEX,
      subject: `${PUBLIC_INDEX}#reg-events`,
      fetchImpl: pod.fetch,
    });
    expect(res.removed).toBe(true);

    const after = await listAllRegistrations(WEBID, profileDataset(), pod.fetch);
    expect(after.registrations).toHaveLength(0);
    // The index document itself is preserved (its type triples remain).
    expect(pod.get(PUBLIC_INDEX)).toContain("TypeIndex");
  });

  it("is a no-op for an unknown subject", async () => {
    const pod = indexPod({ [PUBLIC_INDEX]: PUBLIC_TTL });
    const res = await removeRegistration({
      indexUrl: PUBLIC_INDEX,
      subject: `${PUBLIC_INDEX}#reg-nope`,
      fetchImpl: pod.fetch,
    });
    expect(res.removed).toBe(false);
  });
});

// SolidOS 3.1.2, contacts-pane 4.1.0 > Sharing > private link to this address book.
const PREFS = "https://alice.example/settings/prefs.ttl";
const BOOK = "http://www.w3.org/2006/vcard/ns#AddressBook";
const SUBJECT = `${PRIVATE_INDEX}#id1798673286181`;
const ADDRESS_BOOK = "https://alice.example/settings/friends/index.ttl#this";
const SOLIDOS = `${PRIVATE_TTL}
  <#id1798673286181> solid:forClass <${BOOK}>;
    solid:instance <friends/index.ttl#this>.`;
const privateBook = { forClass: BOOK, instance: ADDRESS_BOOK };

describe("managing SolidOS links", () => {
  it("finds both forms via preferences and keeps their original identifiers", async () => {
    const pod = indexPod({
      [PREFS]: PROFILE,
      [PRIVATE_INDEX]: SOLIDOS,
      [PUBLIC_INDEX]: PUBLIC_TTL,
    });
    const profile = new Store(new Parser().parse(
      `<${WEBID}> <http://www.w3.org/ns/pim/space#preferencesFile> <${PREFS}>.`,
    ));
    const view = await listAllRegistrations(WEBID, profile, pod.fetch);
    expect(view.privateIndex).toBe(PRIVATE_INDEX);
    expect(view.publicIndex).toBe(PUBLIC_INDEX);
    expect(view.registrations).toHaveLength(3);
    expect(view.registrations).toContainEqual({
      ...privateBook,
      indexKind: "private",
      indexUrl: PRIVATE_INDEX,
      subject: SUBJECT,
    });
  });

  it("returns the actual subject on an identical instance without writing", async () => {
    const pod = indexPod({ [PRIVATE_INDEX]: SOLIDOS });
    expect(await addRegistration({
      indexUrl: PRIVATE_INDEX, registration: privateBook, fetchImpl: pod.fetch,
    })).toEqual({ added: false, subject: SUBJECT });
    expect(pod.get(PRIVATE_INDEX)).toBe(SOLIDOS);
  });

  it("does not reuse an occupied fragment, even if only the kind differs", async () => {
    const pod = indexPod({ [PRIVATE_INDEX]: SOLIDOS });
    const options = { indexUrl: PRIVATE_INDEX, fetchImpl: pod.fetch };
    const folder = { forClass: EVENT, container: "https://alice.example/archive/" };
    const first = await addRegistration({ ...options, registration: folder });
    const before = pod.dataset(PRIVATE_INDEX);
    const second = await addRegistration({ ...options, registration: { forClass: EVENT, instance: folder.container } });
    expect(second.subject).not.toBe(first.subject);
    for (const quad of before) expect(pod.dataset(PRIVATE_INDEX).has(quad)).toBe(true);
  });

  it("removes an untyped link without removing its label or its neighbours", async () => {
    const label = `<#id1798673286181> <http://www.w3.org/2000/01/rdf-schema#label> "Llyfr"@cy.`;
    const pod = indexPod({ [PRIVATE_INDEX]: `${SOLIDOS}\n${label}` });
    const options = { indexUrl: PRIVATE_INDEX, subject: SUBJECT, fetchImpl: pod.fetch };
    expect(await removeRegistration(options)).toEqual({ removed: true });
    const left = indexPod({ [PRIVATE_INDEX]: `${PRIVATE_TTL}\n${label}` }).dataset(PRIVATE_INDEX);
    const after = pod.dataset(PRIVATE_INDEX);
    for (const quad of left) expect(after.has(quad)).toBe(true);
    expect(after.size).toBe(left.size);
    expect(await removeRegistration(options)).toEqual({ removed: false });
  });

  it("keeps other types and refuses to remove the document as a registration", async () => {
    const other = '<#reg-contacts> a <urn:ExternalType>.';
    const pod = indexPod({ [PRIVATE_INDEX]: `${SOLIDOS}\n${other}` });
    const options = { indexUrl: PRIVATE_INDEX, fetchImpl: pod.fetch };
    await removeRegistration({ ...options, subject: `${PRIVATE_INDEX}#reg-contacts` });
    expect(pod.get(PRIVATE_INDEX)).toContain("urn:ExternalType");
    expect(await removeRegistration({ ...options, subject: PRIVATE_INDEX })).toEqual({ removed: false });
    expect(pod.get(PRIVATE_INDEX)).toContain("UnlistedDocument");
  });

  it("does not destroy several locations on a shared subject", async () => {
    const data = `${SOLIDOS} <#reg-contacts> solid:instance <friends/index.ttl#this>.`;
    const pod = indexPod({ [PRIVATE_INDEX]: data });
    await expect(removeRegistration({
      indexUrl: PRIVATE_INDEX, subject: `${PRIVATE_INDEX}#reg-contacts`, fetchImpl: pod.fetch,
    })).rejects.toThrow();
    expect(pod.get(PRIVATE_INDEX)).toBe(data);
  });

  it.each([null, 'W/"old"', '*'])("will not write with an unsafe ETag (%s)", async (etag) => {
    const pod = indexPod({ [PRIVATE_INDEX]: SOLIDOS });
    const fetchImpl: typeof fetch = async (input, init) => {
      const response = await pod.fetch(input, init);
      if (etag) response.headers.set("etag", etag);
      else response.headers.delete("etag");
      return response;
    };
    const options = { indexUrl: PRIVATE_INDEX, fetchImpl };
    await expect(removeRegistration({ ...options, subject: SUBJECT })).rejects.toThrow();
    await expect(addRegistration({
      ...options, registration: { forClass: EVENT, instance: ADDRESS_BOOK },
    })).rejects.toThrow();
    expect(pod.get(PRIVATE_INDEX)).toBe(SOLIDOS);
  });

  it("will not add a private link to a listed index", async () => {
    const pod = indexPod({ [PRIVATE_INDEX]: PUBLIC_TTL });
    await expect(addRegistration({
      indexUrl: PRIVATE_INDEX, indexKind: "private", registration: privateBook, fetchImpl: pod.fetch,
    })).rejects.toThrow();
    expect(pod.get(PRIVATE_INDEX)).toBe(PUBLIC_TTL);
  });
});

it("refuses a stale view when the same subject now points somewhere else", async () => {
  const pod = indexPod({ [PRIVATE_INDEX]: SOLIDOS });
  await expect(removeRegistration({
    indexUrl: PRIVATE_INDEX, subject: SUBJECT, fetchImpl: pod.fetch,
    registration: { ...privateBook, instance: "https://alice.example/other" },
  })).rejects.toThrow();
  expect(pod.get(PRIVATE_INDEX)).toBe(SOLIDOS);
});

it("removes just the chosen location if two share a class", async () => {
  const pod = indexPod({ [PRIVATE_INDEX]: `${SOLIDOS} <#reg-contacts> solid:instance <friends/index.ttl#this>.` });
  await removeRegistration({
    indexUrl: PRIVATE_INDEX, subject: `${PRIVATE_INDEX}#reg-contacts`, fetchImpl: pod.fetch,
    registration: { forClass: CONTACT, instance: ADDRESS_BOOK },
  });
  const before = indexPod({ [PRIVATE_INDEX]: SOLIDOS }).dataset(PRIVATE_INDEX);
  const after = pod.dataset(PRIVATE_INDEX);
  for (const quad of before) expect(after.has(quad)).toBe(true);
  expect(after.size).toBe(before.size);
});

it("refuses public Read on a private index even without a ListedDocument type", async () => {
  const pod = indexPod({ [PRIVATE_INDEX]: SOLIDOS });
  const fetchImpl: typeof fetch = async (input, init) => {
    const res = await pod.fetch(input, init);
    res.headers.set("wac-allow", 'public="read"');
    return res;
  };
  await expect(addRegistration({
    indexUrl: PRIVATE_INDEX, indexKind: "private", registration: { ...privateBook, forClass: EVENT }, fetchImpl,
  })).rejects.toThrow();
  expect(pod.get(PRIVATE_INDEX)).toBe(SOLIDOS);
});

it("finds an unlabelled blank subject by its unique class and target after reloading", async () => {
  const data = `${SOLIDOS} [] a solid:TypeRegistration; solid:forClass <urn:More>; solid:instance <friends/>.`;
  const pod = indexPod({ [PRIVATE_INDEX]: data });
  const list = await listAllRegistrations(WEBID, profileDataset(), pod.fetch);
  const row = list.registrations.find((entry) => entry.forClass === "urn:More");
  if (!row) throw new Error("Missing blank registration");
  const result = await removeRegistration({ ...row, registration: row, fetchImpl: pod.fetch });
  expect(result.removed).toBe(true);
  const left = indexPod({ [PRIVATE_INDEX]: SOLIDOS }).dataset(PRIVATE_INDEX);
  const after = pod.dataset(PRIVATE_INDEX);
  for (const quad of left) expect(after.has(quad)).toBe(true);
  expect(after.size).toBe(left.size);
});

it("preserves other classes using the same target", async () => {
  const pod = indexPod({ [PRIVATE_INDEX]: `${SOLIDOS} <#reg-contacts> solid:forClass <urn:More>.` });
  await removeRegistration({
    indexUrl: PRIVATE_INDEX, subject: `${PRIVATE_INDEX}#reg-contacts`, fetchImpl: pod.fetch,
    registration: { forClass: "urn:More", container: "https://alice.example/contacts/" },
  });
  const left = indexPod({ [PRIVATE_INDEX]: SOLIDOS }).dataset(PRIVATE_INDEX);
  const after = pod.dataset(PRIVATE_INDEX);
  for (const quad of left) expect(after.has(quad)).toBe(true);
  expect(after.size).toBe(left.size);
});

it("leaves a named graph in an index unchanged", async () => {
  const pod = indexPod({ [PRIVATE_INDEX]: SOLIDOS });
  const fetchImpl: typeof fetch = async (input, init) => {
    if (init?.method === "PUT") return pod.fetch(input, init);
    return new Response(`${SOLIDOS} <#g> { <#more> a solid:TypeRegistration. }`, {
      headers: { "content-type": "application/trig", etag: '"v1"' },
    });
  };
  await expect(removeRegistration({ indexUrl: PRIVATE_INDEX, subject: SUBJECT, fetchImpl })).rejects.toThrow("named graphs");
  expect(pod.get(PRIVATE_INDEX)).toBe(SOLIDOS);
});
