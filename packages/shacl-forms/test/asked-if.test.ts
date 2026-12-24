// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  build,
  compileForm,
  compileShape,
  type FormModel,
  formToShapes,
  validate,
} from "../src/index.js";
import { EX, graph, plain, SHAPE, SUBJECT } from "./helpers.js";

const shapes = (group: string, inGroup = "", outside = "") =>
  graph(
    `ex:Form a sh:NodeShape; sh:property
    [sh:path ex:coming; sh:datatype xsd:string; sh:maxCount 1; sh:in ("Yes" "No" "Maybe"); sh:order 0],
    [sh:path ex:car; sh:datatype xsd:boolean; sh:maxCount 1; sh:order 1],
    [sh:path ex:name; sh:datatype xsd:string; sh:order 2 ${outside}],
    [sh:path ex:food; sh:datatype xsd:string; sh:order 3; sh:group ex:G ${inGroup}].
    ex:G a sh:PropertyGroup; rdfs:label "Food"; sh:order 0 ${group}.
    @prefix f: <https://jeswr.org/ns/forms/> .`.replace(/([\s\S]*)(@prefix f:.*)/, "$2\n$1"),
  );
const ON_YES = '; f:askedIf ex:coming; f:askedIfAnswer "Yes", "Maybe"';

describe("a group asked only after some answers", () => {
  it("is read, frozen and written back the same, whatever the order of the answers", () => {
    const form = compileForm(shapes(ON_YES), SHAPE);
    expect(form.groups).toEqual([
      expect.objectContaining({ askedIf: { path: `${EX}coming`, answers: ["Maybe", "Yes"] } }),
    ]);
    expect(Object.isFrozen(form.groups[0]?.askedIf?.answers)).toBe(true);
    expect(compileForm(formToShapes(form), SHAPE)).toEqual(form);
    expect(compileShape(shapes(ON_YES), SHAPE)).toEqual(form);
    expect(compileForm(shapes(""), SHAPE).groups[0]).not.toHaveProperty("askedIf");
  });
  it("follows a yes or no question by its RDF text", () => {
    const on = '; f:askedIf ex:car; f:askedIfAnswer "true"';
    expect(compileForm(shapes(on), SHAPE).groups[0]?.askedIf?.answers).toEqual(["true"]);
  });
  it("changes nothing about what is valid: skipping the group conforms", () => {
    const form = compileForm(shapes(ON_YES, "; sh:minCount 1; sh:severity sh:Warning"), SHAPE);
    const skipped = validate(form, { coming: "No" });
    expect(skipped.valid).toBe(true);
    expect(skipped.issues).toEqual([expect.objectContaining({ key: "food", severity: "warning" })]);
    expect(build(form, SUBJECT, { coming: "No" }).size).toBe(1);
  });
  it.each([
    ["half a condition", "; f:askedIf ex:coming"],
    ["answers to no question", '; f:askedIfAnswer "Yes"'],
    ["two questions", '; f:askedIf ex:coming, ex:car; f:askedIfAnswer "Yes"'],
    ["a question that isn't there", '; f:askedIf ex:gone; f:askedIfAnswer "Yes"'],
    ["a question that has no choices", '; f:askedIf ex:name; f:askedIfAnswer "Yes"'],
    ["a question in the group itself", '; f:askedIf ex:food; f:askedIfAnswer "Yes"'],
    ["an answer the question can't have", '; f:askedIf ex:coming; f:askedIfAnswer "Yes", "Never"'],
    ["an answer in a language", '; f:askedIf ex:coming; f:askedIfAnswer "Yes"@en'],
    ["an answer that is an address", "; f:askedIf ex:coming; f:askedIfAnswer ex:Yes"],
    ["another term of the same kind", "; f:askedUnless ex:coming"],
  ])("refuses %s", (_name, group) => {
    expect(() => compileForm(shapes(group), SHAPE)).toThrow(/askedIf|askedUnless/);
  });
  it("refuses a required field in it, which nobody who skips it could satisfy", () => {
    expect(() => compileForm(shapes(ON_YES, "; sh:minCount 1"), SHAPE)).toThrow(/minCount/);
    expect(() => compileForm(shapes(ON_YES, "", "; sh:minCount 1"), SHAPE)).not.toThrow();
  });
  it("refuses the condition anywhere but on a group", () => {
    expect(() =>
      compileForm(shapes("", "", '; f:askedIf ex:coming; f:askedIfAnswer "Yes"'), SHAPE),
    ).toThrow(/askedIf/);
  });
  it.each([
    { path: `${EX}coming`, answers: [] },
    { path: `${EX}coming`, answers: [1] },
    { path: `${EX}coming`, answers: "Yes" },
    { path: `${EX}coming`, answers: ["Yes"], unless: true },
    { answers: ["Yes"] },
  ])("refuses the descriptor %j", (askedIf) => {
    const form = plain(compileForm(shapes(""), SHAPE)) as FormModel;
    Object.assign(form.groups[0] as object, { askedIf });
    expect(() => formToShapes(form)).toThrow(/askedIf/);
  });
});
