// AUTHORED-BY Claude Opus 5.5
// sst-vpfm: the knowledge view reads, parses and projects a local export in a Web Worker, so a
// 16 MiB file never blocks the UI thread. Where no Worker exists it parses on the calling thread.
import { readFile } from "node:fs/promises";
import { afterEach, expect, it, vi } from "vitest";
import {
  type KnowledgeParseResult,
  parseKnowledgeFile,
} from "../src/apps/health/lib/knowledge/parse";
import { parseKnowledgeInWorker } from "../src/apps/health/lib/knowledge/parse-client";
import {
  MAX_KNOWLEDGE_FACTS,
  MAX_KNOWLEDGE_FILE_BYTES,
} from "../src/apps/health/lib/knowledge/view-model";

const inflate = vi.hoisted(() => ({ on: false }));
vi.mock("@jeswr/pkg-health", async (original) => {
  const actual = await original<typeof import("@jeswr/pkg-health")>();
  return {
    ...actual,
    projectHealthFacts: (...args: Parameters<typeof actual.projectHealthFacts>) => {
      const view = actual.projectHealthFacts(...args);
      return inflate.on
        ? { ...view, facts: Array.from({ length: MAX_KNOWLEDGE_FACTS + 1 }, () => view.facts[0]) }
        : view;
    },
  };
});
afterEach(() => {
  inflate.on = false;
  vi.unstubAllGlobals();
  vi.resetModules();
});

const owner = "https://example.org/people/robin#me";
const fixture = async () =>
  new File(
    [await readFile(new URL("../e2e/health/fixtures/knowledge.trig", import.meta.url), "utf8")],
    "knowledge.trig",
  );
const tooLarge = () => {
  const file = new File(["x"], "huge.trig");
  Object.defineProperty(file, "size", { value: MAX_KNOWLEDGE_FILE_BYTES + 1 });
  return file;
};

it("parses an export into a structured-clone safe view, and refuses without values", async () => {
  const result = await parseKnowledgeFile({ file: await fixture(), owner });
  if (!result.ok) throw new Error("expected a view");
  expect(result.view.facts).toHaveLength(3);
  // The result crosses the worker boundary by structured clone; fact identity holds within it.
  const cloned = structuredClone(result);
  expect(cloned).toEqual(result);
  const [first] = cloned.view.facts;
  expect(Object.values(cloned.view.byKind).flat()).toContain(first);
  const text = vi.fn(() => Promise.resolve(""));
  expect(await parseKnowledgeFile({ file: Object.assign(tooLarge(), { text }), owner })).toEqual({
    ok: false,
    reason: "too-large",
  });
  expect(text).not.toHaveBeenCalled();
  expect(await parseKnowledgeFile({ file: await fixture(), owner: "urn:x" })).toEqual({
    ok: false,
    reason: "failed",
  });
  inflate.on = true;
  expect(await parseKnowledgeFile({ file: await fixture(), owner })).toEqual({
    ok: false,
    reason: "too-many",
  });
});

it("the worker posts the parse result for the file it is sent", async () => {
  const context = {
    postMessage: vi.fn(),
    onmessage: null as null | ((event: MessageEvent) => Promise<void>),
  };
  vi.stubGlobal("self", context);
  await import("../src/apps/health/lib/knowledge/parse.worker");
  await context.onmessage?.(new MessageEvent("message", { data: { file: tooLarge(), owner } }));
  expect(context.postMessage).toHaveBeenLastCalledWith({ ok: false, reason: "too-large" });
});

class FakeWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminate = vi.fn();
  posted: unknown[] = [];
  postMessage(message: unknown) {
    this.posted.push(message);
  }
}

it("hands the file to a worker and resolves with its answer, ending the worker", async () => {
  const worker = new FakeWorker();
  const file = await fixture();
  const pending = parseKnowledgeInWorker(
    file,
    owner,
    new AbortController().signal,
    () => worker as unknown as Worker,
  );
  expect(worker.posted).toEqual([{ file, owner }]);
  const answer: KnowledgeParseResult = { ok: false, reason: "too-many" };
  worker.onmessage?.(new MessageEvent("message", { data: answer }));
  expect(await pending).toBe(answer);
  expect(worker.terminate).toHaveBeenCalledOnce();
});

it("gives `failed` when the worker cannot start, crashes, cannot clone, or is cancelled", async () => {
  const failed = { ok: false, reason: "failed" };
  const signal = () => new AbortController().signal;
  expect(
    await parseKnowledgeInWorker(new Blob(), owner, signal(), () => {
      throw new Error("CSP");
    }),
  ).toEqual(failed);
  for (const end of ["onerror", "onmessageerror"] as const) {
    const worker = new FakeWorker();
    const pending = parseKnowledgeInWorker(
      new Blob(),
      owner,
      signal(),
      () => worker as unknown as Worker,
    );
    worker[end]?.();
    expect(await pending).toEqual(failed);
    expect(worker.terminate).toHaveBeenCalledOnce();
  }
  const early = new FakeWorker();
  expect(
    await parseKnowledgeInWorker(
      new Blob(),
      owner,
      AbortSignal.abort(),
      () => early as unknown as Worker,
    ),
  ).toEqual(failed);
  expect(early.posted).toEqual([]);
  expect(early.terminate).toHaveBeenCalledOnce();
  const late = new FakeWorker();
  const controller = new AbortController();
  const pending = parseKnowledgeInWorker(
    new Blob(),
    owner,
    controller.signal,
    () => late as unknown as Worker,
  );
  controller.abort();
  expect(await pending).toEqual(failed);
  expect(late.terminate).toHaveBeenCalledOnce();
});

it("parses on the calling thread where no Worker exists, and uses one where it does", async () => {
  // jsdom and Node have no Worker, so the default is the calling-thread fallback.
  expect(await parseKnowledgeInWorker(tooLarge(), owner, new AbortController().signal)).toEqual({
    ok: false,
    reason: "too-large",
  });
  const created: unknown[] = [];
  vi.stubGlobal(
    "Worker",
    class extends FakeWorker {
      constructor(url: URL) {
        super();
        created.push(url);
      }
    },
  );
  const client = await import("../src/apps/health/lib/knowledge/parse-client");
  const factory = client.defaultKnowledgeWorker;
  if (!factory) throw new Error("expected a worker factory");
  factory();
  expect(String(created[0])).toMatch(/parse\.worker\.ts$/);
});
