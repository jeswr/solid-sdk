// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { expect, it, vi } from "vitest";
import { changesSoFar } from "../src/lib/session/pod-changes";
import { usePodSessionState } from "../src/lib/session/pod-session";
import { CLOSING_GRACE_MS, ShellPodSessionProvider } from "../src/lib/session/shell-pod-session";
import type { PodSession } from "../src/lib/session/types";
import { reportUnsaved } from "../src/shell/lib/unsaved";
import { AccountsProvider, useAccounts } from "../src/shell/session/accounts-provider";
import type { SessionBackend, SuiteAccount } from "../src/shell/session/types";
import { UnsavedNotices } from "../src/shell/unsaved/unsaved-notices";
import { act, mount } from "./drive-ui-dom";
import { clearMessages, messages, shown, tryAgain } from "./unsaved-toasts";

// The app pod session sends as its own account through fetchFor(account), never through the
// provider's active-account fetch (SH-03).

vi.mock("../src/shell/session/demo-backend", () => ({
  DemoBackend: vi.fn(),
  demoAccount: { id: "demo" },
}));

const alice: SuiteAccount = {
  id: "alice",
  kind: "solid",
  name: "Alice",
  webId: "https://pod.example/alice#me",
  storageUrl: "https://pod.example/alice/",
};
const bob: SuiteAccount = {
  ...alice,
  id: "bob",
  name: "Bob",
  webId: "https://pod.example/bob#me",
  storageUrl: "https://pod.example/bob/",
};

it("binds the app session to its account's own fetch and ends it on a switch", async () => {
  localStorage.clear();
  localStorage.setItem(
    "suite.accounts.v1",
    JSON.stringify({ activeId: alice.id, accounts: [alice, bob] }),
  );
  const sent: string[] = [];
  const fetchFor = vi.fn((account: SuiteAccount) => async (input: RequestInfo | URL) => {
    sent.push(`${account.id} ${String(input)}`);
    return new Response(account.id);
  });
  const backend: SessionBackend = {
    kind: "solid",
    restore: async () => alice,
    restoreAll: async () => [alice, bob],
    signIn: async () => alice,
    signOut: async () => {},
    onExpired: () => () => {},
    fetchFor,
  };
  let accounts!: ReturnType<typeof useAccounts>;
  let session: PodSession | undefined;
  function Probe() {
    accounts = useAccounts();
    const state = usePodSessionState();
    session = state.status === "ready" ? state.session : undefined;
    return null;
  }
  function Bridge() {
    return (
      <ShellPodSessionProvider accounts={useAccounts()}>
        <Probe />
      </ShellPodSessionProvider>
    );
  }
  await mount(
    <AccountsProvider backends={[backend]}>
      <Bridge />
    </AccountsProvider>,
  );
  const asAlice = session;
  if (!asAlice) throw new Error("Alice's session did not open");
  expect(await (await asAlice.fetch(`${alice.storageUrl}a`)).text()).toBe("alice");
  expect(await (await asAlice.fetch(`${alice.storageUrl}b`)).text()).toBe("alice");
  // One handle for the session, bound to Alice. (The provider's active-account fetch would
  // mint a new handle on every request.)
  expect(fetchFor.mock.calls.filter(([account]) => account.id === alice.id)).toHaveLength(1);
  // A look caused by a notice of a change doesn't use access read before it.
  const before = changesSoFar();
  const seen: number[] = [];
  const stop = asAlice.subscribe(() => seen.push(changesSoFar()));
  window.dispatchEvent(new Event("focus"));
  stop();
  expect(seen).toEqual([before + 1]);

  await act(() => accounts.switchTo(bob.id));
  // Alice's retained session fails instead of sending, and never as Bob.
  await expect(asAlice.fetch(`${alice.storageUrl}c`)).rejects.toThrow("Sign in to continue");
  expect(sent.filter((line) => line.startsWith("bob"))).toEqual([]);
  const asBob = session as PodSession | undefined;
  if (!asBob || asBob === asAlice) throw new Error("Bob's session did not open");
  expect(await (await asBob.fetch(`${bob.storageUrl}x`)).text()).toBe("bob");
  expect(sent).toEqual([
    `alice ${alice.storageUrl}a`,
    `alice ${alice.storageUrl}b`,
    `bob ${bob.storageUrl}x`,
  ]);
});

it("lets a closing app finish its requests, then only keepalive ones, never past its account", async () => {
  localStorage.clear();
  localStorage.setItem(
    "suite.accounts.v1",
    JSON.stringify({ activeId: alice.id, accounts: [alice, bob] }),
  );
  const sent: string[] = [];
  const backend: SessionBackend = {
    kind: "solid",
    restore: async () => alice,
    restoreAll: async () => [alice, bob],
    signIn: async () => alice,
    signOut: async () => {},
    onExpired: () => () => {},
    fetchFor: (account: SuiteAccount) => async (input: RequestInfo | URL) => {
      sent.push(`${account.id} ${String(input)}`);
      return new Response(account.id);
    },
  };
  let accounts!: ReturnType<typeof useAccounts>;
  let session: PodSession | undefined;
  function Probe() {
    const state = usePodSessionState();
    session = state.status === "ready" ? state.session : undefined;
    return null;
  }
  // The app's provider unmounts (a move to another app) while the shell's accounts stay.
  function Bridge({ app }: { app: boolean }) {
    accounts = useAccounts();
    return app ? (
      <ShellPodSessionProvider accounts={accounts}>
        <Probe />
      </ShellPodSessionProvider>
    ) : null;
  }
  const view = await mount(
    <AccountsProvider backends={[backend]}>
      <Bridge app />
    </AccountsProvider>,
  );
  const asAlice = session;
  if (!asAlice) throw new Error("Alice's session did not open");
  expect(asAlice.active?.()).toBe(true);
  await view.render(
    <AccountsProvider backends={[backend]}>
      <Bridge app={false} />
    </AccountsProvider>,
  );
  expect(asAlice.active?.()).toBe(false);
  // A save that reads before it writes completes just after the app closes; a late poll stops.
  expect(asAlice.canFinishSave?.()).toBe(true);
  expect(await (await asAlice.fetch(`${alice.storageUrl}etag`)).text()).toBe("alice");
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now + CLOSING_GRACE_MS);
  expect(asAlice.canFinishSave?.()).toBe(false);
  await expect(asAlice.fetch(`${alice.storageUrl}poll`)).rejects.toThrow("Sign in to continue");
  const flushed = await asAlice.fetch(`${alice.storageUrl}task`, {
    method: "DELETE",
    keepalive: true,
  });
  expect(await flushed.text()).toBe("alice");
  clock.mockRestore();
  // A switch still ends it, grace or keepalive: nothing goes out once Alice is not active.
  await act(() => accounts.switchTo(bob.id));
  expect(asAlice.canFinishSave?.()).toBe(false);
  await expect(
    asAlice.fetch(`${alice.storageUrl}late`, { method: "DELETE", keepalive: true }),
  ).rejects.toThrow("Sign in to continue");
  await expect(
    asAlice.fetch(`${alice.storageUrl}late`, { method: "PUT", body: "x" }),
  ).rejects.toThrow("Sign in to continue");
  expect(sent).toEqual([`alice ${alice.storageUrl}etag`, `alice ${alice.storageUrl}task`]);
});

it("refuses a closed app's requests as soon as its account signs out, inside the grace", async () => {
  localStorage.clear();
  localStorage.setItem(
    "suite.accounts.v1",
    JSON.stringify({ activeId: alice.id, accounts: [alice] }),
  );
  const send = vi.fn(async () => new Response("alice"));
  const signedOut = Promise.withResolvers<void>();
  const backend: SessionBackend = {
    kind: "solid",
    restore: async () => alice,
    restoreAll: async () => [alice],
    signIn: async () => alice,
    signOut: () => signedOut.promise,
    onExpired: () => () => {},
    fetchFor: () => send,
  };
  let accounts!: ReturnType<typeof useAccounts>;
  let session: PodSession | undefined;
  function Probe() {
    const state = usePodSessionState();
    session = state.status === "ready" ? state.session : undefined;
    return null;
  }
  function Bridge({ app }: { app: boolean }) {
    accounts = useAccounts();
    return app ? (
      <ShellPodSessionProvider accounts={accounts}>
        <Probe />
      </ShellPodSessionProvider>
    ) : null;
  }
  const tree = (app: boolean) => (
    <AccountsProvider backends={[backend]}>
      <Bridge app={app} />
    </AccountsProvider>
  );
  const view = await mount(tree(true));
  const closed = session;
  if (!closed) throw new Error("Alice's session did not open");
  await view.render(tree(false));
  await act(() => {
    void accounts.signOut(alice.id).catch(() => {});
  });
  // The backend has not finished signing out yet: the live account check alone refuses.
  expect(closed.canFinishSave?.()).toBe(false);
  for (const init of [{}, { method: "PUT", body: "x" }, { method: "DELETE", keepalive: true }])
    await expect(closed.fetch(`${alice.storageUrl}x`, init)).rejects.toThrow("Sign in to continue");
  expect(send).not.toHaveBeenCalled();
  signedOut.resolve();
});

it("accepts the answer to a request that was in flight when the app closed", async () => {
  localStorage.clear();
  localStorage.setItem(
    "suite.accounts.v1",
    JSON.stringify({ activeId: alice.id, accounts: [alice, bob] }),
  );
  const answers: PromiseWithResolvers<Response>[] = [];
  const backend: SessionBackend = {
    kind: "solid",
    restore: async () => alice,
    restoreAll: async () => [alice, bob],
    signIn: async () => alice,
    signOut: async () => {},
    onExpired: () => () => {},
    fetchFor: () => () => {
      const answer = Promise.withResolvers<Response>();
      answers.push(answer);
      return answer.promise;
    },
  };
  let accounts!: ReturnType<typeof useAccounts>;
  let session: PodSession | undefined;
  function Probe() {
    const state = usePodSessionState();
    session = state.status === "ready" ? state.session : undefined;
    return null;
  }
  function Bridge({ app }: { app: boolean }) {
    accounts = useAccounts();
    return app ? (
      <ShellPodSessionProvider accounts={accounts}>
        <Probe />
      </ShellPodSessionProvider>
    ) : null;
  }
  const tree = (app: boolean) => (
    <AccountsProvider backends={[backend]}>
      <Bridge app={app} />
    </AccountsProvider>
  );
  const view = await mount(tree(true));
  const open = session;
  if (!open) throw new Error("Alice's session did not open");
  const send = () => open.fetch(`${alice.storageUrl}x`, { method: "PUT", body: "x" });
  const saved = send();
  const crossing = send();
  await vi.waitFor(() => expect(answers).toHaveLength(2));
  await view.render(tree(false));
  answers[0]?.resolve(new Response("saved"));
  expect(await (await saved).text()).toBe("saved");
  // An answer that lands after a switch is still refused.
  const refused = expect(crossing).rejects.toThrow("Sign in to continue");
  await act(() => accounts.switchTo(bob.id));
  answers[1]?.resolve(new Response("saved"));
  await refused;
});

it("resumes a closed app's session for a retry the person asked for, and only while it lasts", async () => {
  localStorage.clear();
  localStorage.setItem(
    "suite.accounts.v1",
    JSON.stringify({ activeId: alice.id, accounts: [alice, bob] }),
  );
  const sent: string[] = [];
  const backend: SessionBackend = {
    kind: "solid",
    restore: async () => alice,
    restoreAll: async () => [alice, bob],
    signIn: async () => alice,
    signOut: async () => {},
    onExpired: () => () => {},
    fetchFor: (account: SuiteAccount) => async (input: RequestInfo | URL) => {
      sent.push(`${account.id} ${String(input)}`);
      return new Response(account.id);
    },
  };
  let accounts!: ReturnType<typeof useAccounts>;
  let session: PodSession | undefined;
  function Probe() {
    const state = usePodSessionState();
    session = state.status === "ready" ? state.session : undefined;
    return null;
  }
  function Bridge({ app }: { app: boolean }) {
    accounts = useAccounts();
    return app ? (
      <ShellPodSessionProvider accounts={accounts}>
        <Probe />
      </ShellPodSessionProvider>
    ) : null;
  }
  const tree = (app: boolean) => (
    <AccountsProvider backends={[backend]}>
      <UnsavedNotices />
      <Bridge app={app} />
    </AccountsProvider>
  );
  const view = await mount(tree(true));
  const closed = session;
  if (!closed) throw new Error("Alice's session did not open");
  await view.render(tree(false));
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now + 10 * CLOSING_GRACE_MS);
  const save = () => closed.fetch(`${alice.storageUrl}trip`, { method: "PUT", body: "x" });
  await expect(save()).rejects.toThrow("Sign in to continue");
  const lost = {
    app: "Trips",
    what: "trip Lisbon",
    retry: async () => {
      await save();
      return undefined;
    },
  };
  reportUnsaved(closed, lost);
  tryAgain("We couldn't save your trip Lisbon.");
  await vi.waitFor(() => expect(messages()).toEqual(["Saved your trip Lisbon"]));
  expect(sent).toEqual([`alice ${alice.storageUrl}trip`]);
  clock.mockRestore();
  // A switch closes Alice's messages, and what fails later is not told to Bob.
  clearMessages();
  reportUnsaved(closed, lost);
  expect(messages()).toHaveLength(1);
  await act(() => accounts.switchTo(bob.id));
  expect(messages()).toEqual([]);
  reportUnsaved(closed, lost);
  expect(messages()).toEqual([]);
  expect(closed.resume?.()).toBe(false);
  await act(() => accounts.switchTo(alice.id));
  // Alice again, but in a new session: hers to see, and not to send with the old one.
  reportUnsaved(closed, lost);
  tryAgain("We couldn't save your trip Lisbon.");
  await vi.waitFor(() => expect(shown("couldn't save")?.action).toBeUndefined());
  await vi.waitFor(() => expect(messages()).toEqual(["We couldn't save your trip Lisbon."]));
  await act(() => accounts.signOut(alice.id));
  expect(messages()).toEqual([]);
  expect(sent).toHaveLength(1);
});
