// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../../../packages/suite-ui/node_modules/@testing-library/react";

vi.mock("next/navigation", () => ({
  usePathname: () => "/notes",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("next/link", () => ({
  default: ({ onNavigate: _onNavigate, ...props }: Record<string, unknown>) => (
    <a {...props} data-client-link="" />
  ),
}));

const reset = vi.hoisted(() => vi.fn(async (_href: string) => {}));
vi.mock("../../src/shell/session/reset-demo", () => ({ resetDemo: reset }));

import {
  AccountMenuFixture,
  fixtureAccountsValue,
} from "../../src/app/dev/components/account-menu/fixtures";
import { AccountMenu } from "../../src/shell/account/account-menu";
import { warnBeforeLeaving } from "../../src/shell/lib/leave-warning";
import { AccountsContext } from "../../src/shell/session/accounts-context";
import { demoAccount } from "../../src/shell/session/demo-backend";
import { unsavedDrafts } from "../../src/shell/session/unsaved-drafts";

const confirm = vi.fn(() => false);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  confirm.mockReset();
});
const open = () => {
  render(<AccountMenuFixture />);
  fireEvent.click(screen.getByRole("button", { name: /Avery Reed/ }));
};

it("has Settings, which opens without loading the page again and closes the menu", () => {
  open();
  const settings = screen.getByRole("link", { name: "Settings" });
  expect(settings.getAttribute("href")).toBe("/settings");
  expect(settings.hasAttribute("data-client-link")).toBe(true);
  fireEvent.click(settings);
  expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
});

it("says that reporting a problem opens GitHub", () => {
  open();
  const report = screen.getByRole("link", { name: /^Report a problem/ });
  expect(report.textContent).toContain("Opens GitHub, needs an account");
});

it.each([
  ["switching account", /Robin Fern/, "Robin Fern is active"],
  ["signing out", /^Sign out$/, "Robin Fern is active"],
])("asks before %s while something is unsaved", async (_name, control, after) => {
  vi.stubGlobal("confirm", confirm);
  const release = warnBeforeLeaving();
  open();
  confirm.mockReturnValueOnce(false).mockReturnValueOnce(true);
  fireEvent.click(screen.getByRole("button", { name: control }));
  expect(screen.queryByText(after, { exact: false })).toBeNull();
  // Nothing was lost, so the menu stays where it was.
  fireEvent.click(screen.getByRole("button", { name: control }));
  await screen.findByText(after, { exact: false });
  expect(confirm).toHaveBeenCalledTimes(2);
  release();
});

it("offers Reset demo only in the demo", () => {
  open();
  expect(screen.queryByRole("button", { name: "Reset demo" })).toBeNull();
});

it("resets the demo only once confirmed, and once at a time", async () => {
  const value = fixtureAccountsValue({ activeId: "demo", accounts: [demoAccount] }, () => {});
  render(
    <AccountsContext.Provider value={value}>
      <AccountMenu />
    </AccountsContext.Provider>,
  );
  const ask = async () => {
    fireEvent.click(screen.getByRole("button", { name: new RegExp(demoAccount.name) }));
    fireEvent.click(screen.getByRole("button", { name: "Reset demo" }));
    return screen.findByRole("alertdialog", { name: "Reset the demo?" });
  };
  await ask();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(reset).not.toHaveBeenCalled();
  reset.mockRejectedValueOnce(new Error("blocked"));
  await ask();
  fireEvent.click(screen.getByRole("button", { name: "Reset demo" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(reset.mock.calls).toEqual([["/notes"]]);
  // While it runs the question stays, and can't be answered twice.
  reset.mockReturnValueOnce(new Promise(() => {}));
  await ask();
  fireEvent.click(screen.getByRole("button", { name: "Reset demo" }));
  expect(screen.getByRole("button", { name: "Reset demo" })).toHaveProperty("disabled", true);
  fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
  expect(screen.getByRole("alertdialog")).toBeDefined();
});

it("counts an unfinished link before sign-out, only for its own account", () => {
  sessionStorage.setItem(
    "suite.bookmarks.quick.v1:https://bob.example/#me\u0000https://bob.example/",
    "[]",
  );
  expect(unsavedDrafts([demoAccount])).toBeUndefined();
  sessionStorage.setItem(
    `suite.bookmarks.quick.v1:${demoAccount.webId}\u0000${demoAccount.storageUrl}`,
    "[]",
  );
  expect(unsavedDrafts([demoAccount])).toBe("Bookmarks");
  sessionStorage.clear();
});

it("asks before a sign-out that would delete work only this device has", async () => {
  const webId = fixtureAccountsValue({ activeId: "demo", accounts: [demoAccount] }, () => {}).active
    ?.webId as string;
  const signOut = vi.fn(async () => {});
  const value = {
    ...fixtureAccountsValue({ activeId: "demo", accounts: [demoAccount] }, () => {}),
    signOut,
  };
  localStorage.setItem(
    `journal:draft:1:${JSON.stringify([webId, demoAccount.storageUrl, "1"])}`,
    "{}",
  );
  localStorage.setItem(
    `journal:draft:1:${JSON.stringify(["https://bob.example/#me", "/", "2"])}`,
    "{}",
  );
  localStorage.setItem(
    `whiteboard.drafts.v1:${encodeURIComponent(webId)}:${encodeURIComponent(demoAccount.storageUrl)}:a`,
    "{}",
  );
  localStorage.setItem(`solid-slides:drafts:demo:${webId}:${demoAccount.storageUrl}`, "{}");
  // Boards and presentations are kept for the account. A reply that was sent and a note about a
  // public site are not work.
  localStorage.setItem(`events:reply:${webId}:party`, "{}");
  localStorage.setItem(
    `publish:outdated:1:${JSON.stringify([webId, `demo:${demoAccount.storageUrl}`])}`,
    "[]",
  );
  sessionStorage.setItem(`suite.tasks.draft.v1:${webId}:inbox`, "{}");
  // A link that Bookmarks is still saving, and a new event, are deleted too.
  sessionStorage.setItem(
    `suite.bookmarks.unsent.v1:${webId}\u0000${demoAccount.storageUrl}`,
    "[{}]",
  );
  sessionStorage.setItem(`events:form:${webId}`, JSON.stringify({ id: "party" }));
  render(
    <AccountsContext.Provider value={value}>
      <AccountMenu />
    </AccountsContext.Provider>,
  );
  const menu = () => fireEvent.click(screen.getByRole("button", { name: /^Account: / }));
  const leave = () => fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
  menu();
  leave();
  const question = await screen.findByRole("alertdialog");
  expect(question.textContent).toContain(
    "Work in Bookmarks, Events, Journal and Tasks hasn't been saved",
  );
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Account: / }));
  expect(signOut).not.toHaveBeenCalled();
  menu();
  leave();
  await screen.findByRole("alertdialog");
  leave();
  await waitFor(() => expect(signOut).toHaveBeenCalledExactlyOnceWith(demoAccount.id));
  localStorage.clear();
  sessionStorage.clear();
});
it.each([
  ['{"id":"party","untouched":true}', undefined],
  ["not json", undefined],
  ["null", "Events"],
  ['{"id":"party"}', "Events"],
])("counts a new event as work only once somebody wrote in it: %s", (kept, apps) => {
  sessionStorage.setItem(`events:form:${demoAccount.webId}`, kept);
  expect(unsavedDrafts([demoAccount])).toBe(apps);
  sessionStorage.clear();
});
