// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { createRequire } from "node:module";
import { createRdfEngine } from "@jeswr/rdf-engine";
import {
  createPodClient,
  type Entry,
  type PodClient,
  type StorageClient,
  StorageError,
} from "@jeswr/storage-client";
import { NS } from "@jeswr/suite-vocab";
import { DataFactory, Writer } from "n3";
import { useContext, useEffect, useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openNativePodCache } from "../src/lib/session/native-pod-cache";
import type { SearchResponse, SearchSource } from "../src/shell/lib/search-results";
import { ShellSearchProvider, useShellSearchSource } from "../src/shell/search/search-context";
import { AccountsContext } from "../src/shell/session/accounts-context";
import type { AccountsContextValue } from "../src/shell/session/accounts-provider";
import type { SuiteAccount } from "../src/shell/session/types";
import { act, h } from "./drive-ui-dom";

const requireUi = createRequire(
  new URL("../../../packages/suite-ui/package.json", import.meta.url),
);
const { cleanup, fireEvent, render, screen, waitFor } = requireUi(
  "@testing-library/react",
) as typeof import("../../../packages/suite-ui/node_modules/@testing-library/react");
const accounts = vi.hoisted(() => ({ current: {} as AccountsContextValue }));
vi.mock("../src/shell/session/accounts-provider", () => ({ useAccounts: () => accounts.current }));
vi.mock("@jeswr/storage-client", async (original) => ({
  ...(await original<typeof import("@jeswr/storage-client")>()),
  createPodClient: vi.fn(),
}));
vi.mock("@jeswr/rdf-engine", async (original) => ({
  ...(await original<typeof import("@jeswr/rdf-engine")>()),
  createRdfEngine: vi.fn(),
}));

const alice: SuiteAccount = {
  id: "alice",
  webId: "https://pod.example/alice/profile#me",
  storageUrl: "https://pod.example/alice/",
  name: "Alice",
  kind: "solid",
};
const bob: SuiteAccount = {
  ...alice,
  id: "bob",
  webId: "https://pod.example/bob/profile#me",
  storageUrl: "https://pod.example/bob/",
  name: "Bob",
};
/** The documents in the storage, by address, with the title each one gives. */
let documents: Record<string, string>;
let appFetch: typeof fetch;
let source: SearchSource;
const signal = () => new AbortController().signal;
function turtle(url: string, title: string): Promise<string> {
  const writer = new Writer();
  writer.addQuad(
    DataFactory.namedNode(`${url}#it`),
    DataFactory.namedNode(`${NS.DCT}title`),
    DataFactory.literal(title),
  );
  return new Promise((resolve, reject) =>
    writer.end((error, result) => (error ? reject(error) : resolve(result))),
  );
}
const entries = (root: string): Entry[] =>
  Object.keys(documents)
    .filter((url) => url.startsWith(root))
    .map((url) => ({
      url,
      kind: "resource",
      contentType: "text/turtle",
      size: null,
      modified: null,
      types: [],
    }));
function storage(account = alice, server = false): StorageClient {
  return {
    root: account.storageUrl,
    features: {
      serverSearch: {
        state: server ? "available" : "unknown",
        detail: server ? { endpoint: "https://pod.example/query" } : {},
        evidence: "test",
      },
    },
    list: vi.fn(async (url: string) => ({ items: entries(url), next: null })),
    head: vi.fn(async () => ({ contentType: "text/turtle", lastModified: null })),
    isWithinStorage: (url: string) => url.startsWith(account.storageUrl),
  } as unknown as StorageClient;
}
function discover(value: StorageClient) {
  vi.mocked(createPodClient).mockResolvedValue({ storage: value } as PodClient);
}
function Consumer() {
  const current = useShellSearchSource();
  source = current;
  appFetch = useContext(AccountsContext)?.fetch as typeof fetch;
  const [response, setResponse] = useState<SearchResponse>();
  // Like GlobalSearch and the /search page, a new source clears displayed results.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the source identity is the trigger
  useEffect(() => setResponse(undefined), [current]);
  return h(
    "main",
    null,
    h(
      "button",
      { onClick: () => void source.search("plan", { signal: signal() }).then(setResponse) },
      "Search",
    ),
    h("p", null, response?.results.map((row) => row.title).join(", ")),
  );
}
function tree() {
  return h(ShellSearchProvider, { children: h(Consumer) });
}

beforeEach(() => {
  documents = {};
  accounts.current = {
    active: alice,
    status: "ready",
    fetch: vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const title = documents[url];
      return title === undefined
        ? new Response(null, { status: 404 })
        : new Response(await turtle(url, title), { headers: { "Content-Type": "text/turtle" } });
    }),
  } as unknown as AccountsContextValue;
  discover(storage());
});
afterEach(() => {
  cleanup();
  expect(createRdfEngine).not.toHaveBeenCalled();
  vi.clearAllMocks();
});

it("uses the advertised server and account fetch, reusing one discovery cache", async () => {
  discover(storage(alice, true));
  vi.mocked(accounts.current.fetch).mockImplementation(
    async () =>
      new Response(
        JSON.stringify({
          results: {
            bindings: [
              {
                s: { type: "uri", value: `${alice.storageUrl}plan.ttl` },
                title: { type: "literal", value: "Server plan" },
              },
            ],
          },
        }),
      ),
  );
  render(tree());
  const response = await source.search("plan", { signal: signal() });
  expect(response).toMatchObject({
    source: "server",
    serverSearch: true,
    results: [{ title: "Server plan" }],
  });
  expect(accounts.current.fetch).toHaveBeenCalledWith(
    "https://pod.example/query",
    expect.objectContaining({
      method: "POST",
      redirect: "manual",
      signal: expect.any(AbortSignal),
    }),
  );
  const options = vi.mocked(createPodClient).mock.calls[0]?.[0];
  expect(options?.capabilities).toBeDefined();
  await options?.fetch(alice.storageUrl, { method: "HEAD" });
  expect(accounts.current.fetch).toHaveBeenCalledTimes(2);
  await source.search("again", { signal: signal() });
  expect(createPodClient).toHaveBeenCalledTimes(1);
});

it("builds its own index when serverSearch is unknown", async () => {
  documents = { [`${alice.storageUrl}plan.ttl`]: "Local plan" };
  render(tree());
  expect(await source.search("plan", { signal: signal() })).toMatchObject({
    source: "local",
    serverSearch: false,
    results: [{ title: "Local plan" }],
  });
  await source.search("plan", { signal: signal() });
  expect(accounts.current.fetch).toHaveBeenCalledTimes(1);
});

it("treats explicitly unavailable server search as local and respects cancellation", async () => {
  const pod = storage();
  pod.features.serverSearch.state = "unavailable";
  discover(pod);
  render(tree());
  expect((await source.search("plan", { signal: signal() })).source).toBe("local");
  const cancelled = new AbortController();
  cancelled.abort();
  await expect(source.search("plan", { signal: cancelled.signal })).rejects.toThrow();
});

it("says a storage it cannot reach was not searched, and tries again at the next search", async () => {
  vi.mocked(createPodClient).mockRejectedValueOnce(new Error("Discovery unavailable"));
  documents = { [`${alice.storageUrl}plan.ttl`]: "Saved plan" };
  render(tree());
  expect(await source.search("plan", { signal: signal() })).toEqual({
    source: "local",
    serverSearch: false,
    results: [],
    partial: true,
  });
  expect(await source.search("plan", { signal: signal() })).toMatchObject({
    source: "local",
    serverSearch: false,
    results: [{ title: "Saved plan" }],
  });
});

it("disposes on account switch and sign-out, resets visible results, and fences old sources/fetch", async () => {
  documents = {
    [`${alice.storageUrl}plan.ttl`]: "Alice private plan",
    [`${bob.storageUrl}plan.ttl`]: "Bob plan",
  };
  const view = render(tree());
  fireEvent.click(screen.getByText("Search"));
  await waitFor(() => expect(screen.getByText("Alice private plan")).toBeTruthy());
  const previous = source;
  const oldFetch = vi.mocked(createPodClient).mock.calls[0]?.[0].fetch;
  const oldSignal = vi.mocked(createPodClient).mock.calls[0]?.[0].signal;
  accounts.current = { ...accounts.current, active: bob };
  discover(storage(bob));
  view.rerender(tree());
  expect(screen.queryByText("Alice private plan")).toBeNull();
  expect(oldSignal?.aborted).toBe(true);
  await expect(previous.search("plan", { signal: signal() })).rejects.toThrow();
  await expect(oldFetch?.(alice.storageUrl)).rejects.toThrow();
  expect(
    (await source.search("plan", { signal: signal() })).results.map((row) => row.title),
  ).toEqual(["Bob plan"]);
  expect(vi.mocked(createPodClient).mock.calls[1]?.[0].capabilities).not.toBe(
    vi.mocked(createPodClient).mock.calls[0]?.[0].capabilities,
  );
  const bobs = source;
  accounts.current = { ...accounts.current, active: null, status: "signed-out" };
  view.rerender(tree());
  await expect(bobs.search("plan", { signal: signal() })).rejects.toThrow();
  expect(await source.search("plan", { signal: signal() })).toEqual({
    results: [],
    source: "local",
    serverSearch: false,
  });
});

it("ignores a server response delivered after switching accounts even when fetch ignores abort", async () => {
  discover(storage(alice, true));
  let deliver!: (response: Response) => void;
  vi.mocked(accounts.current.fetch).mockImplementation(
    () =>
      new Promise((resolve) => {
        deliver = resolve;
      }),
  );
  const view = render(tree());
  const pending = source.search("private", { signal: signal() });
  const rejected = expect(pending).rejects.toThrow();
  await waitFor(() => expect(deliver).toBeTypeOf("function"));
  accounts.current = { ...accounts.current, active: bob };
  discover(storage(bob));
  view.rerender(tree());
  deliver(new Response(JSON.stringify({ results: { bindings: [] } })));
  await rejected;
});

it("keeps server permission failures visible", async () => {
  discover(storage(alice, true));
  vi.mocked(accounts.current.fetch).mockResolvedValue(new Response(null, { status: 403 }));
  render(tree());
  await expect(source.search("plan", { signal: signal() })).rejects.toThrow("403");
});

it("rejects a local search whose storage answers after sign-out and never starts search for an expired session", async () => {
  const view = render(tree());
  let deliver!: () => void;
  const pod = storage();
  vi.mocked(pod.list).mockImplementation(
    () =>
      new Promise((resolve) => {
        deliver = () => resolve({ items: entries(alice.storageUrl), next: null } as never);
      }),
  );
  discover(pod);
  documents = { [`${alice.storageUrl}private.ttl`]: "Retired private result" };
  const pending = source.search("private", { signal: signal() });
  const rejected = expect(pending).rejects.toThrow();
  await waitFor(() => expect(deliver).toBeTypeOf("function"));
  accounts.current = { ...accounts.current, active: null, status: "signed-out" };
  view.rerender(tree());
  deliver();
  await rejected;
  // The late listing starts no further reads.
  expect(accounts.current.fetch).not.toHaveBeenCalled();
  expect(screen.queryByText("Retired private result")).toBeNull();
  const discoveryCount = vi.mocked(createPodClient).mock.calls.length;
  accounts.current = { ...accounts.current, active: alice, status: "expired" };
  view.rerender(tree());
  expect((await source.search("plan", { signal: signal() })).results).toEqual([]);
  expect(createPodClient).toHaveBeenCalledTimes(discoveryCount);
});

it("does not search when the storage is found only after sign-out", async () => {
  let deliver!: (pod: PodClient) => void;
  vi.mocked(createPodClient).mockReturnValue(
    new Promise((resolve) => {
      deliver = resolve;
    }),
  );
  const view = render(tree());
  const pending = source.search("plan", { signal: signal() });
  const rejected = expect(pending).rejects.toThrow();
  await waitFor(() => expect(deliver).toBeTypeOf("function"));
  accounts.current = { ...accounts.current, active: null, status: "signed-out" };
  view.rerender(tree());
  const pod = storage();
  deliver({ storage: pod } as PodClient);
  await rejected;
  expect(pod.list).not.toHaveBeenCalled();
});

it("searches the demo pod through the same live index", async () => {
  accounts.current = { ...accounts.current, active: { ...alice, kind: "demo" } };
  documents = { [`${alice.storageUrl}notes/budget.ttl`]: "Budget" };
  render(tree());
  const result = await source.search("budget", { signal: signal() });
  expect(result).toMatchObject({ source: "local", serverSearch: false });
  expect(result.results).toMatchObject([{ title: "Budget", app: "notes", owner: alice.webId }]);
  await act(async () => {});
});

it("asks for nothing until someone searches", async () => {
  render(tree());
  await act(async () => {});
  expect(createPodClient).not.toHaveBeenCalled();
  expect(accounts.current.fetch).not.toHaveBeenCalled();
});

it("follows what the apps write, create and delete through their own requests", async () => {
  const url = `${alice.storageUrl}notes/a.ttl`;
  const made = `${alice.storageUrl}notes/b.ttl`;
  const pod = storage();
  vi.mocked(pod.head).mockImplementation(async (target) => {
    if (documents[target] === undefined)
      throw new StorageError("not-found", {
        status: 404,
        url: target,
        method: "HEAD",
      });
    return { contentType: "text/turtle", lastModified: null } as never;
  });
  discover(pod);
  documents = { [url]: "Tulips" };
  const view = render(tree());
  const titles = async (query: string) =>
    (await source.search(query, { signal: signal() })).results.map((row) => row.title);
  expect(await titles("tulips")).toEqual(["Tulips"]);
  const answer = accounts.current.fetch;
  const send = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    init?.method
      ? new Response(null, {
          status: 201,
          headers: init.method === "POST" ? { Location: "/alice/notes/b.ttl" } : {},
        })
      : answer(input),
  );
  accounts.current = { ...accounts.current, fetch: send as typeof fetch };
  view.rerender(tree());
  documents = { [url]: "Daffodils", [made]: "Lilies" };
  // A read changes nothing, so nothing is looked at again.
  await appFetch(url);
  expect(await titles("tulips")).toEqual(["Tulips"]);
  await appFetch(url, { method: "PUT" });
  await appFetch(new Request(`${alice.storageUrl}notes/`), { method: "POST" });
  expect(await titles("daffodils")).toEqual(["Daffodils"]);
  expect(await titles("tulips")).toEqual([]);
  expect(await titles("lilies")).toEqual(["Lilies"]);
  documents = { [made]: "Lilies" };
  await appFetch(url, { method: "DELETE" });
  expect(await titles("daffodils")).toEqual([]);
  expect(vi.mocked(pod.list)).toHaveBeenCalledTimes(1);
});

it("reads through the phone's saved copies while an app of the same storage is open", async () => {
  const saved = vi.fn<typeof fetch>(
    async () => new Response("saved", { headers: { etag: "v1", "content-type": "text/turtle" } }),
  );
  const open = (storageRoot: string) =>
    openNativePodCache({ webId: alice.webId, storageRoot, fetch: saved, usable: () => true });
  // The same person's other storage is not this one.
  const elsewhere = open("https://pod.example/other/");
  const app = open(alice.storageUrl);
  render(tree());
  await source.search("plan", { signal: signal() });
  const send = vi.mocked(createPodClient).mock.calls[0]?.[0].fetch as typeof fetch;
  expect(await (await send(`${alice.storageUrl}plan.ttl`)).text()).toBe("saved");
  expect(accounts.current.fetch).not.toHaveBeenCalled();
  app.close();
  documents = { [`${alice.storageUrl}plan.ttl`]: "Plan" };
  await send(`${alice.storageUrl}plan.ttl`);
  expect(accounts.current.fetch).toHaveBeenCalledOnce();
  elsewhere.close();
});
