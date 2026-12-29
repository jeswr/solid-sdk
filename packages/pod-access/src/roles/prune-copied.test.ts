// AUTHORED-BY Claude Opus 5.5

import { parseRdf } from "@jeswr/fetch-rdf";
import { Store } from "n3";
import { expect, it } from "vitest";
import { MATERIALIZED_FROM, pruneCopiedPrincipal } from "./rdf.js";

const ACL = "http://www.w3.org/ns/auth/acl#";
const folder = "https://pod.example/folder/";
const member = "https://pod.example/folder/item";
const other = "https://pod.example/folder/other";
const source = "https://pod.example/folder/.acl";
const bob = "https://bob.example/#me";

it("leaves a copied rule alone when it does not apply to the resource being pruned", async () => {
  const turtle = `@prefix acl: <${ACL}>.
[] a acl:Authorization; acl:accessTo <${other}>; acl:agent <${bob}>;
  acl:mode acl:Read, acl:Write; <${MATERIALIZED_FROM}> <${source}>.`;
  const dataset = new Store([...(await parseRdf(turtle, "text/turtle", { baseIRI: folder }))]);
  const before = dataset.size;
  expect(
    pruneCopiedPrincipal(
      dataset,
      member,
      { type: "webid", id: bob },
      new Set([source]),
      new Set(["read"]),
    ),
  ).toBe(false);
  expect(dataset.size).toBe(before);
});
