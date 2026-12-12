// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop)
import { readBoundedText } from "@jeswr/guarded-fetch";
import { createDirectHttpGuardedFetch } from "../../bindings/direct-http-guarded-fetch.js";
import { strictJson } from "../http.js";

export function transportUrl(value: string): URL {
  const url = new URL(value);
  if (
    url.username ||
    url.password ||
    url.hash ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
  ) {
    throw new Error("Invalid transport URL");
  }
  return url;
}

export type FetchFn = ReturnType<typeof createDirectHttpGuardedFetch>;

export function x402Transport(endpoint: URL, timeoutMs: number, maxBytes: number): FetchFn {
  return createDirectHttpGuardedFetch({
    allowLoopback: endpoint.protocol === "http:",
    // The browser worker has no resolver. Host-pinned service URLs are required.
    allowUnresolvedHosts: true,
    maxRedirects: 0,
    timeoutMs,
    maxBytes,
  });
}

export async function readBoundedJson(
  response: Response,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<unknown> {
  const size = response.headers.get("content-length");
  if (size !== null && !/^\d+$/.test(size)) {
    void response.body?.cancel().catch(() => {});
    throw new Error("Invalid JSON response size");
  }
  return strictJson(await readBoundedText(response, maxBytes, signal), maxBytes, 64, 30_000);
}

export async function boundedFetch<T>(
  issueRequest: FetchFn,
  input: string | Request,
  init: RequestInit,
  consume: (response: Response, signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
): Promise<T> {
  const controller = new AbortController();
  const signal = init.signal
    ? AbortSignal.any([init.signal, controller.signal])
    : controller.signal;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error("Request timed out"));
        controller.abort();
      }, timeoutMs);
    });
    return await Promise.race([
      issueRequest(input, {
        ...init,
        signal,
        redirect: "error",
        credentials: "omit",
        cache: "no-store",
        referrerPolicy: "no-referrer",
      }).then((response) => consume(response, signal)),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function fetchJson(
  issueRequest: FetchFn,
  input: string,
  init: RequestInit,
  timeoutMs: number,
  maxBytes: number,
): Promise<{ response: Response; value: unknown }> {
  return boundedFetch(
    issueRequest,
    input,
    init,
    async (response, signal) => ({
      response,
      value: await readBoundedJson(response, maxBytes, signal),
    }),
    timeoutMs,
  );
}
