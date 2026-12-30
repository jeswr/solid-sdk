// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// @vitest-environment jsdom

// The kind a browser has: jsdom's own can't be sent.
import { File } from "node:buffer";
import dns from "node:dns/promises";
import { syncBuiltinESMExports } from "node:module";
import { StorageError } from "@jeswr/storage-client";
import { DataFactory, type Store } from "n3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  answerTexts,
  type Inputs,
  problems,
  summarise,
  toValues,
} from "../src/apps/forms/lib/answers";
import { answersCsv } from "../src/apps/forms/lib/csv";
import { addExtras } from "../src/apps/forms/lib/data/extras";
import { type FillError, openForm, sendAnswer, sendFiles } from "../src/apps/forms/lib/data/fill";
import { openForms } from "../src/apps/forms/lib/data/open-store";
import { FormChangedError, validate, writeAnswer } from "../src/apps/forms/lib/data/store";
import {
  chooseFile,
  fileName,
  MAX_FILE_BYTES,
  pictureType,
  refusal,
} from "../src/apps/forms/lib/files";
import { answersFolder, fileOwner } from "../src/apps/forms/lib/form-url";
import {
  cellsOf,
  changeType,
  type FieldDescriptor,
  type FormModel,
  formFrom,
  literal,
  localMinute,
  MAX_FIELDS,
  markable,
  newQuestion,
  OTHER,
  questionType,
  replaceQuestion,
  rightAnswers,
  shapeOf,
  storable,
  unfinished,
  webAnswer,
  withAnswerKey,
  withRight,
  worthOf,
} from "../src/apps/forms/lib/questions";
import { marksText, score, scores } from "../src/apps/forms/lib/quiz";
import { buildForm, templates } from "../src/apps/forms/lib/templates";
import type { PodSession } from "../src/lib/session/pod-session";
import { ALICE, BOB, createWacPod } from "./forms-pod";

const SHAPE = "https://pod.example/alice/forms/a.ttl#form";
type Ask = Parameters<typeof buildForm>[2][number];
function form(...questions: Ask[]): FormModel {
  let id = 0;
  return buildForm(SHAPE, { label: "Tea" }, questions, () => String(++id));
}
const choices = (...values: string[]) => ({ options: values.map((value) => literal(value)) });
const right = (value: string) => ({ ...literal(value), right: true as const });
const rows = (...labels: string[]) => ({
  rows: labels.map((label, at) => ({ id: `r${at + 1}`, label })),
});
const grid = (more: Partial<FieldDescriptor> = {}): Ask => [
  "grid",
  "How was it?",
  { ...choices("Bad", "Good"), ...rows("Food", "Music"), ...more },
];
const first = (model: FormModel) => model.fields[0] as FieldDescriptor;
const answered = (values: Record<string, unknown>, files?: Map<string, string>) => ({
  urls: ["https://pod.example/a"],
  sent: new Date(0),
  sender: undefined,
  values: values as never,
  ...(files && { files }),
});

beforeEach(() => {
  vi.spyOn(dns, "lookup").mockResolvedValue([{ address: "93.184.215.14", family: 4 }] as never);
  syncBuiltinESMExports();
});
afterEach(() => vi.restoreAllMocks());
async function setup() {
  const wac = createWacPod();
  await wac.ready;
  const alice = wac.session();
  const library = await openForms(alice);
  const visitor = {
    ...alice,
    webId: "",
    storageUrl: "https://none.example/",
    fetch: async () => {
      throw new Error("no account");
    },
  } as unknown as PodSession;
  return { ...wac, ...library, alice, visitor };
}

describe("grids", () => {
  it("are kept in the form as one question with rows, in their order", async () => {
    const { store } = await setup();
    const made = form(
      ["text", "Name"],
      grid({ minCount: 1, description: "Be honest" }),
      ["ticks", "When?", { ...choices("Sat", "Sun"), ...rows("Tea", "Lunch", "Dinner") }],
      ["text", "Anything else?"],
    );
    const { model } = await store.create(made);
    expect(
      model.fields.map(({ label, rows: lines }) => [label, lines?.map((row) => row.label)]),
    ).toEqual([
      ["Name", undefined],
      ["How was it?", ["Food", "Music"]],
      ["When?", ["Tea", "Lunch", "Dinner"]],
      ["Anything else?", undefined],
    ]);
    expect(model.fields.map(questionType)).toEqual(["text", "grid", "ticks", "text"]);
    expect(model.fields[1]).toMatchObject({ minCount: 1, description: "Be honest", key: "q_2" });
    // What is read is saved as the same document again.
    const again = await store.save({ ...(await store.list()).forms[0], model } as never, model);
    expect(again.model).toEqual(model);
  });
  it("stay a grid while they still have no words", async () => {
    const { store } = await setup();
    const { label: _label, ...wordless } = first(form(grid({ rows: [] })));
    const { model } = await store.create({ ...form(), fields: [wordless] });
    expect(model.fields).toHaveLength(1);
    expect(model.fields[0]).not.toHaveProperty("label");
    expect(model.fields[0]?.rows).toEqual([
      { id: expect.stringMatching(/^[\da-f]{8}$/), label: "Row 1" },
    ]);
    // A row that was there before has answers of its own.
    const back = changeType(changeType(first(form(grid())), "text"), "grid");
    expect(back.rows?.[0]?.id).toHaveLength(8);
  });
  it("read as separate questions where a form says something else about their rows", () => {
    const model = form(grid());
    const both = shapeOf(model);
    const graph = async (change: (shape: typeof both) => void, extras = model) => {
      const { formToShapes } = await import("@jeswr/shacl-forms");
      change(both);
      const store = formToShapes(both);
      addExtras(store, extras);
      return formFrom(store, SHAPE);
    };
    return Promise.all([
      // The second row has other choices.
      graph((shape) => {
        (shape.fields[1] as FieldDescriptor).options = [literal("Loud")];
      }).then(({ fields }) => {
        expect(fields.map((field) => field.label)).toEqual(["How was it?", "How was it?: Music"]);
      }),
    ]);
  });
  it("are nothing special without their heading, or when it can't be read", async () => {
    const { formToShapes } = await import("@jeswr/shacl-forms");
    const model = form(grid());
    const plain = formToShapes(shapeOf(model));
    expect(formFrom(plain, SHAPE).fields.map(({ label }) => label)).toEqual([
      "How was it?: Food",
      "How was it?: Music",
    ]);
    addExtras(plain, model);
    for (const quad of plain.getQuads(null, null, null, null)) {
      if (!quad.predicate.value.endsWith("ui#label") && !quad.predicate.value.endsWith("ui#part"))
        continue;
      plain.removeQuad(quad);
      plain.addQuad(
        quad.subject,
        quad.predicate,
        quad.predicate.value.endsWith("label") ? quad.subject : DataFactory.literal("row"),
      );
    }
    expect(formFrom(plain, SHAPE).fields).toHaveLength(2);
  });
  it("ask for every row when they need an answer, and store each on its own", () => {
    const model = form(grid({ minCount: 1 }));
    expect(problems(model, { "q_1-row-r1": "Good" }, validate)).toEqual({
      q_1: "Please answer every row.",
    });
    expect(problems(model, { "q_1-row-r1": "Good", "q_1-row-r2": "Loud" }, validate)).toEqual({
      q_1: "Choose from the answers given.",
    });
    const inputs: Inputs = { "q_1-row-r1": "Good", "q_1-row-r2": "Bad" };
    expect(problems(model, inputs, validate)).toEqual({});
    expect(toValues(model, inputs)).toEqual(inputs);
  });
  it("are read, counted and exported row by row", () => {
    const model = form(grid(), ["ticks", "When?", { ...choices("Sat", "Sun"), ...rows("Tea") }]);
    const answers = [
      answered({ "q_1-row-r1": "Good", "q_1-row-r2": "Good", "q_2-row-r1": ["Sat", "Sun"] }),
      answered({ "q_1-row-r1": "Bad" }),
      answered({}),
    ];
    expect(answerTexts(first(model), answers[1]?.values as never)).toEqual(["Food: Bad"]);
    expect(answerTexts(model.fields[1] as never, answers[0]?.values as never)).toEqual([
      "Tea: Sat, Sun",
    ]);
    expect(summarise(model, answers)).toMatchObject([
      {
        kind: "grid",
        answered: 2,
        choices: ["Bad", "Good"],
        rows: [
          { label: "Food", counts: [1, 1] },
          { label: "Music", counts: [0, 1] },
        ],
      },
      { kind: "grid", answered: 1, rows: [{ label: "Tea", counts: [1, 1] }] },
    ]);
    const lines = answersCsv(model, answers).split("\r\n");
    expect(lines[0]).toContain('"How was it?: Food","How was it?: Music","When?: Tea"');
    expect(lines[1]).toContain('"Good","Good","Sat; Sun"');
  });
  it("keep rows and choices when the kind of grid changes, and say what is unfinished", () => {
    const field = first(form(grid({ other: true })));
    const ticks = changeType(field, "ticks");
    expect(ticks).toMatchObject({ rows: field.rows, options: field.options });
    expect(ticks).not.toHaveProperty("other");
    expect(changeType(ticks, "choice")).not.toHaveProperty("rows");
    const say = (...labels: string[]) => unfinished(form(grid(rows(...labels))))[0]?.message;
    expect(say("Food", " ")).toBe("Fill in or remove the empty row.");
    expect(say("Food", "Food ")).toBe("Two rows are the same.");
    expect(say("Food", "Music")).toBeUndefined();
    expect(storable(form(grid(rows("Food", " ", "Food", "Music")))).fields[0]?.rows).toEqual([
      { id: "r1", label: "Food" },
      { id: "r4", label: "Music" },
    ]);
  });
  it("are not saved with more rows than one form can hold", async () => {
    const { store } = await setup();
    const many = rows(...Array.from({ length: MAX_FIELDS + 1 }, (_, at) => `Row ${at}`));
    await expect(store.create(form(grid(many)))).rejects.toThrow("field limit");
    expect((await store.list()).forms).toEqual([]);
  });
});

const quiz = (shown = false): FormModel => ({
  ...form(
    ["choice", "Capital?", { options: [right("Paris"), literal("Lyon")], marks: 2 }],
    ["choices", "Even?", { options: [right("2"), literal("3"), right("4")] }],
    ["text", "Who?", { right: ["Ada  Lovelace", "ada"] }],
    ["integer", "Six by seven?", { right: ["42"] }],
    ["boolean", "Flat?", { right: ["false"] }],
    ["date", "When?", { right: ["2020-02-29"] }],
    ["multiline", "Why?"],
  ),
  quiz: { shown },
});
const allRight = {
  q_1: "Paris",
  q_2: ["4", "2"],
  q_3: " ADA lovelace ",
  q_4: 42,
  q_5: false,
  q_6: new Date("2020-02-29"),
};

describe("quizzes", () => {
  it("keeps a local time visible while its missing hour is corrected", () => {
    const gap = "2027-03-28T01:30";
    expect(localMinute(gap)).toBe(gap);
    expect(localMinute("broken")).toBe("");
    expect(localMinute("2027-07-14T09:15Z")).toBe("2027-07-14T10:15");
    for (const value of [gap, "2027-02-75T11:00Z"]) {
      const model = { ...form(["dateTime", "When?", { right: [value] }]), quiz: { shown: false } };
      expect(unfinished(model)).toContainEqual({
        key: "q_1",
        message: "Choose a date and time in your time zone.",
      });
      expect(score(model, {})).toBeUndefined();
    }
  });
  it("only marks web addresses without credentials", () => {
    for (const link of [
      " ",
      "//example.org",
      "not a link",
      "https://",
      "file:///foo",
      "https://me:pass@example.org/",
    ]) {
      expect(webAnswer(link)).toBeUndefined();
      if (!link.trim()) continue;
      const model = { ...form(["iri", "Where?", { right: [link] }]), quiz: { shown: true } };
      expect(unfinished(model)).toContainEqual({
        key: "q_1",
        message: "Enter a web address without a username or password.",
      });
      expect(score(model, { q_1: link })).toBeUndefined();
    }
    expect(webAnswer("EXAMPLE.org")).toBe("https://example.org/");
  });
  it("gives each row a mark by default and keeps a changed value when another row is ticked", async () => {
    const { store } = await setup();
    const make = (field: FieldDescriptor) => ({
      ...form(),
      fields: [field],
      quiz: { shown: false },
    });
    const base = first(
      form(grid({ options: [{ ...literal("Good"), rightIn: ["r1"] }, literal("Bad")] })),
    );
    const original = await store.create(make(base));
    expect(worthOf(first(original.model))).toBe(1);
    const adjusted = await store.save(original, {
      ...original.model,
      fields: [{ ...first(original.model), marks: 2.9 }],
    });
    const field = first(adjusted.model);
    expect(worthOf(field)).toBe(3);
    const both = withAnswerKey(field, new Map(cellsOf(field).map((cell) => [cell.path, ["Bad"]])));
    expect(worthOf(both)).toBe(6);
  });
  it("keeps the full text of an answer written under Other when exporting", () => {
    const model = form(["choice", "Pick", { ...choices("Red"), other: true }]);
    const long = "x".repeat(6000);
    expect(answersCsv(model, [answered({ q_1: OTHER, "q_1-other": long })])).toContain(long);
  });
  it("keeps the whole paragraph for marking and export while limiting the summary", () => {
    const long = `${"word ".repeat(1100)}end`;
    const model = { ...form(["multiline", "Explain", { right: [long] }]), quiz: { shown: true } };
    const answer = answered({ q_1: long });
    expect(answerTexts(first(model), answer.values, undefined, true)).toEqual([long]);
    expect(answersCsv(model, [answer])).toContain(long);
    expect(JSON.stringify(summarise(model, [answer]))).toContain("…");
  });
  it("removes the value of a row when it is no longer marked privately", async () => {
    const { store } = await setup();
    const model = {
      ...form(
        grid({
          options: [{ ...literal("Bad"), rightIn: ["r1", "r2"] }, literal("Good")],
          marks: 4,
        }),
      ),
      quiz: { shown: false },
    };
    const made = await store.create(model);
    const changed = await store.save(made, {
      ...made.model,
      fields: [
        {
          ...first(made.model),
          options: [{ ...literal("Bad"), rightIn: ["r1"] }, literal("Good")],
        },
      ],
    });
    expect(cellsOf(first(changed.model)).map(({ marks }) => marks)).toEqual([4, undefined]);
  });
  it("requires a real local time when the clocks go forward", () => {
    const model = form(["dateTime", "When?"]);
    expect(problems(model, { q_1: "2027-03-28T01:30" }, validate)).toEqual({
      q_1: "Enter a date and time.",
    });
  });
  it("marks paragraphs, instants and web addresses the same before and after sending", async () => {
    const { store, access, visitor } = await setup();
    const input = {
      q_1: "  WATER\n and    light ",
      q_2: "2027-07-14T10:15",
      q_3: "EXAMPLE.org/Grow?season=1#top",
    };
    const { model } = await store.create({
      ...form(
        ["multiline", "What helps?", { right: ["Water and\nlight"], marks: 3 }],
        ["dateTime", "When?", { right: [new Date(input.q_2).toISOString()] }],
        ["iri", "Instructions", { right: ["example.org/Grow?season=1#top"] }],
      ),
      quiz: { shown: true },
    });
    await access.open(model.shape, { kind: "anyone" });
    const seen = await openForm(model.shape, visitor);
    const values = toValues(seen.model, input);
    expect(score(seen.model, values)).toMatchObject({ got: 5, of: 5 });
    expect(score(model, { ...values, q_2: new Date("2027-07-14T10:16") })?.got).toBe(4);
    for (const link of [
      "example.org/grow?season=1#top",
      "http://example.org/Grow?season=1#top",
      "example.org/Grow",
    ])
      expect(score(model, { ...values, q_3: link })?.got).toBe(4);
    await sendAnswer(seen.model, values, { route: seen.route, session: visitor, id: "response" });
    const { answers } = await store.answers(model);
    expect(scores(model, answers)?.average).toBe(5);
    expect(answersCsv(model, answers)).toContain('"5","5"');
  });

  it.each([
    "grid",
    "ticks",
  ] as const)("keeps a private key and awards marks by row in a %s", async (type) => {
    const { store, access, visitor, as } = await setup();
    const made = await store.create({
      ...form([
        type,
        "Choose",
        {
          ...rows("Primary", "Secondary", "Optional"),
          shuffle: true,
          marks: 2,
          options: [
            { ...literal("Red"), rightIn: ["r1"] },
            { ...literal("Yellow"), rightIn: ["r1", "r2"] },
            literal("Blue"),
          ],
        },
      ]),
      quiz: { shown: false },
    });
    const { model } = await store.read(made.url);
    const field = first(model);
    expect(worthOf(field)).toBe(4);
    const cells = cellsOf(field);
    expect(cells.map(rightAnswers)).toEqual([["Red", "Yellow"], ["Yellow"], []]);
    const given = {
      "q_1-row-r1": type === "grid" ? "Red" : ["Yellow", "Red"],
      "q_1-row-r2": "Blue",
    };
    expect(score(model, given)).toMatchObject({ got: 2, of: 4 });
    expect(score(model, given)?.questions.map(({ field }) => field.label)).toEqual([
      "Choose · Primary",
      "Choose · Secondary",
    ]);
    expect(answersCsv(model, [answered(given)])).toContain('"Choose: Primary","Choose: Secondary"');
    expect(score(model, { ...given, "q_1-row-r2": "Yellow" })?.got).toBe(4);
    if (type === "ticks") expect(score(model, { "q_1-row-r1": ["Red"] })?.got).toBe(0);
    expect(scores(model, [answered(given)])?.right.get("q_1-row-r1")).toBe(1);
    await access.open(model.shape, { kind: "anyone" });
    const publicForm = async () => (await openForm(model.shape, visitor)).model;
    const hidden = await publicForm();
    expect(cellsOf(first(hidden)).map(({ marks }) => marks)).toEqual([2, 2, undefined]);
    expect(score(hidden, given)).toBeUndefined();
    expect(await (await as()(made.url)).text()).not.toContain("acceptedAnswer");
    const shared = await store.save(made, { ...model, quiz: { shown: true } });
    expect(score(await publicForm(), given)).toMatchObject({ got: 2, of: 4 });
    const privateAgain = await store.save(shared, model);
    expect(await (await as()(made.url)).text()).not.toContain("acceptedAnswer");
    expect(score(privateAgain.model, given)).toMatchObject({ got: 2, of: 4 });
    const { quiz: _quiz, ...off } = model;
    expect(cellsOf(first(storable(off))).flatMap(rightAnswers)).toEqual([]);
  });

  it("add up the marks", () => {
    expect(score(form(["text", "Name"]), {})).toBeUndefined();
    expect(score({ ...form(["text", "Name"]), quiz: { shown: true } }, {})).toBeUndefined();
    expect(score(quiz(), allRight)).toMatchObject({ got: 7, of: 7 });
    const wrong = { q_1: "Lyon", q_2: ["2"], q_3: 5, q_4: 41, q_5: true, q_6: new Date(0) };
    expect(score(quiz(), wrong as never)).toMatchObject({ got: 0, of: 7 });
    expect(score(quiz(), { ...allRight, q_2: ["2", "3", "4"] })).toMatchObject({ got: 6 });
    expect(score(quiz(), {})?.questions.map((one) => one.right)).not.toContain(true);
    const both = scores(quiz(), [answered(allRight), answered({ q_1: "Paris" })]);
    expect(both).toMatchObject({ of: 7, average: 4.5, low: 2, high: 7 });
    expect([...(both?.right.entries() ?? [])].slice(0, 2)).toEqual([
      ["q_1", 2],
      ["q_2", 1],
    ]);
    expect(scores(quiz(), [])).toBeUndefined();
    expect([marksText(1), marksText(2)]).toEqual(["1 mark", "2 marks"]);
  });
  it("don't count what somebody was never asked", () => {
    const base = form(
      ["boolean", "Do you cook?", { right: ["true"] }],
      ["text", "What is roux?", { right: ["flour"], marks: 5, group: `${SHAPE}-cooks` }],
    );
    const model: FormModel = {
      ...base,
      quiz: { shown: true },
      groups: [
        {
          iri: `${SHAPE}-cooks`,
          label: "Cooks",
          order: 1,
          when: { question: first(base).path, answers: ["true"] },
        } as FormModel["groups"][number],
      ],
    };
    expect(score(model, { q_1: true, q_2: "flour" })).toMatchObject({ got: 6, of: 6 });
    expect(score(model, { q_1: false })).toMatchObject({ got: 0, of: 1 });
    // What was answered was asked, even if the section now waits for another answer.
    const [cooks] = model.groups as [FormModel["groups"][number]];
    const later: FormModel = {
      ...model,
      groups: [{ ...cooks, when: { question: first(base).path, answers: ["false"] } }],
    };
    expect(score(later, { q_1: true, q_2: "flour" })).toMatchObject({ got: 6, of: 6 });
    const all = scores(model, [answered({ q_1: false }), answered({ q_1: true, q_2: "flour" })]);
    expect(all).toMatchObject({ of: 6, low: 0, high: 6 });
    expect([...(all?.right ?? [])]).toEqual([
      ["q_1", 1],
      ["q_2", 1],
    ]);
    // Somebody who was asked nothing that is marked has no marks, not "undefined".
    const [q1, q2] = model.fields as [FieldDescriptor, FieldDescriptor];
    const odd = { ...model, fields: [withRight(q1, []), q2] };
    expect(score(odd, { q_1: false })).toBeUndefined();
    const lines = answersCsv(odd, [answered({ q_1: true }), answered({ q_1: false })]);
    expect(lines.split("\r\n")[2]).toContain('"","","No"');
  });
  it("keep a question that is worth nothing at nothing", async () => {
    const { store } = await setup();
    const made = { ...form(["text", "Who?", { right: ["Ada"], marks: 0 }]), quiz: { shown: true } };
    const { model } = await store.create(made);
    expect(rightAnswers(first(model))).toEqual(["Ada"]);
    expect(worthOf(first(model))).toBe(0);
  });
  it("drop a right answer that a shorter scale no longer offers", () => {
    const scale = first(form(["scale", "How many?", { right: ["5"] }]));
    expect(worthOf(scale)).toBe(1);
    expect(worthOf({ ...scale, maxInclusive: 3 })).toBe(0);
    expect(worthOf(withRight(scale, []))).toBe(0);
  });
  it("tell apart questions of another tool whose addresses end the same", async () => {
    const { store } = await setup();
    const base = form(["text", "A", { right: ["a"], marks: 3 }], ["text", "B", { right: ["b"] }]);
    const fields = base.fields.map((field, at) => ({ ...field, path: `http://e.org/${at}/name` }));
    const { model } = await store.create({ ...base, fields, quiz: { shown: false } });
    expect(model.fields.map(rightAnswers)).toEqual([["a"], ["b"]]);
    expect(model.fields.map(worthOf)).toEqual([3, 1]);
  });
  it("put the marks in the spreadsheet", () => {
    const [head, line] = answersCsv(quiz(), [answered(allRight)]).split("\r\n");
    expect(head).toContain('"Marks","Out of","Capital?"');
    expect(line).toContain('"7","7","Paris"');
  });
  it("keep the right answers where only the author can open them", async () => {
    const { store, access, visitor, as, pod } = await setup();
    const { model, url } = await store.create(quiz());
    expect(model.fields.map(rightAnswers)).toEqual(quiz().fields.map(rightAnswers));
    await access.open(model.shape, { kind: "anyone" });
    const seen = await openForm(model.shape, visitor);
    expect(seen.model.quiz).toEqual({ shown: false });
    // People are told what each question is worth, and nothing else.
    expect(seen.model.fields.map(({ marks }) => marks)).toEqual([2, 1, 1, 1, 1, 1, undefined]);
    expect(seen.model.fields.flatMap(rightAnswers)).toEqual([]);
    expect(await (await as()(url)).text()).not.toMatch(/acceptedAnswer|Lovelace/);
    const key = url.replace("/forms/", "/forms/marks/");
    expect(await (await pod.fetch(key)).text()).toContain("Lovelace");
    for (const who of [undefined, BOB]) expect((await as(who)(key)).ok).toBe(false);
    // Read again, they are back beside their questions.
    expect((await store.read(url)).model.fields.map(worthOf)).toEqual([2, 1, 1, 1, 1, 1, 0]);
  });
  it("send them along only when people are to see their marks", async () => {
    const { store, access, visitor } = await setup();
    const { model } = await store.create(quiz(true));
    await access.open(model.shape, { kind: "anyone" });
    const seen = await openForm(model.shape, visitor);
    expect(score(seen.model, allRight)).toMatchObject({ got: 7, of: 7 });
  });
  it("save the right answers with the form, and take them away with the quiz", async () => {
    const { store, pod, requests } = await setup();
    const made = await store.create(form(["text", "Who?"]));
    const key = made.url.replace("/forms/", "/forms/marks/");
    const on = { ...made.model, quiz: { shown: false } };
    // A quiz without a right answer has nothing to keep.
    const empty = await store.save(made, on);
    expect(pod.has(key)).toBe(false);
    const asks = (...answers: string[]) => replaceQuestion(on, withRight(first(on), answers));
    let stored = await store.save(empty, asks("Ada"));
    expect(rightAnswers(first(stored.model))).toEqual(["Ada"]);
    stored = await store.save(stored, asks("Ada", "Grace"), true);
    expect(rightAnswers(first(stored.model))).toEqual(["Ada", "Grace"]);
    requests.length = 0;
    stored = await store.save(stored, { ...stored.model, label: "People" });
    expect(requests.filter((one) => one.url === key && one.method === "PUT")).toEqual([]);
    const { quiz: _quiz, ...off } = stored.model;
    stored = await store.save(stored, off);
    expect(pod.has(key)).toBe(false);
    expect(first(stored.model)).not.toHaveProperty("right");
    // Turned on again, and then deleted with the form.
    stored = await store.save(stored, asks("Ada"));
    expect(pod.has(key)).toBe(true);
    await store.remove(stored);
    expect(pod.has(key)).toBe(false);
  });
  it.each([
    false,
    true,
  ])("a save only adopts the private answers it checked, including on exit (%s)", async (leaving) => {
    const { store } = await setup();
    const original = await store.create({
      ...form(["multiline", "Explain", { right: ["A"] }]),
      quiz: { shown: false },
    });
    const updated = await store.save(original, {
      ...original.model,
      fields: [withRight(first(original.model), ["B"])],
    });
    // Storage can give identical public documents the same version.
    const stale = { ...original, etag: updated.etag };
    const changed = { ...original.model, description: "Words" };
    await expect(store.save(stale, changed, leaving)).rejects.toBeInstanceOf(FormChangedError);
    expect(first((await store.read(original.url)).model).right).toEqual(["B"]);
  });
  it("never replace right answers that were changed somewhere else", async () => {
    const { store } = await setup();
    const made = await store.create({
      ...form(["text", "Who?", { right: ["Ada"] }]),
      quiz: { shown: false },
    });
    const change = (answer: string) => ({
      ...made.model,
      fields: [withRight(first(made.model), [answer])],
    });
    await store.save(made, change("Grace"));
    // The form itself reads the same, so only the right answers can tell.
    const form2 = await store.read(made.url);
    const stale = { ...form2, ...(made.key && { key: made.key }) };
    const clash = await store.save(stale, change("Katherine")).catch((error) => error);
    expect(clash).toBeInstanceOf(FormChangedError);
    expect(rightAnswers(first(clash.latest.model))).toEqual(["Grace"]);
    // Its own answers from a save whose reply was lost are there already.
    const { key: _key, ...unread } = form2;
    expect(rightAnswers(first((await store.save(unread, change("Grace"))).model))).toEqual([
      "Grace",
    ]);
    // What was left behind from before the quiz was turned off is replaced.
    const again = await store.read(made.url);
    const { key: _old, ...before } = again;
    expect(rightAnswers(first((await store.save(before, change("Mary"))).model))).toEqual(["Mary"]);
  });
  it.each([
    false,
    true,
  ])("checks private answers before turning a quiz off, including on exit (%s)", async (leaving) => {
    const { store, pod } = await setup();
    const made = await store.create({
      ...form(["text", "Colour?", { right: ["Red"] }]),
      quiz: { shown: false },
    });
    const current = await store.save(made, {
      ...made.model,
      fields: [withRight(first(made.model), ["Green"])],
    });
    const stale = { ...made, etag: current.etag };
    const key = made.url.replace("/forms/", "/forms/marks/");
    const saved = await (await pod.fetch(key)).text();
    const { quiz: _quiz, ...off } = made.model;
    await expect(store.save(stale, off, leaving)).rejects.toBeInstanceOf(FormChangedError);
    expect(await (await pod.fetch(key)).text()).toBe(saved);
    const retained = await store.read(made.url);
    expect(retained.model.quiz).toEqual({ shown: false });
    expect(rightAnswers(first(retained.model))).toEqual(["Green"]);
  });

  it("keeps a private answer another tab has already set for the same question", async () => {
    const { store } = await setup();
    const made = await store.create({
      ...form(["text", "Colour?", { right: ["Red"] }]),
      quiz: { shown: false },
    });
    const change = (right: string) => ({
      ...made.model,
      fields: [withRight(first(made.model), [right])],
    });
    const current = await store.save(made, change("Blue"));
    // The public form is identical. An old tab doesn't know the version of the answer key.
    const { key: _key, ...before } = made;
    await expect(
      store.save({ ...before, etag: current.etag }, change("Green")),
    ).rejects.toBeInstanceOf(FormChangedError);
    expect(rightAnswers(first((await store.read(made.url)).model))).toEqual(["Blue"]);
  });

  it("checks for newer private answers before sending marks to people", async () => {
    const { store, pod } = await setup();
    const made = await store.create({
      ...form(["text", "Colour?", { right: ["Red"] }]),
      quiz: { shown: false },
    });
    const current = await store.save(made, {
      ...made.model,
      fields: [withRight(first(made.model), ["Green"])],
    });
    const stale = { ...made, etag: current.etag };
    await expect(
      store.save(stale, { ...made.model, quiz: { shown: true } }),
    ).rejects.toBeInstanceOf(FormChangedError);
    expect(await (await pod.fetch(made.url)).text()).not.toMatch(/acceptedAnswer|Red|Green/);
  });

  it("say so when the right answers can't be read or saved", async () => {
    const { store, pod } = await setup();
    const made = await store.create({
      ...form(["text", "Who?", { right: ["Ada"] }]),
      quiz: { shown: false },
    });
    const name = made.url.slice(made.url.lastIndexOf("/") + 1);
    const real = pod.fetch;
    let status = 500;
    vi.spyOn(pod, "fetch").mockImplementation(async (input, init) =>
      String(input).endsWith(`/marks/${name}`) ? new Response(null, { status }) : real(input, init),
    );
    await expect(store.read(made.url)).rejects.toThrow(StorageError);
    const turned = { ...made.model, fields: [withRight(first(made.model), ["Grace"])] };
    await expect(store.save(made, turned)).rejects.toThrow(StorageError);
    // The same on the way out of the page, where both are sent at once.
    await expect(store.save(made, turned, true)).rejects.toThrow(StorageError);
    const { key: _key, ...unread } = made;
    await expect(store.save(unread, turned)).rejects.toThrow();
    // Refused for good: the form is still there, and what can't be read is never written over.
    status = 403;
    const hidden = await store.read(made.url);
    expect(hidden.model).toMatchObject({ label: "Tea", quiz: { shown: false, unread: true } });
    expect(unfinished(hidden.model)).toEqual([]);
    // Something is there, and then it isn't.
    status = 412;
    const seen = vi.spyOn(pod, "fetch").mockImplementation(async (input, init) => {
      if (!String(input).endsWith(`/marks/${name}`)) return real(input, init);
      return init?.method === "PUT"
        ? new Response(null, { status: 412 })
        : new Response(null, { status: 404 });
    });
    await expect(store.save(unread, turned)).rejects.toThrow(FormChangedError);
    seen.mockRestore();
  });
  it("keep what questions are worth while the right answers can't be read", async () => {
    const { store, pod } = await setup();
    const made = await store.create({
      ...form(["text", "Who?", { right: ["Ada"], marks: 5 }]),
      quiz: { shown: false },
    });
    const real = pod.fetch;
    const refuse = () =>
      vi
        .spyOn(pod, "fetch")
        .mockImplementation(async (input, init) =>
          String(input).includes("/marks/")
            ? new Response(null, { status: 403 })
            : real(input, init),
        );
    let refused = refuse();
    const unread = await store.read(made.url);
    const renamed = await store.save(unread, { ...unread.model, label: "People" });
    expect(renamed.model.quiz?.unread).toBe(true);
    refused.mockRestore();
    const back = await store.read(made.url);
    expect(back.model).toMatchObject({ label: "People", quiz: { shown: false } });
    expect(back.model.quiz).not.toHaveProperty("unread");
    expect(first(back.model)).toMatchObject({ marks: 5, right: ["Ada"] });
    // Turned off and on again, the quiz starts afresh, even if the old answers can't be deleted.
    refused = refuse();
    const { quiz: _quiz, ...off } = renamed.model;
    expect((await store.save(back.model.quiz ? renamed : back, off)).model.quiz).toBeUndefined();
    refused.mockRestore();
    const again = { ...off, quiz: { shown: false } };
    const fresh = await store.save(
      { ...(await store.read(made.url)), model: renamed.model },
      replaceQuestion(again, withRight(first(again), ["Grace"])),
    );
    expect(rightAnswers(first(fresh.model))).toEqual(["Grace"]);
  });
  it("write the right answers afresh over a damaged file when the form still holds them", async () => {
    const { store, pod } = await setup();
    const made = await store.create({
      ...form(["text", "Who?", { right: ["Ada"], marks: 5 }]),
      quiz: { shown: true },
    });
    const key = made.url.replace("/forms/", "/forms/marks/");
    await pod.fetch(key, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: "<broken",
    });
    const stored = await store.read(made.url);
    expect(stored.model.quiz).toEqual({ shown: true });
    // Hiding the marks takes the right answers out of the form, so they have to be saved here.
    const hidden = await store.save(stored, { ...stored.model, quiz: { shown: false } });
    expect(first(hidden.model)).toMatchObject({ marks: 5, right: ["Ada"] });
    expect(await (await pod.fetch(key)).text()).toContain("Ada");
  });
  it("only take marks and right answers that make sense", () => {
    const field = first(form(["text", "Who?", { right: [" Ada ", ""], marks: 2.6 }]));
    const kept = (one: FieldDescriptor, on = true) =>
      storable({ ...form(), fields: [one], ...(on && { quiz: { shown: false } }) }).fields[0];
    expect(kept(field)).toMatchObject({ right: ["Ada"], marks: 3 });
    expect(kept(field, false)).not.toHaveProperty("marks");
    expect(kept(field, false)).not.toHaveProperty("right");
    expect(worthOf({ ...field, marks: 0 })).toBe(0);
    expect(worthOf({ ...field, marks: Number.NaN })).toBe(0);
    expect(worthOf({ ...field, right: [" "] })).toBe(0);
    const pick = first(form(["choice", "?", { options: [right(" A "), right(" ")] }]));
    expect(rightAnswers(pick)).toEqual(["A"]);
    expect(kept(pick)?.options).toEqual([right("A")]);
    expect(kept(pick, false)?.options).toEqual([literal("A")]);
    expect(withRight(field, undefined)).not.toHaveProperty("right");
    expect(changeType(field, "integer")).toMatchObject({ marks: 2.6 });
    expect(changeType(field, "file")).not.toHaveProperty("marks");
    expect(markable({ ...field, kind: "node" })).toBe(false);
    const none = { ...form(["text", "Who?"]), quiz: { shown: false } };
    expect(unfinished(none)[0]?.message).toBe(
      "Mark the right answer to a question, or turn the quiz off.",
    );
    expect(unfinished(quiz())).toEqual([]);
  });
  it("believe nothing odd that a stranger's form says about marks", async () => {
    const { formToShapes } = await import("@jeswr/shacl-forms");
    const model = quiz(true);
    const read = (change: (store: Store) => void) => {
      const store = formToShapes(shapeOf(storable(model)));
      addExtras(store, storable(model));
      change(store);
      return formFrom(store, SHAPE);
    };
    const swap =
      (ending: string, object: (quad: { subject: unknown }) => unknown) => (store: Store) => {
        for (const quad of store.getQuads(null, null, null, null))
          if (quad.predicate.value.endsWith(ending)) {
            store.removeQuad(quad);
            store.addQuad(quad.subject, quad.predicate, object(quad) as never);
          }
      };
    const number = (value: string) =>
      DataFactory.literal(value, DataFactory.namedNode("http://www.w3.org/2001/XMLSchema#integer"));
    expect(read(swap("bestRating", () => number("5000"))).fields[0]).not.toHaveProperty("marks");
    expect(read(swap("bestRating", () => DataFactory.literal("two"))).fields[0]).not.toHaveProperty(
      "marks",
    );
    expect(rightAnswers(first(read(swap("/about", () => DataFactory.namedNode("urn:x")))))).toEqual(
      [],
    );
    expect(rightAnswers(first(read(swap("/text", () => DataFactory.namedNode("urn:x")))))).toEqual(
      [],
    );
    expect(
      rightAnswers(first(read(swap("acceptedAnswer", () => DataFactory.literal("Paris"))))),
    ).toEqual([]);
    const plain = read((store) => {
      for (const quad of store.getQuads(null, null, null, null))
        if (quad.object.value.endsWith("/Quiz")) store.removeQuad(quad);
    });
    expect(plain).not.toHaveProperty("quiz");
    expect(plain.fields.flatMap(rightAnswers)).toEqual([]);
  });
  it("can be started from a template that is ready to open", () => {
    const model = templates.find(({ id }) => id === "quiz")?.build(SHAPE) as FormModel;
    expect(unfinished(model)).toEqual([]);
    expect(score(model, {})?.of).toBe(4);
  });
});

const file = (name: string, type = "", size = 3) => {
  const made = new File(["abc"], name, { type });
  if (size !== 3) Object.defineProperty(made, "size", { value: size });
  return made as globalThis.File;
};
const wantsFiles = (more: Partial<FieldDescriptor> = {}): Ask => ["file", "Your CV", more];

describe("files", () => {
  it("are checked where they are chosen", () => {
    expect(refusal("any", file("a.zip"))).toBeUndefined();
    expect(refusal("pictures", file("a.png", "image/png"))).toBeUndefined();
    expect(refusal("pictures", file("a.pdf", "application/pdf"))).toBe("“a.pdf” isn't a picture.");
    expect(refusal("pdf", file("a.pdf", "application/pdf"))).toBeUndefined();
    expect(refusal("pdf", file("a.PDF"))).toBeUndefined();
    expect(refusal("pdf", file("a.pdf", "text/html"))).toBe("“a.pdf” isn't a PDF.");
    expect(refusal("any", file("a.txt", "", 0))).toBe("“a.txt” is empty.");
    expect(refusal("any", file("a.txt", "", MAX_FILE_BYTES + 1))).toBe(
      "“a.txt” is larger than 10 MB.",
    );
  });
  it("have names that can't hide what they are", () => {
    expect(fileName("photo\u202Egnp.exe")).toBe("photognp.exe");
    expect(fileName("../../etc/passwd")).toBe("_.._etc_passwd");
    expect(fileName(" . ")).toBe("File without a name");
    expect(fileName(`${"a".repeat(200)}.pdf`)).toMatch(/^a{115}….pdf$/);
    expect(fileName("a".repeat(200))).toHaveLength(120);
    expect(pictureType("A.JPG")).toBe("image/jpeg");
    expect(pictureType("a.svg")).toBeUndefined();
    expect(pictureType("constructor")).toBeUndefined();
  });
  it("are kept in the form as a question of their own kind", async () => {
    const { store } = await setup();
    const { model } = await store.create(
      form(wantsFiles({ files: "pdf", maxCount: 5, minCount: 1 }), ["iri", "Site"]),
    );
    expect(model.fields[0]).toMatchObject({ files: "pdf", maxCount: 5 });
    expect(model.fields.map(questionType)).toEqual(["file", "iri"]);
    expect(problems(model, {}, validate)[first(model).key]).toBe("Please choose a file.");
  });
  async function sending(count = 2) {
    const all = await setup();
    const { model, url } = await all.store.create(
      form(["text", "Name"], wantsFiles({ maxCount: 5 }), wantsFiles()),
    );
    await all.access.open(model.shape, { kind: "anyone" });
    const chosen = new Map<string, globalThis.File>();
    const tokens = Array.from({ length: count }, (_, at) =>
      chooseFile(chosen, file(`cv ${at + 1}.pdf`, "application/pdf")),
    );
    const photo = chooseFile(chosen, file("me.html", "text/html"));
    const [name, some, one] = model.fields.map(({ key }) => key) as [string, string, string];
    const values = toValues(model, { [name]: "Robin", [some]: tokens, [one]: [photo] });
    const sent = new Map<string, string>();
    const id = crypto.randomUUID();
    const options = { id, route: "visitor" as const, session: all.visitor, chosen, sent };
    return { ...all, model, url, values, options, tokens, name, some, one };
  }
  it("arrive before the answer that names them, and only the author can open them", async () => {
    const { store, model, values, options, as, some, one, url, requests } = await sending();
    const steps: [number, number][] = [];
    const ready = await sendFiles(model, values, {
      ...options,
      progress: (...step) => steps.push(step),
    });
    expect(steps).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
    // Nothing that a browser would run is stored as such.
    const types = requests
      .filter(({ method, url: at }) => method === "POST" && at === answersFolder(model.shape))
      .map(({ init }) => new Headers(init.headers).get("content-type"))
      .slice(-3);
    expect(types).toEqual(["application/pdf", "application/pdf", "application/octet-stream"]);
    await sendAnswer(model, ready.values, { ...options, files: ready.files });
    expect(await store.count(model)).toBe(1);
    expect(await store.arrivals(model)).toHaveLength(1);
    const selection = await store.answers(model);
    const { answers, unreadable } = selection;
    expect(unreadable).toEqual([]);
    const [answer] = answers;
    expect(answer?.files?.size).toBe(3);
    const field = (key: string) => model.fields.find((item) => item.key === key) as FieldDescriptor;
    expect(answerTexts(field(some), answer?.values as never, answer?.files)).toEqual([
      "cv 1.pdf",
      "cv 2.pdf",
    ]);
    expect(answersCsv(model, answers)).toContain('"cv 1.pdf; cv 2.pdf","me.html"');
    expect(summarise(model, answers)[1]).toMatchObject({ kind: "texts", answered: 1 });
    const [at] = [answer?.values[one]].flat() as string[];
    expect(await (await store.file(at as string, model)).text()).toBe("abc");
    expect((await as()(at as string)).ok).toBe(false);
    expect((await as(BOB)(at as string)).ok).toBe(false);
    await expect(store.file(url, model)).rejects.toThrow("Not a file sent to this form");
    // Deleting the answer takes its files too.
    const confirm = await store.prepareAnswerDeletion(
      [...(answer?.urls ?? []), ...(answer?.files?.keys() ?? [])],
      model,
      selection,
    );
    expect(await confirm()).toEqual([]);
    expect((await as(ALICE)(at as string)).status).toBe(404);
  });
  it("keeps the attachments of a corrected answer and protects a replacement file", async () => {
    const { store, model, pod, values, options } = await sending(1);
    const ready = await sendFiles(model, values, options);
    await sendAnswer(model, ready.values, { ...options, files: ready.files });
    const page = await store.answers(model);
    const at = page.answers[0]?.urls[0] as string;
    const files = [...ready.files.keys()];
    const confirm = await store.prepareAnswerDeletion([at, ...files], model, page);
    const { body } = await writeAnswer(model, `${at}#response`, ready.values, BOB, ready.files);
    await pod.fetch(at, { method: "PUT", headers: { "content-type": "text/turtle" }, body });
    const kept = await confirm();
    expect(pod.has(at)).toBe(true);
    expect(files.every((url) => pod.has(url))).toBe(true);
    expect(kept.sort()).toEqual([at, ...files].sort());
    const next = await store.answers(model);
    const again = await store.prepareAnswerDeletion([at, ...files], model, next);
    const changed = files[0] as string;
    await pod.fetch(changed, {
      method: "PUT",
      headers: { "content-type": "text/plain" },
      body: "Later",
    });
    expect(await again()).toEqual([changed]);
    expect(await (await pod.fetch(changed)).text()).toBe("Later");
    expect(pod.has(files[1] as string)).toBe(false);
  });
  it("keeps an upload with an unselected answer or an unconfirmed version", async () => {
    const { store, model, pod, values, options } = await sending(1);
    const ready = await sendFiles(model, values, options);
    await sendAnswer(model, ready.values, { ...options, files: ready.files });
    const selected = await store.answers(model);
    const at = selected.answers[0]?.urls[0] as string;
    const [upload, other] = [...ready.files.keys()] as [string, string];
    const alone = await store.prepareAnswerDeletion([upload], model, selected);
    expect(await alone()).toEqual([upload]);
    const real = pod.fetch;
    vi.spyOn(pod, "fetch").mockImplementation(async (input, init) =>
      init?.method === "HEAD" && String(input) === upload
        ? new Response(null, { status: 503 })
        : real(input, init),
    );
    const confirm = await store.prepareAnswerDeletion([at, upload, other], model, selected);
    expect(await confirm()).toEqual([upload]);
    expect(pod.has(upload)).toBe(true);
    expect(pod.has(other)).toBe(false);
    expect(pod.has(at)).toBe(false);
  });
  it("are not sent twice when only some arrived", async () => {
    const { model, values, options, pod, tokens } = await sending();
    const real = pod.fetch;
    let posts = 0;
    const spy = vi.spyOn(pod, "fetch").mockImplementation(async (input, init) => {
      if (init?.method === "POST" && ++posts === 2) throw new TypeError("offline");
      return real(input, init);
    });
    await expect(sendFiles(model, values, options)).rejects.toMatchObject({
      problem: "unreachable",
    });
    expect([...options.sent.keys()]).toEqual([tokens[0]]);
    spy.mockRestore();
    const { files } = await sendFiles(model, values, options);
    expect([...files.values()]).toEqual(["cv 1.pdf", "cv 2.pdf", "me.html"]);
    options.chosen.clear();
    await expect(sendFiles(model, values, options)).rejects.toMatchObject({ problem: "refused" });
  });
  it("that were taken out after they arrived are still shown to the author", async () => {
    const { store, model, values, options, some } = await sending(1);
    const ready = await sendFiles(model, values, options);
    const { [some]: _out, ...rest } = ready.values;
    await sendAnswer(model, rest, { ...options, files: ready.files });
    expect((await store.answers(model)).answers[0]?.files?.size).toBe(2);
  });
  it("and answers with a name that can't be decoded don't hide the others", async () => {
    const { store, model, options, pod } = await sending(1);
    await sendAnswer(model, { [first(model).key]: "Robin" }, options);
    const folder = answersFolder(model.shape);
    const real = pod.fetch;
    // Some servers list a name just as it was sent.
    vi.spyOn(pod, "fetch").mockImplementation(async (input, init) => {
      const response = await real(input, init);
      if (String(input) !== folder || !response.ok) return response;
      const text = `${await response.text()}\n<${folder}> <http://www.w3.org/ns/ldp#contains> <${folder}%ff.ttl>.`;
      return new Response(text, { status: response.status, headers: response.headers });
    });
    expect((await store.answers(model)).answers).toHaveLength(1);
  });
  it("are known by their owner also when a server adds an ending", () => {
    const name = `https://pod.example/x-answers/abc-file-${crypto.randomUUID()}`;
    expect(fileOwner(name)).toBe("abc");
    expect(fileOwner(`${name}.pdf`)).toBe("abc");
    expect(fileOwner(`${name}.ttl`)).toBeUndefined();
  });
  it("say why they couldn't be sent", async () => {
    const { model, values, options, pod, name } = await sending(1);
    const real = pod.fetch;
    const answer = async (response: Response) => {
      vi.spyOn(pod, "fetch").mockImplementation(async (input, init) =>
        init?.method === "POST" ? response : real(input, init),
      );
      const sent = new Map<string, string>();
      const result = await sendFiles(model, values, { ...options, sent }).catch(
        (error: FillError) => error.problem,
      );
      return typeof result === "string" ? result : [...sent.values()][0];
    };
    expect(await answer(new Response(null, { status: 403 }))).toBe("not-allowed");
    expect(await answer(new Response(null, { status: 507 }))).toBe("too-large");
    expect(await answer(new Response(null, { status: 500 }))).toBe("refused");
    // A storage can't make an answer point anywhere else.
    const elsewhere = { status: 201, headers: { location: "https://evil.example/x" } };
    const folder = answersFolder(model.shape);
    expect(fileOwner((await answer(new Response(null, elsewhere))) as string)).toBe(options.id);
    expect(await answer(new Response(null, elsewhere))).toContain(folder);
    expect(await answer(new Response(null, { status: 201 }))).toContain(folder);
    // Someone who has no file to send sends none.
    const none = await sendFiles(model, { [name]: "Robin" }, options);
    expect(none).toEqual({ values: { [name]: "Robin" }, files: new Map() });
  });
  it("that never got their answer are shown after a day, to be deleted", async () => {
    const { store, model, values, options, access } = await sending(1);
    await sendFiles(model, values, options);
    expect((await store.answers(model)).unreadable).toEqual([]);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 2 * 86_400_000);
    const { unreadable, answers } = await store.answers(model);
    expect(answers).toEqual([]);
    expect(unreadable).toHaveLength(2);
    expect(await access.read(model.shape)).toMatchObject({ status: "open" });
  });
  it("are named only when they are there and the answer says how", async () => {
    const { store, model, pod, some, one, options } = await sending(1);
    const folder = answersFolder(model.shape);
    const at = `${folder}${options.id}-file-${crypto.randomUUID()}`;
    await pod.fetch(at, { method: "PUT", headers: { "content-type": "image/png" }, body: "x" });
    const { graph } = await writeAnswer(model, `${folder}${options.id}.ttl#response`, {
      [some]: [at, `${folder}gone`],
      [one]: ["https://evil.example/track.png"],
    });
    const { serialize } = await import("@jeswr/shacl-forms");
    await pod.fetch(`${folder}${options.id}.ttl`, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: await serialize(graph),
    });
    const [answer] = (await store.answers(model)).answers;
    expect([...(answer?.files ?? [])]).toEqual([[at, "File without a name"]]);
    const texts = model.fields.map((field) =>
      answerTexts(field, answer?.values as never, answer?.files),
    );
    expect(texts[1]?.toSorted()).toEqual([
      "A file that isn't here any more",
      "File without a name",
    ]);
    expect(texts[2]).toEqual(["A file that isn't here any more"]);
  });
});
it("makes every kind of question with what it needs", () => {
  expect(newQuestion("1", "ticks")).toMatchObject({ kind: "choice", rows: [{ label: "Row 1" }] });
  expect(newQuestion("1", "ticks")).not.toHaveProperty("maxCount");
  expect(newQuestion("1", "file")).toMatchObject({ kind: "iri", files: "any", maxCount: 1 });
});

it("keeps an existing private key separate from a new quiz using the same address", async () => {
  const { store, pod } = await setup();
  const question = (answer: string) => ({
    ...form(["text", "Colour?", { right: [answer] }]),
    quiz: { shown: false },
  });
  const old = await store.create(question("Red"), "colour");
  const key = old.url.replace("/forms/", "/forms/marks/");
  const previous = await (await pod.fetch(key)).text();
  await pod.fetch(old.url, { method: "DELETE" });
  await expect(store.create(question("Blue"), "colour")).rejects.toThrow();
  expect(await (await pod.fetch(key)).text()).toBe(previous);
  expect(pod.has(old.url)).toBe(false);
  const real = pod.fetch;
  vi.spyOn(pod, "fetch").mockImplementation(async (input, init) =>
    String(input) === key && init?.method === "HEAD"
      ? new Response(null, { status: 404 })
      : real(input, init),
  );
  await expect(store.create(question("Blue"), "colour")).rejects.toBeInstanceOf(FormChangedError);
  expect(await (await pod.fetch(key)).text()).toBe(previous);
});

it("distinguishes a newer, missing and unavailable key while disabling marking", async () => {
  for (const status of [412, 404, 503]) {
    const { store, pod } = await setup();
    const made = await store.create({
      ...form(["text", "Colour?", { right: ["Red"] }]),
      quiz: { shown: false },
    });
    const real = pod.fetch;
    const at = made.url.replace("/forms/", "/forms/marks/");
    const spy = vi
      .spyOn(pod, "fetch")
      .mockImplementation(async (input, init) =>
        String(input) === at && init?.method === "DELETE"
          ? new Response(null, { status })
          : real(input, init),
      );
    const { quiz: _quiz, ...off } = made.model;
    const work = store.save(made, off);
    if (status === 404) expect((await work).model.quiz).toBeUndefined();
    else
      await expect(work).rejects.toBeInstanceOf(status === 412 ? FormChangedError : StorageError);
    spy.mockRestore();
  }
});

it("keeps marking private when another device has taken the key away", async () => {
  const { store, pod } = await setup();
  const made = await store.create({
    ...form(["text", "Colour?", { right: ["Blue"] }]),
    quiz: { shown: false },
  });
  const key = made.url.replace("/forms/", "/forms/marks/");
  await pod.fetch(key, { method: "DELETE" });
  await expect(store.save(made, { ...made.model, quiz: { shown: true } })).rejects.toBeInstanceOf(
    FormChangedError,
  );
  const { quiz: _quiz, ...off } = made.model;
  expect((await store.save(made, off)).model.quiz).toBeUndefined();
});

it("can keep editing after creating a key when the last read was interrupted", async () => {
  const { store, pod } = await setup();
  const made = await store.create({ ...form(["text", "Colour?"]), quiz: { shown: false } });
  const change = (right: string) => ({
    ...made.model,
    fields: [withRight(first(made.model), [right])],
  });
  const real = pod.fetch;
  const key = made.url.replace("/forms/", "/forms/marks/");
  const unavailable = vi
    .spyOn(pod, "fetch")
    .mockImplementation(async (input, init) =>
      String(input) === made.url && (init?.method ?? "GET") === "GET" && pod.has(key)
        ? new Response(null, { status: 503 })
        : real(input, init),
    );
  await expect(store.save(made, change("Blue"))).rejects.toThrow();
  unavailable.mockRestore();
  const latest = await store.save(made, change("Red"));
  expect(rightAnswers(first(latest.model))).toEqual(["Red"]);
});

it("leaves private answers in place if the storage refuses the read", async () => {
  const { store, pod } = await setup();
  const made = await store.create({
    ...form(["text", "Colour?", { right: ["Blue"] }]),
    quiz: { shown: false },
  });
  const key = made.url.replace("/forms/", "/forms/marks/");
  const previous = await (await pod.fetch(key)).text();
  const real = pod.fetch;
  const spy = vi
    .spyOn(pod, "fetch")
    .mockImplementation(async (input, init) =>
      String(input) === key && (init?.method ?? "GET") === "GET"
        ? new Response(null, { status: 403 })
        : real(input, init),
    );
  const { key: _key, ...before } = made;
  await expect(
    store.save(before, { ...made.model, fields: [withRight(first(made.model), ["Red"])] }),
  ).rejects.toThrow();
  spy.mockRestore();
  expect(await (await pod.fetch(key)).text()).toBe(previous);
});

it.each([
  true,
  false,
])("only repairs a damaged answer key after verifying the same file again (%s)", async (recovers) => {
  const { store, pod } = await setup();
  const made = await store.create({
    ...form(["text", "Colour?", { right: ["Blue"] }]),
    quiz: { shown: true },
  });
  const key = made.url.replace("/forms/", "/forms/marks/");
  const previous = await (await pod.fetch(key)).text();
  const real = pod.fetch;
  let reads = 0;
  const fault = vi.spyOn(pod, "fetch").mockImplementation(async (input, init) => {
    if (String(input) === key && (init?.method ?? "GET") === "GET" && (++reads === 1 || !recovers))
      return new Response(null, { status: 403 });
    return real(input, init);
  });
  const { key: _key, ...before } = made;
  const edit = { ...made.model, fields: [withRight(first(made.model), ["Red"])] };
  await expect(store.save(before, edit)).rejects.toBeInstanceOf(
    recovers ? FormChangedError : StorageError,
  );
  fault.mockRestore();
  expect(await (await pod.fetch(key)).text()).toBe(previous);
});
