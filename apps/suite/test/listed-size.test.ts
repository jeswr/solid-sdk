// AUTHORED-BY Claude Opus 5.6
import { parseRdf } from "@jeswr/fetch-rdf";
import { containedResources } from "@jeswr/ldp-container";
import { expect, it } from "vitest";
import { listedSize } from "../src/lib/listed-size";

it("gives a listed file's size as the folder writes it, also as plain text", async () => {
  const folder = "https://pod.example/mail/";
  const dataset = await parseRdf(
    `@prefix ldp: <http://www.w3.org/ns/ldp#>.
     @prefix posix: <http://www.w3.org/ns/posix/stat#>.
     <> ldp:contains <text.ttl>, <number.ttl>, <none.ttl>.
     <text.ttl> posix:size "1046".
     <number.ttl> posix:size 1046.`,
    "text/turtle",
    { baseIRI: folder },
  );
  const sizes = containedResources(dataset, folder).map((file) => [file.id, listedSize(file)]);
  expect(Object.fromEntries(sizes)).toEqual({
    [`${folder}text.ttl`]: "1046",
    [`${folder}number.ttl`]: "1046",
    [`${folder}none.ttl`]: undefined,
  });
});
