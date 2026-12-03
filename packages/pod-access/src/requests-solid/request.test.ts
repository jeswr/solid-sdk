// AUTHORED-BY Claude Fable 5.2
import { parseRdf } from "@jeswr/fetch-rdf";
import { describe, expect, it, vi } from "vitest";
import { project } from "./inbox.js";
import {
  MAX_REQUEST_PURPOSE_LENGTH,
  MAX_REQUEST_TYPES,
  request,
  type SolidAccessRequest,
} from "./index.js";

const OWNER = "https://8.8.8.8/profile#me";
const INBOX = "https://8.8.4.4/inbox/";
const REQUESTER = "https://1.1.1.1/agents/reader#it";
const CONTACTS = "http://www.w3.org/2006/vcard/ns#Individual";
const NOTES = "https://schema.org/NoteDigitalDocument";
const PURPOSE = "https://w3id.org/dpv#ServiceProvision";
const NOW = Date.parse("2026-12-01T09:00:00.000Z");

function transport(inbox: Response | (() => Response), profile?: string) {
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    if (String(input) === OWNER.split("#")[0] && (init?.method ?? "GET") === "GET")
      return new Response(profile ?? `<${OWNER}> <http://www.w3.org/ns/ldp#inbox> <${INBOX}>.`, {
        headers: { "content-type": "text/turtle" },
      });
    if (String(input) === INBOX && init?.method === "POST")
      return typeof inbox === "function" ? inbox() : inbox;
    throw new Error(`Unexpected request ${init?.method} ${String(input)}`);
  });
  return { fetch, options: { fetch, webId: REQUESTER, clock: () => NOW } };
}
const created = (location?: string) =>
  new Response(null, { status: 201, headers: location === undefined ? {} : { location } });
const basic: SolidAccessRequest = { owner: OWNER, dataTypes: [CONTACTS], modes: ["read"] };
function posted(fetch: ReturnType<typeof transport>["fetch"]) {
  const call = fetch.mock.calls.find(([, init]) => init?.method === "POST");
  return { init: call?.[1] as RequestInit, body: call?.[1]?.body as string };
}

describe("Solid access request delivery", () => {
  it("posts a self-describing ODRL and ActivityStreams Offer that the owner's listing reads as pending", async () => {
    const assigned = `${INBOX}request-1.ttl`;
    const { fetch, options } = transport(created(assigned));
    const expiresAt = new Date("2027-01-01T00:00:00.000Z");
    const req = {
      owner: OWNER,
      dataTypes: [CONTACTS, NOTES, CONTACTS],
      modes: ["read", "append", "read"] as const,
      purpose: PURPOSE,
      expiresAt,
    };
    expect(await request(req, options)).toEqual({ url: assigned, inbox: INBOX });
    const { init, body } = posted(fetch);
    expect(new Headers(init.headers).get("content-type")).toBe("text/turtle");
    expect(body).toMatchInlineSnapshot(`
      "<> a <http://www.w3.org/ns/odrl/2/Offer>, <https://www.w3.org/ns/activitystreams#Offer>;
          <http://www.w3.org/ns/odrl/2/uid> <>;
          <http://www.w3.org/ns/odrl/2/assignee> <https://1.1.1.1/agents/reader#it>;
          <http://www.w3.org/ns/odrl/2/permission> _:b0, _:b1, _:b2, _:b3;
          <https://jeswr.org/ns/accm#dataClass> <http://www.w3.org/2006/vcard/ns#Individual>, <https://schema.org/NoteDigitalDocument>;
          <https://www.w3.org/ns/activitystreams#actor> <https://1.1.1.1/agents/reader#it>;
          <http://purl.org/dc/terms/created> "2026-12-01T09:00:00.000Z"^^<http://www.w3.org/2001/XMLSchema#dateTime>.
      _:b0 <http://www.w3.org/ns/odrl/2/assignee> <https://1.1.1.1/agents/reader#it>;
          <http://www.w3.org/ns/odrl/2/action> <http://www.w3.org/ns/odrl/2/read>;
          <http://www.w3.org/ns/odrl/2/target> <http://www.w3.org/2006/vcard/ns#Individual>;
          <http://www.w3.org/ns/odrl/2/constraint> _:b4, _:b5.
      _:b1 <http://www.w3.org/ns/odrl/2/assignee> <https://1.1.1.1/agents/reader#it>;
          <http://www.w3.org/ns/odrl/2/action> <http://www.w3.org/ns/auth/acl#Append>;
          <http://www.w3.org/ns/odrl/2/target> <http://www.w3.org/2006/vcard/ns#Individual>;
          <http://www.w3.org/ns/odrl/2/constraint> _:b6, _:b7.
      _:b2 <http://www.w3.org/ns/odrl/2/assignee> <https://1.1.1.1/agents/reader#it>;
          <http://www.w3.org/ns/odrl/2/action> <http://www.w3.org/ns/odrl/2/read>;
          <http://www.w3.org/ns/odrl/2/target> <https://schema.org/NoteDigitalDocument>;
          <http://www.w3.org/ns/odrl/2/constraint> _:b8, _:b9.
      _:b3 <http://www.w3.org/ns/odrl/2/assignee> <https://1.1.1.1/agents/reader#it>;
          <http://www.w3.org/ns/odrl/2/action> <http://www.w3.org/ns/auth/acl#Append>;
          <http://www.w3.org/ns/odrl/2/target> <https://schema.org/NoteDigitalDocument>;
          <http://www.w3.org/ns/odrl/2/constraint> _:b10, _:b11.
      _:b4 <http://www.w3.org/ns/odrl/2/leftOperand> <http://www.w3.org/ns/odrl/2/purpose>;
          <http://www.w3.org/ns/odrl/2/operator> <http://www.w3.org/ns/odrl/2/eq>;
          <http://www.w3.org/ns/odrl/2/rightOperand> <https://w3id.org/dpv#ServiceProvision>.
      _:b5 <http://www.w3.org/ns/odrl/2/leftOperand> <http://www.w3.org/ns/odrl/2/dateTime>;
          <http://www.w3.org/ns/odrl/2/operator> <http://www.w3.org/ns/odrl/2/lteq>;
          <http://www.w3.org/ns/odrl/2/rightOperand> "2027-01-01T00:00:00.000Z"^^<http://www.w3.org/2001/XMLSchema#dateTime>.
      _:b6 <http://www.w3.org/ns/odrl/2/leftOperand> <http://www.w3.org/ns/odrl/2/purpose>;
          <http://www.w3.org/ns/odrl/2/operator> <http://www.w3.org/ns/odrl/2/eq>;
          <http://www.w3.org/ns/odrl/2/rightOperand> <https://w3id.org/dpv#ServiceProvision>.
      _:b7 <http://www.w3.org/ns/odrl/2/leftOperand> <http://www.w3.org/ns/odrl/2/dateTime>;
          <http://www.w3.org/ns/odrl/2/operator> <http://www.w3.org/ns/odrl/2/lteq>;
          <http://www.w3.org/ns/odrl/2/rightOperand> "2027-01-01T00:00:00.000Z"^^<http://www.w3.org/2001/XMLSchema#dateTime>.
      _:b8 <http://www.w3.org/ns/odrl/2/leftOperand> <http://www.w3.org/ns/odrl/2/purpose>;
          <http://www.w3.org/ns/odrl/2/operator> <http://www.w3.org/ns/odrl/2/eq>;
          <http://www.w3.org/ns/odrl/2/rightOperand> <https://w3id.org/dpv#ServiceProvision>.
      _:b9 <http://www.w3.org/ns/odrl/2/leftOperand> <http://www.w3.org/ns/odrl/2/dateTime>;
          <http://www.w3.org/ns/odrl/2/operator> <http://www.w3.org/ns/odrl/2/lteq>;
          <http://www.w3.org/ns/odrl/2/rightOperand> "2027-01-01T00:00:00.000Z"^^<http://www.w3.org/2001/XMLSchema#dateTime>.
      _:b10 <http://www.w3.org/ns/odrl/2/leftOperand> <http://www.w3.org/ns/odrl/2/purpose>;
          <http://www.w3.org/ns/odrl/2/operator> <http://www.w3.org/ns/odrl/2/eq>;
          <http://www.w3.org/ns/odrl/2/rightOperand> <https://w3id.org/dpv#ServiceProvision>.
      _:b11 <http://www.w3.org/ns/odrl/2/leftOperand> <http://www.w3.org/ns/odrl/2/dateTime>;
          <http://www.w3.org/ns/odrl/2/operator> <http://www.w3.org/ns/odrl/2/lteq>;
          <http://www.w3.org/ns/odrl/2/rightOperand> "2027-01-01T00:00:00.000Z"^^<http://www.w3.org/2001/XMLSchema#dateTime>.
      "
    `);
    // Every statement about the request is on the document the inbox assigns.
    const dataset = await parseRdf(body, "text/turtle", { baseIRI: assigned });
    expect(project(assigned, dataset, '"1"').entry).toEqual({
      id: assigned,
      status: "pending",
      requester: REQUESTER,
      purpose: PURPOSE,
      dataTypes: [CONTACTS, NOTES],
      modes: ["read", "append"],
      modesByType: { [CONTACTS]: ["read", "append"], [NOTES]: ["read", "append"] },
      expiresAt: expiresAt.toISOString(),
      created: "2026-12-01T09:00:00.000Z",
    });
    expect(body).not.toContain("urn:uuid:");
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("carries a text purpose, omits absent constraints and uses the wall clock by default", async () => {
    const assigned = `${INBOX}r2`;
    const first = transport(created("r2"));
    const { clock: _clock, ...wallClock } = first.options;
    const before = Date.now();
    expect(await request({ ...basic, purpose: "Sync my address book" }, wallClock)).toEqual({
      url: assigned,
      inbox: INBOX,
    });
    const text = project(
      assigned,
      await parseRdf(posted(first.fetch).body, "text/turtle", { baseIRI: assigned }),
      null,
    ).entry;
    expect(text).toMatchObject({ status: "pending", purpose: "Sync my address book" });
    expect(Date.parse((text as { created: string }).created)).toBeGreaterThanOrEqual(before);
    const second = transport(created(assigned));
    await request(basic, second.options);
    const plain = project(
      assigned,
      await parseRdf(posted(second.fetch).body, "text/turtle", { baseIRI: assigned }),
      null,
    ).entry;
    expect(plain).toMatchObject({ status: "pending", modes: ["read"] });
    expect(plain).not.toHaveProperty("purpose");
    expect(plain).not.toHaveProperty("expiresAt");
  });

  it.each([
    ["no Location", undefined],
    ["the inbox itself", INBOX],
    ["an unsafe scheme", "javascript:alert(1)"],
    ["credentials", "https://user:secret@8.8.4.4/inbox/r"],
  ])("returns a null URL when the inbox answers with %s", async (_name, location) => {
    const { options } = transport(created(location));
    expect(await request(basic, options)).toEqual({ url: null, inbox: INBOX });
  });

  // Review L3: the inbox chooses Location; only a resource inside that inbox is reported.
  it.each([
    ["another origin", "https://evil.example/x"],
    ["another host on the same scheme", "https://8.8.8.8/inbox/x"],
    ["the same origin outside the inbox", "https://8.8.4.4/private/x"],
    ["a sibling whose name starts like the inbox", "https://8.8.4.4/inbox-evil/x"],
    ["a path that climbs out of the inbox", "../secret"],
    ["plain HTTP", "http://8.8.4.4/inbox/x"],
  ])("L3: returns a null URL when Location names %s", async (_name, location) => {
    const { options } = transport(created(location));
    expect(await request(basic, options)).toEqual({ url: null, inbox: INBOX });
  });

  it("L3: scopes Location to a slashless inbox as a container", async () => {
    const box = "https://8.8.4.4/box";
    const answers = ["https://8.8.4.4/box/r1", "https://8.8.4.4/boxes/r1", box];
    const fetch = vi.fn<typeof globalThis.fetch>(async (_input, init) =>
      init?.method === "POST"
        ? created(answers.shift())
        : new Response(`<${OWNER}> <http://www.w3.org/ns/ldp#inbox> <${box}>.`, {
            headers: { "content-type": "text/turtle" },
          }),
    );
    const options = { fetch, webId: REQUESTER, clock: () => NOW };
    expect(await request(basic, options)).toEqual({ url: `${box}/r1`, inbox: box });
    expect(await request(basic, options)).toEqual({ url: null, inbox: box });
    expect(await request(basic, options)).toEqual({ url: null, inbox: box });
  });

  it("L3: bounds the purpose length before any request", async () => {
    const { fetch, options } = transport(() => created("r"));
    await expect(
      request({ ...basic, purpose: "x".repeat(MAX_REQUEST_PURPOSE_LENGTH + 1) }, options),
    ).rejects.toThrow(RangeError);
    await expect(request({ ...basic, purpose: "x".repeat(300_000) }, options)).rejects.toThrow(
      RangeError,
    );
    expect(fetch).not.toHaveBeenCalled();
    const longest = "x".repeat(MAX_REQUEST_PURPOSE_LENGTH);
    expect((await request({ ...basic, purpose: longest }, options)).url).toBe(`${INBOX}r`);
    expect(posted(fetch).body).toContain(longest);
  });

  it("throws when the owner has no inbox or the inbox refuses, without retrying", async () => {
    const none = transport(created(), `<${OWNER}> <http://xmlns.com/foaf/0.1/name> "Owner".`);
    await expect(request(basic, none.options)).rejects.toThrow("no usable inbox");
    expect(none.fetch).toHaveBeenCalledTimes(1);
    const refused = transport(new Response(null, { status: 403 }));
    await expect(request(basic, refused.options)).rejects.toThrow("refused the request (403)");
    expect(refused.fetch).toHaveBeenCalledTimes(2);
  });

  it("validates everything before the first request", async () => {
    const { fetch, options } = transport(created());
    const bad = (req: object, opts: object = options) =>
      request(req as SolidAccessRequest, opts as typeof options);
    await expect(
      bad(basic, { ...options, webId: "http://xmlns.com/foaf/0.1/Agent" }),
    ).rejects.toThrow(TypeError);
    await expect(bad(basic, { ...options, webId: "not a url" })).rejects.toThrow(TypeError);
    await expect(
      bad({ ...basic, owner: "http://www.w3.org/ns/auth/acl#AuthenticatedAgent" }),
    ).rejects.toThrow(TypeError);
    await expect(bad({ ...basic, dataTypes: CONTACTS })).rejects.toThrow(TypeError);
    await expect(bad({ ...basic, modes: "read" })).rejects.toThrow(TypeError);
    await expect(bad({ ...basic, dataTypes: [] })).rejects.toThrow(RangeError);
    await expect(
      bad({
        ...basic,
        dataTypes: Array.from(
          { length: MAX_REQUEST_TYPES + 1 },
          (_, i) => `https://types.example/${i}`,
        ),
      }),
    ).rejects.toThrow(RangeError);
    await expect(bad({ ...basic, dataTypes: ["urn:not-http"] })).rejects.toThrow(TypeError);
    await expect(bad({ ...basic, modes: [] })).rejects.toThrow(TypeError);
    await expect(bad({ ...basic, modes: ["read", "control"] })).rejects.toThrow(TypeError);
    await expect(bad({ ...basic, purpose: "  " })).rejects.toThrow(TypeError);
    await expect(bad({ ...basic, purpose: 7 })).rejects.toThrow(TypeError);
    await expect(bad({ ...basic, expiresAt: new Date(Number.NaN) })).rejects.toThrow(TypeError);
    await expect(bad({ ...basic, expiresAt: "2027-01-01" })).rejects.toThrow(TypeError);
    expect(fetch).not.toHaveBeenCalled();
    // The largest allowed request is accepted.
    const most = Array.from({ length: MAX_REQUEST_TYPES }, (_, i) => `https://types.example/${i}`);
    expect((await request({ ...basic, dataTypes: most }, options)).inbox).toBe(INBOX);
  });
});
