// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
// First: Radix portals only mount when a document exists while they load.
import "./drive-ui-dom";
import type { ChannelCapability } from "@jeswr/agent-model";
import { exampleRecords } from "@jeswr/agent-model/testing";
import { afterEach, expect, it, vi } from "vitest";
import { AccountsScreen } from "../src/apps/agent/components/accounts";
import * as device from "../src/apps/agent/components/approval-key-setup-sheet";
import * as accounts from "../src/apps/agent/lib/accounts";
import { createAgentClient } from "../src/apps/agent/lib/client";
import { collection } from "../src/apps/agent/lib/collections";
import * as hooks from "../src/apps/agent/lib/hooks";
import type { DisplayControl } from "../src/apps/agent/lib/readers";
import { act, h, mount } from "./drive-ui-dom";

vi.mock("next/link", () => ({ default: "a" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
afterEach(() => vi.restoreAllMocks());

const account: accounts.AccountView = {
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
const change: DisplayControl = {
  id: "https://pod.example/agent/control/1.trig",
  kind: "SetBindingState",
  attributedTo: "https://owner.example/#me",
  target: account.id,
  binding: "gmail",
  bindingState: "disabled",
  createdAt: "2026-11-01T12:00:00Z",
  expires: "2026-11-02T12:00:00Z",
  verification: "verified",
};
async function screen(
  list = [account],
  descriptors = [descriptor],
  id?: string,
  receipts: { controls?: DisplayControl[]; applied?: string[]; demo?: boolean } = {},
) {
  const session = {
    webId: receipts.demo ? "https://alice.demo.pod/profile/card#me" : "https://owner.example/#me",
    fetch: vi.fn(),
    storageUrl: receipts.demo ? "https://alice.demo.pod/" : "https://pod.example/",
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
    requireKey: vi.fn(async (run: () => void) => run()),
  });
  const row = <T extends { id: string }>(record: T) => ({
    record,
    url: record.id,
    etag: null,
    verified: "unchecked" as const,
  });
  const heartbeat = {
    id: client.paths.heartbeat,
    at: "2026-11-01T12:01:00Z",
    applied: receipts.applied ?? [],
  };
  const data = [
    list.map((record) => ({ record, url: record.id })),
    descriptors.map((record) => ({ record, url: record.id })),
    undefined,
    {
      heartbeat: collection([row(heartbeat)]),
      controls: collection((receipts.controls ?? []).map(row)),
    },
  ];
  let calls = 0;
  vi.spyOn(hooks, "useAgentQuery").mockImplementation(() => ({
    status: "ready",
    data: data[calls++ % 4],
    reload: vi.fn(),
  }));
  vi.stubGlobal("matchMedia", window.matchMedia);
  vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
  return mount(h(AccountsScreen, id ? { id } : {}));
}

const button = (name: string, root: ParentNode = document) =>
  [...root.querySelectorAll("button")].find((item) => item.textContent === name);

/** Dialogs mount over several commits. */
async function until(condition: () => boolean, timeoutMs = 5000) {
  const deadline = performance.now() + timeoutMs;
  while (!condition() && performance.now() < deadline)
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  expect(condition()).toBe(true);
}

it("puts working accounts first, then broken ones, then those it could connect", async () => {
  const list = (["none", "setup-required", "connected", "error", "disabled"] as const).map(
    (bindingState, i) => ({
      ...account,
      id: `${account.id}-${i}`,
      bindingState,
      ...(i === 4 ? { channel: "matrix", provider: "matrix" } : {}),
    }),
  );
  const view = await screen(list);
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

it("shows a disconnected account as off and offers to reconnect it", async () => {
  const off = {
    ...account,
    bindingState: "disabled" as const,
    restrictions: { read: true, triage: true, draft: true, send: true },
  };
  const view = await screen([off], [descriptor], "mail");
  expect(view.host.querySelectorAll('[role="switch"][aria-checked="true"]')).toHaveLength(0);
  expect(view.host.querySelectorAll('[role="switch"][disabled]')).toHaveLength(4);
  const buttons = [...view.host.querySelectorAll("button")].map((button) => button.textContent);
  expect(buttons).toContain("Connect again");
  expect(buttons).not.toContain("Disconnect");
  await view.unmount();
});

it("keeps the focus on Connect again while a disconnect is saved", async () => {
  let saved = () => {};
  const persist = vi
    .spyOn(accounts, "persistAccountPatch")
    .mockImplementation(() => new Promise((done) => (saved = () => done(account))));
  const view = await screen([account], [descriptor], "mail");
  await act(() => button("Disconnect", view.host)?.click());
  await until(() => !!document.querySelector('[role="alertdialog"]'));
  const dialog = document.querySelector('[role="alertdialog"]') as HTMLElement;
  await act(() => button("Disconnect", dialog)?.click());
  await until(() => persist.mock.calls.length === 1);
  const again = () => button("Connect again", view.host) as HTMLButtonElement;
  await until(() => document.activeElement === again());
  // A disabled button can't hold the focus, and this one does nothing until the change is saved.
  expect(again().disabled).toBe(false);
  expect(again().getAttribute("aria-disabled")).toBe("true");
  await act(() => again().click());
  expect(persist).toHaveBeenCalledTimes(1);
  await act(async () => saved());
  await until(() => !again().hasAttribute("aria-disabled"));
  expect(document.activeElement).toBe(again());
  await view.unmount();
});

it.each([
  [200, false],
  [20, true],
])("says when a permission runs out in %s days, and offers to renew it: %s", async (days, offered) => {
  const at = Date.now() + days * 86_400_000;
  const patch = { bindingState: "connected" as const };
  const persist = vi.spyOn(accounts, "persistAccountPatch").mockResolvedValue(account);
  const view = await screen([{ ...account, lapse: { at, patch } }], [descriptor], "mail");
  const date = new Date(at).toLocaleDateString("en-GB", { dateStyle: "long" });
  expect(view.host.textContent).toContain(
    `Your agent stops using this account on ${date} unless you renew it.`,
  );
  const renew = button("Renew for a year", view.host);
  expect(!!renew).toBe(offered);
  if (renew) {
    await act(() => renew.click());
    expect(persist.mock.calls[0]?.[3]).toEqual(patch);
  }
  await view.unmount();
});

it("names the switches that run out", async () => {
  const lapse = { at: Date.now(), patch: { restrictions: { read: true, send: true } } };
  const view = await screen([{ ...account, lapse }], [descriptor], "mail");
  expect(view.host.textContent).toContain("Permission to read messages and send messages ends on");
  await view.unmount();
});

it("offers to replace a change dated in the future, and does so only when asked", async () => {
  const persist = vi
    .spyOn(accounts, "persistAccountPatch")
    .mockRejectedValueOnce(new accounts.ClockAheadError(Date.now() + 86_400_000))
    .mockResolvedValue(account);
  const off = { ...account, bindingState: "disabled" as const };
  const view = await screen([off], [descriptor], "mail");
  await act(() => button("Connect again", view.host)?.click());
  await until(() => !!button("Replace it"));
  expect(document.body.textContent).toContain("Everything else that is off for this account stays");
  expect(persist).toHaveBeenCalledTimes(1);
  await act(() => button("Replace it")?.click());
  await until(() => persist.mock.calls.length === 2);
  expect(persist.mock.calls[1]?.[3]).toEqual({ bindingState: "connected" });
  expect(persist.mock.calls[1]?.[5]).toEqual({ replaceAhead: true });
  await view.unmount();
});

it.each([
  ["nothing without a signed change", { applied: [change.id] }, undefined],
  ["that the computer has it", { controls: [change], applied: [change.id] }, "has received"],
  [
    "that the computer hasn't yet",
    { controls: [change], applied: ["urn:older"] },
    "hasn't confirmed",
  ],
  [
    "nothing for a change that didn't verify",
    { controls: [{ ...change, verification: { invalid: "signature" } }] },
    undefined,
  ],
])("says %s", async (_, receipts, expected) => {
  const view = await screen([account], [descriptor], "mail", receipts);
  const text = view.host.textContent ?? "";
  if (expected) expect(text).toContain(expected);
  else expect(text).not.toContain("Your agent's computer");
  await view.unmount();
});

it("says that nothing confirms a change in the demo", async () => {
  const controls = [{ ...change, attributedTo: "https://alice.demo.pod/profile/card#me" }];
  const view = await screen([account], [descriptor], "mail", { controls, demo: true });
  expect(view.host.textContent).toContain("there is no computer to confirm your changes");
  await view.unmount();
});
