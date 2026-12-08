// AUTHORED-BY Claude Opus 5.5
// pruneCopiedPrincipal leaves direct rules and copies from unknown documents alone.
import { Parser, Store } from "n3";
import { describe, expect, it } from "vitest";
import { MATERIALIZED_FROM, pruneCopiedPrincipal } from "./rdf.js";

const doc = "https://pod.example/f/x.acl";
const resource = "https://pod.example/f/x";
const bob = "https://bob.example/#me";
const acl = "http://www.w3.org/ns/auth/acl#";

describe("pruneCopiedPrincipal", () => {
  it("skips rules for other resources, direct rules and copies from unknown documents", () => {
    const store = new Store(
      new Parser({ baseIRI: doc }).parse(`
        <#direct> a <${acl}Authorization>; <${acl}agent> <${bob}>; <${acl}accessTo> <${resource}>;
          <${acl}mode> <${acl}Write>.
        <#foreign> a <${acl}Authorization>; <${acl}agent> <${bob}>; <${acl}accessTo> <${resource}>;
          <${acl}mode> <${acl}Write>; <${MATERIALIZED_FROM}> <https://pod.example/other.acl>.
        <#elsewhere> a <${acl}Authorization>; <${acl}agent> <${bob}>;
          <${acl}accessTo> <https://pod.example/f/y>; <${acl}mode> <${acl}Write>;
          <${MATERIALIZED_FROM}> <https://pod.example/f/.acl>.
      `),
    );
    const before = store.size;
    expect(
      pruneCopiedPrincipal(
        store,
        resource,
        { type: "webid", id: bob },
        new Set(["https://pod.example/f/.acl"]),
        new Set(),
      ),
    ).toBe(false);
    expect(store.size).toBe(before);
  });
});
