// AUTHORED-BY GPT-6.3 Astra
// @vitest-environment jsdom
import dns from "node:dns/promises";
import { syncBuiltinESMExports } from "node:module";
import { setGrants } from "@jeswr/pod-access/roles";
import * as shapes from "@jeswr/shacl-forms";
import { LiteralFrom, NamedNodeFrom, OptionalAs, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Answer } from "../src/apps/forms/lib/answers";
import { answersCsv } from "../src/apps/forms/lib/csv";
import { formReader, openForms } from "../src/apps/forms/lib/data/open-store";
import { ratingsGraph, readRatings } from "../src/apps/forms/lib/data/ratings";
import { eraseForm, restoreForm, trashForm } from "../src/apps/forms/lib/data/remove";
import { ReviewConflict, ReviewError, reviewsFor } from "../src/apps/forms/lib/data/reviews";
import { createFormsStore, writeAnswer } from "../src/apps/forms/lib/data/store";
import { answersFolder } from "../src/apps/forms/lib/form-url";
import {
  cellsOf,
  changeType,
  type FieldDescriptor,
  type FormModel,
  literal,
  rightAnswers,
  shapeOf,
  storable,
  unfinished,
  worthOf,
} from "../src/apps/forms/lib/questions";
import { assessment, score, scores, withAwards } from "../src/apps/forms/lib/quiz";
import { buildForm } from "../src/apps/forms/lib/templates";
import { disputed, planMarks } from "../src/apps/forms/state/marking";
import { DEMO_ROOT } from "../src/lib/demo-pod/constants";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { BOB, createWacPod } from "./forms-pod";

vi.mock("@jeswr/shacl-forms", async (importOriginal) => {
  const original = await importOriginal<typeof shapes>();
  return { ...original, serialize: vi.fn(original.serialize) };
});

beforeEach(() => {
  vi.spyOn(dns, "lookup").mockResolvedValue([{ address: "93.184.215.14", family: 4 }] as never);
  syncBuiltinESMExports();
});
afterEach(() => vi.restoreAllMocks());

function quiz(...questions: Parameters<typeof buildForm>[2]): FormModel {
  let id = 0;
  return {
    ...buildForm("https://pod.example/forms/a.ttl#form", { label: "Wildlife" }, questions, () =>
      String(++id),
    ),
    quiz: { shown: true },
  };
}
const example = () =>
  quiz(
    ["multiline", "Explain", { manual: true, marks: 5, right: ["Private example"] }],
    ["text", "Animal", { marks: 2, right: ["Fox"] }],
  );
const values = { q_1: "A long answer", q_2: "Fox" };
const first = (model: FormModel) => model.fields[0] as FieldDescriptor;
async function setup(draft = example()) {
  const wac = createWacPod();
  await wac.ready;
  const { store, access } = await openForms(wac.session());
  const made = await store.create(draft);
  const { model, url } = made;
  await access.open(model.shape, { kind: "anyone" });
  const folder = answersFolder(model.shape);
  const submit = async (id: string, given = values, subject = id) => {
    const { body } = await writeAnswer(model, `${folder}${subject}.ttl#response`, given);
    const placed = await wac.pod.fetch(`${folder}${id}.ttl`, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body,
    });
    expect(placed.ok).toBe(true);
  };
  await submit("a");
  const read = async () => (await store.answers(model)).answers[0] as Answer;
  return {
    ...wac,
    made,
    model,
    store,
    access,
    submit,
    read,
    folder,
    reviews: url.replace("/forms/", "/forms/reviews/"),
    question: first(model).path,
    other: (model.fields[1] as FieldDescriptor).path,
  };
}

it("admits only complete, bounded ratings that belong to the selected quiz", () => {
  const url = "https://pod.example/forms/reviews/a.ttl";
  const model = example();
  const path = first(model).path;
  const id = "4".repeat(64);
  const graph = () =>
    ratingsGraph(url, model.shape, new Map([[id, new Map([[path, { got: 2, of: 3 }]])]]));
  const subject = `${url}#${id}-${encodeURIComponent(path)}`;
  const schema = "https://schema.org/";
  const trial = (edit: (entry: TermWrapper) => void) => {
    const test = graph();
    edit(new TermWrapper(subject, test, DataFactory));
    expect(() => readRatings(url, model.shape, test)).toThrow();
  };
  expect(() => readRatings(url, "https://pod.example/forms/b.ttl#form", graph())).toThrow(
    "different format",
  );
  trial((entry) =>
    OptionalAs.object(entry, `${schema}itemReviewed`, undefined, NamedNodeFrom.string),
  );
  for (const value of ["different", undefined])
    trial((entry) => OptionalAs.object(entry, `${schema}identifier`, value, LiteralFrom.string));
  for (const [name, options] of [
    ["bestRating", [undefined, 0, 101, 3.4]],
    ["ratingValue", [undefined, -1, 4, 1.2]],
  ] as const)
    for (const value of options)
      trial((entry) => OptionalAs.object(entry, schema + name, value, LiteralFrom.double));
});

it("compares only changed decisions and recalculates cleared responses from the key", () => {
  const model = example();
  const [one, two] = model.fields.map(({ path }) => path) as [string, string];
  const answer = (got: number, other = 1): Answer => ({
    urls: ["a"],
    sent: undefined,
    sender: undefined,
    values: withAwards(
      values,
      new Map([
        [one, { got, of: 5 }],
        [two, { got: other, of: 2 }],
      ]),
    ),
  });
  const plan = planMarks(
    model,
    answer(3),
    new Map([
      [one, ""],
      [two, "0"],
    ]),
  );
  expect(plan.result.pending).toBe(1);
  expect(plan.changes).toEqual(
    new Map([
      [one, null],
      [two, 0],
    ]),
  );
  expect(plan.undo).toEqual(
    new Map([
      [one, "3"],
      [two, "1"],
    ]),
  );
  expect(disputed(plan, model, answer(4, 0))).toEqual(new Set([one]));
  expect(disputed(plan, model, answer(3, 2))).toEqual(new Set([two]));
  expect(disputed(plan, model, answer(3))).toEqual(new Set());
  expect(
    planMarks(
      model,
      answer(2),
      new Map([
        [one, "02"],
        [two, ""],
      ]),
    ).result.got,
  ).toBe(4);
  expect(planMarks(model, answer(2), new Map([[one, "0.5"]])).invalid).toBe(true);
  expect(() => planMarks(quiz(), answer(3), new Map())).toThrow("Choose a marked question");
  expect(() => disputed(plan, quiz(), answer(4))).toThrow("no longer available");
  const foreign = reviewsFor({ storage: {} as never, formsFolder: "https://pod.example/forms/" });
  for (const invalid of [
    "https://elsewhere.example/forms/a.ttl#form",
    "https://pod.example/forms/sub/a.ttl#form",
  ])
    expect(() => foreign.address(invalid)).toThrow("own forms");
});

it("exports final marks on a spreadsheet refresh and leaves unfinished results blank", async () => {
  const { session, store, made, read, submit, question, requests } = await setup();
  await store.saveMarks(made, await read(), new Map([[question, 3]]));
  await submit("other", { ...values, q_1: "Still waiting" });
  const { answerReader, readFormAnswers } = await import("../src/apps/sheets/lib/form-answers");
  const reader = await answerReader(session());
  requests.length = 0;
  const { snapshot } = await readFormAnswers(reader, made.url.slice(store.formsFolder.length));
  const sheet = (snapshot as unknown as import("@univerjs/core").IWorkbookData).sheets.sheet1;
  const row = (i: number) => [2, 3, 4].map((c) => sheet?.cellData?.[i]?.[c]?.v);
  expect(row(0)).toEqual(["Marks", "Out of", "Explain"]);
  expect([row(1), row(2)]).toEqual(
    expect.arrayContaining([
      [5, 7, "A long answer"],
      ["", "", "Still waiting"],
    ]),
  );
  expect(requests.filter(({ method }) => !["GET", "HEAD", "OPTIONS"].includes(method))).toEqual([]);
}, 20000);

it("uses the demo's private store to mark a response", async () => {
  const pod = createDemoPod({ root: DEMO_ROOT });
  const { store, access } = await openForms({
    mode: "demo",
    webId: `${DEMO_ROOT}profile/card#me`,
    storageUrl: DEMO_ROOT,
    fetch: pod.fetch,
    subscribe: () => () => {},
  } as PodSession);
  const made = await store.create(example());
  const { model } = made;
  await access.open(model.shape, { kind: "anyone" });
  const url = `${answersFolder(model.shape)}essay.ttl`;
  const { body } = await writeAnswer(model, `${url}#response`, values);
  await pod.fetch(url, { method: "PUT", headers: { "content-type": "text/turtle" }, body });
  const answer = (await store.answers(model)).answers[0] as Answer;
  const latest = await store.saveMarks(made, answer, new Map([[first(model).path, 0]]));
  expect(score(model, latest.values)?.got).toBe(2);
  expect(worthOf({ ...first(model), kind: "node" })).toBe(0);
});

it("keeps a hand-marked question and its value separate from any suggested answer", async () => {
  const { model, made, store, as } = await setup();
  expect(first(model)).toMatchObject({ manual: true, marks: 5, right: ["Private example"] });
  expect(await (await as()(made.url)).text()).not.toContain("Private example");
  const { formFrom } = await import("../src/apps/forms/lib/questions");
  if (!made.source) throw new Error("Expected a saved form");
  const publicModel = formFrom(made.source.dataset, model.shape);
  expect(first(publicModel)).toMatchObject({ manual: true, marks: 5 });
  expect(rightAnswers(first(publicModel))).toEqual([]);
  expect(rightAnswers(publicModel.fields[1] as FieldDescriptor)).toEqual(["Fox"]);
  expect(shapeOf(model).fields[0]).not.toHaveProperty("manual");
  expect((await store.read(made.url)).model).toEqual(model);
  const { manual: _manual, ...again } = first(model);
  const changed = await store.save(made, { ...model, fields: [again, ...model.fields.slice(1)] });
  expect(first(changed.model)).not.toHaveProperty("manual");
  expect(rightAnswers(first(changed.model))).toEqual(["Private example"]);
  expect(score(changed.model, values)).toMatchObject({ got: 2, of: 7 });
  const { quiz: _quiz, ...off } = model;
  expect(first(storable(off))).not.toHaveProperty("manual");
});

it("lets each row and file have a mark without a comparison key", async () => {
  const draft = quiz(
    [
      "ticks",
      "Describe",
      {
        manual: true,
        marks: 3,
        rows: [
          { id: "a", label: "Head" },
          { id: "b", label: "Tail" },
        ],
        options: [literal("Short"), literal("Long")],
      },
    ],
    ["file", "Sketch", { manual: true }],
  );
  expect(unfinished(draft)).toEqual([]);
  expect(changeType(first(draft), "file")).toMatchObject({ manual: true, marks: 3 });
  const wac = createWacPod();
  await wac.ready;
  const { store } = await openForms(wac.session());
  const { model } = await store.create(draft);
  expect(model.fields.map(worthOf)).toEqual([6, 1]);
  expect(cellsOf(first(model)).map(worthOf)).toEqual([3, 3]);
  expect(assessment(model, {})).toMatchObject({ of: 7, pending: 3 });
});

it("counts only completed results in totals and reports unfinished work separately", async () => {
  const { model, store, read, made, question } = await setup();
  const answer = await read();
  expect(assessment(model, answer.values)).toMatchObject({ got: 2, of: 7, pending: 1 });
  expect(score(model, answer.values)).toBeUndefined();
  expect(scores(model, [answer])).toBeUndefined();
  expect(answersCsv(model, [answer])).toContain('"Marks","Out of"');
  expect(answersCsv(model, [answer])).toContain('"","","A long answer"');
  const saved = await store.saveMarks(made, answer, new Map([[question, 0]]));
  expect(score(model, saved.values)).toMatchObject({ got: 2, of: 7 });
  expect(score(model, answer.values)).toBeUndefined();
  expect(scores(model, [saved, answer])).toMatchObject({ average: 2, high: 2, low: 2, of: 7 });
  expect(answersCsv(model, [saved, answer])).toContain('"2","7","A long answer"');
});

it("keeps partial credit and corrections private, including after retries", async () => {
  const { model, store, read, made, question, other, pod, as, reviews, submit, folder } =
    await setup();
  const original = await (await pod.fetch(`${folder}a.ttl`)).text();
  const answer = await read();
  const changes = new Map([
    [question, 3],
    [other, 1],
  ]);
  await store.saveMarks(made, answer, changes);
  await store.saveMarks(made, answer, changes);
  await submit("retry", values, "a");
  const saved = await read();
  expect(saved.urls).toHaveLength(2);
  expect(score(model, saved.values)).toMatchObject({ got: 4, of: 7 });
  expect(saved.values).toEqual(answer.values);
  expect(await (await pod.fetch(`${folder}a.ttl`)).text()).toBe(original);
  expect(await (await pod.fetch(reviews)).text()).not.toMatch(
    /A long answer|Fox|Private example|#response/,
  );
  for (const who of [undefined, BOB]) expect((await as(who)(reviews)).ok).toBe(false);
  await store.saveMarks(made, saved, new Map([[other, null]]));
  expect(score(model, (await read()).values)).toMatchObject({ got: 5, of: 7 });
  await store.saveMarks(made, await read(), new Map([[question, null]]));
  expect(score(model, (await read()).values)).toBeUndefined();
});

it("merges two reviewers' independent marks and compares overlapping decisions", async () => {
  const { store, made, read, model, question, other, session } = await setup();
  const another = (await openForms(session())).store;
  const current = await another.read(made.url);
  const there = (await another.answers(current.model)).answers[0] as Answer;
  const here = await read();
  await Promise.all([
    store.saveMarks(made, here, new Map([[question, 3]])),
    another.saveMarks(current, there, new Map([[other, 0]])),
  ]);
  expect(score(model, (await read()).values)).toMatchObject({ got: 3, of: 7 });
  await expect(another.saveMarks(current, there, new Map([[question, 2]]))).rejects.toBeInstanceOf(
    ReviewConflict,
  );
  await expect(store.saveMarks(made, here, new Map([[other, null]]))).rejects.toBeInstanceOf(
    ReviewConflict,
  );
  const next = await store.saveMarks(made, await read(), new Map([[question, 4]]));
  expect(score(model, next.values)).toMatchObject({ got: 4, of: 7 });
});

it("keeps a review with its answer through reordering and asks for a new mark on a new scale", async () => {
  const { store, made, read, model, question } = await setup();
  const mark = new Map([[question, 5]]);
  const saved = await store.saveMarks(made, await read(), mark);
  const edited = await store.save(made, {
    ...model,
    fields: model.fields.toReversed().map((field, order) => ({ ...field, order })),
  });
  const one = async (model: FormModel) => (await store.answers(model)).answers[0] as Answer;
  expect(score(edited.model, (await one(edited.model)).values)).toMatchObject({ got: 7, of: 7 });
  await expect(store.saveMarks(made, saved, mark)).rejects.toThrow("The quiz has changed");
  const later = await store.save(edited, {
    ...edited.model,
    fields: edited.model.fields.map((field) =>
      field.path === question ? { ...field, marks: 3 } : field,
    ),
  });
  const keep = await one(later.model);
  expect(score(later.model, keep.values)).toBeUndefined();
  expect(
    assessment(later.model, keep.values)?.questions.find(({ field }) => field.path === question),
  ).toMatchObject({ pending: true, of: 3, award: { got: 5, of: 5 } });
  await store.saveMarks(later, keep, new Map([[question, 2]]));
  expect(score(later.model, (await one(later.model)).values)).toMatchObject({ got: 4, of: 5 });
});

it("checks replacements and keeps separate responses with a matching address distinct", async () => {
  const { store, made, read, model, question, submit } = await setup();
  const mark = new Map([[question, 4]]);
  const original = await store.saveMarks(made, await read(), mark);
  await submit("second", { ...values, q_2: "Owl" }, "a");
  const both = await store.answers(model);
  expect(both.answers).toHaveLength(2);
  expect(both.answers.filter(({ values }) => !!score(model, values))).toHaveLength(1);
  await submit("a", { ...values, q_1: "A new thought" });
  await expect(store.saveMarks(made, original, new Map([[question, 1]]))).rejects.toThrow(
    "answer has changed",
  );
  expect((await store.answers(model)).answers.some(({ values }) => score(model, values))).toBe(
    false,
  );
});

it("checks the version of a visible quiz answer even when its size and date stay the same", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-05-01T13:00:00Z") });
  try {
    const { store, made, read, model, question, submit } = await setup();
    await store.saveMarks(made, await read(), new Map([[question, 3]]));
    expect(score(model, (await read()).values)?.got).toBe(5);
    await submit("a", { ...values, q_2: "Owl" });
    const changed = await read();
    expect(changed.values.q_2).toEqual(["Owl"]);
    expect(score(model, changed.values)).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});

it("admits whole decisions only for questions asked in the selected response", async () => {
  const { store, made, read, question, pod, reviews } = await setup();
  const answer = await read();
  for (const changes of [
    new Map([["other", 1]]),
    ...[Number.NaN, 2.5, -1, 6].map((got) => new Map([[question, got]])),
  ])
    await expect(store.saveMarks(made, answer, changes)).rejects.toBeInstanceOf(ReviewError);
  await expect(store.saveMarks(made, { ...answer }, new Map())).rejects.toThrow(
    "Check for new answers",
  );
  expect(pod.has(reviews)).toBe(false);
});

it("keeps a conditional save idempotent when the reply is lost and bounds retries", async () => {
  const { store, made, read, model, question, pod, reviews } = await setup();
  const answer = await read();
  const real = pod.fetch;
  let lose = true;
  let clashes = 0;
  vi.spyOn(pod, "fetch").mockImplementation(async (input, init) => {
    if (
      String(input) === reviews &&
      init?.method === "PUT" &&
      new Headers(init.headers).has("if-match")
    ) {
      if (lose) {
        lose = false;
        await real(input, init);
        throw new TypeError("No reply");
      }
      clashes++;
      return new Response(null, { status: 412 });
    }
    return real(input, init);
  });
  const decision = new Map([[question, 3]]);
  await expect(store.saveMarks(made, answer, decision)).rejects.toThrow();
  const verified = await store.saveMarks(made, answer, decision);
  expect(score(model, verified.values)).toMatchObject({ got: 5, of: 7 });
  await expect(store.saveMarks(made, verified, new Map([[question, 0]]))).rejects.toThrow(
    "changing in another window",
  );
  expect(clashes).toBe(3);
});

it("keeps the previous decisions when the file is full or has no strong version", async () => {
  const { store, read, made, question, pod, reviews } = await setup();
  const before = await store.saveMarks(made, await read(), new Map([[question, 3]]));
  const mark = () => store.saveMarks(made, before, new Map([[question, 2]]));
  vi.mocked(shapes.serialize).mockResolvedValueOnce(" ".repeat(8 * 1024 * 1024 + 1));
  await expect(mark()).rejects.toThrow("too many marks");
  expect((await read()).values).toEqual(before.values);
  expect(score(made.model, (await read()).values)?.got).toBe(5);
  const real = pod.fetch;
  vi.spyOn(pod, "fetch").mockImplementation(async (input, init) => {
    const response = await real(input, init);
    if (String(input) !== reviews) return response;
    const headers = new Headers(response.headers);
    headers.set("etag", 'W/"weak"');
    return new Response(response.body, { status: response.status, headers });
  });
  await expect(mark()).rejects.toThrow("a version");
  expect(score(made.model, (await read()).values)?.got).toBe(5);
});

it("checks a review file's own access before adding any marks", async () => {
  const { session, store, read, question, made, model, as, reviews } = await setup();
  const answer = await read();
  const previous = await store.saveMarks(made, answer, new Map([[question, 3]]));
  const { fetch, webId, storageUrl: root } = session();
  const { failed } = await setGrants(
    [reviews],
    [
      { agent: { type: "webid", id: webId }, role: "manager", inherited: false, source: reviews },
      { agent: { type: "webid", id: BOB }, role: "viewer", inherited: false, source: reviews },
    ],
    { fetch, webId, root, model: "wac", kind: "resource" },
  );
  expect(failed).toEqual([]);
  const view = () => as(BOB)(reviews).then((result) => result.text());
  const seen = await view();
  expect(seen).toContain("ratingValue");
  await expect(store.saveMarks(made, previous, new Map([[question, 1]]))).rejects.toThrow(
    "only you",
  );
  expect((await store.answers(model)).reviewsUnread).toBe(true);
  expect(await view()).toBe(seen);
});

it("leaves unreadable reviews untouched while the original answer remains available", async () => {
  const { store, made, read, model, question, pod, reviews } = await setup();
  const answer = await read();
  await store.saveMarks(made, answer, new Map([[question, 2]]));
  const response = await pod.fetch(made.url);
  const newer = await response.text();
  await pod.fetch(reviews, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: newer,
  });
  const result = await store.answers(model);
  expect(result.reviewsUnread).toBe(true);
  expect(result.answers[0]?.values).toEqual(answer.values);
  expect(assessment(model, (result.answers[0] as Answer).values)).toBeUndefined();
  await expect(store.saveMarks(made, answer, new Map([[question, 3]]))).rejects.toThrow();
  const remove = await store.prepareAnswerDeletion(answer.urls, model, result);
  expect(await remove()).toEqual([reviews]);
  expect(await (await pod.fetch(reviews)).text()).toBe(newer);
});

it("deletes a review only with its last copy and keeps later decisions", async () => {
  const { store, made, read, model, question, pod, reviews, submit } = await setup();
  await store.saveMarks(made, await read(), new Map([[question, 3]]));
  await submit("retry", values, "a");
  const selection = await store.answers(model);
  const copy = (selection.answers[0] as Answer).urls[0] as string;
  const one = await store.prepareAnswerDeletion([copy], model, selection);
  expect(await one()).toEqual([]);
  expect(score(model, (await read()).values)?.got).toBe(5);
  const last = await store.answers(model);
  const both = await store.prepareAnswerDeletion((last.answers[0] as Answer).urls, model, last);
  await store.saveMarks(made, await read(), new Map([[question, 1]]));
  expect(await both()).toEqual([reviews]);
  expect(await (await pod.fetch(reviews)).text()).toContain("ratingValue");
  await submit("a");
  const fresh = await store.answers(model);
  const remove = await store.prepareAnswerDeletion((fresh.answers[0] as Answer).urls, model, fresh);
  expect(await remove()).toEqual([]);
  expect(await (await pod.fetch(reviews)).text()).not.toContain("ratingValue");
});

it("removes private marks with a deleted answer even after the quiz was turned off", async () => {
  const { made, model, store, read, question, reviews, pod } = await setup();
  await store.saveMarks(made, await read(), new Map([[question, 1]]));
  const { quiz: _quiz, ...off } = model;
  const later = await store.save(made, off);
  const selection = await store.answers(later.model);
  const answer = selection.answers[0] as Answer;
  expect(await (await pod.fetch(reviews)).text()).toContain("ratingValue");
  const remove = await store.prepareAnswerDeletion(answer.urls, later.model, selection);
  expect(await remove()).toEqual([]);
  expect(await (await pod.fetch(reviews)).text()).not.toContain("ratingValue");
});

it("reports kept private marks when a former quiz cannot open them before confirmation", async () => {
  const { made, model, store, read, question, reviews, pod } = await setup();
  await store.saveMarks(made, await read(), new Map([[question, 3]]));
  const { quiz: _quiz, ...off } = model;
  const later = await store.save(made, off);
  const selection = await store.answers(later.model);
  const answer = selection.answers[0] as Answer;
  const real = pod.fetch;
  const blocked = vi
    .spyOn(pod, "fetch")
    .mockImplementation(async (input, init) =>
      String(input) === reviews ? new Response(null, { status: 403 }) : real(input, init),
    );
  const remove = await store.prepareAnswerDeletion(answer.urls, later.model, selection);
  blocked.mockRestore();
  expect(await remove()).toEqual([reviews]);
  expect((await store.answers(later.model)).answers).toEqual([]);
  expect(await (await pod.fetch(reviews)).text()).toContain("ratingValue");
});

it("only prepares a private marks file on demand, with a confirmed name and receipt", async () => {
  const { session, store, made, model, read, question, pod, reviews } = await setup();
  const decision = new Map([[question, 4]]);
  const { storage } = await formReader(session());
  const reader = createFormsStore({
    storage,
    formsFolder: store.formsFolder,
    keysFolder: async () => "",
    copiesFolder: async () => "",
  });
  const preview = await reader.answers(model);
  expect(pod.has(reviews)).toBe(false);
  await expect(reader.saveMarks(made, preview.answers[0] as Answer, decision)).rejects.toThrow(
    "private folder",
  );
  const answer = await read();
  const mark = () => store.saveMarks(made, answer, decision);
  const real = pod.fetch;
  let mode = "busy";
  vi.spyOn(pod, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url !== reviews) return real(input, init);
    if (mode === "offline") return new Response(null, { status: 403 });
    if (mode === "busy" && init?.method === "PUT") return new Response(null, { status: 507 });
    if (mode === "absent" && init?.method === "PUT") return new Response(null, { status: 412 });
    if (
      mode === "replaced" &&
      init?.method === "PUT" &&
      new Headers(init.headers).has("if-match")
    ) {
      const result = await real(input, init);
      await real(url, { method: "DELETE" });
      return result;
    }
    return real(input, init);
  });
  await expect(mark()).rejects.toThrow();
  mode = "absent";
  await expect(mark()).rejects.toThrow("open the file");
  mode = "offline";
  expect((await store.answers(model)).reviewsUnread).toBe(true);
  mode = "replaced";
  await expect(mark()).rejects.toBeInstanceOf(ReviewConflict);
});

it("preserves an unrecognised marks file across deletion and does not infer a version for an older entry", async () => {
  for (const legacy of [true, false]) {
    const fixture = await setup();
    const { store, read, made, question, pod, reviews } = fixture;
    await store.saveMarks(made, await read(), new Map([[question, 2]]));
    const copy = (url: string, body: string) =>
      pod.fetch(url, { method: "PUT", headers: { "content-type": "text/turtle" }, body });
    if (!legacy) await copy(reviews, await (await pod.fetch(made.url)).text());
    const gone = await trashForm(fixture, made);
    if (!gone.stored.source) throw new Error("Expected the saved shape");
    if (legacy)
      await copy(made.url, await shapes.serialize(new Store([...gone.stored.source.dataset])));
    const kept: string[] = [];
    await eraseForm(fixture, gone.stored, (urls) => kept.push(...urls));
    expect(kept).toContain(reviews);
    expect(pod.has(reviews)).toBe(true);
  }
});

it("finishes deleting an answer even if another window already cleared its marks", async () => {
  for (const deleted of [true, false]) {
    const { store, read, made, model, question, pod, reviews } = await setup();
    const saved = await store.saveMarks(made, await read(), new Map([[question, 3]]));
    const selected = await store.answers(model);
    const remove = await store.prepareAnswerDeletion(saved.urls, model, selected);
    if (deleted) await pod.fetch(reviews, { method: "DELETE" });
    else await store.saveMarks(made, saved, new Map([[question, null]]));
    expect(await remove()).toEqual([]);
    expect(pod.has(reviews)).toBe(!deleted);
  }
});

it("keeps private marks when a selection comes from another view", async () => {
  const { store, read, made, model, question, pod, reviews } = await setup();
  await store.saveMarks(made, await read(), new Map([[question, 3]]));
  const selection = await store.answers(model);
  const copy = { ...selection, answers: selection.answers.map((answer) => ({ ...answer })) };
  const remove = await store.prepareAnswerDeletion((copy.answers[0] as Answer).urls, model, copy);
  expect(await remove()).toEqual([]);
  expect(await (await pod.fetch(reviews)).text()).toContain("ratingValue");
});

it("keeps a review through Trash and includes its recorded version in permanent deletion", async () => {
  const fixture = await setup();
  const { store, made, read, model, question, pod, reviews } = fixture;
  const answer = await read();
  await store.saveMarks(made, answer, new Map([[question, 3]]));
  const gone = await trashForm(fixture, made);
  expect(pod.has(reviews)).toBe(true);
  await expect(store.saveMarks(made, answer, new Map([[question, 5]]))).rejects.toThrow(
    "quiz has changed",
  );
  const restored = await restoreForm(fixture, gone.stored);
  expect(score(model, (await read()).values)?.got).toBe(5);
  const later = await trashForm(fixture, restored.stored);
  await eraseForm(fixture, later.stored);
  expect(pod.has(reviews)).toBe(false);
});
