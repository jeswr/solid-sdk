// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6

import { type ReactNode, StrictMode, useEffect } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { PodSessionProvider, usePodSessionState } from "../src/lib/session/pod-session";
import { AppSessionGuard } from "../src/shell/app-frame";
import { AccountsContext } from "../src/shell/session/accounts-context";
import type { AccountsContextValue } from "../src/shell/session/accounts-provider";
import type { SuiteAccount } from "../src/shell/session/types";
import { act, deferred, h, mount } from "./drive-ui-dom";

vi.mock("../src/shell/app-frame-loaders", () => ({
  LazyGuard: ({ children }: { children: ReactNode }) => h("aside", null, "Sign in", children),
}));

vi.mock("../src/lib/demo-pod/browser", () => ({
  getDemoPod: vi.fn(() => {
    throw new Error("A Solid account must never open the demo pod");
  }),
  resetDemoPod: vi.fn(),
}));

const alice: SuiteAccount = {
  id: "solid:alice",
  kind: "solid",
  name: "Alice",
  webId: "https://pod.example/alice/#me",
  storageUrl: "https://pod.example/alice/",
  issuer: "https://id.example/",
};
function accounts(active: SuiteAccount | null = alice): AccountsContextValue {
  return {
    active,
    accounts: active ? [active] : [],
    status: active ? "ready" : "signed-out",
    isActiveAccount: (id) => active?.id === id,
    fetch: vi.fn(async () => new Response("private pod data")),
    signIn: vi.fn(),
    signInDemo: vi.fn(),
    signInWith: vi.fn(),
    add: vi.fn(),
    switchTo: vi.fn(),
    signOut: vi.fn(),
    signOutAll: vi.fn(),
    reauth: vi.fn(),
    backendKinds: ["solid"],
  };
}
let state: ReturnType<typeof usePodSessionState>;
function Probe() {
  state = usePodSessionState();
  return null;
}
const tree = (value: AccountsContextValue) =>
  h(AccountsContext, { value }, h(PodSessionProvider, null, h(Probe)));
function session() {
  if (state.status !== "ready") throw new Error("Expected the shell account's pod session");
  return state.session;
}
afterEach(() => vi.restoreAllMocks());

it("allows descendant reads during Strict Mode effect replay and fences real unmounts", async () => {
  const value = accounts();
  const reads: Promise<Response>[] = [];
  function Reader() {
    const current = usePodSessionState();
    useEffect(() => {
      if (current.status === "ready") reads.push(current.session.fetch(alice.webId));
    }, [current]);
    return null;
  }
  const mounted = await mount(
    h(StrictMode, null, h(AccountsContext, { value }, h(PodSessionProvider, null, h(Reader)))),
  );
  expect(reads).toHaveLength(2);
  expect((await Promise.all(reads)).every((response) => response.ok)).toBe(true);
  // Both reads are answered, by the one request they share.
  expect(value.fetch).toHaveBeenCalledTimes(1);
  await mounted.unmount();
});

it("uses the authenticated account and bounded fetch, with credential-free public reads", async () => {
  const value = accounts();
  await mount(tree(value));
  const pod = session();
  expect(pod).toMatchObject({
    mode: "solid",
    webId: alice.webId,
    displayName: "Alice",
    storageUrl: alice.storageUrl,
  });
  expect(await (await pod.fetch(`${alice.storageUrl}private`)).text()).toBe("private pod data");
  expect(value.fetch).toHaveBeenCalledExactlyOnceWith(`${alice.storageUrl}private`, {
    signal: expect.any(AbortSignal),
  });
  const transport = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("public"));
  if (pod.mode !== "solid") throw new Error("Expected Solid");
  await pod.publicFetch(alice.webId, { credentials: "include" });
  expect(transport).toHaveBeenCalledWith(alice.webId, {
    cache: "no-store",
    credentials: "omit",
  });
  const listener = vi.fn();
  const stop = pod.subscribe(listener);
  await act(() => window.dispatchEvent(new Event("focus")));
  expect(listener).toHaveBeenCalledWith(alice.storageUrl);
  stop();
  await act(() => window.dispatchEvent(new Event("focus")));
  expect(listener).toHaveBeenCalledOnce();
});

it("passes the backend's revocable grant to the active Solid session", async () => {
  const value = accounts();
  const handle = { revoke: vi.fn() };
  value.grantResource = vi.fn(async () => handle);
  await mount(tree(value));
  const pod = session();
  if (pod.mode !== "solid") throw new Error("Expected Solid");
  const url = "https://pod.example/bob/notes/note.ttl";
  await expect(pod.grantResource?.(url)).resolves.toBe(handle);
  expect(pod.accountId).toBe(alice.id);
});

it("keeps the same session for inert expired content while blocking its fetch handles", async () => {
  const value = accounts();
  const mounted = await mount(tree(value));
  const pod = session();
  await mounted.render(tree({ ...value, status: "expired" }));
  expect(session()).toBe(pod);
  await expect(pod.fetch(alice.storageUrl)).rejects.toThrow("Sign in to continue");
  expect(value.fetch).not.toHaveBeenCalled();
});

it("does not open a cached app with a refused sign-in, even after switching storage", async () => {
  const value = accounts();
  const show = (account: AccountsContextValue) =>
    h(AccountsContext, { value: account }, h(AppSessionGuard, null, h("input")));
  const expired = { ...value, status: "expired" as const };
  const view = await mount(show(expired));
  expect(document.querySelector("input")).toBeNull();
  expect(document.querySelector("aside")?.textContent).toBe("Sign in");

  await view.render(show(value));
  const input = document.querySelector("input") as HTMLInputElement;
  input.value = "Words in an open app";
  await view.render(show(expired));
  expect(document.querySelector("input")).toBe(input);
  expect(input.value).toBe("Words in an open app");
  await view.render(
    show({ ...expired, active: { ...alice, storageUrl: "https://other.example/" } }),
  );
  expect(document.querySelector("input")).toBeNull();
  expect(document.querySelector("aside")?.textContent).toBe("Sign in");
  await view.render(show(expired));
  expect(document.querySelector("input")).toBeNull();
  await view.render(show(value));
  expect(document.querySelector("input")?.value).toBe("");
  await view.render(show(accounts(null)));
  await view.render(show(expired));
  expect(document.querySelector("input")).toBeNull();
});

it("fences old requests and handles when the account switches or signs out", async () => {
  const value = accounts();
  const response = deferred<Response>();
  value.fetch = vi.fn(() => response.promise);
  const mounted = await mount(tree(value));
  const first = session();
  const pending = first.fetch(alice.storageUrl);
  const rejected = expect(pending).rejects.toThrow("Sign in to continue");
  const bob = accounts({
    ...alice,
    id: "solid:bob",
    webId: "https://pod.example/bob/#me",
    storageUrl: "https://pod.example/bob/",
  });
  await mounted.render(tree(bob));
  response.resolve(new Response("Alice's late result"));
  await rejected;
  await expect(first.fetch(alice.storageUrl)).rejects.toThrow("Sign in to continue");
  expect(bob.fetch).not.toHaveBeenCalled();
  const second = session();
  expect(second).not.toBe(first);
  await mounted.render(tree(accounts(null)));
  expect(state.status).toBe("signed-out");
  await expect(second.fetch(bob.active?.storageUrl ?? "")).rejects.toThrow("Sign in to continue");
});

it("does not open a fallback pod while shell restoration is pending", async () => {
  await mount(tree({ ...accounts(null), status: "loading" }));
  expect(state.status).toBe("loading");
});

it("does not revive old handles when switching back to the same account object", async () => {
  const value = accounts();
  const mounted = await mount(tree(value));
  const first = session();
  await mounted.render(tree(accounts({ ...alice, id: "solid:bob" })));
  await mounted.render(tree(value));
  expect(session()).not.toBe(first);
  await expect(first.fetch(alice.storageUrl)).rejects.toThrow("Sign in to continue");
  expect(value.fetch).not.toHaveBeenCalled();
  expect((await session().fetch(alice.storageUrl)).ok).toBe(true);
});

it("blocks old handles when a session provider unmounts during sign-out", async () => {
  const value = accounts();
  const mounted = await mount(tree(value));
  const pod = session();
  // Sign-out retires the account in live state before any provider unmounts.
  value.isActiveAccount = () => false;
  await mounted.unmount();
  await expect(pod.fetch(alice.storageUrl)).rejects.toThrow("Sign in to continue");
  expect(value.fetch).not.toHaveBeenCalled();
});

it("offers the extension only where the shell registers its backend, and signs in through it", async () => {
  const stub = { requestAccess: vi.fn(), disconnect: vi.fn() };
  Object.defineProperty(window, "solid", { value: stub, configurable: true });
  document.documentElement.setAttribute("data-solid-extension", "1");
  try {
    await mount(tree(accounts()));
    expect(state.extension.present).toBe(false);
    const value = { ...accounts(), backendKinds: ["solid", "extension"] as const };
    const mounted = await mount(tree(value));
    expect(state.extension).toEqual({ present: true, granted: false, webId: null });
    expect(state.extensionError).toBeUndefined();
    await act(() => state.connectExtension());
    expect(value.signInWith).toHaveBeenCalledExactlyOnceWith("extension", { webId: "" });
    expect(state.extensionError).toBeUndefined();
    const failure = new Error("declined");
    vi.mocked(value.signInWith).mockRejectedValue(failure);
    await act(() => state.connectExtension());
    expect(state.extensionError).toBe(failure);
    vi.mocked(value.signInWith).mockResolvedValue(alice);
    await act(() => state.connectExtension());
    expect(state.extensionError).toBeUndefined();
    await mounted.unmount();
  } finally {
    document.documentElement.removeAttribute("data-solid-extension");
    Reflect.deleteProperty(window, "solid");
  }
});
