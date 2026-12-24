// AUTHORED-BY Claude Opus 5.6

import { parseRdf } from "@jeswr/fetch-rdf";
import { describe, expect, it } from "vitest";
import {
  executeMigration,
  finalizePlan,
  type OptionId,
  planMigration,
} from "../../src/engine/index.js";
import { reasons } from "../../src/engine/places.js";
import { type LinkRewrite, rewriteLinks } from "../../src/engine/rewrite.js";
import { acl, grant, pods, policy, resolve } from "./helpers.js";

const old = "https://storage.inrupt.com/11111111-2222/";
const fresh = "https://alice.solidcommunity.net/";
const options: LinkRewrite = { sourceRoot: old, targetRoot: fresh, links: true };
const me = "https://id.inrupt.com/alice";
const now = `${fresh}profile/card#me`;

async function rewrite(
  text: string,
  type = "text/turtle",
  change: Partial<LinkRewrite> = {},
  path = "notes/a.ttl",
) {
  const bytes = new TextEncoder().encode(text);
  const result = await rewriteLinks(bytes, type, old + path, fresh + path, {
    ...options,
    ...change,
  });
  return {
    text: new TextDecoder().decode(result.bytes),
    oldLinks: result.oldLinks,
    kept: result.bytes === bytes,
  };
}

describe("links into the old pod", () => {
  it.each([
    ["text/turtle", `<#it> <urn:about> <${old}photos/a.jpg#x>, <../photos/b.jpg>.`],
    ["application/n-triples", `<${old}notes/a.ttl#it> <urn:about> <${old}photos/a.jpg#x> .\n`],
    [
      "application/trig",
      `<${old}notes/a.ttl> { <#it> <urn:about> <${old}photos/a.jpg#x>, _:b. _:b <urn:p> 1 . }`,
    ],
    [
      "application/n-quads",
      `<${old}notes/a.ttl#it> <urn:about> <${old}photos/a.jpg#x> <${old}g> .\n`,
    ],
    [
      "application/ld+json",
      `{"@id":"#it","urn:about":[{"@id":"${old}photos/a.jpg#x"},{"@id":"../photos/b.jpg"}]}`,
    ],
  ])("are updated in %s, which keeps its type", async (type, text) => {
    const result = await rewrite(text, `${type}; charset=utf-8`);
    expect(result.oldLinks).toBe(false);
    expect(result.text).toContain(`${fresh}photos/a.jpg#x`);
    expect(result.text).not.toContain("inrupt");
    const before = await parseRdf(text, type, { baseIRI: `${old}notes/a.ttl` });
    const after = await parseRdf(result.text, type, { baseIRI: `${fresh}notes/a.ttl` });
    expect(after.size).toBe(before.size);
  });

  it("keeps the exact bytes when every link is relative or leads elsewhere", async () => {
    const result = await rewrite(
      '# mine\n<#it> <urn:about> <../photos/b.jpg>, <https://example.org/>, "text", [ <urn:p> 1 ].',
    );
    expect(result).toMatchObject({ kept: true, oldLinks: false });
  });

  it("updates links from the top of the old server, which mean something else on the new one", async () => {
    const result = await rewrite("<#it> <urn:about> </11111111-2222/photos/a.jpg>.");
    expect(result.text).toContain(`${fresh}photos/a.jpg`);
  });

  it("updates addresses typed as links and leaves plain text alone, saying so", async () => {
    const result = await rewrite(
      `<#it> <urn:p> "${old}a"^^<http://www.w3.org/2001/XMLSchema#anyURI>, "see ${old}b".`,
    );
    expect(result.text).toContain(`"${fresh}a"^^`);
    expect(result.text).toContain(`"see ${old}b"`);
    expect(result.oldLinks).toBe(true);
  });

  it("uses the address each item was given in the new pod", async () => {
    const places = new Map([[`${old}a:b`, `${fresh}a%3Ab`]]);
    const result = await rewrite(`<#it> <urn:p> <${old}a:b#x>, <${old}a:b>.`, "text/turtle", {
      places,
    });
    expect(result.text).toContain(`<${fresh}a%3Ab#x>`);
    expect(result.text).toContain(`<${fresh}a%3Ab>`);
  });

  it.each([
    [
      "a signed file",
      "text/turtle",
      `<#it> <https://w3id.org/security#proofValue> "z"; <urn:p> <${old}a>.`,
    ],
    [
      "linked data that needs a context from elsewhere",
      "application/ld+json",
      `{"@context":"https://context.example/","@id":"${old}a"}`,
    ],
    ["a web page", "text/html", `<a href="${old}a">a</a>`],
    ["JSON", "application/json", `{"photo":"${old}a"}`],
  ])("does not touch %s but reports it", async (_name, type, text) => {
    expect(await rewrite(text, type)).toMatchObject({ kept: true, oldLinks: true });
  });

  it("keeps everything in JSON-LD but the addresses", async () => {
    const list = `{
  "@context": {
    "@vocab": "http://schema.org/",
    "old": "${old}",
    "image": { "@type": "@id" },
    "steps": { "@id": "itemListElement", "@container": "@list" }
  },
  "@id": "#it",
  "name": "Bread",
  "description": "See ${old}photos/a.jpg",
  "image": "old:photos/a.jpg",
  "url": { "@id": "${old.replaceAll("/", "\\/")}photos\\/b.jpg" },
  "steps": [1.50, { "@id": "${old}x#1" }, "bake"]
}
`;
    const result = await rewrite(list, "application/ld+json");
    expect(result.text).toBe(
      list
        .replace(`"old": "${old}"`, `"old": "${fresh}"`)
        .replace(`${old.replaceAll("/", "\\/")}photos\\/b.jpg`, `${fresh}photos/b.jpg`)
        .replace(`${old}x#1`, `${fresh}x#1`),
    );
    // The text still mentions the old address, and nobody can say what it was meant to do.
    expect(result.oldLinks).toBe(true);
  });

  it("does not guess in JSON-LD when an address is text as well, or half of one", async () => {
    for (const json of [
      { "@id": "#it", "urn:p": [`${old}a`, { "@id": `${old}a` }] },
      { "@context": { half: `${old}a` }, "@id": "#it", "urn:p": { "@id": "half:b" } },
    ])
      expect(
        await rewrite(JSON.stringify(json), "application/ld+json", {
          places: new Map([[`${old}a`, `${fresh}a-from-old-pod`]]),
        }),
      ).toMatchObject({ kept: true, oldLinks: true });
  });

  it.each([
    ["a key that means nothing", { "@id": "#it", note: `${old}a` }],
    [
      "such a key, though a prefix has the same address",
      { "@context": { old }, "@id": "#it", "urn:p": { "@id": "old:a" }, note: old },
    ],
    [
      "a list of them",
      { "@id": "#it", "urn:p": { "@id": `${old}a` }, notes: [1, null, `${old}b`] },
    ],
    ["the name of a key", { "@id": "#it", "urn:p": { "@id": `${old}a` }, x: { [`${old}b`]: 1 } }],
    ...["proof", "jws", "proofValue", "signature", "signatureValue"].map((key) => [
      `a signature under ${key}, which it does not explain`,
      { "@graph": [{ "@id": "#it", "urn:p": { "@id": `${old}a` }, [key]: "z" }] },
    ]),
  ] as [
    string,
    object,
  ][])("leaves JSON-LD as it is, and lists it, with %s", async (_name, json) => {
    expect(await rewrite(JSON.stringify(json), "application/ld+json")).toMatchObject({
      kept: true,
      oldLinks: true,
    });
  });

  it("changes a key of JSON-LD that is part of the data", async () => {
    // A context may explain what a proof is, and a text may be called one.
    const context = { proof: "https://w3id.org/security#proof" };
    const rest = { "@context": context, "@id": "#it", "urn:p": "signature" };
    const json = { ...rest, [`${old}terms#p`]: { "@id": `${old}a` } };
    expect(JSON.parse((await rewrite(JSON.stringify(json), "application/ld+json")).text)).toEqual({
      ...rest,
      [`${fresh}terms#p`]: { "@id": `${fresh}a` },
    });
  });

  it("keeps the prefixes of Turtle", async () => {
    const result = await rewrite(
      `# A comment
@prefix s: <http://schema.org/>. @prefix old: <${old}>. @prefix : <#>. @prefix up: <../>.
:it a s:Recipe; s:image old:a; s:url up:b, <https://example.org/>; s:about </11111111-2222/c>.`,
    );
    expect(result.text).toContain("@prefix s: <http://schema.org/>.");
    expect(result.text).toContain(`@prefix old: <${fresh}>.`);
    expect(result.text).toContain("a s:Recipe");
    expect(result.text).toContain("s:image old:a");
    expect(result.oldLinks).toBe(false);
  });

  it("does not look inside other files", async () => {
    expect(await rewrite(old, "application/pdf")).toMatchObject({ kept: true, oldLinks: false });
    expect(await rewrite("nothing", "text/plain")).toMatchObject({ kept: true, oldLinks: false });
    expect(await rewrite(old, "")).toMatchObject({ kept: true, oldLinks: false });
  });
});

describe("the person's own WebID", () => {
  const webId = { from: me, to: now };
  it("changes only when asked, and only theirs", async () => {
    const text = `<#task> <urn:assigned> <${me}>, <${me}2>, <${old}list>.`;
    expect((await rewrite(text)).text).toContain(`<${me}>`);
    const both = (await rewrite(text, "text/turtle", { webId })).text;
    expect(both).toContain(`<${now}>`);
    expect(both).toContain(`<${me}2>`);
    const alone = await rewrite(text, "text/turtle", { webId, links: false });
    expect(alone.text).toContain(`<${now}>`);
    expect(alone.text).toContain(`<${old}list>`);
    expect(alone.oldLinks).toBe(false);
  });
  it("stays when it is in the old pod and the person did not ask to replace it", async () => {
    const owner = `${old}profile/card#me`;
    const text = `<#task> <urn:assigned> <${owner}>; <urn:p> <${old}profile/card>, <${old}list>.`;
    const result = await rewrite(text, "text/turtle", { owner });
    expect(result.text).toContain(`<${owner}>`);
    expect(result.text).toContain(`<${fresh}profile/card>`);
    // What stays on purpose is not a link that was missed.
    expect(result.oldLinks).toBe(false);
    const asked = { owner, webId: { from: owner, to: now } };
    expect((await rewrite(text, "text/turtle", asked)).text).toContain(`<${now}>`);
    // Its own document describes it in both places.
    const card = `<#me> <urn:name> "Alice"; <urn:p> <${old}list>.`;
    const moved = await rewrite(card, "text/turtle", { owner }, "profile/card");
    expect(moved.text).toContain(`<${fresh}profile/card#me>`);
  });
  it.each([
    ["who may sign in", `<${me}> <http://www.w3.org/ns/solid/terms#oidcIssuer> <urn:issuer>.`],
    ["group membership", `<#g> <http://www.w3.org/2006/vcard/ns#hasMember> <${me}>.`],
    ["signed statements", `<#s> <https://w3id.org/security#proof> <#p>; <urn:by> <${me}>.`],
  ])("never changes %s", async (_name, text) => {
    expect(await rewrite(text, "text/turtle", { webId })).toMatchObject({ kept: true });
  });
});

describe("through the engine", () => {
  it("rewrites links and the WebID, and lists files that still mention the old pod", async () => {
    const { source, target } = await pods();
    source.store(
      `${source.root}a.ttl`,
      `<#a> <urn:p> <${source.root}b>, <${source.owner}>.`,
      "text/turtle",
    );
    source.store(`${source.root}page.html`, `<a href="${source.root}b">b</a>`, "text/html");
    const sides = { source: source.side(), target: target.side() };
    const plan = await planMigration({ ...sides, rewriteIris: true, rewriteWebId: true });
    const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
    expect(result).toMatchObject({ verified: true, oldLinks: [`${target.root}page.html`] });
    const text = new TextDecoder().decode(target.data.get(`${target.root}a.ttl`)?.bytes);
    expect(text).toContain(`<${target.root}b>`);
    expect(text).toContain(`<${target.owner}>`);
  });

  it("leaves out what the person left out, with its open questions", async () => {
    const { source, target } = await pods();
    for (const folder of ["keep/", "out/"]) {
      source.store(source.root + folder, "", "text/turtle");
      source.store(`${source.root}${folder}file`, folder);
      // Both exist already, so each asks a question.
      target.store(target.root + folder, "", "text/turtle");
    }
    source.store(`${source.root}out.txt`, "out");
    const sides = { source: source.side(), target: target.side() };
    const plan = await planMigration(sides);
    const answers: Record<string, OptionId> = { ...resolve(plan) };
    const item = plan.report.find(
      (entry) => entry.kind === "target-exists" && entry.resourceUrl === `${source.root}out/`,
    );
    delete answers[item?.id as string];
    expect(() => finalizePlan(plan, answers)).toThrow("Resolve report item");
    const result = await executeMigration(
      finalizePlan(plan, answers, [`${source.root}out/`, `${source.root}out.txt`]),
      sides,
    );
    expect(result.verified).toBe(true);
    expect(result.copied).toEqual([`${target.root}keep/file`]);
    expect(result.skipped).toEqual(
      expect.arrayContaining(
        ["out/", "out/file", "out.txt"].map((path) => ({
          url: source.root + path,
          reason: reasons.leftOut,
        })),
      ),
    );
    expect(target.data.has(`${target.root}out/file`)).toBe(false);
  });

  it("names the people the old pod's rules let in, not the public or anyone signed in", async () => {
    const { source, target } = await pods();
    const rules = policy(grant([[{ kind: "agent", webId: "https://id.inrupt.com/bob" }]]), grant());
    source.setAcl(source.root, await acl(source, source.root, rules));
    const plan = await planMigration({ source: source.side(), target: target.side() });
    expect(plan.agents).toEqual(
      expect.arrayContaining([source.owner, "https://id.inrupt.com/bob"]),
    );
    expect(plan.agents).toHaveLength(2);
  });
});
