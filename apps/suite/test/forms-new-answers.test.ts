// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import dns from "node:dns/promises";
import { syncBuiltinESMExports } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answerTexts, toValues } from "../src/apps/forms/lib/answers";
import { createAnswerNotices } from "../src/apps/forms/lib/data/answer-notices";
import { openForms } from "../src/apps/forms/lib/data/open-store";
import { writeAnswer } from "../src/apps/forms/lib/data/store";
import { answersToSheets } from "../src/apps/forms/lib/data/to-sheets";
import { answersFolder, formDocument } from "../src/apps/forms/lib/form-url";
import {
  followForm,
  forgetForm,
  markSeen,
  noteForm,
  readNotes,
} from "../src/apps/forms/lib/new-answers";
import {
  asked,
  type FieldDescriptor,
  type FormModel,
  otherKey,
} from "../src/apps/forms/lib/questions";
import { buildForm, templates } from "../src/apps/forms/lib/templates";
import { createWorkbookService } from "../src/apps/sheets/lib/workbook";
import { appFolderFetch } from "../src/lib/app-folder";
import { decodeRef } from "../src/lib/refs";
import { allowDeviceWrites, discardUnsavedKeys } from "../src/lib/session/device-storage";
import { ALICE, createWacPod } from "./forms-pod";

beforeEach(() => {
  vi.spyOn(dns, "lookup").mockResolvedValue([{ address: "93.184.215.14", family: 4 }] as never);
  syncBuiltinESMExports();
});
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});
const SHAPE = "https://pod.example/alice/forms/a.ttl#form";
const signal = new AbortController().signal;

async function setup() {
  const wac = createWacPod();
  await wac.ready;
  const session = wac.session();
  const library = await openForms(session);
  const make = async (label: string) =>
    (
      await library.store.create(
        buildForm("https://x.example/new.ttl#form", { label }, [["text", "Name"]]),
      )
    ).model;
  const answer = async (form: FormModel, name: string, words: string) => {
    const url = `${answersFolder(form.shape)}${name}.ttl`;
    const key = asked(form)[0]?.key as string;
    const { body } = await writeAnswer(form, `${url}#it`, toValues(form, { [key]: words }));
    await wac.pod.fetch(url, { method: "PUT", headers: { "content-type": "text/turtle" }, body });
  };
  return { ...wac, ...library, session, make, answer };
}

describe("noting what the author has seen", () => {
  const about = { title: "Tea", open: true };
  it("calls nothing new the first time, and what arrives later new until it is looked at", () => {
    expect(noteForm(ALICE, SHAPE, about, [1, 5, 3])).toBe(0);
    expect(noteForm(ALICE, SHAPE, about, [1, 5, 3, 8, 9])).toBe(2);
    markSeen(ALICE, SHAPE, [9, 1]);
    expect(noteForm(ALICE, SHAPE, about, [1, 5, 3, 8, 9])).toBe(0);
    // An older page has nothing later, and a form never noted has nothing to update.
    markSeen(ALICE, SHAPE, [2]);
    markSeen(ALICE, `${SHAPE}2`, [2]);
    expect(readNotes(ALICE)).toEqual({ [SHAPE]: { ...about, seen: 9 } });
    forgetForm(ALICE, SHAPE);
    forgetForm(ALICE, SHAPE);
    expect(readNotes(ALICE)).toEqual({});
  });
  it("follows a form from when it is opened, under its own title", () => {
    const model = { ...buildForm(SHAPE, { label: "Tea" }, []), shape: SHAPE };
    const { label: _label, ...untitled } = model;
    followForm(ALICE, { model });
    followForm(ALICE, { model, access: { status: "closed" } });
    expect(readNotes(ALICE)).toEqual({});
    const open = { status: "open", audience: { kind: "anyone" } } as const;
    followForm(ALICE, { model, access: open });
    expect(readNotes(ALICE)[SHAPE]).toEqual({ title: "Tea", open: true, seen: 0 });
    const kept = localStorage.getItem(`forms:seen:${ALICE}`);
    followForm(ALICE, { model, access: "unknown" });
    expect(localStorage.getItem(`forms:seen:${ALICE}`)).toBe(kept);
    followForm(ALICE, { model: untitled });
    expect(readNotes(ALICE)[SHAPE]?.title).toBe("Untitled form");
    followForm(ALICE, { model, access: { status: "closed" } });
    expect(readNotes(ALICE)[SHAPE]).toEqual({ title: "Tea", open: false, seen: 0 });
    // Answers that were there before it was followed are not news.
    forgetForm(ALICE, SHAPE);
    followForm(ALICE, { model, access: open, answers: 3 });
    expect(readNotes(ALICE)[SHAPE]?.seen).toBeGreaterThan(0);
  });
  it("keeps the open forms when there are many", () => {
    noteForm(ALICE, SHAPE, about, []);
    for (let index = 0; index < 30; index++)
      noteForm(ALICE, `${SHAPE}${index}`, { title: "Old", open: false }, []);
    expect(Object.keys(readNotes(ALICE))).toHaveLength(20);
    expect(readNotes(ALICE)).toHaveProperty([SHAPE]);
  });
  it("ignores what it can't read, and writes nothing after sign-out", () => {
    localStorage.setItem(`forms:seen:${ALICE}`, "[");
    expect(readNotes(ALICE)).toEqual({});
    localStorage.setItem(`forms:seen:${ALICE}`, `{"${SHAPE}":null,"b":{"seen":"1","title":"x"}}`);
    expect(readNotes(ALICE)).toEqual({});
    localStorage.clear();
    discardUnsavedKeys(ALICE);
    noteForm(ALICE, SHAPE, about, []);
    expect(localStorage).toHaveLength(0);
    allowDeviceWrites({ webId: ALICE });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    expect(noteForm(ALICE, SHAPE, about, [])).toBe(0);
  });
});

describe("telling the author about new answers", () => {
  it("names the form and how many, and nothing that anyone wrote", async () => {
    const { session, make, answer, store, requests } = await setup();
    const notices = createAnswerNotices(session);
    // Somebody with no open form costs no request.
    requests.length = 0;
    expect(await notices.list(signal)).toEqual([]);
    expect(requests).toEqual([]);

    const tea = await make("Tea");
    const cake = await make("Cake");
    const old = await make("Old");
    for (const form of [tea, cake])
      noteForm(ALICE, form.shape, { title: form.label as string, open: true }, []);
    noteForm(ALICE, old.shape, { title: "Old", open: false }, []);
    noteForm(ALICE, "https://else.example/a.ttl#form", { title: "Else", open: true }, []);
    expect(await notices.list(signal)).toEqual([]);

    await answer(tea, "one", "a rude title");
    requests.length = 0;
    const [first, ...none] = await notices.list(signal);
    expect(none).toEqual([]);
    expect(first).toMatchObject({
      kind: "system",
      app: "forms",
      title: "A new answer to “Tea”",
      target: { id: formDocument(tea.shape), title: "Tea" },
      read: false,
    });
    expect(first?.href).toMatch(/^\/forms\?form=.*&view=answers$/);
    expect(JSON.stringify(first)).not.toContain("rude");
    expect(requests.some(({ url }) => url.endsWith("one.ttl"))).toBe(false);
    expect(requests.some(({ url }) => url.startsWith("https://else.example"))).toBe(false);

    await answer(tea, "two", "b");
    const [both] = await notices.list(signal);
    expect(both?.title).toBe("2 new answers to “Tea”");
    markSeen(ALICE, tea.shape, await store.arrivals(tea.shape));
    expect(await notices.list(signal)).toEqual([]);
  });
  it("tries again after a storage that didn't open, and passes over a folder it can't list", async () => {
    const { session, make, answer } = await setup();
    const tea = await make("Tea");
    noteForm(ALICE, tea.shape, { title: "Tea", open: true }, []);
    noteForm(ALICE, `${tea.shape.replace("#form", "")}/x#form`, { title: "Odd", open: true }, []);
    await answer(tea, "one", "a");
    let broken = true;
    const notices = createAnswerNotices({
      ...session,
      get storageUrl() {
        return session.storageUrl;
      },
      fetch: (async (input, init) => {
        if (broken) throw new Error("offline");
        return session.fetch(input, init);
      }) as typeof fetch,
    });
    await notices.list(signal).catch(() => undefined);
    broken = false;
    await vi.waitFor(async () => expect(await notices.list(signal)).toHaveLength(1));
    const stopped = AbortSignal.abort();
    await expect(notices.list(stopped)).rejects.toThrow();
  });
});

it("keeps “Other” and who is asked a section when a form is saved and read back", async () => {
  const { store, pod } = await setup();
  const template = templates.find(({ id }) => id === "rsvp") ?? templates[1];
  const { model, url } = await store.create(
    (template as (typeof templates)[number]).build("https://x.example/new.ttl#form"),
  );
  const again = (await store.read(url)).model;
  expect(again).toEqual(model);
  const [, coming, , diet] = asked(again);
  expect(diet?.other).toBe(true);
  const { path, answers } = again.groups[0]?.askedIf ?? { path: "", answers: [] };
  expect(path).toBe(coming?.path);
  expect(new Set(answers)).toEqual(new Set(["Yes", "Not sure yet"]));
  // An answer keeps the words beside "Other", and is read back with them.
  const values = toValues(again, {
    [asked(again)[0]?.key as string]: "Robin",
    [coming?.key as string]: "Yes",
    [diet?.key as string]: ["Nuts", "Other"],
    [otherKey(diet as FieldDescriptor)]: "Celery",
  });
  const at = `${answersFolder(again.shape)}a.ttl#it`;
  const { body } = await writeAnswer(again, at, values);
  await pod.fetch(at, { method: "PUT", headers: { "content-type": "text/turtle" }, body });
  const { answers: read } = await store.answers(again);
  expect(read.map(({ values }) => answerTexts(diet as FieldDescriptor, values).sort())).toEqual([
    ["Celery", "Nuts"],
  ]);
});

it("makes a private spreadsheet of the answers, as people wrote them", async () => {
  const { session, make, answer, store, as } = await setup();
  const { label: _label, ...tea } = await make("Tea");
  await answer(tea, "one", "=1+1");
  const { answers } = await store.answers(tea);
  const href = await answersToSheets(session, tea, answers);
  expect(href).toMatch(/^\/sheets\/s\//);
  const container = decodeRef(href.split("/").at(-1) as string) as string;
  expect((await as()(container)).ok).toBe(false);
  const { snapshot } = await createWorkbookService({
    fetch: appFolderFetch(session, "sheets"),
    podRoot: session.storageUrl,
    webId: session.webId,
  }).open(container);
  expect(snapshot.name).toBe("Untitled form (answers)");
  // A value, never a formula: anyone can send an answer.
  expect(JSON.stringify(snapshot)).toContain('"v":"=1+1"');
  expect(JSON.stringify(snapshot)).not.toContain('"f":');
});
