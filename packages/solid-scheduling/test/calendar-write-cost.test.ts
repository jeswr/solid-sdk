// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { MigrationError } from "@jeswr/model-runtime";
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, Parser, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import {
  buildCalendarEventFields,
  CalendarDocumentView,
  CalendarEventView,
  parseCalendarEventFields,
} from "../src/index.js";

const url = "https://calendar.example/work.ttl";
const subject = `${url}#it`;
function parse(body: string) {
  return new Parser({ baseIRI: url }).parse(`
    @prefix s: <https://schema.org/> .
    @prefix old: <http://schema.org/> .
    @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
    ${body}`);
}

describe("calendar edits on shared datasets", () => {
  for (const legacy of [false, true]) {
    it.each([0, 2000])(`avoids copying unrelated data (legacy=${legacy}, extra=%i)`, (extra) => {
      const target = buildCalendarEventFields(url, { name: "Event", uid: "abc" });
      target.addQuads(
        parse(`
        <#it> old:location "Keep"; s:startDate "2026-12-12"^^xsd:date .
        <#graph> { <#it> <#annotation> "+001.20"^^xsd:decimal .
                   <#another> old:name "Preserve"@en . }
        ${Array.from({ length: extra }, (_, i) => `<#other-${i}> old:name "Other ${i}" .`).join("\n")}`),
      );
      const untouched = [...target].filter((q) => q.predicate.value !== "https://schema.org/name");
      if (legacy) target.addQuads(parse('<#it> old:name "Stale" .'));
      const originalSize = target.countQuads(subject, null, null, null);
      const view = new CalendarEventView(subject, target, DataFactory);
      const matches = vi.spyOn(Store.prototype, "match");
      const adds = vi.spyOn(Store.prototype, "addQuad");
      const has = vi.spyOn(target, "has");
      try {
        view.name = "New\u0001";
        expect(matches.mock.calls.filter((args) => args.every((arg) => arg == null))).toHaveLength(
          0,
        );
        expect(matches.mock.calls.length).toBeLessThanOrEqual(12);
        expect(adds.mock.calls.length).toBeLessThanOrEqual((legacy ? originalSize : 0) + 2);
        expect(has.mock.calls.length).toBeLessThanOrEqual(8);
      } finally {
        matches.mockRestore();
        adds.mockRestore();
        has.mockRestore();
      }
      expect(target.size).toBe(untouched.length + 1);
      expect(untouched.every((q) => target.has(q))).toBe(true);
      expect(parseCalendarEventFields(url, target)).toEqual({
        name: "New\u0001",
        uid: "abc",
        location: "Keep",
      });
      // The same wrapper must observe aliases inserted between writes.
      target.addQuads(parse('<#it> old:name "Reintroduced" .'));
      view.name = undefined;
      expect(view.name).toBeUndefined();
      expect(target.size).toBe(untouched.length);
    });

    it(`still rejects an exhausted audit before live mutation (legacy=${legacy})`, () => {
      const target = new Store(
        parse(`
        <#it> a s:Event; ${legacy ? "old" : "s"}:name "Original" .
        ${Array.from({ length: 1000 }, (_, i) => `<#other-${i}> a <#Other> .`).join("\n")}
      `),
      );
      const before = [...target];
      const view = new CalendarEventView(subject, target, DataFactory);
      expect(() => {
        view.name = "New";
      }).toThrow(MigrationError);
      expect([...target]).toEqual(before);
    });
  }

  it("checks the legacy value without publishing it just before replacement", () => {
    const store = new Store(
      parse(`
        <#it> a s:Event; old:name "Then" .
        <#graph> { <#it> old:name "Then"; <#annotation> "Keep" . }
      `),
    );
    const view = new CalendarEventView(subject, store, DataFactory);
    const add = vi.spyOn(store, "add");
    view.name = "Now";
    expect(add.mock.calls.map(([q]) => q.object.value)).toEqual(["Now"]);
    expect(view.name).toBe("Now");
    expect(store.size).toBe(3);
    expect(store.countQuads(subject, "http://schema.org/name", null, null)).toBe(0);
    expect(store.countQuads(subject, `${url}#annotation`, null, `${url}#graph`)).toBe(1);
  });

  it("preserves a caller's DatasetCore and removes only the requested calendar alias", () => {
    const store = new Store(
      parse(`
      <#it> a <https://jeswr.org/ns/sectors/scheduling#Calendar>; old:color "red" .
      <#graph> { <#it> <#custom> "keep"@en . <#other> old:color "blue" . }
    `),
    );
    const original = [...store].filter((q) => q.graph.termType === "NamedNode");
    const backing: DatasetCore = store;
    const dataset: DatasetCore = {
      get size() {
        return store.size;
      },
      match: (...args) => backing.match(...args),
      has: (q) => store.has(q),
      add(q) {
        store.add(q);
        return this;
      },
      delete(q) {
        store.delete(q);
        return this;
      },
      [Symbol.iterator]: () => store[Symbol.iterator](),
    };
    // The app can resolve another copy of N3. Rely on DatasetCore and RDF
    // term equality even when neither constructor nor factory is shared.
    const view = new CalendarDocumentView(subject, dataset, {
      ...DataFactory,
      namedNode(value) {
        return {
          termType: "NamedNode",
          value,
          equals: (term) => term?.termType === "NamedNode" && term.value === value,
        };
      },
    });
    const matches = vi.spyOn(dataset, "match");
    view.color = "gr\u0000een";
    expect(view.color).toBe("green");
    view.color = "green";
    expect(matches.mock.calls.some((args) => args.every((arg) => arg == null))).toBe(false);
    expect(view.dataset).toBe(dataset);
    expect(view.color).toBe("green");
    expect(store.countQuads(subject, "http://schema.org/color", null, null)).toBe(0);
    expect(original).toHaveLength(2);
    expect(original.every((q) => dataset.has(q))).toBe(true);
  });
});
