// AUTHORED-BY Claude Opus 5.6
// Some reasons for a failure came without any button, so only reloading the page helped.
import { createRequire } from "node:module";
import type { ErrorCategory } from "@jeswr/suite-sdk/errors";
import { expect, it, vi } from "vitest";
import { click, h, mount } from "./drive-ui-dom";

const { errorStateCopy } = await import("@jeswr/suite-ui");
const { LibraryFailure } = await import("../src/apps/photos/components/library-state");
const { getAllByRole } = createRequire(
  new URL("../../../packages/suite-ui/package.json", import.meta.url),
)("@testing-library/dom") as {
  getAllByRole(container: HTMLElement, role: string, options: { name: RegExp }): HTMLElement[];
};

it.each(
  Object.keys(errorStateCopy) as ErrorCategory[],
)("offers exactly one way to ask again when the failure is %s", async (failure) => {
  const retry = vi.fn();
  const view = await mount(h(LibraryFailure, { failure, retry }));
  const [button, ...others] = getAllByRole(view.host, "button", {
    name: /again|retry|reload|sign in/i,
  });
  expect(others).toEqual([]);
  await click(button as HTMLElement);
  expect(retry).toHaveBeenCalledOnce();
});
