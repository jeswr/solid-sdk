// AUTHORED-BY Claude Opus 5.6
import { getSchema } from "@tiptap/react";
import { expect, it, vi } from "vitest";
import { baseExtensions } from "../src/apps/docs/editor/extensions";
import { chipPeople } from "../src/apps/docs/lib/editor/chip-people";
import { itemName } from "../src/apps/docs/lib/editor/item-name";
import { validatorOf } from "../src/apps/docs/lib/model/rdf-io";

const chip = (kind: string, iri: string, label: string) => ({
  type: "chip",
  attrs: { kind, iri, label },
});
const document = getSchema(baseExtensions(fetch)).nodeFromJSON({
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [
        { type: "text", text: "Ask " },
        chip("person", "https://bob.example/#me", "Bob"),
        chip("person", "javascript:alert(1)", "Mallory"),
        { type: "hardBreak" },
        chip("doc", "https://pod.example/plan.ttl", "Plan"),
      ],
    },
  ],
});
it("finds the people linked in a document, and only those with a safe address", () => {
  expect(chipPeople(document)).toEqual([
    { iri: "https://bob.example/#me", kind: "person", label: "Bob" },
  ]);
});
it("names a checklist item by its words and the names of its links", () => {
  expect(itemName(document.child(0))).toMatch(/^Ask Bob ?Mallory Plan$/);
});
it("takes a validator only from the very bytes that were written", async () => {
  const url = "https://pod.example/a.ttl";
  const holding = (body: string, status = 200) =>
    vi.fn(async () => new Response(body, { status, headers: { etag: '"1"' } }));
  expect(await validatorOf(url, "one", holding("one"))).toBe('"1"');
  expect(await validatorOf(url, new TextEncoder().encode("one"), holding("one"))).toBe('"1"');
  expect(await validatorOf(url, "one", holding("two"))).toBeNull();
  expect(await validatorOf(url, "one", holding("longer"))).toBeNull();
  expect(await validatorOf(url, "one", holding("one", 404))).toBeNull();
});
