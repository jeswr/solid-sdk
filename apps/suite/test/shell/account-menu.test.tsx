// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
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

import { AccountMenuFixture } from "../../src/app/dev/components/account-menu/fixtures";
import { warnBeforeLeaving } from "../../src/shell/lib/leave-warning";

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
  expect(settings.getAttribute("href")).toBe("/settings/account");
  expect(settings.hasAttribute("data-client-link")).toBe(true);
  fireEvent.click(settings);
  expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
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
