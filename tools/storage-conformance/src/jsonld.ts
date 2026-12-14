// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import assert from "node:assert/strict";
import { type DatasetCore, extractMediaType, parseRdf } from "@jeswr/fetch-rdf";
import { StorageError } from "@jeswr/storage-client";
import { DataFactory } from "n3";
import { container, etag } from "./case-helpers.js";
import { ConformanceGap } from "./harness.js";
import { assertIsomorphic, expectStorageError } from "./testing.js";
import type { ConformanceCase, RunningTarget } from "./types.js";

const contentType = "application/ld+json";

/** Compare the negotiated JSON-LD bytes as RDF as well as the ordinary readRdf result. */
async function verify(target: RunningTarget, url: string, expected: DatasetCore) {
  const raw = await target.storage.read(url, { accept: contentType, maxBytes: 1_048_576 });
  const body = await raw.text();
  assert.equal(extractMediaType(raw.contentType ?? "")?.toLowerCase(), contentType);
  assertIsomorphic(await parseRdf(body, contentType, { baseIRI: raw.url }), expected);
  assertIsomorphic((await target.storage.readRdf(url)).dataset, expected);
}

/** Serialization is local. Server rejection is a visible failure, independent of rdfConneg. */
export async function roundTripJsonLd(target: RunningTarget, url: string, expected: DatasetCore) {
  const before = await etag(target.storage, url);
  const options = { contentType, ifMatch: before } as const;
  const written = await target.storage.writeRdf(url, expected, options).catch((error: unknown) => {
    if (
      error instanceof StorageError &&
      error.code === "unsupported-media-type" &&
      error.status === 415
    )
      throw new ConformanceGap("server-rejected:jsonld");
    throw error;
  });
  assert.equal(written.url, url);
  assert.equal(written.created, false);
  const current = await etag(target.storage, url);
  assert.notEqual(current, before);
  assert.equal(written.etag, current);
  await verify(target, url, expected);
  // A stale replacement would erase the entire graph if it were accepted.
  await expectStorageError(target.storage.writeRdf(url, [], options), "precondition-failed", 412);
  assert.equal(await etag(target.storage, url), current);
  await verify(target, url, expected);
  return current;
}

export const jsonLdDataset: ConformanceCase = {
  id: "SC-RDF-jsonld-dataset",
  requires: [],
  async run(target) {
    const parent = await container(target, "rdf-dataset");
    const { url } = await target.storage.create(parent, "", {
      contentType: "text/turtle",
      name: "dataset",
    });
    // The same blank node occurs in both graphs. A graph-by-graph comparison would miss a split.
    const dataset = await parseRdf(
      '<urn:root> <urn:child> _:shared .\n_:shared <urn:label> "café"@fr-ca <urn:graph> .\n_:shared <urn:count> "007"^^<http://www.w3.org/2001/XMLSchema#integer> <urn:graph> .',
      "application/n-quads",
    );
    const ifMatch = await roundTripJsonLd(target, url, dataset);
    const first = [...dataset][0];
    assert(first);
    for (const object of [
      DataFactory.variable("x"),
      DataFactory.literal("bad", "ar--rtl"),
      DataFactory.namedNode("relative"),
    ]) {
      const calls = target.requestCount?.();
      const bad = DataFactory.quad(first.subject, first.predicate, object);
      await assert.rejects(
        target.storage.writeRdf(url, [...dataset, bad], { contentType, ifMatch }),
        TypeError,
      );
      assert.equal(target.requestCount?.(), calls);
    }
    assert.equal(await etag(target.storage, url), ifMatch);
    await verify(target, url, dataset);
    const empty = await parseRdf("[]", contentType);
    await target.storage.writeRdf(url, empty, { contentType, ifMatch });
    assert.notEqual(await etag(target.storage, url), ifMatch);
    await verify(target, url, empty);
  },
};
