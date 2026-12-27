// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UnreadableCredentialError } from "./errors.js";
import { createSteadyFetch } from "./steady-fetch.js";

const URL_ = "https://pod.test/a";
const busy = (status: number, after?: string) =>
  new Response("busy", { status, headers: after === undefined ? {} : { "retry-after": after } });
const status = (code: number, headers?: HeadersInit) =>
  new Response(null, { status: code, headers });
const create = { method: "PUT", body: "a", headers: { "if-none-match": "*" } };
const replace = { method: "PUT", body: "a", headers: { "if-match": '"v1"' } };

/** A server that gives these answers in turn, then 200. */
function server(...answers: Response[]) {
  const transport = vi.fn<typeof fetch>(async () => answers.shift() ?? new Response("done"));
  const methods = () =>
    transport.mock.calls.map(([input, init]) =>
      input instanceof Request ? input.method : (init?.method ?? "GET"),
    );
  return { transport, methods };
}

describe("a pod transport for a busy server", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.UTC(2026, 0, 1) });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ["GET", 503, "3", 3_000],
    ["GET", 503, undefined, 1_000],
    ["HEAD", 503, "Thu, 01 Jan 2026 00:00:05 GMT", 5_000],
    ["PUT", 429, "3", 3_000],
    ["PATCH", 429, undefined, 1_000],
    ["DELETE", 429, "soon", 1_000],
    ["POST", 429, "0", 1_000],
    ["PUT", 429, "Wed, 31 Dec 2025 00:00:00 GMT", 1_000],
  ])("sends a %s again after %i with Retry-After %s", async (method, code, after, wait) => {
    const { transport } = server(busy(code, after));
    const init = { method, headers: { "if-none-match": "*" } };
    const answer = createSteadyFetch(transport)(URL_, init);
    await vi.advanceTimersByTimeAsync(wait - 1);
    expect(transport).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await (await answer).text()).toBe("done");
    // The same request, precondition and all.
    expect(transport.mock.calls).toEqual([
      [URL_, init],
      [URL_, init],
    ]);
  });

  it("waits longer each time, and gives the refusal after five tries", async () => {
    const { transport } = server(...Array.from({ length: 5 }, () => busy(429, "1")));
    const answer = createSteadyFetch(transport)(new Request(URL_));
    for (const [index, wait] of [1_000, 2_000, 4_000, 8_000].entries()) {
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(transport).toHaveBeenCalledTimes(index + 1);
      await vi.advanceTimersByTimeAsync(1);
    }
    const last = await answer;
    expect(last.status).toBe(429);
    expect(await last.text()).toBe("busy");
    expect(transport).toHaveBeenCalledTimes(5);
  });

  it("keeps the original target, bytes and validator while the caller reuses its buffers", async () => {
    const url = new URL(URL_);
    const headers = new Headers({ "if-match": '"v1"' });
    const bytes = new Uint8Array([65, 66, 67]);
    const init = { method: "PUT", headers, body: bytes.subarray(1) };
    const attempts: unknown[] = [];
    const transport: typeof fetch = async (input, options) => {
      attempts.push([
        String(input),
        options?.method,
        new Headers(options?.headers).get("if-match"),
        ...Array.from(options?.body as Uint8Array),
      ]);
      return attempts.length === 1 ? busy(429) : status(201);
    };
    const answer = createSteadyFetch(transport)(url, init);
    await vi.advanceTimersByTimeAsync(500);
    url.pathname = "/another";
    init.method = "POST";
    headers.delete("if-match");
    bytes.fill(90);
    await vi.advanceTimersByTimeAsync(500);
    expect((await answer).status).toBe(201);
    expect(attempts).toEqual([
      [URL_, "PUT", '"v1"', 66, 67],
      [URL_, "PUT", '"v1"', 66, 67],
    ]);
  });

  it("never dispatches when already cancelled", async () => {
    const { transport } = server();
    const send = createSteadyFetch(transport);
    await expect(send(URL_, { signal: AbortSignal.abort(new Error("stop")) })).rejects.toThrow(
      "stop",
    );
    expect(transport).not.toHaveBeenCalled();
  });

  it.each([
    "ArrayBuffer",
    "URLSearchParams",
  ])("repeats the original %s even if its contents are changed", async (kind) => {
    const params = new URLSearchParams("a=b");
    const bytes = new TextEncoder().encode("a=b");
    const body = kind === "ArrayBuffer" ? bytes.buffer : params;
    const sent: string[] = [];
    const send = createSteadyFetch(async (input, init) => {
      sent.push(await new Request(input, init).text());
      return sent.length === 1 ? busy(429) : status(201);
    });
    const answer = send(URL_, { method: "PUT", body });
    await vi.advanceTimersByTimeAsync(500);
    bytes.fill(0);
    params.set("a", "changed");
    await vi.advanceTimersByTimeAsync(500);
    expect((await answer).status).toBe(201);
    expect(sent).toEqual(["a=b", "a=b"]);
  });

  it("stops waiting for a retry guard when cancelled", async () => {
    const { transport } = server(busy(429));
    const stop = new AbortController();
    let finish!: () => void;
    const guard = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const send = createSteadyFetch(transport, stop.signal).rechecking(() => guard);
    const result = send(URL_, create).catch((reason: unknown) => reason);
    await vi.advanceTimersByTimeAsync(1_000);
    stop.abort(new Error("Stopped"));
    await vi.advanceTimersByTimeAsync(0);
    expect(await Promise.race([result, Promise.resolve("still waiting")])).toBe(stop.signal.reason);
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(transport).toHaveBeenCalledOnce();
  });

  it("never retries after a probe answered by another resource", async () => {
    const head = status(404);
    Object.defineProperty(head, "url", { value: `${URL_}/other` });
    const { transport, methods } = server(busy(503), head);
    const answer = createSteadyFetch(transport)(URL_, create);
    await vi.advanceTimersByTimeAsync(1_000);
    expect((await answer).status).toBe(503);
    expect(methods()).toEqual(["PUT", "HEAD"]);
  });

  it.each([
    "HEAD",
    "PUT",
    "DELETE",
    "GET",
  ])("rejects a followed %s redirect at the original address", async (method) => {
    const answer = new Response("other");
    Object.defineProperties(answer, { url: { value: URL_ }, redirected: { value: true } });
    const { transport } = server(answer);
    const check = vi.fn(async () => {});
    const send = createSteadyFetch(transport).rechecking(() => undefined, check);
    await expect(send(URL_, { method, redirect: "manual" })).rejects.toThrow(/another resource/);
    expect(check).toHaveBeenCalledTimes(method === "PUT" ? 1 : 0);
    expect(answer.bodyUsed).toBe(true);
  });

  it("keeps ordinary GET navigation and compares document addresses without fragments", async () => {
    const redirected = Object.defineProperty(status(200), "redirected", { value: true });
    const profile = Object.defineProperty(status(200), "url", { value: URL_ });
    const { transport } = server(redirected, profile);
    const send = createSteadyFetch(transport);
    expect(await send(new Request(URL_))).toBe(redirected);
    expect(await send(`${URL_}#me`, { redirect: "error" })).toBe(profile);
  });

  it.each([
    202, 206, 207,
  ])("never repeats a replacement after an incomplete HEAD with status %i", async (code) => {
    const { transport, methods } = server(busy(503), status(code, { etag: '"v1"' }));
    const answer = createSteadyFetch(transport)(URL_, replace);
    await vi.advanceTimersByTimeAsync(1_000);
    expect((await answer).status).toBe(503);
    expect(methods()).toEqual(["PUT", "HEAD"]);
  });

  it.each(["31", "4294967296"])("does not retry after a delay of %s seconds", async (delay) => {
    const { transport } = server(busy(503, delay));
    const answer = createSteadyFetch(transport)(URL_);
    await vi.advanceTimersByTimeAsync(30_000);
    expect((await answer).status).toBe(503);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("counts recent waits even when the first wait was over an hour ago", async () => {
    const { transport } = server(
      busy(429),
      status(200),
      ...Array.from({ length: 20 }, () => [busy(429, "30"), status(200)]).flat(),
      busy(429, "30"),
    );
    const steady = createSteadyFetch(transport);
    const ask = async (wait: number) => {
      const answer = steady(URL_);
      await vi.advanceTimersByTimeAsync(wait);
      return (await answer).status;
    };
    expect(await ask(1_000)).toBe(200);
    await vi.advanceTimersByTimeAsync(50 * 60_000);
    for (let i = 0; i < 19; i++) expect(await ask(30_000)).toBe(200);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await ask(30_000)).toBe(200);
    expect(await ask(30_000)).toBe(429);
  });

  it("waits for ten minutes in all within an hour", async () => {
    let calls = 0;
    const steady = createSteadyFetch(async () => (++calls % 2 ? busy(429, "30") : status(200)));
    const ask = async () => {
      const answer = steady(URL_);
      await vi.advanceTimersByTimeAsync(30_000);
      return (await answer).status;
    };
    for (let i = 0; i < 20; i++) expect(await ask()).toBe(200);
    expect(await ask()).toBe(429);
    calls = 0;
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(await ask()).toBe(200);
  });

  it.each([
    ["a stream", () => [URL_, { method: "PUT", body: new Blob(["a"]).stream(), duplex: "half" }]],
    ["a multipart form", () => [URL_, { method: "PUT", body: new FormData() }]],
    ["a Request with a body", () => [new Request(URL_, { method: "PUT", body: "a" })]],
  ] as const)("does not send %s again", async (_name, args) => {
    const { transport } = server(busy(429));
    const [input, init] = args() as Parameters<typeof fetch>;
    expect((await createSteadyFetch(transport)(input, init)).status).toBe(429);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["DELETE", { "if-match": '"v1"' }],
    ["POST", { "if-none-match": "*" }],
    ["PATCH", { "if-match": '"v1"' }],
    ["PUT", {}],
    ["PUT", { "if-match": 'W/"v1"' }],
  ])("sends a %s with %o once when the answer is 503, which can come after it was carried out", async (method, headers) => {
    const { transport } = server(busy(503));
    const answer = createSteadyFetch(transport)(URL_, { method, headers });
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await answer).status).toBe(503);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a new document that is not there", create, status(404)],
    ["a new document that is gone", create, status(410)],
    ["a document that is as it was", replace, status(200, { etag: '"v1"' })],
  ])("looks first after a 503, then sends %s again", async (_name, init, head) => {
    const { transport, methods } = server(busy(503), head, status(201));
    const answer = createSteadyFetch(transport)(URL_, init);
    await vi.advanceTimersByTimeAsync(1_000);
    expect((await answer).status).toBe(201);
    expect(methods()).toEqual(["PUT", "HEAD", "PUT"]);
  });

  it.each([
    ["a new document that is there", create, status(200, { etag: '"v1"' })],
    ["a new document nobody may look at", create, status(403)],
    ["a document that has changed", replace, status(200, { etag: '"v2"' })],
    ["a document that is gone", replace, status(404, { etag: '"v1"' })],
  ])("never sends %s again after a 503", async (_name, init, head) => {
    const { transport, methods } = server(busy(503), head);
    const answer = createSteadyFetch(transport)(URL_, init);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await (await answer).text()).toBe("busy");
    expect(methods()).toEqual(["PUT", "HEAD"]);
  });

  it("never answers 412 for a PUT whose first try may have been the one that was stored", async () => {
    const { transport, methods } = server(
      busy(503),
      status(404),
      busy(429),
      new Response("", { status: 412 }),
    );
    const answer = createSteadyFetch(transport)(URL_, create);
    await vi.advanceTimersByTimeAsync(3_000);
    expect((await answer).status).toBe(503);
    expect(methods()).toEqual(["PUT", "HEAD", "PUT", "PUT"]);
  });

  it("does not report a private write before the host obtains credentials", async () => {
    const error = new UnreadableCredentialError("telegram");
    const transport = vi.fn<typeof fetch>().mockRejectedValueOnce(error);
    const check = vi.fn(async () => {});
    const send = createSteadyFetch(transport).rechecking(() => undefined, check);
    await expect(send(URL_, create)).rejects.toBe(error);
    expect(check).not.toHaveBeenCalled();
  });

  it("still checks possible exposure if sign-in fails after an ambiguous PUT", async () => {
    const error = new UnreadableCredentialError("telegram");
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(busy(503))
      .mockResolvedValueOnce(status(404))
      .mockRejectedValueOnce(error);
    const check = vi.fn(async () => {});
    const send = createSteadyFetch(transport).rechecking(() => undefined, check);
    const result = expect(send(URL_, create)).rejects.toBe(error);
    await vi.advanceTimersByTimeAsync(1_000);
    await result;
    expect(check).toHaveBeenCalledOnce();
  });

  it.each([
    "guard",
    "403",
    "429",
    "saved",
  ])("rechecks an earlier 503 if a retry stops before confirmation (%s)", async (outcome) => {
    const answer = outcome === "429" ? busy(429, "60") : status(outcome === "403" ? 403 : 201);
    const { transport } = server(busy(503), status(404), answer);
    const confirm = vi.fn(async () => {});
    const send = createSteadyFetch(transport).rechecking(async () => {
      if (outcome === "guard") throw new Error("Stopped");
    }, confirm);
    const result = send(URL_, create).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(1_000);
    if (outcome === "guard") expect(await result).toMatchObject({ message: "Stopped" });
    else expect(await result).toBe(answer);
    expect(confirm).toHaveBeenCalledTimes(outcome === "saved" ? 0 : 1);
  });

  it("accepts the storage adapter's completed replacement without a probe", async () => {
    const { transport } = server(status(205));
    const check = vi.fn(async () => {});
    const send = createSteadyFetch(transport).rechecking(() => undefined, check);
    expect((await send(URL_, replace)).status).toBe(205);
    expect(check).not.toHaveBeenCalled();
    expect(transport).toHaveBeenCalledOnce();
  });

  it("treats an accepted PUT as unconfirmed, including after a wait", async () => {
    const queued = new Response("queued", { status: 202 });
    const { transport } = server(busy(429), queued);
    const check = vi.fn(async () => {});
    const send = createSteadyFetch(transport).rechecking(() => undefined, check);
    const result = expect(send(URL_, replace)).rejects.toMatchObject({ status: 202, url: URL_ });
    await vi.advanceTimersByTimeAsync(1_000);
    await result;
    expect(queued.bodyUsed).toBe(true);
    expect(check).toHaveBeenCalledOnce();
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("passes on a 412 after a 429, which says the first try was not carried out", async () => {
    const { transport } = server(busy(429), status(412));
    const answer = createSteadyFetch(transport)(URL_, create);
    await vi.advanceTimersByTimeAsync(1_000);
    expect((await answer).status).toBe(412);
  });

  it("leaves only the latest 503 readable when a second check rules out another PUT", async () => {
    const first = busy(503);
    const last = busy(503);
    const { transport, methods } = server(first, status(404), last, status(403));
    const answer = createSteadyFetch(transport)(URL_, create);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await answer).toBe(last);
    expect(await last.text()).toBe("busy");
    expect(first.bodyUsed).toBe(true);
    expect(methods()).toEqual(["PUT", "HEAD", "PUT", "HEAD"]);
  });

  it.each([
    "probe",
    "guard",
    "repeat",
  ])("releases the busy response if the %s fails", async (where) => {
    const refused = busy(503);
    const fail = async (): Promise<never> => {
      throw new Error("Stopped");
    };
    const transport = vi.fn<typeof fetch>(fail).mockResolvedValueOnce(refused);
    if (where !== "probe") transport.mockResolvedValueOnce(status(404));
    const send = createSteadyFetch(transport).rechecking(
      where === "guard" ? fail : () => undefined,
    );
    const answer = expect(send(URL_, create)).rejects.toThrow("Stopped");
    await vi.advanceTimersByTimeAsync(1_000);
    await answer;
    expect(transport).toHaveBeenCalledTimes(where === "repeat" ? 3 : 2);
    expect(refused.bodyUsed).toBe(true);
  });

  it("cancels an interrupted 503 wait without starting a probe", async () => {
    const stop = new AbortController();
    const refused = busy(503);
    const { transport, methods } = server(refused);
    const send = createSteadyFetch(transport, stop.signal);
    const answer = expect(send(URL_, replace)).rejects.toThrow("Stopped");
    await vi.advanceTimersByTimeAsync(500);
    stop.abort(new Error("Stopped"));
    await answer;
    expect(methods()).toEqual(["PUT"]);
    expect(refused.bodyUsed).toBe(true);
  });

  it("asks again before a repeat, and sends nothing when the answer is no", async () => {
    const { transport } = server(busy(429), status(201), busy(429));
    const check = vi.fn(async () => {});
    const send = createSteadyFetch(transport).rechecking(check);
    const first = send(URL_, create);
    await vi.advanceTimersByTimeAsync(999);
    expect(check).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect((await first).status).toBe(201);
    expect(check).toHaveBeenCalledTimes(1);
    check.mockRejectedValueOnce(new Error("Shared"));
    const second = expect(send(URL_, create)).rejects.toThrow("Shared");
    await vi.advanceTimersByTimeAsync(1_000);
    await second;
    expect(transport).toHaveBeenCalledTimes(3);
  });

  it.each([
    "the run",
    "the request",
    "the Request",
  ])("stops waiting when %s is cancelled", async (whose) => {
    const { transport } = server(busy(429, "20"));
    const stop = new AbortController();
    const { signal } = stop;
    const steady = createSteadyFetch(transport, whose === "the run" ? signal : undefined);
    const answer =
      whose === "the Request"
        ? steady(new Request(URL_, { signal }))
        : steady(URL_, whose === "the request" ? { signal } : {});
    const stopped = expect(answer).rejects.toThrow("Stop");
    await vi.advanceTimersByTimeAsync(5_000);
    stop.abort(new Error("Stop"));
    await stopped;
    expect(vi.getTimerCount()).toBe(0);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("does not start a wait, or send again, after a cancellation", async () => {
    const stop = new AbortController();
    const transport = vi.fn(async () => {
      stop.abort(new Error("Stop"));
      return busy(429);
    });
    await expect(createSteadyFetch(transport, stop.signal)(URL_)).rejects.toThrow("Stop");
    const during = new AbortController();
    const { transport: other } = server(busy(429));
    const send = createSteadyFetch(other, during.signal).rechecking(() => {
      during.abort(new Error("Stop"));
      return undefined;
    });
    const stopped = expect(send(URL_, create)).rejects.toThrow("Stop");
    await vi.advanceTimersByTimeAsync(1_000);
    await stopped;
    expect(other).toHaveBeenCalledTimes(1);
  });

  it("does not mind a body that cannot be cancelled", async () => {
    const refused = busy(429);
    refused.body?.getReader();
    const { transport } = server(refused);
    const answer = createSteadyFetch(transport)(URL_);
    await vi.advanceTimersByTimeAsync(1_000);
    expect((await answer).ok).toBe(true);
  });
});
