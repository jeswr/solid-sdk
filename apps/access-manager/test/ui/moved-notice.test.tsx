// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { MovedNotice } from "../../src/ui/MovedNotice.jsx";

// The suite reads `settings/access-records/`; this app once wrote `access-manager/grants/` and
// `access-manager/receipts/`, which nothing reads. The notice used to say the history had moved.
it("says that earlier approvals stay in the storage but are not listed in History", () => {
  render(<MovedNotice href="https://suite.example/permissions" />);
  expect(screen.getByText(/approved here before the move stays in your storage/)).toBeTruthy();
  expect(screen.getByText(/doesn’t list it in History/)).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/their history/);
  expect(
    screen.getByRole("link", { name: "Open Permissions in Solid Suite" }).getAttribute("href"),
  ).toBe("https://suite.example/permissions");
});
