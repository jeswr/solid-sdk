// AUTHORED-BY Claude Fable 5.2
import { webcrypto } from "node:crypto";
import { createMemoryStore, createMockOp } from "@jeswr/pod-auth/testing";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { act, createElement, type ReactNode, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, expect, test, vi } from "vitest";
import {
  type SuiteSdkAdapters,
  SuiteSdkProvider,
  useAccounts,
  useCapabilities,
  useClientId,
  useSession,
  useStorage,
} from "./index.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
afterEach(async () => {
  if (root) await act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function fixture() {
  const op = createMockOp({ refreshTokens: true });
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("ArrayBuffer", Buffer.alloc(0).buffer.constructor);
  vi.stubGlobal("location", { origin: "https://app.example" });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) =>
    op.fetch(new Request(input, init)),
  );
  const memory = createMemoryStorage({ root: op.root });
  const adapters: SuiteSdkAdapters = {
    createClient: async () => ({ storage: memory, features: memory.features }),
    createOutbox: () => null,
  };
  const config = {
    clientId: op.clientId,
    redirectUri: op.redirectUri,
    ui: { getWebId: async () => op.webId as string, getCode: op.getCode },
    auth: { storage: { sessions: createMemoryStore(), caches: createMemoryStore() } },
    adapters,
    fallback: "starting",
  };
  return { op, memory, config };
}
let view: {
  session: ReturnType<typeof useSession>;
  accounts: ReturnType<typeof useAccounts>;
  storage: ReturnType<typeof useStorage>;
  capabilities: ReturnType<typeof useCapabilities>;
  client: ReturnType<typeof useClientId>;
};
const history: string[] = [];
function Probe() {
  view = {
    session: useSession(),
    accounts: useAccounts(),
    storage: useStorage(),
    capabilities: useCapabilities(),
    client: useClientId(),
  };
  history.push(view.session.status);
  return createElement("span", null, view.session.account?.webId ?? view.session.status);
}
async function mount(element: ReactNode) {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root?.render(createElement(StrictMode, null, element)));
  return container;
}
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 2)));
async function until(check: () => boolean) {
  for (let attempt = 0; attempt < 400 && !check(); attempt++) await settle();
  expect(check()).toBe(true);
}

test("the provider owns its account manager: restore, sign in at a real core, sign out, dispose", async () => {
  const f = fixture();
  history.length = 0;
  expect(renderToString(createElement(SuiteSdkProvider, f.config, createElement(Probe)))).toBe(
    "starting",
  );
  expect(
    renderToString(createElement(SuiteSdkProvider, { ...f.config, fallback: undefined })),
  ).toBe("");
  const container = await mount(createElement(SuiteSdkProvider, f.config, createElement(Probe)));
  await until(() => view?.session.status === "signed-out");
  expect(history[0]).toBe("restoring");
  expect(view.client).toEqual({ url: f.op.clientId, name: null, logo: null });
  expect(view.storage.client).toBeNull();

  await act(() => view.session.signIn({ webId: f.op.webId as string }));
  await until(() => view.storage.client !== null);
  expect(container.textContent).toBe(f.op.webId);
  expect(view.session).toMatchObject({
    status: "signed-in",
    account: { webId: f.op.webId, issuer: f.op.issuer, storages: [f.op.root], protocol: "solid" },
  });
  expect(view.accounts.accounts).toHaveLength(1);
  expect((await view.session.fetch(`${f.op.root}private`)).status).toBe(200);
  expect(view.capabilities.caps?.protocol).toBe("solid");
  await view.storage.create(f.op.root, "x", { name: "a.txt", contentType: "text/plain" });
  expect(await view.storage.listAll(f.op.root)).toHaveLength(1);

  await act(() => view.session.signOut());
  await until(() => view.session.status === "signed-out");
  expect(view.accounts.accounts).toEqual([]);

  // Replacing the client configuration replaces the manager; a caller-owned one takes over.
  await act(async () =>
    root?.render(
      createElement(
        SuiteSdkProvider,
        { ...f.config, clientId: "https://app.example/other-id.jsonld" },
        createElement(Probe),
      ),
    ),
  );
  await until(
    () =>
      view.client.url === "https://app.example/other-id.jsonld" &&
      view.session.status === "signed-out",
  );
});

test("a failed restore still leaves a usable signed-out session", async () => {
  const f = fixture();
  const sessions = createMemoryStore();
  vi.spyOn(sessions, "getItem").mockRejectedValue(new Error("storage unavailable"));
  const config = { ...f.config, auth: { storage: { sessions, caches: createMemoryStore() } } };
  await mount(createElement(SuiteSdkProvider, config, createElement(Probe)));
  await until(() => view.session.status === "signed-out");
});
