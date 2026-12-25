// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { DataFactory, Store } from "n3";
import { decodeQR } from "qr/decode.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type Answer,
  answerable,
  answerTexts,
  formFor,
  MAX_OWN,
  problems,
  sentText,
  shortNumber,
  summarise,
  toValues,
} from "../src/apps/forms/lib/answers";
import { answersCsv, csvName } from "../src/apps/forms/lib/csv";
import { addExtras, readExtras } from "../src/apps/forms/lib/data/extras";
import { validate } from "../src/apps/forms/lib/data/store";
import { dropDraft, keepDraft, loadDraft } from "../src/apps/forms/lib/device-draft";
import {
  answersFolder,
  fillLink,
  formDocument,
  formParam,
  formUrl,
  NoAnswersFolderError,
} from "../src/apps/forms/lib/form-url";
import { qrPath } from "../src/apps/forms/lib/qr";
import {
  addQuestion,
  addSection,
  asked,
  atAddress,
  changeType,
  conditionFor,
  decides,
  duplicateQuestion,
  type FieldDescriptor,
  type FormModel,
  hasClosed,
  hasClosedEverywhere,
  inSection,
  moveQuestion,
  newForm,
  newQuestion,
  OTHER,
  offered,
  otherField,
  placeQuestion,
  type QuestionType,
  questionsBefore,
  questionType,
  questionTypes,
  removeQuestion,
  removeSection,
  replaceQuestion,
  scaleSteps,
  sections,
  shapeOf,
  storable,
  unfinished,
} from "../src/apps/forms/lib/questions";
import { countNew, markSeen } from "../src/apps/forms/lib/seen";
import { buildForm, templates } from "../src/apps/forms/lib/templates";
import { formatDay } from "../src/lib/dates";
import { allowDeviceWrites, discardUnsavedKeys } from "../src/lib/session/device-storage";

const SHAPE = "https://pod.example/forms/a.ttl#form";
const literal = (...values: string[]) => ({
  options: values.map((value) => ({ value, termType: "Literal" as const })),
});
function form(...questions: Parameters<typeof buildForm>[2]) {
  let id = 0;
  return buildForm(SHAPE, { label: "Tea" }, questions, () => String(++id));
}
const labels = (model: FormModel) => asked(model).map((field) => field.label);

describe("form addresses", () => {
  it("accepts only addresses that are safe to open", () => {
    expect(formUrl("http://localhost:3000/a.ttl", true).host).toBe("localhost:3000");
    for (const bad of [
      "http://pod.example/a.ttl",
      "https://me@pod.example/a.ttl",
      "https://me:secret@pod.example/a.ttl",
      "https:/\\pod.example/a.ttl",
      "https://pod.example/a b.ttl",
      "javascript:alert(1)",
      "/forms/a.ttl",
      `https://pod.example/${"a".repeat(4100)}`,
    ])
      expect(() => formUrl(bad, false), bad).toThrow();
    expect(() => formUrl("http://localhost:3000/a.ttl", false)).toThrow();
  });
  it("works out where answers go from the form's address alone", () => {
    expect(formDocument(SHAPE)).toBe("https://pod.example/forms/a.ttl");
    expect(answersFolder(SHAPE)).toBe("https://pod.example/forms/a-answers/");
    for (const odd of [
      "https://pod.example/forms/a",
      "https://pod.example/forms/.ttl",
      "https://pod.example/forms/..%2Fb.ttl",
      "https://pod.example/forms/a.ttl?x=1",
      "https://pod.example/forms/.acl.ttl",
    ])
      expect(() => answersFolder(odd), odd).toThrow(NoAnswersFolderError);
  });
  it("names a form in links", () => {
    expect(fillLink("https://suite.example", SHAPE)).toBe(
      "https://suite.example/forms/f?form=https%3A%2F%2Fpod.example%2Fforms%2Fa.ttl%23form",
    );
    expect(formParam("https://pod.example/forms/a.ttl", "https://pod.example/forms/")).toBe(
      "a.ttl",
    );
    expect(formParam("https://else.example/a.ttl", "https://pod.example/forms/")).toBe(
      "https://else.example/a.ttl",
    );
  });
});

describe("questions", () => {
  it("makes every type and recognises it again", () => {
    for (const type of Object.keys(questionTypes) as QuestionType[])
      expect(questionType(newQuestion("1", type)), type).toBe(type);
    const text = newQuestion("1");
    expect(questionType({ ...text, kind: "node" })).toBeUndefined();
    expect(questionType({ ...text, minCount: 2 })).toBeUndefined();
  });
  it("only treats a short run of whole numbers as a scale", () => {
    const scale = newQuestion("1", "scale");
    expect(scaleSteps(scale)).toEqual([1, 2, 3, 4, 5]);
    expect(scaleSteps({ ...scale, minInclusive: 0, maxInclusive: 10 })).toHaveLength(11);
    for (const [minInclusive, maxInclusive] of [
      [0, 11],
      [3, 3],
      [0.5, 2],
      [1, 2.5],
    ] as const)
      expect(scaleSteps({ ...scale, minInclusive, maxInclusive })).toBeUndefined();
    expect(scaleSteps(newQuestion("1", "integer"))).toBeUndefined();
  });
  it("changes the type and keeps the words, place and choices", () => {
    const from: FieldDescriptor = {
      ...newQuestion("7", "choice"),
      ...literal("a", "b"),
      name: "seven",
      label: "Pick",
      description: "Any",
      order: 3,
      group: "g",
      minCount: 2,
    };
    const to = changeType(from, "choices");
    expect(to).toMatchObject({
      key: "q_7",
      path: from.path,
      label: "Pick",
      description: "Any",
      name: "seven",
      order: 3,
      group: "g",
      minCount: 1,
      ...literal("a", "b"),
    });
    expect(to.maxCount).toBeUndefined();
    expect(changeType(to, "date").options).toBeUndefined();
    expect(changeType(newQuestion("1"), "choice").options).toHaveLength(1);
  });
  it("adds, copies, replaces and removes", () => {
    const start = form(["text", "One"], ["choice", "Two", literal("a")]);
    const added = addQuestion(start, { ...newQuestion("n"), label: "New" }, "q_1");
    expect(labels(added)).toEqual(["One", "New", "Two"]);
    expect(added.fields.map((field) => field.order)).toEqual([0, 1, 2]);
    const copied = duplicateQuestion(start, "q_2", "c");
    expect(labels(copied)).toEqual(["One", "Two", "Two"]);
    expect(copied.fields[2]).toMatchObject({ key: "q_c", ...literal("a") });
    expect(copied.fields[2]?.path).not.toBe(copied.fields[1]?.path);
    expect(duplicateQuestion(start, "none", "c")).toBe(start);
    expect(labels(removeQuestion(start, "q_1"))).toEqual(["Two"]);
    const [one] = start.fields as [FieldDescriptor];
    expect(labels(replaceQuestion(start, { ...one, label: "Uno" }))).toEqual(["Uno", "Two"]);
  });
  it("moves questions across sections in the order they are asked", () => {
    const start = addSection(addSection(form(["text", "A"], ["text", "B"]), "s1"), "s2");
    const [s1, s2] = start.groups.map((group) => group.iri) as [string, string];
    expect(s1).toBe("https://pod.example/forms/a.ttl#section-s1");
    let now = moveQuestion(start, "q_1", 1);
    expect(labels(now)).toEqual(["B", "A"]);
    now = moveQuestion(now, "q_1", 1);
    expect(now.fields.find((field) => field.key === "q_1")?.group).toBe(s1);
    now = moveQuestion(moveQuestion(now, "q_1", 1), "q_2", 1);
    expect(sections(now).map(({ fields }) => fields.map((field) => field.label))).toEqual([
      [],
      ["B"],
      ["A"],
    ]);
    expect(moveQuestion(now, "q_1", 1)).toBe(now);
    expect(moveQuestion(now, "none", 1)).toBe(now);
    const back = moveQuestion(now, "q_1", -1);
    expect(sections(back)[1]?.fields.map((field) => field.label)).toEqual(["B", "A"]);
    // Dropping a question on another puts it there, in that one's section.
    const dropped = placeQuestion(now, "q_2", "q_1");
    expect(dropped.fields.every((field) => field.group === s2)).toBe(true);
    expect(placeQuestion(now, "q_2", "q_2")).toBe(now);
    expect(placeQuestion(now, "q_2", "none")).toBe(now);
    const gone = removeSection(now, s2);
    expect(gone.groups).toHaveLength(1);
    expect(labels(gone)).toEqual(["A", "B"]);
    // A new question joins the section of the one it follows.
    expect(addQuestion(now, newQuestion("z"), "q_1").fields.at(-1)?.group).toBe(s2);
  });
  it("sorts sections without an order, and asks a question of an unknown section first", () => {
    const model: FormModel = {
      ...form(["text", "A", { group: "https://x.example/#gone" }]),
      groups: [
        { iri: "https://x.example/#2", order: 1 },
        { iri: "https://x.example/#1" },
        { iri: "https://x.example/#0" },
      ],
    };
    expect(sections(model).map((section) => section.iri)).toEqual([
      undefined,
      "https://x.example/#1",
      "https://x.example/#0",
      "https://x.example/#2",
    ]);
    expect(labels(model)).toEqual(["A"]);
    expect(addSection(model, "n").groups.at(-1)?.order).toBe(2);
  });
  it("moves a form's sections with it to another address", () => {
    const start = addSection(form(["text", "A"], ["text", "B"]), "s");
    const group = start.groups[0]?.iri as string;
    const inside = {
      ...start,
      groups: [...start.groups, { iri: "https://else.example/#g" }],
      fields: [
        inSection(start.fields[0] as FieldDescriptor, group),
        start.fields[1] as FieldDescriptor,
      ],
    };
    const moved = atAddress(inside, "https://pod.example/forms/b.ttl#form");
    expect(moved.shape).toBe("https://pod.example/forms/b.ttl#form");
    expect(moved.groups.map(({ iri }) => iri)).toEqual([
      "https://pod.example/forms/b.ttl#section-s",
      "https://else.example/#g",
    ]);
    expect(moved.fields[0]?.group).toBe("https://pod.example/forms/b.ttl#section-s");
  });
  it("can always be stored, whatever is unfinished, and says what is left to do", () => {
    const model: FormModel = {
      ...form(
        ["text", " ", { description: " ", minLength: -1 }],
        ["choice", "Pick", literal(" a ", "a", "")],
        ["choice", "None", literal("")],
        ["integer", "How many?", { minInclusive: 5, maxInclusive: 1 }],
        ["integer", "Fine", { minInclusive: 1, description: "Help" }],
        ["multiline", "Long", { minLength: 3 }],
        ["choice", "Coded", { options: [{ value: "https://x.example/a", termType: "NamedNode" }] }],
      ),
      label: "",
      description: " ",
      groups: [{ iri: "https://x.example/#1", label: " " }],
    };
    const kept = storable(model);
    expect(kept.label).toBeUndefined();
    expect(kept.description).toBeUndefined();
    expect(kept.groups[0]?.label).toBeUndefined();
    const [blank, pick, none, wrong, fine, long, coded] = kept.fields as FieldDescriptor[];
    expect(blank).not.toHaveProperty("label");
    expect(blank).not.toHaveProperty("minLength");
    expect(pick?.options?.map(({ value }) => value)).toEqual(["a"]);
    expect(none?.options).toHaveLength(1);
    expect(wrong).not.toHaveProperty("minInclusive");
    expect(fine).toMatchObject({ minInclusive: 1, description: "Help" });
    expect(long?.minLength).toBe(3);
    expect(coded?.options?.[0]?.termType).toBe("NamedNode");
    expect(
      storable({ ...model, label: "T", description: "D", groups: [{ iri: "g", label: "G" }] }),
    ).toMatchObject({
      label: "T",
      description: "D",
      groups: [{ label: "G" }],
    });
    expect(unfinished(model)).toEqual([
      { message: "Give the form a title." },
      { key: "q_1", message: "Write the question." },
      { key: "q_2", message: "Fill in or remove the empty choice." },
      { key: "q_3", message: "Fill in or remove the empty choice." },
      { key: "q_4", message: "The lowest number is above the highest." },
    ]);
    expect(unfinished(form(["choice", "Two", literal("a", "a")]))).toEqual([
      { key: "q_1", message: "Two choices are the same." },
    ]);
    expect(unfinished(newForm(SHAPE))).toEqual([{ message: "Add a question." }]);
  });
  it("offers templates that are ready to open, apart from the blank one", () => {
    for (const template of templates) {
      const built = template.build(SHAPE);
      expect(unfinished(built).length, template.id).toBe(template.id === "blank" ? 1 : 0);
      expect(answerable(built)).toBe(true);
      // Two forms from one template must not share questions.
      expect(template.build(SHAPE).fields[0]?.key).not.toBe(built.fields[0]?.key);
    }
  });
});

/** "Coming?" decides the first section, and a question in that one decides the second. */
function branching(): FormModel {
  const [food, bus] = [`${SHAPE.split("#")[0]}#food`, `${SHAPE.split("#")[0]}#bus`];
  const model = form(
    ["boolean", "Coming?"],
    ["text", "Name"],
    ["choice", "Eating?", { group: food, minCount: 1, other: true, ...literal("Yes", "No") }],
    ["scale", "How hungry?", { group: food }],
    ["text", "Stop", { group: bus, minCount: 1 }],
  );
  const path = (at: number) => model.fields[at]?.path as string;
  return {
    ...model,
    groups: [
      { iri: food, label: "Food", order: 0, when: { question: path(0), answers: ["true"] } },
      { iri: bus, label: "Bus", order: 1, when: { question: path(2), answers: ["Yes", OTHER] } },
    ],
  };
}
describe("sections that depend on an answer", () => {
  const asks = (inputs: Parameters<typeof formFor>[1]) => labels(formFor(branching(), inputs));
  it("asks only what someone's earlier answers call for", () => {
    expect(asks({})).toEqual(["Coming?", "Name"]);
    expect(asks({ q_1: "false" })).toEqual(["Coming?", "Name"]);
    expect(asks({ q_1: "true" })).toEqual(["Coming?", "Name", "Eating?", "How hungry?"]);
    expect(asks({ q_1: "true", q_3: "Yes" })).toContain("Stop");
    expect(asks({ q_1: "true", q_3: OTHER })).toContain("Stop");
    expect(asks({ q_1: "true", q_3: "No" })).not.toContain("Stop");
    // An answer to a question that is no longer asked decides nothing.
    expect(asks({ q_1: "false", q_3: "Yes" })).toEqual(["Coming?", "Name"]);
  });
  it("doesn't ask for, or send, what was left out", () => {
    const inputs = { q_1: "false", q_2: "Ash", q_3: "Yes", q_5: "Mill Road" };
    const model = formFor(branching(), inputs);
    expect(problems(model, inputs, validate)).toEqual({});
    expect(toValues(model, inputs)).toEqual({ q_1: false, q_2: "Ash" });
  });
  it("shows a section whose condition is about something never asked before it", () => {
    const model = branching();
    const [food, bus] = model.groups;
    if (!food || !bus) throw new Error("No sections");
    const odd = { ...model, groups: [{ ...food, when: { question: "urn:x", answers: ["a"] } }] };
    expect(labels(formFor(odd, {}))).toContain("Eating?");
    // The other section comes later, so it can't be waited for.
    const early = { ...bus, order: -1 };
    expect(labels(formFor({ ...model, groups: [food, early] }, {}))).toContain("Stop");
    expect(conditionFor({ ...model, groups: [food, early] }, bus.iri)).toBeUndefined();
  });
  it("keeps each section with its own choice while another is typed, letter by letter", () => {
    const letters = (model: FormModel, at: number, ...steps: string[]) =>
      steps.reduce((now, words) => {
        const field = now.fields[0] as FieldDescriptor;
        const options = field.options?.with(at, { value: words, termType: "Literal" });
        return replaceQuestion(now, { ...field, options: options as typeof field.options & {} });
      }, model);
    const start = (answers: string[], ...options: string[]): FormModel => {
      const model = form(["choice", "Coming?", literal(...options)], ["text", "Name"]);
      const when = { question: model.fields[0]?.path as string, answers };
      return { ...model, groups: [{ iri: "urn:g", label: "G", when }] };
    };
    const shown = (model: FormModel) => model.groups[0]?.when?.answers;
    // A new choice that passes through "No" on its way to "Not sure".
    const added = start(["No"], "Yes", "No", "");
    expect(shown(letters(added, 2, "N", "No", "Not", "Not sure"))).toEqual(["No"]);
    expect(letters(added, 2, "N", "No", "Not").groups[0]).toBe(added.groups[0]);
    // The choice that decides, passing through another one.
    const moved = letters(start(["No"], "Yes", "No"), 1, "Ye", "Yes", "Yes,", "Yes, later");
    expect(moved.groups[0]?.when).toEqual({
      question: moved.fields[0]?.path,
      answers: ["Yes, later"],
    });
    const passing = letters(start(["No"], "Yes", "No"), 1, "Yes");
    expect(storable(passing).groups[0]?.when).not.toHaveProperty("following");
    // One that is removed leaves nothing for the next new choice to take over.
    const options = (model: FormModel, ...values: string[]) => {
      const field = model.fields[0] as FieldDescriptor;
      return replaceQuestion(model, { ...field, ...literal(...values) });
    };
    const without = options(start(["Yes", "No"], "Yes", "No"), "Yes");
    expect(shown(without)).toEqual(["Yes"]);
    const cleared = options(options(start(["No"], "Yes", "No"), "Yes", ""), "Yes");
    expect(shown(options(options(cleared, "Yes", ""), "Yes", "Maybe"))).toEqual([]);
    const same = options(passing, "Yes", "Yes", "");
    expect(same.groups[0]?.when).not.toHaveProperty("following");
    expect(options(added, "Yes", "No").groups[0]).toBe(added.groups[0]);
    // Both choices decide, and each keeps its place.
    expect(shown(letters(start(["Yes", "No"], "Yes", "No"), 1, "Yes", "Yes!"))?.sort()).toEqual([
      "Yes",
      "Yes!",
    ]);
  });
  it("offers only earlier questions with a fixed set of answers to decide by", () => {
    const model = branching();
    const [food, bus] = model.groups.map(({ iri }) => iri) as [string, string];
    const names = (iri: string) => questionsBefore(model, iri).map(({ label }) => label);
    expect(names(food)).toEqual(["Coming?"]);
    expect(names(bus)).toEqual(["Coming?", "Eating?", "How hungry?"]);
    const [coming, , eating, hungry] = model.fields as [
      FieldDescriptor,
      FieldDescriptor,
      FieldDescriptor,
      FieldDescriptor,
    ];
    expect(offered(coming).map(({ label }) => label)).toEqual(["Yes", "No"]);
    expect(offered(eating).map(({ value }) => value)).toEqual(["Yes", "No", OTHER]);
    expect(offered(hungry)).toHaveLength(5);
    const { options: _none, other: _own, ...bare } = eating;
    expect(offered(bare)).toEqual([]);
  });
  it("follows a choice that is reworded, and says when nothing is left to go by", () => {
    const model = branching();
    const [, , eating] = model.fields as [FieldDescriptor, FieldDescriptor, FieldDescriptor];
    const bus = model.groups[1]?.iri as string;
    const reworded = replaceQuestion(model, { ...eating, ...literal("Yes please ", "No") });
    expect(conditionFor(reworded, bus)?.answers).toEqual(["Yes please", OTHER]);
    expect(reworded.groups[0]).toBe(model.groups[0]);
    const { other: _own, ...without } = eating;
    const removed = replaceQuestion(model, { ...without, ...literal("No") });
    expect(conditionFor(removed, bus)).toBeUndefined();
    expect(storable(removed).groups[1]).not.toHaveProperty("when");
    expect(unfinished(removed)).toEqual([{ message: "Choose when to show the section “Bus”." }]);
    // Until that is put right, everyone is asked, as the editor says.
    expect(labels(formFor(removed, { q_1: "true" }))).toContain("Stop");
    const nameless = removed.groups.map(({ label: _label, ...group }) => group);
    expect(unfinished({ ...removed, groups: nameless })[0]?.message).toContain("Untitled section");
    // A question the form doesn't have changes nothing, and one of an unusual kind decides nothing.
    expect(replaceQuestion(model, { ...eating, key: "q_9" })).toEqual(model);
    expect(decides({ ...eating, kind: "node" as FieldDescriptor["kind"] })).toBe(false);
    // The questions it leans on may go as well.
    expect(unfinished(removeQuestion(model, "q_1"))).toHaveLength(1);
  });
});
describe("answers of people's own", () => {
  const model = form(["choices", "Bring", { other: true, ...literal("Cake", "Tea") }]);
  const field = model.fields[0] as FieldDescriptor;
  it("are asked for beside “Other”, and sent only while it is chosen", () => {
    const words = { "q_1-other": " Jam " };
    expect(problems(model, { q_1: [OTHER] }, validate).q_1).toContain("Write your own answer");
    expect(problems(model, { q_1: [OTHER], ...words }, validate)).toEqual({});
    expect(toValues(model, { q_1: ["Cake", OTHER], ...words })).toEqual({
      q_1: ["Cake", OTHER],
      "q_1-other": "Jam",
    });
    expect(toValues(model, { q_1: ["Cake"], ...words })).toEqual({ q_1: ["Cake"] });
  });
  it("are shown in place of “Other”, and listed below its bar", () => {
    const sent = new Date(0);
    const given = (values: Answer["values"]): Answer => ({
      urls: ["u"],
      sent,
      sender: undefined,
      values,
    });
    expect(answerTexts(field, { q_1: ["Cake", OTHER], "q_1-other": ["Jam"] })).toEqual([
      "Cake",
      "Jam",
    ]);
    expect(answerTexts(field, { q_1: [OTHER] })).toEqual([OTHER]);
    const one = given({ q_1: [OTHER], "q_1-other": "Jam" });
    expect(summarise(model, [one, given({ q_1: ["Tea"] })])[0]).toMatchObject({
      bars: [
        { label: "Cake", count: 0 },
        { label: "Tea", count: 1 },
        { label: OTHER, count: 1 },
      ],
      own: [{ text: "Jam", sent }],
    });
    const [many] = summarise(model, Array(MAX_OWN + 5).fill(one));
    expect(many?.kind === "bars" && many.own).toHaveLength(MAX_OWN);
  });
  it("keep their place, and say what is wrong beside the question they answer", () => {
    const plain = { ...field, order: 3 };
    expect(otherField(plain)).toMatchObject({ order: 3, label: "Bring (Other)" });
    const { label: _label, options: _options, order: _order, ...bare } = field;
    expect(otherField(bare).label).toBe("Question (Other)");
    expect(otherField(bare)).not.toHaveProperty("order");
    expect(shapeOf({ ...model, fields: [bare] }).fields[0]?.options).toHaveLength(1);
    const refuse: Parameters<typeof problems>[2] = () => ({
      ...validate(model, {}),
      issues: [
        { key: "q_1-other", path: "", severity: "violation" as const, message: "" },
        { key: "elsewhere", path: "", severity: "violation" as const, message: "" },
      ],
    });
    expect(Object.keys(problems(model, { q_1: [OTHER], "q_1-other": "x" }, refuse))).toEqual([
      "q_1",
    ]);
  });
  it("stay when the kind of choice changes, and can't be mixed up with a choice of that name", () => {
    expect(changeType(field, "choice").other).toBe(true);
    expect(changeType(field, "text")).not.toHaveProperty("other");
    const twice = form(["choice", "Bring", { other: true, ...literal("Cake", OTHER) }]);
    expect(unfinished(twice)[0]?.message).toContain("“Other” is there already");
    expect(storable(twice).fields[0]?.options).toHaveLength(1);
  });
});
describe("the last day for answers", () => {
  it("ends when that day does, wherever the person is", () => {
    expect(hasClosed({}, new Date())).toBe(false);
    expect(hasClosed({ closes: "2027-05-01" }, new Date(2027, 4, 1, 23, 59))).toBe(false);
    expect(hasClosed({ closes: "2027-05-01" }, new Date(2027, 4, 2))).toBe(true);
    expect(hasClosed({ closes: "2027-13-99" }, new Date())).toBe(false);
  });
  it("has ended everywhere only at noon the next day in UTC", () => {
    const closes = { closes: "2027-05-01" };
    expect(hasClosedEverywhere(closes, new Date("2027-05-02T11:59:59Z"))).toBe(false);
    expect(hasClosedEverywhere(closes, new Date("2027-05-02T12:00:00Z"))).toBe(true);
    expect(hasClosedEverywhere({}, new Date("2099-01-01T00:00:00Z"))).toBe(false);
  });
  it("has to be changed before the form is opened again", () => {
    expect(unfinished({ ...form(["text", "Name"]), closes: "2020-01-01" })[0]?.message).toContain(
      "has passed",
    );
    expect(storable({ ...form(), closes: "soon", thanks: " " })).not.toHaveProperty("closes");
    expect(storable({ ...form(), closes: "soon", thanks: " " })).not.toHaveProperty("thanks");
  });
});
describe("what a form says beside its shape", () => {
  const said = (model: FormModel) => {
    const store = new Store();
    addExtras(store, model);
    return store;
  };
  const read = (store: Store) => readExtras(store, SHAPE, branching());
  it("reads back as it was written", () => {
    const model = { ...branching(), thanks: "See you\nthere", closes: "2027-05-01" };
    const { when, grids, files, marks, right, pictures, ...rest } = read(said(model));
    expect([grids, files, marks, right, pictures].map(({ size }) => size)).toEqual([0, 0, 0, 0, 0]);
    expect(rest).toEqual({ thanks: "See you\nthere", closes: "2027-05-01" });
    expect([...when.values()]).toEqual(model.groups.map((group) => group.when));
    expect(said(form())).toHaveProperty("size", 0);
    // A section for everyone says nothing about who sees it.
    const everyone = { ...branching(), groups: [{ iri: "urn:g", label: "G" }] };
    expect(said(everyone)).toHaveProperty("size", 0);
  });
  it("leaves out what a stranger's form says in some other way", () => {
    const store = said({ ...branching(), thanks: "Hi", closes: "2027-05-01" });
    for (const quad of store.getQuads(null, null, null, null)) {
      if (!/expires|dependingOn|#for/.test(quad.predicate.value)) continue;
      store.removeQuad(quad);
      // The wrong kind of value, or none.
      if (/expires/.test(quad.predicate.value))
        store.addQuad(quad.subject, quad.predicate, quad.subject);
    }
    const { when, thanks, closes } = read(store);
    expect([thanks, closes]).toEqual(["Hi", undefined]);
    expect(when.size).toBe(0);
    const odd = said(branching());
    for (const quad of odd.getQuads(null, null, null, null)) {
      if (!quad.predicate.value.endsWith("#case")) continue;
      odd.removeQuad(quad);
      odd.addQuad(quad.subject, quad.predicate, DataFactory.literal("a case"));
    }
    expect(read(odd).when.size).toBe(0);
    // Only a question in the form can decide, not words.
    const words = said(branching());
    for (const quad of words.getQuads(null, null, null, null)) {
      if (!quad.predicate.value.endsWith("dependingOn")) continue;
      words.removeQuad(quad);
      words.addQuad(quad.subject, quad.predicate, DataFactory.literal("a question"));
    }
    expect(read(words).when.size).toBe(0);
  });
});
describe("new answers", () => {
  const [me, url] = ["https://a.example/#me", "https://a.example/forms/a.ttl"];
  const day = (at: number) => new Date(at * 1000);
  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });
  it("are those that arrived since the person last looked on this device", () => {
    // What was there the first time is not new, however much it is.
    expect(countNew(me, url, [day(2), day(1)])).toBe(0);
    expect(countNew(me, url, [day(4), day(3), day(2), undefined])).toBe(2);
    markSeen(me, url, [day(4)]);
    expect(countNew(me, url, [day(4), day(3)])).toBe(0);
    // Deleting the newest doesn't make an older one new.
    markSeen(me, url, [day(1)]);
    expect(countNew(me, url, [day(3), day(1)])).toBe(0);
    expect(countNew(me, "https://a.example/forms/b.ttl", [])).toBe(0);
    expect(countNew(me, "https://a.example/forms/b.ttl", [day(1)])).toBe(1);
  });
  it("are never invented where the device keeps nothing", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    expect(countNew(me, url, [day(1)])).toBe(0);
    expect(countNew(me, url, [day(2)])).toBe(0);
    vi.restoreAllMocks();
    for (const odd of ["{", "null", "3", JSON.stringify({ [url]: "x" })]) {
      localStorage.setItem(`forms:seen:1:${me}`, odd);
      expect(countNew(me, url, [day(1)])).toBe(0);
    }
  });
  it("leave nothing behind once the person signs out", () => {
    discardUnsavedKeys(me);
    markSeen(me, url, [day(1)]);
    expect(localStorage).toHaveLength(0);
    allowDeviceWrites({ webId: me });
  });
});
it("draws a QR code that a phone reads as the link", () => {
  const link = fillLink("https://suite.example", SHAPE);
  const { size, path } = qrPath(link);
  // Draw it the way the page does, at four pixels for each square.
  const scale = 4;
  const side = size * scale;
  const data = new Uint8ClampedArray(side * side * 4).fill(255);
  for (const [, x, y] of path.matchAll(/M(\d+) (\d+)h1v1h-1z/g))
    for (let row = 0; row < scale; row++)
      for (let column = 0; column < scale; column++) {
        const at = ((Number(y) * scale + row) * side + Number(x) * scale + column) * 4;
        data.fill(0, at, at + 3);
      }
  expect(decodeQR({ width: side, height: side, data })).toBe(link);
});

const all = () =>
  form(
    ["text", "Name", { minCount: 1 }],
    ["integer", "Count", { minInclusive: 1, maxInclusive: 20 }],
    ["decimal", "Weight"],
    ["date", "Day"],
    ["dateTime", "At"],
    ["iri", "Link"],
    ["boolean", "Coming"],
    ["choice", "One", literal("a", "b")],
    ["choices", "Some", literal("a", "b", "c")],
    ["scale", "Score"],
    ["multiline", "Why", { minLength: 5 }],
  );
const key = (label: string) => all().fields.find((field) => field.label === label)?.key as string;

describe("answers", () => {
  it("turns what was typed into values, leaving blanks out", () => {
    const inputs = {
      [key("Name")]: " Robin ",
      [key("Count")]: "3",
      [key("Weight")]: "1.5",
      [key("Day")]: "2027-01-02",
      [key("At")]: "2027-01-02T10:30",
      [key("Link")]: "example.org",
      [key("Coming")]: "false",
      [key("One")]: "",
      [key("Some")]: ["a", "c"],
      [key("Score")]: "4",
    };
    const values = toValues(all(), inputs);
    expect(values).toEqual({
      [key("Name")]: "Robin",
      [key("Count")]: 3,
      [key("Weight")]: 1.5,
      [key("Day")]: new Date("2027-01-02"),
      [key("At")]: new Date("2027-01-02T10:30"),
      [key("Link")]: "https://example.org",
      [key("Coming")]: false,
      [key("Some")]: ["a", "c"],
      [key("Score")]: 4,
    });
    expect(problems(all(), inputs, validate)).toEqual({});
    expect(
      toValues(all(), { [key("Coming")]: "true", [key("Link")]: "mailto:a@b.example" }),
    ).toEqual({
      [key("Coming")]: true,
      [key("Link")]: "mailto:a@b.example",
    });
  });
  it("explains each problem in words", () => {
    expect(
      problems(
        all(),
        {
          [key("Count")]: "lots",
          [key("Weight")]: "heavy",
          [key("Day")]: "soon",
          [key("At")]: "later",
          [key("Link")]: "not a link",
          [key("Coming")]: "maybe",
          [key("One")]: "z",
          [key("Why")]: "no",
        },
        validate,
      ),
    ).toEqual({
      [key("Name")]: "Please answer this question.",
      [key("Count")]: "Enter a whole number from 1 to 20.",
      [key("Weight")]: "Enter a number.",
      [key("Day")]: "Enter a date.",
      [key("At")]: "Enter a date and time.",
      [key("Link")]: "Enter a web address, such as example.org.",
      [key("Coming")]: "Choose from the answers given.",
      [key("One")]: "Choose from the answers given.",
      [key("Why")]: "Write at least 5 characters.",
    });
    const limits = form(
      ["integer", "Low", { minInclusive: 2 }],
      ["decimal", "High", { maxInclusive: 2 }],
      ["text", "Own words", { minCount: 1, message: "Tell us your name" }],
      ["text", "Plain"],
    );
    const refuse: typeof validate = (model) => ({
      valid: false,
      issues: [
        ...model.fields.map((field) => ({
          key: field.key,
          path: field.path,
          severity: "violation" as const,
          message: "",
        })),
        { key: "q_1", path: "", severity: "violation" as const, message: "again" },
        { key: "elsewhere", path: "", severity: "violation" as const, message: "" },
        { key: "q_4", path: "", severity: "info" as const, message: "" },
      ],
    });
    expect(problems(limits, { q_1: "1", q_2: "3", q_4: "x" }, refuse)).toEqual({
      q_1: "Enter a whole number of 2 or more.",
      q_2: "Enter a number of 2 or less.",
      q_3: "Tell us your name",
      q_4: "This answer can't be used here. Try shorter, plain text.",
    });
  });
  it("shows a stored answer in words and caps hostile lengths", () => {
    const model = all();
    const field = (label: string) =>
      model.fields.find((item) => item.label === label) as FieldDescriptor;
    const values = {
      [key("Day")]: [new Date("2027-01-02")],
      [key("At")]: [new Date("2027-01-02T10:30:00Z")],
      [key("Coming")]: [true],
      [key("Name")]: ["x".repeat(6000)],
      [key("Some")]: Array.from({ length: 80 }, (_, index) => String(index)),
      [key("One")]: "a",
      [key("Link")]: { nested: "x" } as never,
    };
    expect(answerTexts(field("Day"), values)).toEqual([formatDay("2027-01-02")]);
    expect(answerTexts(field("At"), values)[0]).toMatch(/2027/);
    expect(answerTexts(field("Coming"), values)).toEqual(["Yes"]);
    expect(answerTexts(field("Coming"), { [key("Coming")]: false })).toEqual(["No"]);
    expect(answerTexts(field("Name"), values)[0]).toHaveLength(5001);
    expect(answerTexts(field("Some"), values)).toHaveLength(50);
    expect(answerTexts(field("Link"), values)).toEqual([""]);
    expect(answerTexts(field("Score"), values)).toEqual([]);
    const named = {
      ...field("One"),
      options: [{ value: "a", label: "Apple", termType: "Literal" as const }],
    };
    expect(answerTexts(named, values)).toEqual(["Apple"]);
    expect(sentText(undefined)).toBe("Time not known");
    expect(sentText(new Date("2027-01-02T10:30:00Z"))).toMatch(/2027/);
  });
  it("sums up each question", () => {
    const model = all();
    const answer = (values: Answer["values"], sent?: Date): Answer => ({
      urls: ["u"],
      sent,
      sender: undefined,
      values,
    });
    const at = new Date("2027-01-02");
    const by = Object.fromEntries(
      summarise(model, [
        answer(
          {
            [key("Name")]: ["Robin"],
            [key("Count")]: [2],
            [key("Coming")]: [true],
            [key("One")]: ["a"],
            [key("Some")]: ["a", "b"],
            [key("Score")]: [5],
          },
          at,
        ),
        answer({
          [key("Name")]: ["Ash"],
          [key("Count")]: [5],
          [key("Coming")]: [true],
          [key("One")]: ["since removed"],
          [key("Some")]: ["a"],
          [key("Score")]: [2],
        }),
      ]).map((summary) => [summary.field.label, summary]),
    );
    expect(by.Name).toMatchObject({
      kind: "texts",
      answered: 2,
      texts: [{ text: "Robin", sent: at }, { text: "Ash" }],
    });
    expect(by.Count).toMatchObject({ kind: "numbers", average: 3.5, low: 2, high: 5 });
    expect(by.Coming).toMatchObject({
      bars: [
        { label: "Yes", count: 2 },
        { label: "No", count: 0 },
      ],
    });
    expect(by.One).toMatchObject({
      bars: [
        { label: "a", count: 1 },
        { label: "b", count: 0 },
        { label: "Something else", count: 1 },
      ],
    });
    expect(by.Some).toMatchObject({
      answered: 2,
      bars: [{ count: 2 }, { count: 1 }, { count: 0 }],
    });
    expect(by.Score).toMatchObject({ kind: "bars", average: 3.5 });
    expect(by.Why).toMatchObject({ kind: "texts", answered: 0, texts: [] });
    const coded = form([
      "choice",
      "Coded",
      { options: [{ value: "a", label: "Apple", termType: "Literal" }] },
    ]);
    expect(summarise(coded, [answer({ q_1: "a" })])[0]).toMatchObject({
      bars: [{ label: "Apple", count: 1 }],
    });
    const { options: _none, ...bare } = coded.fields[0] as FieldDescriptor;
    expect(summarise({ ...coded, fields: [bare] }, [])[0]).toMatchObject({ bars: [] });
    expect(shortNumber(1234.56)).toBe("1,234.6");
    expect(answerable(newForm(SHAPE))).toBe(false);
  });
});

describe("CSV", () => {
  it("never lets an answer become a spreadsheet formula", () => {
    const model = form(["text", '=HYPERLINK("x")'], ["integer", "N"]);
    const row = (text: string, number = -4): Answer => ({
      urls: ["u"],
      sent: new Date(0),
      sender: "https://x.example/#me",
      values: { q_1: [text], q_2: [number] },
    });
    const csv = answersCsv(model, [
      row("=1+1"),
      row("+1"),
      row("@x"),
      row("-2+3"),
      row("\t=1"),
      row("\u200B=1"),
      row("＝1"),
      row('He said "hi",\nthen left'),
      { urls: ["u"], sent: undefined, sender: undefined, values: {} },
    ]);
    const lines = csv.split("\r\n");
    expect(lines[0]).toBe(`"Sent","Says they are (not checked)","'=HYPERLINK(""x"")","N"`);
    expect(lines.slice(1, 8).every((line) => /^"1970[^"]*","https:[^"]*","'/.test(line))).toBe(
      true,
    );
    // A plain negative number stays a number.
    expect(lines[1]?.endsWith(',"-4"')).toBe(true);
    expect(csv).toContain('"He said ""hi"",\nthen left"');
    expect(lines.at(-2)).toBe('"","","",""');
    const { label: _label, ...untitled } = model.fields[1] as FieldDescriptor;
    expect(answersCsv({ ...model, fields: [untitled] }, [])).toContain('"Question"');
  });
  it("keeps text a formula-free cell even where a spreadsheet splits on semicolons or lines", () => {
    const model = form(["text", "Words"], ["integer", "N", { maxCount: 3 }]);
    const cellOf = (...texts: string[]) =>
      answersCsv(model, [
        { urls: ["u"], sent: undefined, sender: undefined, values: { q_1: texts, q_2: [3, -2] } },
      ]).slice('"Sent","Says they are (not checked)","Words","N"\r\n"","",'.length);
    expect(cellOf("hi;=1+1;x")).toContain(`"hi;'=1+1;x"`);
    expect(cellOf("hi\t@x")).toContain(`"hi\t'@x"`);
    expect(cellOf("hi\r\n +1+1")).toContain(`"hi\r\n '+1+1"`);
    expect(cellOf('hi;"=1+1"')).toContain(`"hi;""'=1+1"""`);
    // The separator this app puts between several values makes such a place too.
    expect(cellOf("a", "=1+1")).toContain(`"a; '=1+1"`);
    expect(cellOf("a+b = c, -d")).toContain('"a+b = c, -d"');
    // Plain numbers stay numbers.
    expect(cellOf("a")).toContain('"3; -2"');
  });
  it("gives Sheets the words as they are, as it never runs them", () => {
    const sent = new Date(2027, 4, 1, 14, 30);
    const answer = { urls: ["u"], sent, sender: undefined, values: { q_1: ["=1+1"] } };
    const model = form(["text", "Words"]);
    expect(answersCsv(model, [answer], { forSheets: true })).toContain(
      '"2027-05-01 14:30","","=1+1"',
    );
    expect(answersCsv(model, [{ ...answer, sent: undefined }], { forSheets: true })).toContain(
      '"",""',
    );
  });
  it("names the file after the form", () => {
    expect(csvName(form())).toBe("tea-answers.csv");
    expect(csvName({ ...form(), label: "../Café: día / 1" })).toBe("cafe-dia-1-answers.csv");
    expect(csvName(newForm(SHAPE))).toBe("untitled-form-answers.csv");
    const { label: _label, ...untitled } = newForm(SHAPE);
    expect(csvName(untitled)).toBe("form-answers.csv");
  });
});

describe("drafts on this device", () => {
  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });
  const draft = { id: "one", inputs: { a: "x", b: ["y"] } };
  it("keeps one draft for each person and form, for two weeks", () => {
    keepDraft("https://a.example/#me", SHAPE, draft, 1000);
    expect(loadDraft("https://a.example/#me", SHAPE, 2000)).toEqual(draft);
    expect(loadDraft(undefined, SHAPE, 2000)).toBeUndefined();
    expect(loadDraft("https://a.example/#me", `${SHAPE}2`, 2000)).toBeUndefined();
    keepDraft(undefined, SHAPE, draft, 1000);
    expect(loadDraft(undefined, SHAPE, 1000 + 15 * 86_400_000)).toBeUndefined();
    expect(localStorage).toHaveLength(1);
    dropDraft("https://a.example/#me", SHAPE);
    expect(localStorage).toHaveLength(0);
  });
  it("puts nothing back after the person discarded their unsent work", () => {
    const webId = "https://a.example/#me";
    discardUnsavedKeys(webId);
    keepDraft(webId, SHAPE, draft);
    expect(localStorage).toHaveLength(0);
    allowDeviceWrites({ webId });
    keepDraft(webId, SHAPE, draft);
    expect(localStorage).toHaveLength(1);
    dropDraft(webId, SHAPE);
  });
  it("ignores anything it did not write, and a device that keeps nothing", () => {
    const at = `forms:answers:visitor:${SHAPE}`;
    for (const bad of [
      "null",
      "[",
      '{"id":1}',
      '{"id":"../x","at":1,"inputs":{}}',
      '{"id":"a","at":1}',
    ]) {
      localStorage.setItem(at, bad);
      expect(loadDraft(undefined, SHAPE, 2), bad).toBeUndefined();
    }
    localStorage.setItem(at, '{"id":"a","at":1,"inputs":{"q":"x","r":1,"s":["a",2]}}');
    expect(loadDraft(undefined, SHAPE, 2)).toEqual({ id: "a", inputs: { q: "x" } });
    localStorage.clear();
    keepDraft(undefined, SHAPE, { id: "a", inputs: { a: "x".repeat(200_001) } });
    expect(localStorage).toHaveLength(0);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    expect(() => keepDraft(undefined, SHAPE, draft)).not.toThrow();
  });
});
