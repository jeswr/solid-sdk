// AUTHORED-BY Claude Fable 5.2
import { type Fact, NanopubStore } from "@jeswr/pkg-memory";
import { createMemoryPodPort } from "@jeswr/pkg-memory/testing";
import { NamedGraphDataset, SetFrom, TermAs, TermFrom } from "@rdfjs/wrapper";
import { DataFactory as df } from "n3";
import { expect, it } from "vitest";
import { correctHealthFact, endInstant, projectHealthFacts } from "../src/index.js";
import { batch, claim, FixtureNode, H, medication, owner, S } from "./helpers.js";

const EXACT = "http://www.w3.org/2004/02/skos/core#exactMatch";
const coded = (exactMatch?: string): Fact => ({
  template: "condition",
  value: {
    id: "https://example.org/entities/coded",
    name: "Fictional coded condition",
    code: {
      id: "https://example.org/codes/local",
      value: "EX",
      ...(exactMatch ? { exactMatch } : {}),
    },
  },
});

it("exports endInstant: a partial end covers its whole period, a dateTime ends at itself", () => {
  const at = (value: string) => Date.parse(value);
  expect(endInstant("2025", at("2025-01-01T00:00:00Z"))).toBe(at("2026-01-01T00:00:00Z"));
  expect(endInstant("2025-12", at("2025-12-01T00:00:00Z"))).toBe(at("2026-01-01T00:00:00Z"));
  expect(endInstant("2024-02-28", at("2024-02-28T00:00:00Z"))).toBe(at("2024-02-29T00:00:00Z"));
  expect(endInstant("2024-02-28T10:00:00Z", at("2024-02-28T10:00:00Z"))).toBe(
    at("2024-02-28T10:00:00Z"),
  );
});

it("K3: a code keeps its concept node and its exactMatch apart", async () => {
  const exact = "http://snomed.info/id/195967001";
  const matched = projectHealthFacts(await batch([claim("coded", coded(exact))]), { owner });
  expect(matched.facts[0]?.code).toEqual({
    iri: exact,
    concept: "https://example.org/codes/local",
    exactMatch: exact,
    value: "EX",
    system: "snomed",
  });
  const plain = projectHealthFacts(await batch([claim("coded", coded())]), { owner });
  expect(plain.facts[0]?.code).toEqual({
    iri: "https://example.org/codes/local",
    concept: "https://example.org/codes/local",
    value: "EX",
    system: "other",
  });
});

it("K12: a medication exposes its recorded product node", async () => {
  const view = projectHealthFacts(await batch([claim("med", medication())]), { owner });
  expect(view.byKind.medication[0]).toMatchObject({
    product: { iri: "https://example.org/entities/product", name: "Fictionalium" },
  });
});

it("blank product, concept and exactMatch nodes expose no IRI", async () => {
  const built = await batch([claim("med", medication()), claim("coded", coded())]);
  const graphOf = (id: string) => {
    const np = built.nanopubs.find((n) => n.identifier === `health-test/${id}`);
    if (!np) throw new Error("Missing fixture");
    return new NamedGraphDataset(df.namedNode(np.assertionId), built.dataset, df);
  };
  const relink = (
    node: FixtureNode,
    predicate: string,
    target: ReturnType<typeof df.blankNode>,
  ) => {
    const links = SetFrom.subjectPredicate(node, predicate, TermAs.term, TermFrom.itself);
    links.clear();
    links.add(target);
  };
  // The builder skolemizes blank nodes, so a foreign file's blank nodes are put in afterwards.
  const medGraph = graphOf("med");
  const product = df.blankNode(),
    code = df.blankNode();
  const statement = new FixtureNode("https://example.org/entities/medication", medGraph);
  relink(statement, `${H}medication`, product);
  new FixtureNode(product, medGraph).text(`${S}name`, "Fictional blank product");
  statement.link(`${H}hasCode`, code);
  new FixtureNode(code, medGraph)
    .text("https://w3id.org/jeswr/core#value", "EX")
    .link(EXACT, "https://example.org/code/EX");
  // A named concept whose exactMatch is a blank node.
  const codedGraph = graphOf("coded");
  new FixtureNode("https://example.org/codes/local", codedGraph).link(EXACT, df.blankNode());

  const view = projectHealthFacts(built, { owner });
  const med = view.byKind.medication[0];
  expect(med).toMatchObject({ product: { name: "Fictional blank product" } });
  expect(med?.kind === "medication" && "iri" in med.product).toBe(false);
  expect(med?.code).toEqual({
    iri: "https://example.org/code/EX",
    exactMatch: "https://example.org/code/EX",
    value: "EX",
    system: "other",
  });
  const blankMatch = view.byKind.condition[0]?.code;
  expect(blankMatch).toMatchObject({ concept: "https://example.org/codes/local", value: "EX" });
  expect(blankMatch && "exactMatch" in blankMatch).toBe(false);
});

it("S4: a correction with a new product IRI leaves no old product node in the current assertion", async () => {
  const port = createMemoryPodPort({ root: "https://example.org/pod/", webId: owner });
  const store = new NanopubStore({
    ...port,
    async head(target: string) {
      return { acl: `${target}.acl` };
    },
  });
  const original = await batch([claim("original", medication())]);
  await store.put(original);
  const corrected = (product: string): Fact => ({
    template: "medication",
    value: {
      id: "https://example.org/entities/medication",
      medication: { id: product, name: "Fictional corrected product" },
    },
  });
  const first = await correctHealthFact(
    store,
    original.nanopubs[0]?.id as string,
    corrected("https://example.org/entities/medication#product"),
    {
      clientId: "https://example.org/agents/client",
      batchId: "first",
      generatedAt: "2026-11-11T12:00:00Z",
    },
  );
  const second = await correctHealthFact(
    store,
    first.nanopubs[0]?.id as string,
    corrected("https://example.org/entities/medication#a-product"),
    {
      clientId: "https://example.org/agents/client",
      batchId: "second",
      generatedAt: "2026-11-12T12:00:00Z",
    },
  );
  const np = second.nanopubs[0];
  if (!np) throw new Error("Missing correction");
  const assertion = new NamedGraphDataset(df.namedNode(np.assertionId), second.dataset, df);
  const mentioned = new Set([...assertion].flatMap((q) => [q.subject.value, q.object.value]));
  expect(mentioned.has("https://example.org/entities/medication#a-product")).toBe(true);
  expect(mentioned.has("https://example.org/entities/medication#product")).toBe(false);
  expect(mentioned.has("https://example.org/entities/product")).toBe(false);
  // The earlier product nodes survive only in their own superseded history.
  const view = projectHealthFacts(await store.list(), { owner });
  const current = view.byKind.medication.filter((f) => f.belief !== "past");
  expect(current).toHaveLength(1);
  expect(current[0]).toMatchObject({
    product: { iri: "https://example.org/entities/medication#a-product" },
  });
  expect(
    view.byKind.medication
      .filter((f) => f.belief === "past")
      .map((f) => (f.kind === "medication" ? f.product.iri : undefined)),
  ).toEqual(
    expect.arrayContaining([
      "https://example.org/entities/product",
      "https://example.org/entities/medication#product",
    ]),
  );
});
