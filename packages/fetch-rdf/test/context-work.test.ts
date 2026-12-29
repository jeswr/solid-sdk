// AUTHORED-BY Codex GPT-6.1-Sol
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";
import { parseRdf, RdfFetchError } from "../src/index.js";

const terms = Object.fromEntries(
  Array.from({ length: 50_000 }, (_, at) => [`t${at}`, `urn:t${at}`]),
);
const contextUrl = "https://context.example/type";
const scope = { a: { "@id": "urn:a", "@type": "@id" } };

describe("abandoned type contexts", () => {
  describe.each(["string", "stream"])("parseRdf still settles: %s", (input) => {
    it.each<[string, string]>(
      ["caller", "deadline", "limit", "failure"].flatMap((kind) =>
        ["pause", "remote"].map((work) => [kind, work] as [string, string]),
      ),
    )("rejects on %s during %s", async (kind, work) => {
      const unhandled = vi.fn();
      process.on("unhandledRejection", unhandled);
      const controller = new AbortController();
      const reason = new Error("caller stopped");
      const body = JSON.stringify({
        "@context": {
          ...(work === "pause" && terms),
          U: { "@id": "urn:U", "@context": work === "remote" ? contextUrl : scope },
        },
        "@type": "U",
        ...(kind === "failure" ? { "@id": ["urn:a", "urn:b"] } : { "urn:p": 1 }),
      });
      const signal = kind === "deadline" ? AbortSignal.timeout(5) : controller.signal;
      const timer = kind === "caller" ? setTimeout(() => controller.abort(reason), 5) : undefined;
      try {
        const result = parseRdf(
          input === "string" ? body : (new Response(body).body as ReadableStream<Uint8Array>),
          "application/ld+json",
          {
            signal,
            ...(kind === "limit" &&
              (work === "remote" ? { maxContextRequests: 0 } : { maxContextTerms: 1 })),
            ...(work === "remote" && {
              documentLoader: {
                load: () => {
                  if (kind === "caller" || kind === "deadline") return new Promise<never>(() => {});
                  if (kind === "failure") return Promise.reject(new Error("context failed"));
                  return Promise.resolve({ "@context": scope });
                },
              },
            }),
          },
        );
        if (kind === "caller") await expect(result).rejects.toBe(reason);
        else if (kind === "deadline")
          await expect(result).rejects.toMatchObject({ name: "TimeoutError" });
        else if (kind === "limit")
          await expect(result).rejects.toMatchObject({ code: "PARSE_LIMIT" });
        else await expect(result).rejects.toBeInstanceOf(RdfFetchError);
        await delay(30);
        expect(unhandled).not.toHaveBeenCalled();
      } finally {
        clearTimeout(timer);
        process.off("unhandledRejection", unhandled);
      }
    });
  });
});

it.each([
  "remote",
  "pause",
])("observes a failed document with pending type work: %s", async (kind) => {
  const unhandled = vi.fn();
  process.on("unhandledRejection", unhandled);
  let started!: () => void;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  let reject!: (error: Error) => void;
  const pending = new Promise<never>((_resolve, fail) => {
    reject = fail;
  });
  const load = () => {
    started();
    return pending;
  };
  const body = JSON.stringify({
    "@context": {
      ...(kind === "pause" && terms),
      T: { "@id": "urn:T", "@context": kind === "remote" ? contextUrl : scope },
    },
    "@type": "T",
    "@id": [],
  });
  const timeout = globalThis.setTimeout;
  const spy = vi.spyOn(globalThis, "setTimeout").mockImplementation((...args) => {
    if (args[1] === undefined) started();
    return timeout(...args);
  });
  try {
    const result = parseRdf(body, "application/ld+json", { documentLoader: { load } });
    const observed = expect(result).rejects.toBeInstanceOf(RdfFetchError);
    await ready;
    if (kind === "remote") reject(new Error("type context failed"));
    await observed;
    await delay(30);
    expect(unhandled).not.toHaveBeenCalled();
  } finally {
    spy.mockRestore();
    process.off("unhandledRejection", unhandled);
  }
});
