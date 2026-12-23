// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import type { Account, ChannelCapability } from "@jeswr/agent-model";
import { exampleRecords } from "@jeswr/agent-model/testing";
import { afterEach, expect, it, vi } from "vitest";
import { AccountsScreen } from "../src/apps/agent/components/accounts";
import * as device from "../src/apps/agent/components/approval-key-setup-sheet";
import { createAgentClient } from "../src/apps/agent/lib/client";
import * as hooks from "../src/apps/agent/lib/hooks";
import { h, mount } from "./drive-ui-dom";

vi.mock("next/link", () => ({ default: "a" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
afterEach(() => vi.restoreAllMocks());

const account: Account = {
  ...exampleRecords.account,
  provider: "google",
  id: "https://pod.example/agent/accounts/mail.ttl",
  label: "Personal mail",
  inventory: {
    channelHandles: ["salted-one", "salted-two"],
    credentialRefs: [],
    setupStatus: "error",
    evidence: [],
    identityConflicts: [{ kind: "identity-mismatch", handleHashes: ["salted-one", "salted-two"] }],
  },
};
const descriptor: ChannelCapability = {
  ...exampleRecords["channel-capability"],
  binding: "gmail",
  account: account.id,
  grantedScopes: ["https://www.googleapis.com/auth/gmail.readonly", "Mail.Read"],
};
async function screen(accounts = [account], descriptors = [descriptor], id?: string) {
  const session = {
    webId: "https://owner.example/#me",
    fetch: vi.fn(),
    storageUrl: "https://pod.example/",
    subscribe: vi.fn(),
    mode: "demo" as const,
    displayName: "Owner",
    reset: vi.fn(),
  };
  const client = createAgentClient({
    fetch: session.fetch,
    storage: session.storageUrl,
    workspace: `${session.storageUrl}agent/`,
  });
  vi.spyOn(hooks, "useAgentWorkspace").mockReturnValue({ client, session });
  vi.spyOn(device, "useApprovalDevice").mockReturnValue({
    status: "checking",
    setup: vi.fn(),
    requireKey: vi.fn(),
  });
  const data = [
    accounts.map((record) => ({ record, url: record.id })),
    descriptors.map((record) => ({ record, url: record.id })),
    undefined,
  ];
  let calls = 0;
  vi.spyOn(hooks, "useAgentQuery").mockImplementation(() => ({
    status: "ready",
    data: data[calls++ % 3],
    reload: vi.fn(),
  }));
  vi.stubGlobal("matchMedia", window.matchMedia);
  vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
  return mount(h(AccountsScreen, id ? { id } : {}));
}

it("puts working accounts first, then broken ones, then those it could connect", async () => {
  const accounts = (["none", "setup-required", "connected", "error", "disabled"] as const).map(
    (bindingState, i) => ({
      ...account,
      id: `${account.id}-${i}`,
      bindingState,
      ...(i === 4 ? { channel: "matrix", provider: "matrix" } : {}),
    }),
  );
  const view = await screen(accounts);
  expect([...view.host.querySelectorAll("h2")].map((heading) => heading.textContent)).toEqual([
    "Connected",
    "Accounts you could connect",
  ]);
  const inOrder = [...view.host.querySelectorAll("[data-agent-account]")].map(
    (row) => row.textContent ?? "",
  );
  for (const [index, state] of [
    "Connected, not checked yet",
    "Your agent can't get in",
    "Not connected",
    "Not finished connecting",
    "Disconnected",
  ].entries())
    expect(inOrder[index]).toContain(state);
  expect(view.host.querySelectorAll("[data-agent-account]")).toHaveLength(5);
  expect([...view.host.querySelectorAll("img")].map((img) => img.getAttribute("src"))).toEqual([
    ...Array(4).fill("/agent/providers/google.svg"),
    "/agent/providers/matrix.svg",
  ]);
  for (const label of [
    "Personal mail",
    "Two different addresses are saved for this account.",
    "Only you can make this choice.",
    "Connect the account again to fix this.",
  ])
    expect(view.host.textContent).toContain(label);
  // Switches only where they do something: the one account that works.
  expect(view.host.querySelectorAll('[role="switch"][aria-checked="false"]')).toHaveLength(4);
  expect(view.host.querySelectorAll('[role="switch"][disabled]')).toHaveLength(1);
  expect(view.host.textContent).not.toContain(account.channelHandleHash);
  expect(account.inventory?.identityConflicts).toHaveLength(1);
  await view.unmount();
});

it("renders only this account's granted scopes and plain-language capabilities", async () => {
  const view = await screen(
    [account],
    [
      {
        ...descriptor,
        id: `${descriptor.id}-other`,
        account: `${account.id}-other`,
        grantedScopes: ["other-account-scope"],
      },
      descriptor,
    ],
    "mail",
  );
  expect([...view.host.querySelectorAll(".agent-scopes li")].map((li) => li.textContent)).toEqual(
    descriptor.grantedScopes,
  );
  expect(view.host.textContent).not.toContain("other-account-scope");
  const scopeDetails = view.host.querySelector(".agent-scopes")?.closest("details");
  expect(scopeDetails?.open).toBe(false);
  expect(scopeDetails?.querySelector("summary")?.textContent).toBe("Technical details");
  expect(view.host.textContent).toContain("Can carry event and other detailsYes");
  expect(view.host.textContent).toContain("Private from the service itselfNo");
  await view.unmount();
});

it("distinguishes no granted scopes from scopes the daemon has not recorded", async () => {
  const empty = await screen([account], [{ ...descriptor, grantedScopes: [] }], "mail");
  expect(empty.host.textContent).toContain("Access granted by the serviceNone");
  await empty.unmount();
  const missing = await screen([account], [], "mail");
  expect(missing.host.textContent).toContain("Access granted by the serviceYour agent hasn't said");
  expect(missing.host.textContent).toContain("Your agent fills this in");
  await missing.unmount();
});
