// AUTHORED-BY Claude Opus 5.5
// sst-b1e0: ACP erasure (removeAcpAgent, dropInertAcp) removes the blank nodes it detaches with
// every blank node only they reach, as WAC dropRules does, and keeps anything still referenced.
import { parseRdfSync } from "@jeswr/fetch-rdf";
import type { Store } from "n3";
import { describe, expect, it } from "vitest";
import { dropInertAcp, removeAcpAgent } from "./rdf.js";

const folder = "https://pod.example/folder/";
const acr = `${folder}.acr`;
const bob = "https://bob.example/#me";
const carol = "https://carol.example/#me";
const EX = "urn:example:";
const prefix = `@prefix acp: <http://www.w3.org/ns/solid/acp#>. @prefix acl: <http://www.w3.org/ns/auth/acl#>.
@prefix ex: <${EX}>.
`;
const read = (body: string) =>
  parseRdfSync(prefix + body, { baseIRI: acr, format: "text/turtle" }) as Store;
const triples = (dataset: Store) =>
  [...dataset].map((quad) => [quad.subject.value, quad.predicate.value, quad.object.value]);
/** Blank nodes, other than the ACR root, that nothing refers to. */
const orphans = (dataset: Store) =>
  [...dataset]
    .filter(
      (quad) =>
        quad.subject.termType === "BlankNode" &&
        !dataset
          .match(quad.subject, null, null)
          .some((q) => q.predicate.value.endsWith("#resource")),
    )
    .map((quad) => quad.subject)
    .filter((subject) => dataset.match(null, null, subject).size === 0);
const root = (controls: string) =>
  `[] a acp:AccessControlResource; acp:resource <${folder}>; ${controls}.\n`;
const removeBob = (dataset: Store, members = false) =>
  removeAcpAgent(dataset, folder, acr, { type: "webid", id: bob }, "css", members);

describe("removeAcpAgent sweeps what it detaches (sst-b1e0)", () => {
  it("removes a policy only bob matched with its nested annotations", () => {
    const dataset = read(
      root(`acp:accessControl [ acp:apply [ acp:allow acl:Read;
        acp:allOf [ acp:agent <${bob}> ];
        ex:note [ ex:part [ ex:value 2 ] ] ] ]`),
    );
    removeBob(dataset);
    expect(triples(dataset).map(([, p]) => p)).toEqual([
      "http://www.w3.org/1999/02/22-rdf-syntax-ns#type",
      "http://www.w3.org/ns/solid/acp#resource",
    ]);
    expect(orphans(dataset)).toEqual([]);
  });

  it("splits a shared matcher, removing the originals and keeping the policy's nested annotations", () => {
    const dataset = read(
      root(`acp:accessControl [ ex:label [ ex:value 0 ]; acp:apply [ acp:allow acl:Read;
        acp:anyOf [ acp:agent <${bob}>, <${carol}> ]; ex:note [ ex:value 1 ] ] ]`),
    );
    const before = dataset.size;
    removeBob(dataset);
    expect([...dataset].some((quad) => quad.object.value === bob)).toBe(false);
    expect([...dataset].some((quad) => quad.object.value === carol)).toBe(true);
    // The clones share the annotations, which stay once, with their nested nodes.
    expect([...dataset].filter((quad) => quad.predicate.value === `${EX}value`)).toHaveLength(2);
    // Only bob's agent statement is gone: the original control, policy and matcher went whole.
    expect(dataset.size).toBe(before - 1);
    expect(orphans(dataset)).toEqual([]);
  });

  it("keeps a detached policy another control still applies", () => {
    const dataset = read(`${root("acp:accessControl [ acp:apply _:p ]")}
      <#other> acp:apply _:p.
      _:p acp:allow acl:Read; acp:allOf [ acp:agent <${bob}> ]; ex:note [ ex:value 1 ].`);
    removeBob(dataset);
    // The shared policy and everything it reaches survive for <#other>.
    expect([...dataset].some((quad) => quad.object.value === bob)).toBe(true);
    expect([...dataset].filter((quad) => quad.predicate.value === `${EX}value`)).toHaveLength(1);
    expect(orphans(dataset)).toEqual([]);
  });

  it("leaves untouched policies, member controls and named nodes alone", () => {
    const body = `${root(`acp:accessControl [ acp:apply [ acp:allow acl:Read;
        acp:allOf [ acp:agent <${carol}> ]; ex:note [ ex:value 1 ] ] ];
      acp:memberAccessControl [ acp:apply <#p> ];
      acp:access [ acp:allow acl:Read; acp:allOf [ acp:agent <${carol}> ] ]`)}
      <#p> acp:allow acl:Read; acp:allOf [ acp:agent <${bob}> ]; ex:note [ ex:value 2 ].`;
    const dataset = read(body);
    const before = dataset.size;
    removeBob(dataset);
    expect(dataset.size).toBe(before);
    // With members, the named policy is unlinked; its ACP statements stay for pruneAcp, and its
    // annotation is kept because a named node may be referred to from elsewhere.
    const members = read(body);
    removeBob(members, true);
    expect([...members].some((quad) => quad.object.value === bob)).toBe(true);
    expect(
      [...members].some(
        (quad) => quad.predicate.value === `${EX}value` && quad.object.value === "2",
      ),
    ).toBe(true);
  });

  it("sweeps an ACR access policy and a control left with no policy", () => {
    const dataset = read(
      root(`acp:access [ acp:allow acl:Read; acp:allOf [ acp:agent <${bob}> ]; ex:note [ ex:value 1 ] ];
        acp:accessControl [ ex:label [ ex:value 2 ]; acp:apply [ acp:allow acl:Write;
          acp:allOf [ acp:agent <${bob}> ] ] ]`),
    );
    removeBob(dataset);
    expect(triples(dataset).map(([, p]) => p)).toEqual([
      "http://www.w3.org/1999/02/22-rdf-syntax-ns#type",
      "http://www.w3.org/ns/solid/acp#resource",
    ]);
  });
});

it("replaces a shared ACR access policy with its split, sweeping the original", () => {
  const dataset = read(
    root(`acp:access [ acp:allow acl:Read; acp:anyOf [ acp:agent <${bob}>, <${carol}> ];
      ex:note [ ex:value 1 ] ]`),
  );
  const before = dataset.size;
  removeBob(dataset);
  expect([...dataset].some((quad) => quad.object.value === bob)).toBe(false);
  expect([...dataset].some((quad) => quad.object.value === carol)).toBe(true);
  expect(dataset.size).toBe(before - 1);
  expect(orphans(dataset)).toEqual([]);
});

describe("dropInertAcp sweeps what it detaches (sst-b1e0)", () => {
  it("removes inert policies and empty controls with their nested blank nodes", () => {
    const dataset = read(
      root(`acp:access [ acp:allow acl:Read; ex:note [ ex:value 1 ] ];
        acp:accessControl [ ex:label [ ex:value 2 ];
          acp:apply [ acp:allow acl:Read; acp:allOf [ ]; ex:note [ ex:value 3 ] ] ]`),
    );
    expect(dropInertAcp(dataset, folder, acr, "css")).toBe(true);
    expect(triples(dataset).map(([, p]) => p)).toEqual([
      "http://www.w3.org/1999/02/22-rdf-syntax-ns#type",
      "http://www.w3.org/ns/solid/acp#resource",
    ]);
  });

  it("keeps a live policy beside a dropped one, and an inert one still referenced elsewhere", () => {
    const dataset = read(`${root(`acp:accessControl [ acp:apply _:inert,
        [ acp:allow acl:Read; acp:allOf [ acp:agent <${carol}> ]; ex:note [ ex:value 1 ] ] ]`)}
      <#elsewhere> ex:uses _:inert.
      _:inert acp:allow acl:Read; ex:note [ ex:value 2 ].`);
    expect(dropInertAcp(dataset, folder, acr, "css")).toBe(true);
    expect([...dataset].some((quad) => quad.object.value === carol)).toBe(true);
    const values = [...dataset].filter((quad) => quad.predicate.value === `${EX}value`);
    expect(values.map((quad) => quad.object.value).sort()).toEqual(["1", "2"]);
    expect(orphans(dataset)).toEqual([]);
    expect(dropInertAcp(dataset, folder, acr, "css")).toBe(false);
  });
});
