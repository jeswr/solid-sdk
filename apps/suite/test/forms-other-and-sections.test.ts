// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { createHash } from "node:crypto";
import { parse } from "@jeswr/shacl-forms";
import { describe, expect, it } from "vitest";
import {
  type Answer,
  answerTexts,
  askedOf,
  type Inputs,
  problems,
  sectionsFor,
  summarise,
  toValues,
} from "../src/apps/forms/lib/answers";
import { answersCsv } from "../src/apps/forms/lib/csv";
import { readingModel, validate, writeAnswer } from "../src/apps/forms/lib/data/store";
import { qrCode, qrPath } from "../src/apps/forms/lib/qr";
import {
  addSection,
  asked,
  askIf,
  changeType,
  decidingQuestions,
  decisions,
  type FieldDescriptor,
  type FormModel,
  follows,
  otherKey,
  removeSection,
  replaceQuestion,
  restoreSection,
  sections,
  storable,
  unfinished,
  withOthers,
} from "../src/apps/forms/lib/questions";
import { buildForm } from "../src/apps/forms/lib/templates";

const SHAPE = "https://pod.example/forms/a.ttl#form";
const literal = (...values: string[]) => ({
  options: values.map((value) => ({ value, termType: "Literal" as const })),
});
/** "Coming?" (Yes, No, Other), then a section with a diet that needs an answer. */
function rsvp() {
  let id = 0;
  let form = buildForm(
    SHAPE,
    { label: "Party" },
    [
      ["choice", "Coming?", { other: true, ...literal("Yes", "No") }],
      ["choices", "Diet", { minCount: 1, other: true, ...literal("Vegan", "Halal") }],
    ],
    () => String(++id),
  );
  form = addSection(form, "food");
  const food = form.groups[0]?.iri as string;
  const [coming, diet] = form.fields as [FieldDescriptor, FieldDescriptor];
  form = { ...form, fields: [coming, { ...diet, group: food }] };
  form = askIf(form, food, { path: coming.path, answers: ["Yes"] });
  return { form, food, coming, diet: form.fields[1] as FieldDescriptor };
}
const received = (form: FormModel, inputs: Inputs): Answer => ({
  urls: ["u"],
  sent: new Date(0),
  sender: undefined,
  values: toValues(form, inputs),
});

describe("“Other”", () => {
  it("is stored as a choice and a text question beside it", () => {
    const { form, coming } = rsvp();
    const stored = withOthers(form);
    expect(stored.fields.map(({ label }) => label)).toEqual([
      "Coming?",
      "Coming? (other)",
      "Diet",
      "Diet (other)",
    ]);
    expect(stored.fields[0]?.options?.map(({ value }) => value)).toEqual(["Yes", "No", "Other"]);
    expect(stored.fields[0]).not.toHaveProperty("other");
    expect(stored.fields[1]).toMatchObject({ kind: "text", path: `${coming.path}-other` });
    // An "Other" typed as a choice of its own is not stored twice.
    const twice = { ...coming, ...literal("Yes", "Other") };
    expect(withOthers(replaceQuestion(form, twice)).fields[0]?.options).toHaveLength(2);
    expect(unfinished(replaceQuestion(form, twice)).map(({ message }) => message)).toContain(
      "Two choices are the same.",
    );
    // A question that lost its choices has nowhere to put it.
    const { options: _options, ...open } = coming;
    expect(withOthers({ ...form, fields: [open] }).fields).toHaveLength(1);
    // One with no place, section or type of its own stays without them.
    const { order: _order, datatype: _datatype, label: _label, ...bare } = coming;
    const [, words] = withOthers({ ...form, fields: [bare] }).fields;
    expect(words).toEqual({
      path: `${coming.path}-other`,
      key: otherKey(coming),
      kind: "text",
      label: "Question (other)",
      minCount: 0,
      maxCount: 1,
      severity: "violation",
    });
  });

  it("asks for the words, sends them only while it is chosen, and shows them in its place", () => {
    const { form, coming } = rsvp();
    const own = otherKey(coming);
    expect(problems(form, { [coming.key]: "Other" }, validate)).toEqual({
      [coming.key]: "Write your answer beside “Other”.",
    });
    const inputs = { [coming.key]: "Other", [own]: " On Sunday " };
    expect(problems(form, inputs, validate)).toEqual({});
    expect(toValues(form, inputs)).toEqual({ [coming.key]: "Other", [own]: "On Sunday" });
    expect(toValues(form, { ...inputs, [coming.key]: "No" })).toEqual({ [coming.key]: "No" });
    expect(answerTexts(coming, toValues(form, inputs))).toEqual(["On Sunday"]);
    expect(answerTexts(coming, { [coming.key]: "Other" })).toEqual(["Other"]);
    expect(answerTexts(coming, { [coming.key]: "Other", [own]: ["a", "b"] })).toEqual(["a"]);
    expect(answersCsv(form, [received(form, inputs)])).toContain('"On Sunday"');
    // Words that can't be kept are the question's own problem.
    const long = { ...inputs, [own]: "x".repeat(200_000) };
    expect(Object.keys(problems(form, long, validate))).toEqual([coming.key]);
  });

  it("counts them together in the summary and lists what people wrote", () => {
    const { form, coming } = rsvp();
    const say = (words: string) =>
      received(form, { [coming.key]: "Other", [otherKey(coming)]: words });
    const [summary] = summarise(form, [
      say("On Sunday"),
      say("Maybe"),
      received(form, { [coming.key]: "No" }),
    ]);
    expect(summary).toMatchObject({
      kind: "bars",
      answered: 3,
      bars: [
        { label: "Yes", count: 0 },
        { label: "No", count: 1 },
        { label: "Other", count: 2 },
      ],
      others: ["On Sunday", "Maybe"],
    });
  });

  // Taking "Other" away used to leave only the word "Other" where people had written their own.
  it("keeps what people wrote after it is no longer offered", async () => {
    const { form, food, coming, diet } = rsvp();
    const own = otherKey(coming);
    const values = { [coming.key]: "Other", [own]: "On Sunday", [diet.key]: ["Vegan"] };
    const subject = "https://pod.example/answers/1#it";
    const { graph } = await writeAnswer(askIf(form, food, undefined), subject, values);
    const { other: _other, ...without } = coming;
    for (const now of [without, changeType(without, "text")]) {
      const later = replaceQuestion(form, now);
      const read = parse(readingModel(later), subject, graph);
      expect(answerTexts(now, read)).toEqual(["On Sunday"]);
    }
    const [summary] = summarise(replaceQuestion(form, without), [received(form, values)]);
    expect(summary).toMatchObject({ others: ["On Sunday"] });
    // Choices that are things rather than words never had one.
    const { datatype: _datatype, ...untyped } = without;
    const things = {
      ...untyped,
      options: [{ value: "https://a.example/", termType: "NamedNode" as const }],
    };
    expect(readingModel(replaceQuestion(form, things)).fields.map(({ key }) => key)).not.toContain(
      own,
    );
  });

  it("stays when a question moves between one choice and several, and goes otherwise", () => {
    const { coming } = rsvp();
    expect(changeType(coming, "choices").other).toBe(true);
    expect(changeType(coming, "text")).not.toHaveProperty("other");
  });
});

describe("a section that follows an answer", () => {
  it("is shown, needed, checked and sent only when it is asked", () => {
    const { form, coming, diet } = rsvp();
    const shown = (inputs: Inputs) => sectionsFor(form, inputs).map(({ label }) => label);
    expect(shown({})).toEqual([undefined]);
    expect(shown({ [coming.key]: "No" })).toEqual([undefined]);
    expect(shown({ [coming.key]: "Yes" })).toEqual([undefined, "New section"]);
    expect(problems(form, { [coming.key]: "No" }, validate)).toEqual({});
    // SHACL itself only warns about it, because leaving out a section nobody asked is right.
    expect(storable(form).fields.find(({ key }) => key === diet.key)?.severity).toBe("warning");
    expect(problems(form, { [coming.key]: "Yes" }, validate)).toEqual({
      [diet.key]: "Please answer this question.",
    });
    // Something wrong elsewhere stays with its own question.
    expect(problems(form, { [coming.key]: "Yes", [diet.key]: ["Fish"] }, validate)).toEqual({
      [diet.key]: "Choose from the answers given.",
    });
    const strict = { ...form, fields: [{ ...coming, minCount: 1 }, diet] };
    expect(Object.keys(problems(strict, { [diet.key]: ["Vegan"] }, validate))).toEqual([
      coming.key,
    ]);
    const phone = { ...coming, key: "phone", path: `${coming.path}p`, minCount: 1 };
    const both = { ...form, fields: [coming, phone, diet] };
    expect(Object.keys(problems(both, { [coming.key]: "Yes" }, validate)).sort()).toEqual(
      ["phone", diet.key].sort(),
    );
    // Ticked before the person changed their mind.
    const changed = { [coming.key]: "No", [diet.key]: ["Vegan"] };
    expect(toValues(form, changed)).toEqual({ [coming.key]: "No" });
    expect(askedOf(form, toValues(form, changed))).toEqual(new Set([coming.key]));
    expect(askedOf(form, { [coming.key]: ["Yes"] })).toEqual(new Set([coming.key, diet.key]));
  });

  it("follows from a section that wasn't asked itself by not being asked either", () => {
    const { form, coming, diet } = rsvp();
    const more = addSection(form, "more");
    const iri = more.groups[1]?.iri as string;
    const extra = { ...diet, key: "extra", path: `${diet.path}x`, group: iri };
    const chain = askIf({ ...more, fields: [...more.fields, extra] }, iri, {
      path: diet.path,
      answers: ["Vegan"],
    });
    const inputs = { [coming.key]: "Yes", [diet.key]: ["Vegan"] };
    expect(sectionsFor(chain, inputs)).toHaveLength(3);
    expect(sectionsFor(chain, { ...inputs, [coming.key]: "No" })).toHaveLength(1);
    // Changing one section's rule leaves the other's alone, and it can be taken off again.
    const open = askIf(chain, iri, undefined);
    expect(open.groups.map(({ askedIf }) => !!askedIf)).toEqual([true, false]);
  });

  it("offers only questions before it whose answers are known", () => {
    const { form, food, coming, diet } = rsvp();
    expect(decidingQuestions(form, food)).toEqual([coming]);
    expect(decidingQuestions(form, "https://pod.example/none")).toEqual([]);
    expect(decisions(coming).map(({ value }) => value)).toEqual(["Yes", "No", "Other"]);
    expect(decisions({ ...coming, kind: "boolean" }).map(({ label }) => label)).toEqual([
      "Yes",
      "No",
    ]);
    const { options: _options, ...open } = diet;
    expect(decisions(open)).toEqual([{ value: "Other", label: "Other" }]);
    expect(follows(form, food)).toBe(coming);
  });

  it("keeps to a choice that is reworded, and says so when its choice has gone", () => {
    const { form, food, coming } = rsvp();
    const reworded = replaceQuestion(form, { ...coming, ...literal("Of course", "No") });
    expect(reworded.groups[0]?.askedIf?.answers).toEqual(["Of course"]);
    const gone = replaceQuestion(form, { ...coming, ...literal("No") });
    expect(follows(gone, food)).toBeUndefined();
    expect(unfinished(gone)).toContainEqual({ message: "Choose who is asked “New section”." });
    // It is stored without the rule, so that the section is asked rather than lost.
    expect(storable(gone).groups[0]).not.toHaveProperty("askedIf");
    const unnamed = { ...gone, groups: gone.groups.map((group) => ({ ...group, label: " " })) };
    expect(unfinished(unnamed)).toContainEqual({
      message: "Choose who is asked “Untitled section”.",
    });
    // Two choices that read the same while being written can't be told apart, so neither moves.
    const twins = replaceQuestion(form, { ...coming, ...literal("Yes", "Yes") });
    const apart = replaceQuestion(twins, { ...coming, ...literal("Yes", "Maybe") });
    expect(apart.groups[0]?.askedIf?.answers).toEqual(["Yes"]);
    // Rewording another question changes nothing here, and a section for everyone follows nothing.
    const { diet } = rsvp();
    expect(replaceQuestion(form, { ...diet, label: "Food" }).groups).toEqual(form.groups);
    expect(follows(askIf(form, food, undefined), food)).toBeUndefined();
    const { options: _options, ...text } = coming;
    expect(replaceQuestion(form, { ...text, kind: "text" }).fields[0]?.kind).toBe("text");
    expect(replaceQuestion(replaceQuestion(form, text), coming).fields).toEqual(form.fields);
  });

  // The choices pass through each other's words while they are typed, letter by letter. The rule
  // used to stay with whichever choice read the same for a moment, and so asked the wrong people.
  it("keeps to its choice while that is typed through another choice's words", () => {
    const type = (from: FormModel, at: number, ...steps: string[]) =>
      steps.reduce((now, step) => {
        const coming = now.fields[0] as FieldDescriptor;
        const values = (coming.options ?? []).map(({ value }, index) =>
          index === at ? step : value,
        );
        return replaceQuestion(now, { ...coming, ...literal(...values) });
      }, from);
    const answers = (form: FormModel) => form.groups[0]?.askedIf?.answers;
    const { form, food, coming } = rsvp();
    const no = askIf(form, food, { path: coming.path, answers: ["No"] });
    const typed = type(no, 1, "", "Y", "Ye", "Yes", "Yes,", "Yes, late");
    expect(answers(typed)).toEqual(["Yes, late"]);
    // Another choice typed through the deciding one's words leaves it alone.
    expect(answers(type(form, 1, "Yes", "Yes, late"))).toEqual(["Yes"]);
    // A rule whose choice has gone isn't taken up by whatever is typed next.
    const gone = askIf(form, food, { path: coming.path, answers: ["Perhaps"] });
    expect(answers(type(gone, 1, "Yes", "Yes, late"))).toEqual(["Perhaps"]);
    // While two read the same it is unsettled, which the form says.
    expect(unfinished(type(no, 1, "Ye", "Yes"))).toContainEqual({
      message: "Choose who is asked “New section”.",
    });
  });

  // Preview used to hide a section that is stored, and shown to people, as asked of everyone.
  it("is asked of everyone until an answer that is still offered is chosen for it", () => {
    const { form, food, coming } = rsvp();
    for (const answers of [[], ["Perhaps"]]) {
      const open = askIf(form, food, { path: coming.path, answers });
      expect(sectionsFor(open, { [coming.key]: "No" })).toHaveLength(2);
    }
  });

  it("insists in SHACL again once the section is asked of everyone", () => {
    const { form, food, diet } = rsvp();
    const stored = { ...form, fields: storable(form).fields } as FormModel;
    const open = storable(askIf(stored, food, undefined));
    expect(open.fields.find(({ key }) => key === diet.key)?.severity).toBe("violation");
  });

  it("comes back with its questions and its rule after Undo", () => {
    const { form, food } = rsvp();
    const without = removeSection(form, food);
    expect(sections(without)).toHaveLength(1);
    const back = restoreSection(without, form, food);
    expect(back).toEqual(form);
    expect(restoreSection(back, form, food)).toBe(back);
    expect(restoreSection(without, without, food)).toBe(without);
    expect(asked(back)).toHaveLength(2);
  });
});

/** The letters after the start of the link, the squares on a side, and a hash of the drawing. */
const VECTORS: [number, number, string][] = [
  [0, 21, "81240590f3a630b0"],
  [20, 33, "9cef9a2a23fe24dd"],
  [60, 41, "f03141f51337d8a7"],
  [100, 49, "3e11bdf32773256c"],
  [170, 57, "c3ec532e79859488"],
  [330, 77, "b88e2a6aa44bfddb"],
  [640, 101, "baee2dfb65d1cc87"],
  [1100, 129, "2226e2b4bab3a1b2"],
  [1440, 145, "c7ef0edf3190e5eb"],
  [1600, 153, "f9e76257ec6c58b4"],
  [2290, 177, "9752d95939e83c6e"],
];
describe("QR codes", () => {
  const print = (code: boolean[][] | undefined) =>
    createHash("sha256")
      .update((code ?? []).map((row) => row.map(Number).join("")).join("\n"))
      .digest("hex")
      .slice(0, 16);
  it("draws the same squares as other makers, from the smallest size to the largest", () => {
    // Taken from the Python "qrcode" library (byte mode, level M, its choice of mask).
    const link = (length: number) =>
      length ? `https://suite.example/forms/f?form=${"a".repeat(length)}` : "hi";
    for (const [length, size, hash] of VECTORS) {
      const code = qrCode(link(length));
      expect(code?.length, String(length)).toBe(size);
      expect(print(code), String(length)).toBe(hash);
    }
  });
  it("gives nothing for a link that no code can hold", () => {
    expect(qrCode("a".repeat(2332))).toBeUndefined();
  });
  it("joins neighbouring dark squares and leaves four light ones around them", () => {
    expect(
      qrPath([
        [true, true],
        [false, true],
      ]),
    ).toEqual({ path: "M4 4h2v1h-2zM5 5h1v1h-1z", size: 10 });
    expect(qrPath([[true, false]]).path).toBe("M4 4h1v1h-1z");
  });
});
