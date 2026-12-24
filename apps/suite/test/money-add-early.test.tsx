// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AddTransactionProvider, useAddTransaction } from "@/apps/money/components/add-transaction";

const money = vi.hoisted(() => ({
  value: { accounts: [] as { id: string }[], status: "loading" },
}));
vi.mock("@/apps/money/state/money-context", () => ({ useMoney: () => money.value }));
vi.mock("@/apps/money/components/money-forms", () => ({
  AccountDialog: ({ open }: { open: boolean }) => (open ? <p>Add account</p> : null),
}));
vi.mock("@/apps/money/components/transaction-dialog", () => ({
  TransactionDialog: ({ open }: { open: boolean }) => (open ? <p>Add transaction</p> : null),
}));
afterEach(cleanup);

function Add() {
  const add = useAddTransaction();
  return (
    <button type="button" onClick={() => add()}>
      Open
    </button>
  );
}
const page = () => (
  <AddTransactionProvider>
    <Add />
  </AddTransactionProvider>
);

// Pressed before the accounts were known, it used to ask for a first account.
it.each([
  ["ready", [{ id: "a" }], "Add transaction"],
  ["empty", [], "Add account"],
  ["error", [], undefined],
])("waits for the accounts when pressed early, then follows them (%s)", (status, accounts, shown) => {
  money.value = { accounts: [], status: "loading" };
  const view = render(page());
  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  expect(screen.queryByText(/^Add/)).toBeNull();
  money.value = { accounts, status };
  view.rerender(page());
  expect(screen.queryByText(/^Add/)?.textContent).toBe(shown);
});
