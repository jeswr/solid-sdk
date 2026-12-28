// AUTHORED-BY Claude Opus 5.6
/** A PDF is read off the page's thread, and given up when it takes too long. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readPdf } from "../src/apps/drive/lib/find/pdf-reader";

const worker = {
  onmessage: undefined as ((event: { data: unknown }) => void) | undefined,
  onerror: undefined as (() => void) | undefined,
  onmessageerror: undefined as (() => void) | undefined,
  postMessage: vi.fn(),
  terminate: vi.fn(),
};
const make = () => worker as unknown as Worker;
const unread = { text: "", complete: false };
const failed = { ...unread, retry: true };
const words = { text: "lease", complete: true };
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

it("hands the file over once the worker is there, and takes its answer", async () => {
  const bytes = new ArrayBuffer(4);
  const reading = readPdf(bytes, 10, make);
  expect(worker.postMessage).not.toHaveBeenCalled();
  worker.onmessage?.({ data: "ready" });
  expect(worker.postMessage).toHaveBeenCalledWith({ bytes, limit: 10 }, [bytes]);
  worker.onmessage?.({ data: words });
  expect(await reading).toEqual(words);
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it("stops a file that never ends, but waits longer for the script itself", async () => {
  const reading = readPdf(new ArrayBuffer(4), 10, make);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(worker.terminate).not.toHaveBeenCalled();
  worker.onmessage?.({ data: "ready" });
  await vi.advanceTimersByTimeAsync(4_000);
  expect(await reading).toEqual(unread);
  expect(worker.terminate).toHaveBeenCalledOnce();
});

it.each(["onerror", "onmessageerror"] as const)("gives no words after %s", async (event) => {
  const reading = readPdf(new ArrayBuffer(4), 10, make);
  worker[event]?.();
  expect(await reading).toEqual(failed);
});

it("gives no words when no worker can be made, and reads here where there are none", async () => {
  const refuse = () => {
    throw new Error("refused");
  };
  expect(await readPdf(new ArrayBuffer(4), 10, refuse)).toEqual(failed);
  expect(await readPdf(new ArrayBuffer(4), 10, null)).toEqual(unread);
});

it("makes its worker from the script beside it, which reads what it is sent", async () => {
  const made = vi.fn();
  vi.stubGlobal(
    "Worker",
    new Proxy(class {}, {
      construct: (_, [url]: [URL]) => {
        made(url.pathname.split("/").at(-1));
        return worker;
      },
    }),
  );
  const fresh = await import("../src/apps/drive/lib/find/pdf-reader");
  const reading = fresh.readPdf(new ArrayBuffer(4), 10);
  expect(made).toHaveBeenCalledWith("pdf.worker.ts");
  const scope = { postMessage: vi.fn(), onmessage: undefined as typeof worker.onmessage };
  vi.stubGlobal("self", scope);
  await import("../src/apps/drive/lib/find/pdf.worker");
  expect(scope.postMessage).toHaveBeenCalledWith("ready");
  scope.onmessage?.({ data: { bytes: new ArrayBuffer(4), limit: 10 } });
  expect(scope.postMessage).toHaveBeenLastCalledWith(unread);
  worker.onmessage?.({ data: unread });
  await reading;
});
