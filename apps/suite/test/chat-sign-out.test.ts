// AUTHORED-BY GPT-6.3 Astra
import { beforeEach, expect, it, vi } from "vitest";
import { ChatLocalState, pollDraftKey } from "../src/apps/chat/state/local-state";
import { ACCOUNTS_KEY, serializeAccounts } from "../src/shell/lib/accounts-store";
import { AccountsProvider, useAccounts } from "../src/shell/session/accounts-provider";
import { DemoBackend, demoAccount } from "../src/shell/session/demo-backend";
import { act, deferred, h, mount } from "./drive-ui-dom";

const notices = vi.hoisted(() => ({ show: vi.fn(), dismiss: vi.fn() }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: Object.assign(notices.show, { dismiss: notices.dismiss, getToasts: () => [] }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn() }),
}));

const { webId, storageUrl } = demoAccount;
const room = `${storageUrl}chat/rooms/garden/`;
const poll = pollDraftKey(room);
const key = (...parts: string[]) => `solid-suite:chat:v1:draft:${JSON.stringify(parts)}`;
const lock = key(webId, poll);
let accounts: ReturnType<typeof useAccounts>;
function Menu() {
  accounts = useAccounts();
  return null;
}

beforeEach(async () => {
  localStorage.clear();
  notices.show.mockReset().mockReturnValueOnce("original").mockReturnValue("updated");
  notices.dismiss.mockClear();
  localStorage.setItem(
    ACCOUNTS_KEY,
    serializeAccounts({ activeId: demoAccount.id, accounts: [demoAccount] }),
  );
  await mount(h(AccountsProvider, { backends: [new DemoBackend()], children: h(Menu) }));
  expect(accounts.active?.id).toBe(demoAccount.id);
});

it.each([
  "alone",
  "with a message",
  "dismissed",
])("updates the sign-out notice when a closed poll tab's lock clears (%s)", async (mode) => {
  const marker = key(webId, poll, "closed");
  const gate = deferred<void>();
  const held = navigator.locks.request(lock, () => gate.promise);
  const real = mode !== "alone";
  if (real) new ChatLocalState(webId).setDraft(room, "Please keep this");
  localStorage.setItem(marker, "1");
  try {
    await act(() => accounts.signOut());
    await vi.waitFor(() =>
      expect(notices.show).toHaveBeenCalledWith(
        expect.stringContaining(real ? "2 unsent Chat messages" : "1 unsent Chat message"),
        expect.objectContaining({ duration: Number.POSITIVE_INFINITY }),
      ),
    );
    expect(localStorage.getItem(marker)).toBe("1");
    if (mode === "dismissed") notices.show.mock.calls[0]?.[1].onDismiss();
  } finally {
    await act(async () => {
      gate.resolve();
      await held;
      await navigator.locks.request(lock, () => {});
    });
  }
  expect(localStorage.getItem(marker)).toBeNull();
  if (mode !== "dismissed")
    await vi.waitFor(() => expect(notices.dismiss).toHaveBeenCalledWith("original"));
  if (mode === "with a message") {
    await vi.waitFor(() =>
      expect(notices.show).toHaveBeenLastCalledWith(
        expect.stringContaining("1 unsent Chat message is"),
        expect.objectContaining({ action: expect.objectContaining({ label: "Discard" }) }),
      ),
    );
    expect(new ChatLocalState(webId).draft(room)).toBe("Please keep this");
    await act(() => notices.show.mock.calls.at(-1)?.[1].action.onClick());
    expect(new ChatLocalState(webId).draft(room)).toBe("");
  } else expect(notices.show).toHaveBeenCalledOnce();
});
