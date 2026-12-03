// AUTHORED-BY Claude Opus 5.5
import { expect, it, vi } from "vitest";
import { usePodSessionState } from "../src/lib/session/pod-session";
import { ShellPodSessionProvider } from "../src/lib/session/shell-pod-session";
import type { PodSession } from "../src/lib/session/types";
import { AccountsProvider, useAccounts } from "../src/shell/session/accounts-provider";
import type { SessionBackend, SuiteAccount } from "../src/shell/session/types";
import { act, mount } from "./drive-ui-dom";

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
