// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { h, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname }));

import { NotFoundPage } from "../src/shell/errors/not-found-page";

// A broken link inside an app used to offer Home only, with no way back to the app.
it.each([
  ["/drive/no-such-page", "Go to Drive", "/drive"],
  ["/no-such-page", "Go to Home", "/home"],
])("a broken link at %s offers %s", async (pathname, name, href) => {
  mocks.pathname = pathname;
  const view = await mount(h(NotFoundPage));
  await vi.waitFor(() => {
    const link = view.host.querySelector(".shell-error-actions a");
    expect(link?.textContent).toBe(name);
    expect(link?.getAttribute("href")).toBe(href);
  });
  expect(view.host.querySelector('a[href="/search"]')).not.toBeNull();
  await view.unmount();
});
