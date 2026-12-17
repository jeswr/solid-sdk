// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { createElement as h } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useCreateIntent } from "../src/shell/create-intent";

const nav = vi.hoisted(() => ({
  search: "",
  pathname: "/drive/my",
  replace: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ replace: nav.replace, push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.search),
}));

function Probe({ handlers }: { handlers: Record<string, () => boolean> }) {
  useCreateIntent(handlers);
  return null;
}
beforeEach(() => {
  nav.search = "";
  nav.replace.mockClear();
});
afterEach(cleanup);

it("runs the matching handler once it is ready, then drops the request (sst-239c)", () => {
  nav.search = "create=folder&view=grid";
  let ready = false;
  const folder = vi.fn(() => ready);
  const view = render(h(Probe, { handlers: { folder } }));
  expect(folder).toHaveBeenCalledTimes(1);
  expect(nav.replace).not.toHaveBeenCalled();
  ready = true;
  view.rerender(h(Probe, { handlers: { folder } }));
  expect(nav.replace).toHaveBeenCalledWith("/drive/my?view=grid");
  // A re-render before the address updates never creates twice.
  view.rerender(h(Probe, { handlers: { folder } }));
  expect(folder).toHaveBeenCalledTimes(2);
  // The same request arriving again later is a new request.
  nav.search = "";
  view.rerender(h(Probe, { handlers: { folder } }));
  nav.search = "create=folder&view=grid";
  view.rerender(h(Probe, { handlers: { folder } }));
  expect(folder).toHaveBeenCalledTimes(3);
});

it("removes unknown actions and inherited names without running anything (L2)", () => {
  const folder = vi.fn(() => true);
  for (const action of ["unknown", "toString", "constructor"]) {
    nav.search = `create=${action}&view=grid`;
    render(h(Probe, { handlers: { folder } }));
    cleanup();
  }
  expect(folder).not.toHaveBeenCalled();
  expect(nav.replace.mock.calls).toEqual([
    ["/drive/my?view=grid"],
    ["/drive/my?view=grid"],
    ["/drive/my?view=grid"],
  ]);
});
