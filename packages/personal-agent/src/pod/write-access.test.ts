// AUTHORED-BY Claude Opus 5.6
import { beforeEach, describe, expect, it } from "vitest";
import {
  type Confirmation,
  confirmationUrl,
  readConfirmation,
  writeConfirmation,
} from "./confirmation-store.js";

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
let link: (url: string) => string | undefined;
const podFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const target = String(input);
  const method = init?.method ?? "GET";
  if (method === "PUT") {
    const type = new Headers(init?.headers).get("content-type") ?? "";
    documents.set(target, { body: String(init?.body), type });
    return new Response(null, { status: 201 });
  }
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
