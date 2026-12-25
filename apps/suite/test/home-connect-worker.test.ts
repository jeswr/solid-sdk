// AUTHORED-BY Claude Opus 5.6
import { afterEach, describe, expect, it, vi } from "vitest";
import { NETFLIX_CSV, zipOf } from "../../../packages/pod-connectors/test/export-samples";
import { readContentsInWorker } from "../src/apps/home/components/connect/contents-client";
import { readContents } from "../src/apps/home/components/connect/read-contents";

afterEach(() => vi.unstubAllGlobals());

const request = (text: string | Uint8Array, adapterId = "netflix", name = "export.csv") => ({
  file: new File([text as BlobPart], name),
  match: { adapterId },
  service: "Netflix",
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
const ask = (worker: FakeWorker, signal = new AbortController().signal) =>
  readContentsInWorker(request(NETFLIX_CSV), signal, () => worker as unknown as Worker);

describe("what a file holds, read apart from the page", () => {
  it("answers with the count, with why there is none, or with nothing it isn't sure of", async () => {
    expect((await readContents(request(NETFLIX_CSV))).preview?.kinds).toMatchObject([{ items: 2 }]);
    const cut = zipOf({ "netflix.csv": NETFLIX_CSV }).slice(0, 60);
    expect(
      await readContents({
        ...request(cut),
        match: { adapterId: "netflix", member: "netflix.csv" },
      }),
    ).toEqual({});
    expect(await readContents(request(`${NETFLIX_CSV}"Cut off`))).toEqual({
      reason: expect.stringMatching(/^This file is damaged/),
    });
    expect(await readContents(request("x", "not-a-service"))).toEqual({});
  });

  it("runs the same reading in the worker", async () => {
    const context = {
      postMessage: vi.fn(),
      onmessage: undefined as ((event: unknown) => Promise<void>) | undefined,
    };
    vi.stubGlobal("self", context);
    await import("../src/apps/home/components/connect/contents.worker");
    await context.onmessage?.({ data: request(NETFLIX_CSV) });
    expect(context.postMessage.mock.calls[0]?.[0].preview.kinds).toMatchObject([{ items: 2 }]);
  });

  it("ends the worker when it has answered, failed or is no longer needed", async () => {
    const good = new FakeWorker();
    const pending = ask(good);
    expect(good.posted).toHaveLength(1);
    good.onmessage?.(new MessageEvent("message", { data: { reason: "No" } }));
    expect(await pending).toEqual({ reason: "No" });
    expect(good.terminate).toHaveBeenCalledOnce();
    for (const end of ["onerror", "onmessageerror"] as const) {
      const worker = new FakeWorker();
      const answer = ask(worker);
      worker[end]?.();
      expect(await answer).toEqual({});
      expect(worker.terminate).toHaveBeenCalledOnce();
    }
    const [slow, stop] = [new FakeWorker(), new AbortController()];
    const answer = ask(slow, stop.signal);
    stop.abort();
    expect(await answer).toEqual({});
    expect(slow.terminate).toHaveBeenCalledOnce();
  });

  it("does without when it was cancelled already, or no worker can start", async () => {
    const early = new FakeWorker();
    expect(await ask(early, AbortSignal.abort())).toEqual({});
    expect(early.posted).toEqual([]);
    const refused = readContentsInWorker(request(""), new AbortController().signal, () => {
      throw new Error("CSP");
    });
    expect(await refused).toEqual({});
  });
});
