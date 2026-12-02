// AUTHORED-BY Claude Opus 5.5
import { parseRdfSync } from "@jeswr/fetch-rdf";
import { AclResource } from "@solid/object";
import { DataFactory } from "n3";
import { describe, expect, it } from "vitest";
import { replaceWac } from "./rdf.js";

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
