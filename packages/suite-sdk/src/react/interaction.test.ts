// AUTHORED-BY Claude Opus 5.5
// Reads on render use pod-auth's nonInteractiveFetch: a read that needs a sign-in reports
// `reauth` instead of opening a popup; the app's own useStorage() calls stay interactive.
import "fake-indexeddb/auto";
import { Blob as NodeBlob } from "node:buffer";
import { IDBFactory } from "fake-indexeddb";
import { act, createElement, type ReactNode, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { classifyError } from "../errors.js";
import { type UseSearchResult, useSearch } from "../search/use-search.js";
import { createFakeSuite } from "../testing.js";
import type { SuiteAdapters } from "./connection.js";
import {
  type Listing,
  type ReadState,
  type SuiteStorage,
  useContainer,
  useResource,
  useStorage,
} from "./hooks.js";
import { SuiteSdkProvider } from "./provider.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ALICE = "https://alice.example/profile/card#me";
const ROOT = "https://alice.example/";
const PRIVATE = `${ROOT}private/`;
const DOC = `${PRIVATE}doc.txt`;

let root: Root | undefined;
beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("Blob", NodeBlob);
  vi.stubGlobal("Uint8Array", new TextEncoder().encode("").constructor);
});
afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = undefined;
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

async function settle(rounds = 4): Promise<void> {
  for (let round = 0; round < rounds; round++)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}
async function mount(node: ReactNode): Promise<void> {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root?.render(createElement(StrictMode, null, node)));
  await settle();
}

it("render-time reads are non-interactive and report reauth; useStorage() calls are interactive", async () => {
  const fake = createFakeSuite();
  await fake.storage().write(DOC, "secret", { contentType: "text/plain", ifMatch: "*" });
  fake.requireInteraction(PRIVATE);
  let resource = {} as ReadState & { data?: string };
  let container = {} as ReadState & { listing?: Listing };
  let open = {} as ReadState & { data?: string };
  let storage = {} as SuiteStorage;
  function Probe() {
    resource = useResource(DOC, (result) => result.text());
    container = useContainer(PRIVATE);
    open = useResource(`${ROOT}missing`, (result) => result.text());
    storage = useStorage();
    return null;
  }
  await mount(createElement(fake.Provider, null, createElement(Probe)));
  const rendered = fake.requests.filter((request) => request.url.startsWith(ROOT));
  expect(rendered.length).toBeGreaterThan(0);
  expect(rendered.every((request) => request.account === ALICE && !request.interactive)).toBe(true);
  expect(resource).toMatchObject({ loading: false, category: "reauth" });
  expect(resource.error).toMatchObject({ code: "unauthenticated", status: 401 });
  expect(resource.data).toBeUndefined();
  expect(container).toMatchObject({ loading: false, category: "reauth" });
  expect(classifyError(container.error)).toBe("reauth");
  // Other errors keep their own category.
  expect(open.category).toBe("not-found");

  // The sign-in button's handler (a user gesture) uses the interactive fetch.
  const before = fake.requests.length;
  const read = await storage.read(DOC);
  expect(await read.text()).toBe("secret");
  expect(fake.requests.slice(before)).toEqual([
    expect.objectContaining({ method: "GET", url: DOC, interactive: true }),
  ]);
  await storage.write(`${PRIVATE}new.txt`, "n", {
    contentType: "text/plain",
    ifMatch: "*",
    requiresOnline: true,
  });
  expect(fake.requests.at(-1)).toMatchObject({ method: "PUT", interactive: true });

  // Once authorized, a refresh reads again without a sign-in.
  fake.requireInteraction(null);
  await act(async () => resource.refresh());
  await settle();
  expect(resource).toMatchObject({ data: "secret", loading: false });
  expect(resource.category).toBeUndefined();
});

it("discovery runs non-interactively; the interactive client comes from the cache", async () => {
  const fake = createFakeSuite();
  const fetches: (typeof fetch)[] = [];
  const createClient: SuiteAdapters["createClient"] = async (options) => {
    fetches.push(options.fetch);
    return fake.adapters.createClient(options);
  };
  await mount(
    createElement(
      SuiteSdkProvider,
      { manager: fake.manager, adapters: { ...fake.adapters, createClient } },
      null,
    ),
  );
  expect(fetches).toHaveLength(2);
  const before = fake.requests.length;
  await (fetches[0] as typeof fetch)(ROOT);
  await (fetches[1] as typeof fetch)(ROOT);
  expect(fake.requests.slice(before).map((request) => request.interactive)).toEqual([false, true]);
});

it("useSearch searches over the non-interactive client", async () => {
  const fake = createFakeSuite();
  const storages: unknown[] = [];
  const createLocalSearch: SuiteAdapters["createLocalSearch"] = ({ storage }) => {
    storages.push(storage);
    return {
      search: async () => {
        await storage.list(ROOT);
        return { source: "local", results: [] };
      },
    };
  };
  let result = {} as UseSearchResult;
  function Probe() {
    result = useSearch({ text: "x" });
    return null;
  }
  await mount(
    createElement(
      SuiteSdkProvider,
      { manager: fake.manager, adapters: { ...fake.adapters, createLocalSearch } },
      createElement(Probe),
    ),
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));
  await settle();
  expect(result.status).toBe("ready");
  expect(storages).toHaveLength(1);
  expect(fake.requests.at(-1)).toMatchObject({ url: ROOT, interactive: false });
});
