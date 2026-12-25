// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CALENDAR_CACHE_PREFIX } from "../src/apps/calendar/state/offline-cache";
import {
  CONTACTS_CACHE_PREFIX,
  CONTACTS_OUTBOX_PREFIX,
} from "../src/apps/contacts/state/offline-cache";
import { CAPTURE_QUEUE_PREFIX, NOTES_SNAPSHOT_PREFIX } from "../src/apps/notes/lib/offline/keys";
import { CACHE_PREFIX as TASKS_PREFIX } from "../src/apps/tasks/state/offline-cache-key";
import { WALLET_CACHE_PREFIX } from "../src/apps/wallet/state/offline-cache-key";

const ALICE = "https://alice.example/profile#me";
const accounts = vi.hoisted(() => ({ value: null as null | { accounts: { webId: string }[] } }));
vi.mock("../src/shell/session/accounts-context", () => ({
  useOptionalAccounts: () => accounts.value,
}));
vi.mock("../src/shell/settings/preferences", () => ({
  usePreferences: () => ({ value: true, update: vi.fn(), status: "" }),
}));
const { OfflineSettings } = await import("../src/shell/settings/offline");

beforeEach(() => {
  localStorage.clear();
  accounts.value = { accounts: [{ webId: ALICE }] };
});
afterEach(cleanup);

async function clear() {
  fireEvent.click(screen.getByRole("button", { name: "Clear saved copies" }));
  const dialog = await screen.findByRole("alertdialog");
  return dialog;
}

it("clears the signed-in account's app copies and says which offline notes stay", async () => {
  localStorage.setItem(`${TASKS_PREFIX}${ALICE}\u0000s`, "{}");
  localStorage.setItem(`${CONTACTS_CACHE_PREFIX}${ALICE}\u0000s`, "{}");
  localStorage.setItem(`${NOTES_SNAPSHOT_PREFIX}${ALICE}\u0000s`, "{}");
  localStorage.setItem(`${CALENDAR_CACHE_PREFIX}${ALICE}\u0000s`, "{}");
  localStorage.setItem(`${WALLET_CACHE_PREFIX}${ALICE}\u0000s`, "{}");
  localStorage.setItem(`${CAPTURE_QUEUE_PREFIX}${ALICE}\u0000one`, "{}");
  render(<OfflineSettings />);
  const dialog = await clear();
  expect(dialog.textContent).toContain(
    "1 note you made offline is still waiting to be saved and will stay on this device.",
  );
  fireEvent.click(
    screen.getAllByRole("button", { name: "Clear saved copies" }).at(-1) as HTMLElement,
  );
  await screen.findByText("Saved copies cleared");
  expect(Object.keys(localStorage)).toEqual([`${CAPTURE_QUEUE_PREFIX}${ALICE}\u0000one`]);
});

it("counts several offline notes and says nothing when there are none or no accounts", async () => {
  localStorage.setItem(`${CAPTURE_QUEUE_PREFIX}${ALICE}\u0000one`, "{}");
  localStorage.setItem(`${CAPTURE_QUEUE_PREFIX}${ALICE}\u0000two`, "{}");
  localStorage.setItem(`${CONTACTS_OUTBOX_PREFIX}${ALICE}\u0000s`, "[1]");
  render(<OfflineSettings />);
  expect((await clear()).textContent).toContain(
    "2 notes you made offline and 1 change to your contacts are still waiting",
  );
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  cleanup();
  accounts.value = null;
  render(<OfflineSettings />);
  expect((await clear()).textContent).not.toContain("made offline");
});
