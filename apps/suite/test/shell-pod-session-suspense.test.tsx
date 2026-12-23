// AUTHORED-BY Claude Opus 5.6
import { Suspense, use, useEffect, useState } from "react";
import { expect, it, vi } from "vitest";
import { usePodSessionState } from "../src/lib/session/pod-session";
import { ShellPodSessionProvider } from "../src/lib/session/shell-pod-session";
import type { PodSession } from "../src/lib/session/types";
import { AccountsProvider, useAccounts } from "../src/shell/session/accounts-provider";
import type { SessionBackend, SuiteAccount } from "../src/shell/session/types";
import { act, mount } from "./drive-ui-dom";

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

// Mail opened on a real pod said "Can't reach your storage": the tree around it was hidden for a
// moment by a Suspense boundary, which ended the session's requests as if Mail had been closed.
it("keeps serving requests while a Suspense boundary above hides the app", async () => {
  localStorage.setItem(
    "suite.accounts.v1",
    JSON.stringify({ activeId: alice.id, accounts: [alice] }),
  );
  const backend: SessionBackend = {
    kind: "solid",
    restore: async () => alice,
    signIn: async () => alice,
    signOut: async () => {},
    onExpired: () => () => {},
    fetchFor: () => async () => new Response("mail"),
  };
  let session: PodSession | undefined;
  let suspend!: (pending: Promise<void> | undefined) => void;
  function App() {
    const state = usePodSessionState();
    useEffect(() => {
      if (state.status === "ready") session = state.session;
    });
    return null;
  }
  function Sibling() {
    const [pending, setPending] = useState<Promise<void>>();
    suspend = setPending;
    if (pending) use(pending);
    return null;
  }
  function Bridge() {
    return (
      <ShellPodSessionProvider accounts={useAccounts()}>
        <App />
      </ShellPodSessionProvider>
    );
  }
  await mount(
    <AccountsProvider backends={[backend]}>
      <Suspense fallback="Loading">
        <Sibling />
        <Bridge />
      </Suspense>
    </AccountsProvider>,
  );
  if (!session) throw new Error("The session did not open");
  let show!: () => void;
  const hidden = new Promise<void>((resolve) => {
    show = resolve;
  });
  await act(() => suspend(hidden));
  expect(await (await session.fetch(`${alice.storageUrl}mail/`)).text()).toBe("mail");
  await act(async () => show());
  expect(await (await session.fetch(`${alice.storageUrl}mail/`)).text()).toBe("mail");
});
