// AUTHORED-BY GPT-6.3 Astra
// @vitest-environment jsdom
import dns from "node:dns/promises";
import { syncBuiltinESMExports } from "node:module";
import type { IWorkbookData } from "@univerjs/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { formReader, openForms } from "../src/apps/forms/lib/data/open-store";
import {
  ANSWERS_PER_PAGE,
  createFormsStore,
  MAX_ANSWER_BYTES,
  writeAnswer,
} from "../src/apps/forms/lib/data/store";
import { answersFolder } from "../src/apps/forms/lib/form-url";
import { asked } from "../src/apps/forms/lib/questions";
import { buildForm } from "../src/apps/forms/lib/templates";
import { answersWorkbook } from "../src/apps/forms/state/answers-workbook";
import { decodeRef } from "../src/lib/refs";
import { createWacPod } from "./forms-pod";

beforeEach(() => {
  vi.spyOn(dns, "lookup").mockResolvedValue([{ address: "93.184.215.14", family: 4 }] as never);
  syncBuiltinESMExports();
});
afterEach(() => {
  vi.restoreAllMocks();
  syncBuiltinESMExports();
});
async function received() {
  const wac = createWacPod();
  await wac.ready;
  const session = wac.session();
  const { store, access } = await openForms(session);
  const form = await store.create(
    buildForm("https://x.example/new.ttl#form", { label: "Orders" }, [
      ["text", "Code"],
      ["text", "Note"],
      ["text", "Reference"],
    ]),
  );
  await access.open(form.model.shape, { kind: "anyone" });
  const answer = async (name: string, values: string[]) => {
    const url = `${answersFolder(form.model.shape) + name}.ttl`;
    const { body } = await writeAnswer(
      form.model,
      `${url}#it`,
      Object.fromEntries(asked(form.model).map((field, i) => [field.key, [values[i] ?? ""]])),
    );
    await wac.pod.fetch(url, { method: "PUT", headers: { "content-type": "text/turtle" }, body });
  };
  await answer("first", ["00042", "=1+1", "12345"]);
  const { answers } = await store.answers(form.model);
  const link = await answersWorkbook(session, form.model, answers);
  const container = decodeRef(link.slice("/sheets/s/".length));
  const book = (await (await wac.pod.fetch(`${container}workbook.json`)).json()) as IWorkbookData;
  return { ...wac, session, store, form, answer, book, container };
}

it("preserves every answer as literal text with a local form name for refresh", async () => {
  const { book, store, form, container } = await received();
  expect(container).toMatch(/\/sheets\/[\da-f-]{36}\/$/);
  const sheet = book.sheets[book.sheetOrder[0] as string];
  const row = sheet?.cellData?.[1];
  expect(row?.[2]).toMatchObject({ v: "00042", t: 1 });
  expect(row?.[3]).toMatchObject({ v: "=1+1", t: 1 });
  expect(row?.[3]).not.toHaveProperty("f");
  expect(row?.[4]).toMatchObject({ v: "12345", t: 1 });
  expect(sheet?.custom).toEqual({
    formAnswers: { version: 1, file: form.url.slice(store.formsFolder.length) },
  });
  expect(JSON.stringify(book)).not.toContain(store.formsFolder);
}, 20000);

it("reads the choices and previews answers without setting up folders on a pod", async () => {
  const { session, form, requests, store } = await received();
  const { render, fireEvent } = await import("@testing-library/react");
  const { createElement } = await import("react");
  const { FormAnswersDialog } = await import("../src/apps/sheets/components/form-answers-dialog");
  requests.length = 0;
  const fresh = { ...session, fetch: session.fetch.bind(undefined) };
  // Account discovery asks OPTIONS on the root once. The picker and preview
  // should then need only GET and HEAD, without creating any folders.
  await formReader(fresh);
  expect(
    requests
      .filter(({ method }) => method !== "GET" && method !== "HEAD")
      .map(({ url, method }) => [url, method]),
  ).toEqual([[session.storageUrl, "OPTIONS"]]);
  requests.length = 0;
  const view = render(
    createElement(FormAnswersDialog, {
      session: fresh,
      blocked: false,
      initialFile: undefined,
      engine: { snapshot: () => ({ sheets: {} }) } as never,
      close: vi.fn(),
    }),
  );
  try {
    const picker = await view.findByRole("combobox", { name: "Choose a form" }, { timeout: 5000 });
    expect(
      requests
        .filter(({ method }) => method !== "GET" && method !== "HEAD")
        .map(({ url, method }) => [url, method]),
    ).toEqual([]);
    expect(requests.some(({ url }) => url.includes("-answers/") || url.includes("/marks/"))).toBe(
      false,
    );
    requests.length = 0;
    fireEvent.change(picker, { target: { value: form.url.slice(store.formsFolder.length) } });
    await view.findByText("1 answer", {}, { timeout: 5000 });
    expect(requests.some(({ url }) => url.includes("-answers/"))).toBe(true);
    expect(
      requests
        .filter(({ method }) => method !== "GET" && method !== "HEAD")
        .map(({ url, method }) => [url, method]),
    ).toEqual([]);
  } finally {
    view.unmount();
  }
}, 20000);

it("reads an updated table without writing to the workbook or following a supplied link", async () => {
  const { answer, book, store, container, requests } = await received();
  const { answerSource, readFormAnswers } = await import("../src/apps/sheets/lib/form-answers");
  const source = answerSource(book as never, "sheet1");
  if (!source) throw new Error("Missing source");
  const long = `${"Words ".repeat(900)}end`;
  await answer("second", [long, "+cmd", "0000001"]);
  requests.length = 0;
  const result = await readFormAnswers(store, source);
  expect(result.count).toBe(2);
  expect(JSON.stringify(result.snapshot)).toContain(long);
  expect(requests.some((request) => request.url.startsWith(container))).toBe(false);
  expect(requests.every((request) => ["GET", "HEAD"].includes(request.method))).toBe(true);
  requests.length = 0;
  for (const file of [
    "../else.ttl",
    "%2e%2e/x.ttl",
    "https://other.example/form.ttl",
    "abc.ttl?x",
    "",
    "abc/def.ttl",
    "a.ttl#form",
    "x\\other.ttl",
  ]) {
    await expect(readFormAnswers(store, file)).rejects.toThrow();
    expect(
      answerSource({ sheets: { s: { custom: { formAnswers: { version: 1, file } } } } }, "s"),
    ).toBeUndefined();
  }
  expect(requests).toEqual([]);
}, 20000);

it("reads every page only while the list is stable and counts skipped entries once", async () => {
  const { readFormAnswers } = await import("../src/apps/sheets/lib/form-answers");
  const formsFolder = "https://pod.example/forms/";
  const file = "event.ttl";
  const model = buildForm(`${formsFolder + file}#form`, { label: "Event" }, [
    ["text", "Reference"],
  ]);
  const sent = new Date("2026-07-03T12:00:00Z");
  const page = (index: number) => ({
    page: index,
    pages: 2,
    total: 2,
    newest: sent,
    answers: [{ urls: [`answer${index}`], values: {}, sent, sender: undefined }],
    unreadable: ["file"],
  });
  const answers = vi.fn(async (_form: unknown, index = 0) => page(index));
  const store = {
    formsFolder,
    read: vi.fn(async () => ({ model })),
    answers,
  } as unknown as import("../src/apps/forms/lib/data/store").FormsStore;
  expect(await readFormAnswers(store, file)).toMatchObject({ count: 2, skipped: 1 });
  for (const change of [
    { total: 3 },
    { newest: new Date(0) },
    { pages: 1 },
    { page: 0 },
    { answers: page(0).answers },
  ]) {
    answers.mockImplementation(async (_form, index = 0) =>
      index ? { ...page(index), ...change } : page(0),
    );
    await expect(readFormAnswers(store, file)).rejects.toThrow(/changed/);
  }
  const alreadyClosed = new AbortController();
  alreadyClosed.abort();
  const reads = answers.mock.calls.length;
  await expect(readFormAnswers(store, file, alreadyClosed.signal)).rejects.toThrow();
  expect(answers).toHaveBeenCalledTimes(reads);
});

it("counts an identical retry once across pages and keeps separate submissions with matching text", async () => {
  const { readFormAnswers } = await import("../src/apps/sheets/lib/form-answers");
  const {
    form,
    store: { formsFolder },
  } = await received();
  const { model } = form;
  const code = asked(model)[0];
  if (!code) throw new Error("Expected a question");
  const folder = answersFolder(model.shape);
  const entries: { kind: string; url: string; modified: Date }[] = [];
  const files = new Map<string, Awaited<ReturnType<typeof writeAnswer>>["graph"]>();
  const add = async (name: string, value: string, sender?: string) => {
    const url = `${folder}${entries.length}.ttl`;
    const subject = `${folder}${name}.ttl#it`;
    const { graph } = await writeAnswer(model, subject, { [code.key]: [value] }, sender);
    files.set(url, graph);
    entries.push({ kind: "resource", url, modified: new Date(2_000_000 - entries.length * 1000) });
  };
  for (let i = 0; i < ANSWERS_PER_PAGE - 1; i++) await add(String(i), "Same text");
  await add("order", "Requested");
  await add("order", "Requested");
  const storage = {
    async *listAll() {
      yield* entries;
    },
    readRdf: async (url: string) => ({ dataset: files.get(url) }),
  };
  const { answers } = createFormsStore({
    storage: storage as never,
    formsFolder,
    copiesFolder: async () => "",
    keysFolder: async () => "",
  });
  const read = () =>
    readFormAnswers(
      { answers, formsFolder, read: async () => form },
      form.url.slice(formsFolder.length),
    );
  const preview = await read();
  expect(preview.count).toBe(ANSWERS_PER_PAGE);
  const data = (preview.snapshot as unknown as IWorkbookData).sheets.sheet1?.cellData;
  expect(data?.[ANSWERS_PER_PAGE]?.[2]?.v).toBe("Requested");
  expect(data?.[ANSWERS_PER_PAGE]?.[0]?.v).toBe("1970-01-01 00:25:01");
  expect(data?.[ANSWERS_PER_PAGE + 1]).toBeUndefined();
  expect(JSON.stringify(preview.snapshot)).not.toContain(folder);
  await add("order", "Another request");
  await add("order", "Requested", "https://sender.example/#me");
  expect((await read()).count).toBe(ANSWERS_PER_PAGE + 2);
}, 20000);

it("requires a private destination before creating an answers workbook", async () => {
  const { session, form, store, requests } = await received();
  const { answers } = await store.answers(form.model);
  const audience = vi.spyOn(await import("../src/lib/folder-access"), "readAudience");
  const { PrivateContainerError } = await import("../src/lib/private-container-error");
  requests.length = 0;
  for (const state of [{ state: "unknown" }, { state: "wider", readers: "anyone" }] as const) {
    audience.mockResolvedValue(state);
    await expect(answersWorkbook(session, form.model, answers)).rejects.toBeInstanceOf(
      PrivateContainerError,
    );
  }
  expect(requests.filter(({ method }) => method !== "GET" && method !== "HEAD")).toEqual([]);
}, 20000);

it("stops if an answer disappears while its page is being read", async () => {
  const { readFormAnswers } = await import("../src/apps/sheets/lib/form-answers");
  const formsFolder = "https://pod.example/forms/";
  const file = "answers.ttl";
  const model = buildForm(`${formsFolder + file}#form`, { label: "Requests" }, [["text", "Place"]]);
  const store = {
    formsFolder,
    read: async () => ({ model }),
    answers: async () => ({
      page: 0,
      pages: 1,
      total: 2,
      answers: [{ urls: ["received"], values: {} }],
      unreadable: [],
    }),
  };
  await expect(readFormAnswers(store as never, file)).rejects.toThrow(/changed/);
});

it("keeps long answers, unverified names, ticks, files and other choices as data", async () => {
  const { answerSnapshot } = await import("../src/apps/sheets/lib/form-answers");
  const { OTHER, otherKey } = await import("../src/apps/forms/lib/questions");
  const folder = "https://pod.example/forms/";
  const model = buildForm(`${folder}event.ttl#form`, { label: "Requests" }, [
    ["text", "Words"],
    ["text", "Confirmed"],
    ["text", "Files"],
    ["text", "Options"],
    ["text", "Number"],
  ]);
  const [words, tick, files, options, number] = asked(model);
  if (!words || !tick || !files || !options || !number) throw new Error("Questions missing");
  Object.assign(options, { other: true, options: [{ value: "tea", label: "Tea" }] });
  Object.assign(files, { files: true });
  const long = `=SUM(1,1)${"a".repeat(5100)}`;
  const answer = {
    urls: ["1"],
    sender: "=2+2",
    sent: new Date("2026-08-07T09:31:12Z"),
    values: {
      [words.key]: long,
      [tick.key]: true,
      [files.key]: ["file", "gone"],
      [options.key]: ["tea", OTHER],
      [otherKey(options)]: "Coffee",
      [number.key]: 12.5,
    },
    files: new Map([["file", "=receipt.csv"]]),
  };
  const snapshot = answerSnapshot(folder, model, [answer], "Results") as unknown as IWorkbookData;
  const row = snapshot.sheets.sheet1?.cellData?.[1];
  if (!row) throw new Error("Missing answer row");
  const cells = Object.keys(row).map((column) => row[Number(column)]);
  expect(cells.map((cell) => cell?.v)).toEqual([
    "2026-08-07 09:31:12",
    "=2+2",
    long,
    "Yes",
    "=receipt.csv; A file that is no longer here",
    "Tea; Coffee",
    12.5,
  ]);
  expect(row?.[6]).toMatchObject({ t: 2, v: 12.5 });
  expect(cells.some((cell) => cell?.f)).toBe(false);
});

it("checks for disappearing answers even alongside files too large to open", async () => {
  const { session, form, pod, answer } = await received();
  const { readFormAnswers } = await import("../src/apps/sheets/lib/form-answers");
  const folder = answersFolder(form.model.shape);
  await answer("later", ["00043", "Words", "1234"]);
  await pod.fetch(`${folder}large.ttl`, {
    method: "PUT",
    headers: { "content-type": "text/plain" },
    body: "a".repeat(MAX_ANSWER_BYTES + 1),
  });
  const { store } = await openForms({
    ...session,
    fetch: (async (input, init) =>
      String(input) === `${folder}later.ttl`
        ? new Response(null, { status: 404 })
        : session.fetch(input, init)) as typeof fetch,
  });
  const file = form.url.slice(store.formsFolder.length);
  await expect(readFormAnswers(store, file)).rejects.toThrow(/changed/);
}, 20000);

it("rechecks the destination before making any copy of a private answers workbook", async () => {
  const { session, requests, container } = await received();
  const { renderHook } = await import("@testing-library/react");
  const { createElement } = await import("react");
  const { useWorkbookService, WorkbookServiceProvider } = await import(
    "../src/apps/sheets/state/service"
  );
  const { PrivateContainerError } = await import("../src/lib/private-container-error");
  const audience = vi.spyOn(await import("../src/lib/folder-access"), "readAudience");
  const page = renderHook(() => useWorkbookService(), {
    wrapper: ({ children }) => createElement(WorkbookServiceProvider, { session, children }),
  });
  try {
    const service = page.result.current;
    const data = await service.open(container);
    audience.mockResolvedValue({ state: "wider", readers: "others" });
    requests.length = 0;
    await expect(service.copy(container, "Second table")).rejects.toBeInstanceOf(
      PrivateContainerError,
    );
    await expect(
      service.create({ title: "Current cells", snapshot: data.snapshot, copy: true }),
    ).rejects.toBeInstanceOf(PrivateContainerError);
    expect(requests.filter(({ method }) => method !== "HEAD" && method !== "GET")).toEqual([]);
    audience.mockResolvedValue({ state: "private" });
    const next = await service.copy(container, "Third table");
    expect(next.container).toMatch(/\/sheets\/[\da-f-]{36}\/$/);
    expect(JSON.stringify(next.snapshot)).toContain("00042");
  } finally {
    page.unmount();
  }
}, 30000);
