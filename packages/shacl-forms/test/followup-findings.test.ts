// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
import { DataFactory, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import {
  build,
  compileForm,
  FormAdmissionError,
  type FormValues,
  formToShapes,
  parse,
  validate,
} from "../src/index.js";
import { LIMIT } from "../src/rdf.js";
import { EX, form, graph, plain, required, SHAPE, SUBJECT } from "./helpers.js";

const { namedNode, literal, quad, blankNode } = DataFactory;
const RDF_TYPE = namedNode("http://www.w3.org/1999/02/22-rdf-syntax-ns#type");
const VALUE = namedNode(`${EX}value`);
const CHILD_FORM =
  "ex:Form a sh:NodeShape; sh:property [sh:path ex:child; sh:node ex:Child]. ex:Child a sh:NodeShape; sh:property [sh:path ex:name; sh:datatype xsd:string; sh:minCount 1].";
const construct = (ttl: string): string | undefined => {
  try {
    compileForm(graph(ttl), SHAPE);
  } catch (error) {
    expect(error).toBeInstanceOf(FormAdmissionError);
    return (error as FormAdmissionError).construct;
  }
  return undefined;
};

describe("F3: field keys do not depend on quad order", () => {
  const a = "[sh:path <https://a.example/name>; sh:datatype xsd:string]";
  const b = "[sh:path <https://b.example/name>; sh:datatype xsd:string]";
  const keys = (first: string, second: string) =>
    Object.fromEntries(
      compileForm(
        graph(`ex:Form a sh:NodeShape; sh:property ${first}. ex:Form sh:property ${second}.`),
        SHAPE,
      ).fields.map((field) => [field.path, field.key]),
    );
  it("gives colliding local names the same suffixes in either statement order", () => {
    const expected = { "https://a.example/name": "name", "https://b.example/name": "name_2" };
    expect(keys(a, b)).toEqual(expected);
    expect(keys(b, a)).toEqual(expected);
  });
  it("lets sh:order decide before the path does", () => {
    const ordered = "[sh:path <https://b.example/name>; sh:datatype xsd:string; sh:order 1]";
    expect(keys(a, ordered)).toEqual({
      "https://a.example/name": "name_2",
      "https://b.example/name": "name",
    });
  });
  it("round trips colliding keys through the designer in either order", () => {
    for (const [first, second] of [
      [a, b],
      [b, a],
    ] as const) {
      const model = compileForm(
        graph(`ex:Form a sh:NodeShape; sh:property ${first}. ex:Form sh:property ${second}.`),
        SHAPE,
      );
      expect(compileForm(formToShapes(model), SHAPE)).toEqual(model);
      expect(compileForm(formToShapes(plain(model)), SHAPE)).toEqual(model);
    }
  });
});

describe("F4: values are read once", () => {
  const model = form("sh:datatype xsd:string; sh:minCount 1");
  it("cannot be shown a value in validation and nothing in the write", () => {
    let reads = 0;
    const values = {
      get value() {
        return reads++ === 0 ? ["ok"] : undefined;
      },
    } as unknown as FormValues;
    const store = build(model, SUBJECT, values);
    expect(reads).toBe(1);
    expect(store.size).toBe(1);
    expect(parse(model, SUBJECT, store)).toEqual({ value: ["ok"] });
  });
  it("rejects a value that is missing on its only read", () => {
    let reads = 0;
    const values = {
      get value() {
        return reads++ === 0 ? undefined : ["late"];
      },
    } as unknown as FormValues;
    expect(() => build(model, SUBJECT, values)).toThrow(/at least 1/);
  });
  it("reads array entries and nested objects once", () => {
    const nested = compileForm(graph(CHILD_FORM), SHAPE);
    let reads = 0;
    const child = new Proxy(
      { name: ["n"] },
      {
        get: (target, key, receiver) =>
          key === "name" && reads++ > 0 ? ["x".repeat(70000)] : Reflect.get(target, key, receiver),
      },
    );
    const entries = new Proxy([child], {});
    const store = build(nested, SUBJECT, { child: entries } as unknown as FormValues);
    expect(reads).toBe(1);
    expect(store.getObjects(null, namedNode(`${EX}name`), null).map((o) => o.value)).toEqual(["n"]);
  });
  it("counts maxCount against the same snapshot it writes", () => {
    const single = form("sh:datatype xsd:string; sh:maxCount 1");
    let reads = 0;
    const values = {
      get value() {
        return reads++ === 0 ? "one" : ["one", "two"];
      },
    } as unknown as FormValues;
    expect(build(single, SUBJECT, values).size).toBe(1);
  });
  it("reports a throwing getter as a violation and never writes", () => {
    const values = {
      get value(): string {
        throw new Error("boom");
      },
    };
    expect(validate(model, values)).toEqual({
      valid: false,
      issues: [expect.objectContaining({ key: "$", severity: "violation" })],
    });
    expect(() => build(model, SUBJECT, values)).toThrow(TypeError);
  });
  it("copies dates and refuses date impostors", () => {
    const dated = form("sh:datatype xsd:dateTime; sh:maxCount 1");
    const when = new Date("2024-01-02T03:04:05Z");
    expect(parse(dated, SUBJECT, build(dated, SUBJECT, { value: when }))).toEqual({ value: when });
    const impostor = Object.create(Date.prototype) as Date;
    expect(validate(dated, { value: impostor }).valid).toBe(false);
  });
  it("still bounds the number of values and rejects cycles as violations", () => {
    const many = form("sh:datatype xsd:string");
    expect(validate(many, { value: new Array(LIMIT.values + 1).fill("x") }).valid).toBe(false);
    const advisory = compileForm(
      graph(CHILD_FORM.replace("sh:node ex:Child", "sh:node ex:Child; sh:severity sh:Warning")),
      SHAPE,
    );
    const loop: FormValues = {};
    loop.child = loop;
    const result = validate(advisory, loop);
    expect(result.valid).toBe(false);
    expect(result.issues).toContainEqual(
      expect.objectContaining({ key: "child", message: "Expected an acyclic values object" }),
    );
    expect(() => build(advisory, SUBJECT, loop)).toThrow(TypeError);
  });
});

describe("F6: enumeration membership is a keyed lookup", () => {
  it("does not build a term per option per value", () => {
    const options = Array.from({ length: 300 }, (_, i) => `"o${i}"`).join(" ");
    const model = form(`sh:datatype xsd:string; sh:in (${options})`);
    const data = new Store();
    for (let i = 0; i < 300; i++) data.add(quad(namedNode(SUBJECT), VALUE, literal(`o${i}`)));
    for (let i = 0; i < 300; i++) data.add(quad(namedNode(SUBJECT), VALUE, literal(`no${i}`)));
    const spy = vi.spyOn(DataFactory, "literal");
    try {
      expect((parse(model, SUBJECT, data).value as string[]).length).toBe(300);
      const values = { value: Array.from({ length: 300 }, (_, i) => `o${i}`) };
      expect(validate(model, values).valid).toBe(true);
      expect(validate(model, { value: ["o1", "missing"] }).valid).toBe(false);
      // Before: 300 options x 900 comparisons. Now: one set per form plus one term per value.
      expect(spy.mock.calls.length).toBeLessThan(3000);
    } finally {
      spy.mockRestore();
    }
  });
  it("keeps IRI enumerations exact", () => {
    const model = form("sh:in (ex:a ex:b)");
    expect(validate(model, { value: [`${EX}a`] }).valid).toBe(true);
    expect(validate(model, { value: [`${EX}c`] }).valid).toBe(false);
    const data = graph(`<${SUBJECT}> ex:value ex:a, ex:c, "https://example.org/b".`);
    expect(parse(model, SUBJECT, data)).toEqual({ value: [`${EX}a`] });
  });
});

describe("F7: parsed values cannot shadow Object methods", () => {
  it.each(["hasOwnProperty", "toString", "valueOf", "then"])("parses a field named %s", (name) => {
    const model = form(`sh:datatype xsd:string; sh:maxCount 1; sh:name "${name}"`);
    const values = parse(model, SUBJECT, graph(`<${SUBJECT}> ex:value "x".`));
    expect(Object.getPrototypeOf(values)).toBeNull();
    expect(Object.hasOwn(values, name)).toBe(true);
    expect(values[name]).toBe("x");
    expect(Object.hasOwn(values, "missing")).toBe(false);
    // The result is still accepted back by validate and build.
    expect(build(model, SUBJECT, values).size).toBe(1);
  });
  it("returns prototype-free objects for nested and failed parses", () => {
    const model = compileForm(graph(CHILD_FORM), SHAPE);
    const values = parse(
      model,
      SUBJECT,
      graph(`<${SUBJECT}> ex:child ex:c. ex:c ex:name "n".`),
    ) as { child: FormValues[] };
    expect(Object.getPrototypeOf(values.child[0])).toBeNull();
    expect(Object.getPrototypeOf(parse(model, "not a url", new Store()))).toBeNull();
    expect(Object.getPrototypeOf(parse({} as never, SUBJECT, new Store()))).toBeNull();
  });
});

describe("F8: nested issue keys keep the caller's index", () => {
  const model = compileForm(graph(CHILD_FORM), SHAPE);
  it("numbers entries by their position in the input array", () => {
    const result = validate(model, {
      child: ["bad", {}, { name: ["x"] }] as unknown as FormValues[],
    });
    const keys = result.issues.map((issue) => issue.key);
    expect(keys).toContain("child[1].name");
    expect(keys).not.toContain("child[0].name");
  });
  it("indexes a one-element array and leaves a bare object unindexed", () => {
    expect(validate(model, { child: [{}] }).issues.map((issue) => issue.key)).toContain(
      "child[0].name",
    );
    expect(validate(model, { child: {} }).issues.map((issue) => issue.key)).toContain("child.name");
  });
});

describe("F9: nested subjects keep the caller's spelling of the document", () => {
  const model = compileForm(graph(CHILD_FORM), SHAPE);
  const values = { child: [{ name: ["n"] }] };
  it.each([
    ["https://example.org", "https://example.org#form-node-1"],
    ["https://EXAMPLE.org:443/a/../doc", "https://EXAMPLE.org:443/a/../doc#form-node-1"],
    ["https://example.org/doc?q=1#r1", "https://example.org/doc?q=1#r1-form-node-1"],
    ["https://example.org/doc#", "https://example.org/doc#form-node-1"],
  ])("mints the child of %s inside the same document", (subject, child) => {
    const store = build(model, subject, values);
    expect(store.getObjects(namedNode(subject), namedNode(`${EX}child`), null)).toEqual([
      namedNode(child),
    ]);
    expect(parse(model, subject, store)).toEqual(values);
  });
  it("still skips an identity the caller already uses", () => {
    const linked = compileForm(
      graph(`${CHILD_FORM} ex:Form sh:property [sh:path ex:see; sh:nodeKind sh:IRI].`),
      SHAPE,
    );
    const store = build(linked, `${EX}doc`, { ...values, see: [`${EX}doc#form-node-1`] });
    expect(store.getObjects(namedNode(`${EX}doc`), namedNode(`${EX}child`), null)).toEqual([
      namedNode(`${EX}doc#form-node-2`),
    ]);
  });
});

describe("F12: language-tagged display text", () => {
  it("chooses plain, then en, then the lowest tag, in any quad order", () => {
    const pick = (names: string) =>
      required(form(`sh:datatype xsd:string; sh:name ${names}`).fields[0]).name;
    expect(pick('"Nom"@fr, "Name"@en, "Naam"@nl')).toBe("Name");
    expect(pick('"Naam"@nl, "Name"@en, "Nom"@fr')).toBe("Name");
    expect(pick('"Nom"@fr, "Plain", "Name"@en')).toBe("Plain");
    expect(pick('"Nom"@fr, "Naam"@nl')).toBe("Nom");
    expect(pick('"Naam"@nl, "Nom"@fr')).toBe("Nom");
    expect(pick('"Name"@EN, "Nom"@fr')).toBe("Name");
  });
  it("reads every display parameter the same way", () => {
    const model = compileForm(
      graph(
        'ex:Form a sh:NodeShape; rdfs:label "Formulaire"@fr, "Form"@en; sh:description "D"@en; sh:property [sh:path ex:value; sh:group ex:G; sh:in (ex:a); rdfs:label "Valeur"@fr, "Value"@en; sh:description "d"@en; sh:message "m"@en, "M"@fr]. ex:G a sh:PropertyGroup; rdfs:label "Groupe"@fr, "Group"@en. ex:a rdfs:label "A"@en, "Ah"@fr.',
      ),
      SHAPE,
    );
    expect(model.label).toBe("Form");
    expect(model.description).toBe("D");
    expect(model.groups[0]?.label).toBe("Group");
    const field = required(model.fields[0]);
    expect([field.label, field.description, field.message]).toEqual(["Value", "d", "m"]);
    expect(field.options?.[0]?.label).toBe("A");
    expect(validate(model, { value: ["nope"] }).issues[0]?.message).toBe("m");
    // The designer round trip keeps the chosen text (as a plain literal).
    expect(compileForm(formToShapes(model), SHAPE)).toEqual(model);
  });
  it.each([
    ['sh:name "A", "B"', /shacl#name/],
    ['sh:name "A"@en, "B"@en', /shacl#name/],
    ['sh:name "A"@en, "B"@EN', /shacl#name/],
    ["sh:name 1", /shacl#name/],
    ["sh:name ex:a", /shacl#name/],
    ['sh:description "A", "B"', /shacl#description/],
    ['sh:message "A"^^xsd:token', /shacl#message/],
    ['rdfs:label "A", "B"', /label/],
    ['sh:pattern "\\\\S"@en', /shacl#pattern/],
  ])("still rejects %s", (property, expected) =>
    expect(
      construct(
        `ex:Form a sh:NodeShape; sh:property [sh:path ex:value; sh:datatype xsd:string; ${property}].`,
      ),
    ).toMatch(expected));
  it("checks display text on shapes the form does not use", () => {
    expect(construct('ex:Form a sh:NodeShape. ex:Other a sh:NodeShape; sh:name "A", "B".')).toMatch(
      /shacl#name/,
    );
    expect(
      construct('ex:Form a sh:NodeShape. ex:Other a sh:NodeShape; sh:name "A"@en, "B"@fr.'),
    ).toBeUndefined();
  });
  it("still refuses a key made unsafe by the chosen name", () => {
    expect(
      construct(
        'ex:Form a sh:NodeShape; sh:property [sh:path ex:value; sh:datatype xsd:string; sh:name "__proto__"@en, "ok"@fr].',
      ),
    ).toMatch(/shacl#name/);
  });
});

describe("F13: shapes that target a class the form writes", () => {
  it("rejects another shape with the root's target class", () => {
    expect(
      construct(
        "ex:Form a sh:NodeShape; sh:targetClass ex:R; sh:property [sh:path ex:value; sh:datatype xsd:string]. ex:Extra a sh:NodeShape; sh:targetClass ex:R; sh:property [sh:path ex:consent; sh:datatype xsd:boolean; sh:minCount 1].",
      ),
    ).toBe("competing class target");
  });
  it("rejects a blank-node shape and a shape targeting a nested child's classes", () => {
    expect(
      construct(
        "ex:Form a sh:NodeShape; sh:targetClass ex:R. [] a sh:NodeShape; sh:targetClass ex:R.",
      ),
    ).toBe("competing class target");
    const nested =
      "ex:Form a sh:NodeShape; sh:property [sh:path ex:child; sh:node ex:Child; sh:class ex:Linked]. ex:Child a sh:NodeShape; sh:targetClass ex:C.";
    expect(construct(`${nested} ex:Extra a sh:NodeShape; sh:targetClass ex:C.`)).toBe(
      "competing class target",
    );
    expect(construct(`${nested} ex:Extra a sh:NodeShape; sh:targetClass ex:Linked.`)).toBe(
      "competing class target",
    );
  });
  it("rejects the form's own shapes competing for a class (B-1)", () => {
    const root =
      "ex:Form a sh:NodeShape; sh:targetClass ex:P; sh:property [sh:path ex:name; sh:datatype xsd:string; sh:minCount 1]";
    const lite = "ex:Lite a sh:NodeShape; sh:property [sh:path ex:nick; sh:datatype xsd:string]";
    // A nested link types its node with the root's target class but validates it with Lite.
    expect(
      construct(`${root}, [sh:path ex:friend; sh:node ex:Lite; sh:class ex:P]. ${lite}.`),
    ).toBe("competing class target");
    // The nested shape targets the root's class itself.
    expect(
      construct(`${root}, [sh:path ex:friend; sh:node ex:Lite]. ${lite}; sh:targetClass ex:P.`),
    ).toBe("competing class target");
    // Two nested shapes: one targets the class the other's link writes.
    expect(
      construct(
        `ex:Form a sh:NodeShape; sh:property [sh:path ex:a; sh:node ex:A], [sh:path ex:b; sh:node ex:Lite; sh:class ex:C]. ex:A a sh:NodeShape; sh:targetClass ex:C. ${lite}.`,
      ),
    ).toBe("competing class target");
    // The competing use sits below a shape that is otherwise admitted.
    expect(
      construct(
        `${root}, [sh:path ex:kid; sh:node ex:Mid]. ex:Mid a sh:NodeShape; sh:property [sh:path ex:friend; sh:node ex:Lite; sh:class ex:P]. ${lite}.`,
      ),
    ).toBe("competing class target");
  });
  it("admits one shape validating every node of a class it targets", () => {
    // Both links are validated by ex:Child, the one shape that targets ex:C.
    const model = compileForm(
      graph(
        "ex:Form a sh:NodeShape; sh:targetClass ex:R; sh:property [sh:path ex:a; sh:node ex:Child; sh:class ex:C], [sh:path ex:b; sh:node ex:Child]. ex:Child a sh:NodeShape; sh:targetClass ex:C; sh:property [sh:path ex:nick; sh:datatype xsd:string].",
      ),
      SHAPE,
    );
    expect(model.fields.map((field) => field.form?.targetClass)).toEqual([`${EX}C`, `${EX}C`]);
    // Untargeted shapes may share a link class: no shape in the graph targets it.
    expect(
      construct(
        "ex:Form a sh:NodeShape; sh:property [sh:path ex:a; sh:node ex:A; sh:class ex:C], [sh:path ex:b; sh:node ex:B; sh:class ex:C]. ex:A a sh:NodeShape. ex:B a sh:NodeShape.",
      ),
    ).toBeUndefined();
  });
  it("admits the form's own shapes and unrelated targets", () => {
    const model = compileForm(
      graph(
        "ex:Form a sh:NodeShape; sh:targetClass ex:R; sh:property [sh:path ex:child; sh:node ex:Child; sh:class ex:C]. ex:Child a sh:NodeShape; sh:targetClass ex:C. ex:Extra a sh:NodeShape; sh:targetClass ex:Unrelated.",
      ),
      SHAPE,
    );
    expect(model.targetClass).toBe(`${EX}R`);
    expect(compileForm(formToShapes(model), SHAPE)).toEqual(model);
  });
});

describe("F14: blank-node children", () => {
  const model = compileForm(graph(CHILD_FORM), SHAPE);
  it("reads a nested child written as a blank node", () => {
    const data = graph(`<${SUBJECT}> ex:child [ ex:name "x" ], ex:named. ex:named ex:name "y".`);
    const values = parse(model, SUBJECT, data) as { child: { name: string[] }[] };
    expect(values.child.map((child) => child.name[0]).sort()).toEqual(["x", "y"]);
  });
  it("does not loop on a blank node that links to itself", () => {
    const self = compileForm(
      graph(
        "ex:Form a sh:NodeShape; sh:property [sh:path ex:child; sh:node ex:Child]. ex:Child a sh:NodeShape; sh:property [sh:path ex:child; sh:node ex:Leaf]. ex:Leaf a sh:NodeShape; sh:property [sh:path ex:child; sh:nodeKind sh:IRI].",
      ),
      SHAPE,
    );
    const node = blankNode("loop");
    const data = new Store([
      quad(namedNode(SUBJECT), namedNode(`${EX}child`), node),
      quad(node, namedNode(`${EX}child`), node),
    ]);
    expect(parse(self, SUBJECT, data)).toEqual({});
  });
  it("does not follow a class-constrained link to a blank node", () => {
    const typed = compileForm(
      graph(CHILD_FORM.replace("sh:node ex:Child", "sh:node ex:Child; sh:class ex:C")),
      SHAPE,
    );
    const data = graph(
      `<${SUBJECT}> ex:child [ a ex:C; ex:name "x" ], ex:named. ex:named a ex:C; ex:name "y".`,
    );
    expect(parse(typed, SUBJECT, data)).toEqual({ child: [{ name: ["y"] }] });
  });
});

describe("F15: parse reads one graph", () => {
  const model = form("sh:datatype xsd:string");
  const other = namedNode(`${EX}other-doc`);
  const data = new Store([
    quad(namedNode(SUBJECT), VALUE, literal("default")),
    quad(namedNode(SUBJECT), VALUE, literal("foreign"), other),
  ]);
  it("ignores named graphs by default", () => {
    expect(parse(model, SUBJECT, data)).toEqual({ value: ["default"] });
  });
  it("reads the graph it is given, and only that graph", () => {
    expect(parse(model, SUBJECT, data, { graph: other })).toEqual({ value: ["foreign"] });
    expect(parse(model, SUBJECT, data, { graph: DataFactory.defaultGraph() })).toEqual({
      value: ["default"],
    });
    expect(parse(model, SUBJECT, data, { graph: namedNode(`${EX}absent`) })).toEqual({});
  });
  it("returns nothing for a graph term that cannot name a graph", () => {
    for (const bad of [literal("x"), DataFactory.variable("g"), namedNode("relative")])
      expect(parse(model, SUBJECT, data, { graph: bad })).toEqual({});
  });
  it("does not accept class membership asserted in another graph", () => {
    const typed = form("sh:nodeKind sh:IRI; sh:class ex:Person");
    const mixed = new Store([
      quad(namedNode(SUBJECT), VALUE, namedNode(`${EX}alice`)),
      quad(namedNode(SUBJECT), VALUE, namedNode(`${EX}bob`)),
      quad(namedNode(`${EX}alice`), RDF_TYPE, namedNode(`${EX}Person`)),
      quad(namedNode(`${EX}bob`), RDF_TYPE, namedNode(`${EX}Person`), other),
    ]);
    expect(parse(typed, SUBJECT, mixed)).toEqual({ value: [`${EX}alice`] });
  });
  it("reads a dataset without lazy readQuads through match", () => {
    const eager = {
      match: (...args: Parameters<Store["match"]>) => data.match(...args),
    } as unknown as Store;
    expect(parse(model, SUBJECT, eager)).toEqual({ value: ["default"] });
    expect(parse(model, SUBJECT, eager, { graph: other })).toEqual({ value: ["foreign"] });
  });
});

describe("F5: class-walk limits", () => {
  it("keeps the shapes quad limit within one class walk's cap", () => {
    expect(LIMIT.quads).toBeLessThanOrEqual(LIMIT.classWalk);
  });
});

describe("F16: malformed designer descriptors are admission errors", () => {
  const model = () => plain(form("sh:datatype xsd:string; sh:maxCount 1"));
  const rejects = (mutate: (draft: FormValues & ReturnType<typeof model>) => void) => {
    const draft = model() as FormValues & ReturnType<typeof model>;
    mutate(draft);
    expect(() => formToShapes(draft)).toThrow(FormAdmissionError);
  };
  it("looks severities up as own keys only", () => {
    for (const severity of ["constructor", "toString", "__proto__", "hasOwnProperty"])
      rejects((draft) => {
        (required(draft.fields[0]) as { severity: unknown }).severity = severity;
      });
    rejects((draft) => {
      (required(draft.fields[0]) as { severity: unknown }).severity = 1;
    });
    expect(() => formToShapes(model())).not.toThrow();
  });
  it("converts a group without an IRI and a BigInt in a shared shape", () => {
    rejects((draft) => {
      (draft as { groups: unknown[] }).groups = [{ label: "no iri" }];
    });
    rejects((draft) => {
      (required(draft.fields[0]) as { minCount: unknown }).minCount = 1n;
    });
  });
});
