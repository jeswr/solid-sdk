// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { defaultMandate } from "@jeswr/agent-mandate/issue";
import { afterEach, expect, it, vi } from "vitest";
import { createAgentClient } from "../src/apps/agent/lib/client";
import * as hooks from "../src/apps/agent/lib/hooks";
import * as mandates from "../src/apps/agent/lib/mandates";
import { act, h, mount } from "./drive-ui-dom";
import { clearMessages, messages, shown } from "./unsaved-toasts";

// Radix reads DOM availability at import time; initialise the harness first.
const device = await import("../src/apps/agent/components/approval-key-setup-sheet");
const { PermissionsScreen } = await import("../src/apps/agent/components/permissions");

afterEach(() => vi.restoreAllMocks());
/** Shows the screen over what its two reads would have given. */
async function screen(data: object, requireKey = vi.fn(), earlier: unknown = []) {
  const session = {
    mode: "demo" as const,
    displayName: "Owner",
    webId: "https://owner.example/#me",
    fetch: vi.fn(),
    storageUrl: "https://pod.example/",
    subscribe: vi.fn(),
    reset: vi.fn(),
  };
  const client = createAgentClient({
    fetch: session.fetch,
    storage: session.storageUrl,
    workspace: `${session.storageUrl}agent/`,
  });
  vi.spyOn(hooks, "useAgentWorkspace").mockReturnValue({ client, session });
  vi.spyOn(device, "useApprovalDevice").mockReturnValue({
    status: "ready",
    setup: vi.fn(),
    requireKey,
  });
  const latest = { status: "ready" as const, data, reload: vi.fn() };
  const history = {
    ...(earlier
      ? { status: "ready" as const, data: earlier }
      : { status: "error" as const, error: 0 }),
    reload: vi.fn(),
  } as hooks.Query<unknown>;
  vi.spyOn(hooks, "useAgentQuery").mockImplementation((key) =>
    key === client.paths.mandates ? history : latest,
  );
  return mount(h(PermissionsScreen));
}
const button = (name: string, root: ParentNode = document) =>
  [...root.querySelectorAll("button")].find((item) => item.textContent === name);
async function until(condition: () => boolean) {
  for (let i = 0; i < 200 && !condition(); i++)
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 5)));
  expect(condition()).toBe(true);
}

it("asks before it stops the permissions, and then says that there are none", async () => {
  const mandate = defaultMandate({
    id: "urn:mandate",
    ownerWebId: "https://owner.example/#me",
    agentWebId: "https://agent.example/#me",
    recipientHashes: [`sha256:${"a".repeat(64)}`],
    now: new Date(),
  });
  vi.stubGlobal("matchMedia", window.matchMedia);
  const revoke = vi.spyOn(mandates, "revokeMandate").mockResolvedValue(undefined as never);
  const view = await screen(
    { mandate, accounts: [], agent: mandate.subject },
    vi.fn(async (run: () => void) => run()),
  );
  const stop = () => button("Stop using these permissions", view.host);
  await act(() => stop()?.click());
  await until(() => button("Keep them") !== undefined);
  await act(() => button("Keep them")?.click());
  await until(() => document.activeElement === stop());
  expect(revoke).not.toHaveBeenCalled();
  await act(() => stop()?.click());
  await until(() => button("Stop using them") !== undefined);
  await act(() => button("Stop using them")?.click());
  await until(() => Boolean(view.host.textContent?.includes("Your agent has no permissions now")));
  expect(revoke).toHaveBeenCalledOnce();
  expect(view.host.textContent).not.toContain("have been saved");
  await until(() => Boolean(document.activeElement?.textContent?.includes("no permissions now")));
  await view.unmount();
});

it("offers nothing to sign when the pod says the agent is somebody else", async () => {
  const stranger = "https://pod.example/agent/descriptors/agent.ttl";
  const view = await screen({ accounts: [], stranger });
  expect(view.host.textContent).toContain(
    "Something in your pod says your agent is somebody else.",
  );
  expect(view.host.querySelector("details code")?.textContent).toBe(stranger);
  expect(view.host.textContent).not.toContain("hasn't checked in yet");
  for (const name of ["Try it out", "Book free meetings for me", "Choose for myself"])
    expect(button(name, view.host)?.disabled).toBe(true);
  // There is nothing to stop.
  expect(button("Stop using these permissions", view.host)).toBeUndefined();
  await view.unmount();
});

// Whoever had left the page believed that the agent was stopped.
it("says that the permissions still apply when stopping them fails after the page is left", async () => {
  vi.stubGlobal("matchMedia", window.matchMedia);
  let fail = () => {};
  vi.spyOn(mandates, "revokeMandate").mockReturnValue(
    new Promise<never>((_, reject) => {
      fail = () => reject(new Error("offline"));
    }),
  );
  const view = await screen(
    { accounts: [], stranger: "https://pod.example/agent/descriptors/agent.ttl" },
    vi.fn(async (run: () => void) => run()),
    [{ id: "urn:mandate", status: "active", key: "one" }],
  );
  await act(() => button("Stop using these permissions", view.host)?.click());
  await until(() => button("Stop using them") !== undefined);
  await act(() => button("Stop using them")?.click());
  await view.unmount();
  clearMessages();
  await act(async () => fail());
  expect(messages()).toEqual(["We couldn't save your agent's permissions."]);
  expect(shown("permissions")?.description).toContain("The previous ones still apply.");
  clearMessages();
});

// The whole card used to be replaced, so whoever could write that file could take Stop away.
it("can still stop the permissions when the pod says the agent is somebody else", async () => {
  const revoke = vi.spyOn(mandates, "revokeMandate").mockResolvedValue(undefined as never);
  const stranger = "https://pod.example/agent/descriptors/agent.ttl";
  for (const earlier of [[{ id: "urn:mandate", status: "active", key: "one" }], undefined]) {
    const view = await screen(
      { accounts: [], stranger },
      vi.fn(async (run: () => void) => run()),
      earlier ?? null,
    );
    await act(() => button("Stop using these permissions", view.host)?.click());
    await until(() => button("Stop using them") !== undefined);
    await act(() => button("Stop using them")?.click());
    await until(() => Boolean(view.host.textContent?.includes("no permissions now")));
    await view.unmount();
  }
  expect(revoke).toHaveBeenCalledTimes(2);
});

it("keeps current permissions and the Stop control usable when history cannot load", async () => {
  const mandate = defaultMandate({
    id: "urn:mandate",
    ownerWebId: "https://owner.example/#me",
    agentWebId: "https://agent.example/#me",
    recipientHashes: [`sha256:${"a".repeat(64)}`],
    now: new Date(),
  });
  const session = {
    mode: "demo" as const,
    displayName: "Owner",
    webId: mandate.issuer,
    fetch: vi.fn(),
    storageUrl: "https://pod.example/",
    subscribe: vi.fn(),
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
  const data = { mandate, accounts: [], agent: mandate.subject, emailBindings: [], sentHashes: [] };
  vi.spyOn(hooks, "useAgentQuery").mockImplementation((key) =>
    key === client.paths.mandates
      ? { status: "error", error: new Error("Unreadable history"), reload: vi.fn() }
      : { status: "ready", data, reload: vi.fn() },
  );
  const view = await mount(h(PermissionsScreen));
  const stop = [...view.host.querySelectorAll("button")].find(
    (button) => button.textContent === "Stop using these permissions",
  );
  expect(stop?.disabled).toBe(false);
  expect(view.host.textContent).toContain("What it may do now");
  expect(view.host.textContent).not.toContain("Couldn't read your permissions");
  await view.unmount();
});
