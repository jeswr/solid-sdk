// AUTHORED-BY Claude Opus 5.6
import { DataFactory, Writer } from "n3";
import { beforeEach, describe, expect, it } from "vitest";
import { RDF_TYPE } from "../vocab.js";
import {
  type Confirmation,
  confirmationUrl,
  readConfirmation,
  resetConfirmations,
  serializeConfirmation,
  writeConfirmation,
} from "./confirmation-store.js";

const { namedNode } = DataFactory;
const LDP = "http://www.w3.org/ns/ldp#";
const owner = "https://owner.example/profile#me";
const agent = "https://owner.example/agent#it";
const container = "https://pod.example/agent/confirmations/";
const url = confirmationUrl(container, "p1") as string;
const containerAcl = `${container}.acl`;
const ownAcl = `${url}.acl`;
const confirmation: Confirmation = {
  proposalId: "p1",
  contentDigest: `sha256:${"a".repeat(64)}`,
  confirmedAt: "2026-07-06T01:00:00.000Z",
};

let documents: Map<string, { body: string; type: string }>;
let refuseDelete: boolean;
let describesContainer: boolean;
let link: (url: string) => string | undefined;
const turtle = { headers: { "content-type": "text/turtle" } };
/** What the server lists: every document in the container but the access control. */
function listing(): Promise<string> {
  const writer = new Writer();
  if (describesContainer)
    writer.addQuad(namedNode(container), namedNode(RDF_TYPE), namedNode(`${LDP}Container`));
  for (const document of documents.keys())
    if (!document.endsWith(".acl"))
      writer.addQuad(namedNode(container), namedNode(`${LDP}contains`), namedNode(document));
  return new Promise((resolve, reject) =>
    writer.end((error, body) => (error ? reject(error) : resolve(body))),
  );
}
const podFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const target = String(input);
  const method = init?.method ?? "GET";
  if (method === "PUT") {
    const type = new Headers(init?.headers).get("content-type") ?? "";
    documents.set(target, { body: String(init?.body), type });
    return new Response(null, { status: 201 });
  }
  if (method === "DELETE") {
    if (refuseDelete) return new Response(null, { status: 409 });
    return new Response(null, { status: documents.delete(target) ? 204 : 404 });
  }
  if (method === "GET" && target === container) return new Response(await listing(), turtle);
  const found = documents.get(target);
  const headers = new Headers(found ? { "content-type": found.type } : {});
  const acl = link(target);
  if (acl) headers.set("link", acl);
  if (method === "HEAD")
    return new Response(null, { status: found || target === container ? 200 : 404, headers });
  return new Response(found?.body ?? null, { status: found ? 200 : 404, headers });
}) as typeof fetch;
const read = () => readConfirmation(podFetch, container, owner, "p1");
const acl = (grants: string, target = container) => ({
  type: "text/turtle",
  body: `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
@prefix foaf: <http://xmlns.com/foaf/0.1/>.
<#owner> a acl:Authorization; acl:agent <${owner}>; acl:accessTo <${target}>;
  acl:mode acl:Read, acl:Write, acl:Control.
${grants}`,
});

beforeEach(async () => {
  documents = new Map();
  refuseDelete = false;
  describesContainer = true;
  link = (target) => (target.endsWith(".acl") ? undefined : `<${target}.acl>; rel="acl"`);
  await writeConfirmation(podFetch, container, owner, confirmation);
});

describe("who can write a confirmation", () => {
  it("accepts a record only the owner can write", async () => {
    expect(await read()).toEqual(confirmation);
    documents.set(ownAcl, acl("", url));
    expect(await read()).toEqual(confirmation);
  });

  it("allows others to read it", async () => {
    documents.set(
      containerAcl,
      acl(`<#r> a acl:Authorization; acl:agent <${agent}>; acl:accessTo <./>; acl:mode acl:Read.`),
    );
    expect(await read()).toEqual(confirmation);
  });

  const grants: [string, string][] = [
    ["another agent write", `acl:agent <${agent}>; acl:mode acl:Write`],
    ["another agent append", `acl:agent <${agent}>; acl:mode acl:Append`],
    ["another agent control", `acl:agent <${agent}>; acl:mode acl:Control`],
    ["another agent a mode we do not know", `acl:agent <${agent}>; acl:mode <urn:mode:x>`],
    [
      "the owner and another agent together",
      `acl:agent <${owner}>, <${agent}>; acl:mode acl:Write`,
    ],
    ["everyone", "acl:agentClass foaf:Agent; acl:mode acl:Write"],
    ["anyone signed in", "acl:agentClass acl:AuthenticatedAgent; acl:mode acl:Write"],
    ["a group", "acl:agentGroup <#group>; acl:mode acl:Write"],
    ["an app origin", `acl:agent <${owner}>; acl:origin <https://app.example>; acl:mode acl:Write`],
    ["nobody named", "acl:mode acl:Write"],
  ];
  it.each(grants)("refuses it when the container grants %s", async (_name, grant) => {
    for (const scope of ["accessTo", "default"]) {
      documents.set(containerAcl, acl(`<#x> a acl:Authorization; ${grant}; acl:${scope} <./>.`));
      expect(await read()).toBeUndefined();
    }
    // A server that ignores the missing type or scope must not open a gap.
    documents.set(containerAcl, acl(`<#x> ${grant}.`));
    expect(await read()).toBeUndefined();
  });
  it.each(grants)("refuses it when its own access control grants %s", async (_name, grant) => {
    documents.set(ownAcl, acl(`<#x> a acl:Authorization; ${grant}; acl:accessTo <${url}>.`, url));
    expect(await read()).toBeUndefined();
  });

  it("refuses it when nothing shows the owner's control", async () => {
    documents.set(containerAcl, { type: "text/turtle", body: "" });
    expect(await read()).toBeUndefined();
    documents.delete(containerAcl);
    expect(await read()).toBeUndefined();
  });

  it("refuses it when its access control cannot be found or read", async () => {
    const links = link;
    link = (target) => (target === url ? undefined : links(target));
    expect(await read()).toBeUndefined();
    link = (target) => (target === url ? '<https://evil.example/x>; rel="acl"' : links(target));
    expect(await read()).toBeUndefined();
    link = () => undefined;
    expect(await read()).toBeUndefined();
    link = links;
    documents.set(ownAcl, { type: "application/ld+json", body: "{}" });
    expect(await read()).toBeUndefined();
    documents.set(ownAcl, { type: "text/turtle", body: "not turtle" });
    expect(await read()).toBeUndefined();
  });

  it("refuses it when only the record is missing", async () => {
    documents.delete(url);
    expect(await read()).toBeUndefined();
  });
});

describe("a record that others could write when it was made", () => {
  const p2 = { ...confirmation, proposalId: "p2" };
  const p2Url = confirmationUrl(container, "p2") as string;
  const readP2 = () => readConfirmation(podFetch, container, owner, "p2");
  const confirm = () => writeConfirmation(podFetch, container, owner, confirmation);
  const reset = () => resetConfirmations(podFetch, container, owner);
  const shared = `<#x> a acl:Authorization; acl:agent <${agent}>; acl:default <./>; acl:mode acl:Write.`;
  /** Another account, with the write access it was given, approves p2 in the owner's place. */
  async function forge(access: string | undefined) {
    if (access === undefined) documents.delete(containerAcl);
    else documents.set(containerAcl, acl(access));
    const body = await serializeConfirmation(p2, p2Url);
    documents.set(p2Url, { body, type: "text/turtle" });
  }

  // Confirming p1 used to replace the access control first, and p2 then read as approved.
  it("is not trusted after the owner confirms something else", async () => {
    await forge(shared);
    const before = new Map(documents);
    expect(await readP2()).toBeUndefined();
    await expect(confirm()).rejects.toThrow(/Someone else can write.*resetConfirmations/);
    expect(documents).toEqual(before);
    expect(await readP2()).toBeUndefined();
  });

  it("is not trusted when the container had no access control of its own", async () => {
    await forge(undefined);
    await expect(confirm()).rejects.toThrow(/resetConfirmations/);
    expect(await readP2()).toBeUndefined();
    await expect(confirm()).rejects.toThrow(/resetConfirmations/);
    expect(await readP2()).toBeUndefined();
  });

  it("refuses to confirm when the access control cannot be read", async () => {
    documents.set(containerAcl, { type: "application/ld+json", body: "{}" });
    await expect(confirm()).rejects.toThrow(/Unsupported ACL content type/);
  });

  it("is not trusted when the server does not say what the container holds", async () => {
    await forge(undefined);
    describesContainer = false;
    await expect(confirm()).rejects.toThrow(/cannot read what/);
    await expect(reset()).rejects.toThrow(/cannot read what/);
    expect(await readP2()).toBeUndefined();
  });

  it("is deleted by a reset, and the owner can then confirm again", async () => {
    await forge(shared);
    await reset();
    expect([...documents.keys()]).toEqual([containerAcl]);
    await confirm();
    expect(await read()).toEqual(confirmation);
    expect(await readP2()).toBeUndefined();
  });

  it("is not trusted after a reset that could not finish", async () => {
    await forge(shared);
    refuseDelete = true;
    await expect(reset()).rejects.toThrow(/409/);
    // Nobody else can write any more, but what is there is still not the owner's.
    expect(documents.get(containerAcl)?.body).not.toContain(agent);
    expect(await readP2()).toBeUndefined();
    await expect(confirm()).rejects.toThrow(/resetConfirmations/);
    refuseDelete = false;
    await reset();
    await confirm();
    expect(await read()).toEqual(confirmation);
  });

  it("is not trusted when a delete reports success and leaves it there", async () => {
    await forge(shared);
    const lying = (async (input: string | URL | Request, init?: RequestInit) =>
      init?.method === "DELETE"
        ? new Response(null, { status: 204 })
        : podFetch(input, init)) as typeof fetch;
    await expect(resetConfirmations(lying, container, owner)).rejects.toThrow(/still holds/);
    expect(await readP2()).toBeUndefined();
  });

  it("refuses to reset an address that is not a container", async () => {
    await expect(resetConfirmations(podFetch, url, owner)).rejects.toThrow(/unsafe container/);
  });
});
