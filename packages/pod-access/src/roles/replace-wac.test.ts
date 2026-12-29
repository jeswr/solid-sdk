// AUTHORED-BY Claude Opus 5.5
import { parseRdfSync } from "@jeswr/fetch-rdf";
import type { Term } from "@rdfjs/types";
import { AclResource } from "@solid/object";
import { DataFactory, type Store } from "n3";
import { describe, expect, it } from "vitest";
import { ACL } from "../rdf.js";
import { properties, replaceWac, retainWacPrincipals } from "./rdf.js";

const base = "https://pod.example/folder/.acl";
const folder = "https://pod.example/folder/";
const bob = "https://bob.example/#me";
const rule = DataFactory.namedNode(`${base}#r`);

function parse(extra: string) {
  return parseRdfSync(
    `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
<#r> a acl:Authorization; acl:agent <${bob}>; acl:origin <https://app.example>;
  acl:accessTo <${folder}>; acl:mode acl:Read; <urn:example:note> "y".
${extra}`,
    { baseIRI: base, format: "text/turtle" },
  );
}
const authorizations = (dataset: ReturnType<typeof parse>) =>
  [...new AclResource(dataset, DataFactory).authorizations].filter((auth) => auth.agent.has(bob));

describe("replaceWac on a rule whose every target moved away", () => {
  it("erases the whole subject when nothing references it", () => {
    const dataset = parse("");
    replaceWac(dataset, folder, { type: "webid", id: bob }, []);
    expect(dataset.match(rule).size).toBe(0);
    expect(dataset.size).toBe(0);
    expect(authorizations(dataset)).toEqual([]);
  });

  it("keeps the unrelated statements of a subject something still references", () => {
    const dataset = parse("<urn:example:doc> <urn:example:mentions> <#r>.");
    replaceWac(dataset, folder, { type: "webid", id: bob }, []);
    expect(
      [...dataset.match(rule)].map((quad) => [quad.predicate.value, quad.object.value]),
    ).toEqual([["urn:example:note", "y"]]);
    expect(dataset.match(null, DataFactory.namedNode("urn:example:mentions"), rule).size).toBe(1);
    expect(authorizations(dataset)).toEqual([]);
  });
});

// sst-1385: removed rules leave nothing behind, whatever the order, and never take the access
// document's own statements or a live rule with them; only an IRI counts as a principal.
const EX = "urn:example:";
const SEALED_BY = "https://jeswr.org/ns/pod-access#sealedBy";
const owner = "https://alice.example/profile#me";
const carol = "https://carol.example/#me";
const prefix = "@prefix acl: <http://www.w3.org/ns/auth/acl#>. @prefix ex: <urn:example:>.\n";
const read = (body: string) =>
  parseRdfSync(prefix + body, { baseIRI: base, format: "text/turtle" }) as Store;
const bobRule = (subject: string, extra = "") =>
  `${subject} a acl:Authorization; acl:agent <${bob}>; acl:accessTo <${folder}>; acl:mode acl:Read${extra}.\n`;
const triples = (dataset: Store) =>
  [...dataset].map((quad) => [quad.subject.value, quad.predicate.value, quad.object.value]);
const removeBob = (dataset: Store, document?: string) =>
  replaceWac(dataset, folder, { type: "webid", id: bob }, [], false, [], document);
const keepOwner = (dataset: Store, document?: string) =>
  retainWacPrincipals(dataset, [{ type: "webid", id: owner }], document);

describe("replaceWac and retainWacPrincipals clean up after themselves (sst-1385)", () => {
  for (const [name, run] of [
    ["replaceWac", removeBob],
    ["retainWacPrincipals", keepOwner],
  ] as const) {
    it(`${name}: removes blank nodes only the removed rule held, nested ones too`, () => {
      const dataset = read(bobRule("<#r>", "; ex:note [ ex:part [ ex:value 1 ] ]"));
      run(dataset);
      expect(triples(dataset)).toEqual([]);
    });

    it(`${name}: removes a blank node a removed WAC statement pointed at`, () => {
      const dataset = read(bobRule("<#r>", "; acl:agentGroup [ ex:member [ ex:value 1 ] ]"));
      run(dataset);
      expect(triples(dataset)).toEqual([]);
    });

    it(`${name}: keeps a blank node something else still refers to`, () => {
      const dataset = read(`${bobRule("<#r>", "; ex:note _:shared")}ex:doc ex:uses _:shared.
_:shared ex:value 1.`);
      run(dataset);
      expect(new Set(triples(dataset).map(([, p]) => p))).toEqual(
        new Set([`${EX}uses`, `${EX}value`]),
      );
    });

    it(`${name}: removes rules that refer to each other, in either order`, () => {
      for (const body of [
        bobRule("<#a>", "; ex:next <#b>") + bobRule("<#b>"),
        bobRule("<#b>") + bobRule("<#a>", "; ex:next <#b>"),
        bobRule("<#a>", "; ex:next <#b>") + bobRule("<#b>", "; ex:next <#a>"),
        bobRule("[]", "; ex:next _:b") + bobRule("_:b", "; ex:next [ ex:value 1 ]"),
      ]) {
        const dataset = read(body);
        run(dataset);
        expect(triples(dataset), body).toEqual([]);
      }
    });

    it(`${name}: keeps a removed rule's other statements while something else refers to it`, () => {
      for (const body of [
        `${bobRule("<#a>", "; ex:next <#b>; ex:note 1")}${bobRule("<#b>")}ex:doc ex:mentions <#a>.`,
        `${bobRule("<#b>")}${bobRule("<#a>", "; ex:next <#b>; ex:note 1")}ex:doc ex:mentions <#a>.`,
      ]) {
        const dataset = read(body);
        run(dataset);
        expect(new Set(triples(dataset).map(([s, p]) => `${s} ${p}`)), body).toEqual(
          new Set([`${EX}doc ${EX}mentions`, `${base}#a ${EX}next`, `${base}#a ${EX}note`]),
        );
      }
    });

    it(`${name}: never removes a live rule a removed rule refers to`, () => {
      const live = `_:live a acl:Authorization; acl:agent <${owner}>; acl:accessTo <${folder}>; acl:mode acl:Read.\n`;
      const dataset = read(bobRule("<#r>", "; ex:next _:live") + live);
      run(dataset);
      const rules = [...new AclResource(dataset, DataFactory).authorizations];
      expect(rules.map((auth) => [...auth.agent])).toEqual([[owner]]);
      expect(triples(dataset).some(([, p]) => p === `${EX}next`)).toBe(false);
    });

    it(`${name}: a rule on the access document itself keeps the document's own statements`, () => {
      const dataset = read(bobRule("<>", `; <${SEALED_BY}> <${owner}>; ex:title "x"`));
      run(dataset, base);
      expect(new Set(triples(dataset).map(([s, p, o]) => `${s} ${p} ${o}`))).toEqual(
        new Set([`${base} ${SEALED_BY} ${owner}`, `${base} ${EX}title x`]),
      );
    });
  }

  it("retainWacPrincipals removes a dropped blank principal from a rule that stays", () => {
    const dataset = read(
      `<#r> a acl:Authorization; acl:agent <${owner}>; acl:agentGroup [ ex:member <${bob}> ]; acl:accessTo <${folder}>; acl:mode acl:Read.`,
    );
    expect(keepOwner(dataset)).toBe(true);
    expect(triples(dataset).some(([, p]) => p === `${EX}member`)).toBe(false);
    expect([...new AclResource(dataset, DataFactory).authorizations]).toHaveLength(1);
  });

  it("replaceWac does not split off a copy whose only other principal is a literal", () => {
    const dataset = read(bobRule("<#r>", `; acl:agent "${carol}"`));
    removeBob(dataset);
    expect(triples(dataset)).toEqual([]);
  });

  it("replaceWac still splits off a copy for another IRI principal", () => {
    const dataset = read(bobRule("<#r>", `; acl:agent <${carol}>, "${carol}"`));
    removeBob(dataset);
    const rules = [...new AclResource(dataset, DataFactory).authorizations];
    expect(
      rules.map((auth) => [...properties(auth as Term, dataset).values(`${ACL}accessTo`)]),
    ).toEqual([[folder]]);
    expect(
      rules.flatMap((auth) =>
        [...properties(auth as Term, dataset).terms(`${ACL}agent`)].map((term) => term.termType),
      ),
    ).toContain("NamedNode");
    expect(triples(dataset).some(([, , o]) => o === bob)).toBe(false);
  });
});
