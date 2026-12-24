// AUTHORED-BY Claude Opus 5.6
/**
 * Coming back to the page makes everything be read again. On a slow or unreachable pod that used
 * to blank the screen, and take with it whatever the person was in the middle of.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentWorkspaceProvider } from "../src/apps/agent/lib/hooks";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, h, mount } from "./drive-ui-dom";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/agent",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("../src/apps/agent/components/approval-key-setup-sheet", () => ({
  useApprovalDevice: () => ({ requireKey: vi.fn() }),
}));

import { AccountsScreen } from "../src/apps/agent/components/accounts";
import { ActivityScreen } from "../src/apps/agent/components/activity";
import { ApprovalsScreen } from "../src/apps/agent/components/approvals";
import { InboxScreen } from "../src/apps/agent/components/inbox";
import { PermissionsScreen } from "../src/apps/agent/components/permissions";

vi.stubGlobal("matchMedia", window.matchMedia);
vi.stubGlobal("location", window.location);
// The switches on an account look for the form around them.
vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
afterEach(() => {
  vi.restoreAllMocks();
});
const wait = (ms: number) =>
  act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, ms));
  });
async function until(condition: () => unknown) {
  const deadline = performance.now() + 6000;
  while (!condition() && performance.now() < deadline) await wait(5);
  expect(condition()).toBeTruthy();
}

async function open(screen: ReturnType<typeof h>) {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(Date.now()) });
  const listeners = new Set<(url: string) => void>();
  const network = { before: async () => {} };
  const session: PodSession = {
    mode: "solid",
    webId: DEMO_WEBID,
    displayName: "Alice",
    storageUrl: DEMO_ROOT,
    publicFetch: pod.fetch,
    fetch: async (input, init) => {
      await network.before();
      return pod.fetch(input, init);
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const view = await mount(
    h(AgentWorkspaceProvider, { session, children: screen, fallback: () => null }),
  );
  const press = (name: string) =>
    act(async () => {
      const found = [...view.host.querySelectorAll("button")].find(
        (node) => node.textContent?.trim() === name || node.getAttribute("aria-label") === name,
      );
      if (!found) throw new Error(`No button “${name}”`);
      found.click();
    });
  return {
    view,
    network,
    press,
    text: () => view.host.textContent ?? "",
    /** What every session announces when the person comes back to the page. */
    focus: () =>
      act(async () => {
        for (const listener of listeners) listener(DEMO_ROOT);
      }),
  };
}

describe("coming back to the page", () => {
  it.each([
    ["Approvals", h(ApprovalsScreen, {}), "Dana Finch"],
    ["Permissions", h(PermissionsScreen, {}), "Asks you first"],
    ["Accounts", h(AccountsScreen, {}), "Personal Gmail"],
    ["Inbox", h(InboxScreen, { binding: "gmail" }), "Helpers' meeting"],
    ["Activity", h(ActivityScreen, {}), "Talked with you"],
  ])("keeps %s on screen while the pod is slow, and when it can't be reached", async (_name, screen, words) => {
    const f = await open(screen);
    await until(() => f.text().includes(words));
    const marked = f.view.host.querySelector("h1, h2") as HTMLElement;
    let release = () => {};
    const slow = new Promise<void>((resolve) => {
      release = resolve;
    });
    f.network.before = () => slow;
    await f.focus();
    await wait(500);
    expect(f.text()).toContain(words);
    f.network.before = async () => {
      throw new TypeError("offline");
    };
    release();
    await f.focus();
    await until(() => f.text().includes("Couldn't check for anything newer."));
    expect(f.text()).toContain(words);
    // The same elements, so nothing that was open, chosen or typed went with them.
    expect(marked.isConnected).toBe(true);
    f.network.before = async () => {};
    await f.press("Try again");
    await until(() => !f.text().includes("Couldn't check for anything newer."));
    expect(f.text()).toContain(words);
    await f.view.unmount();
  });

  it("keeps the choices made so far in the permissions being written", async () => {
    const f = await open(h(PermissionsScreen, {}));
    await until(() => f.text().includes("Choose for myself"));
    await f.press("Choose for myself");
    await until(() => f.text().includes("Choose what it may do"));
    const boxes = () => [
      ...f.view.host.querySelectorAll<HTMLElement>('[role="checkbox"], input[type="checkbox"]'),
    ];
    const box = boxes()[0] as HTMLElement;
    const checked = () =>
      box.getAttribute("aria-checked") ?? String((box as HTMLInputElement).checked);
    const before = checked();
    await act(async () => box.click());
    const chosen = checked();
    expect(chosen).not.toBe(before);
    f.network.before = async () => {
      throw new TypeError("offline");
    };
    await f.focus();
    await wait(500);
    expect(box.isConnected).toBe(true);
    expect(checked()).toBe(chosen);
    await f.view.unmount();
  });
});
