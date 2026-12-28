// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, h, mount } from "./drive-ui-dom";

const state = vi.hoisted(() => ({ missing: true, asked: 0, toast: vi.fn() }));
const missing = vi.hoisted(() => () => {
  state.asked++;
  if (state.missing)
    throw Object.assign(new Error("Loading chunk 1 failed."), { name: "ChunkLoadError" });
});
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<object>()),
  toast: { error: state.toast },
}));
vi.mock("../src/apps/home/components/permissions/home-agent-permissions", () => ({
  // biome-ignore lint/style/useNamingConvention: the component's own name.
  get HomeAgentPermissions() {
    missing();
    return () => h("p", null, "Your agent");
  },
}));
vi.mock("../src/lib/session/pod-session", () => ({
  usePodSessionState: () => ({ status: "ready", session: {} }),
}));
vi.mock("../src/lib/route-params", () => ({ useRoutePathname: () => "/docs/new" }));
vi.mock("../src/apps/docs/components/document-list", () => ({ DocumentList: () => null }));
vi.mock("../src/apps/docs/components/document-editor", () => ({
  // biome-ignore lint/style/useNamingConvention: the component's own name.
  get DocumentEditor() {
    missing();
    return () => null;
  },
}));

import { DocsWorkspace } from "../src/apps/docs/components/docs-workspace";
import { LazyAgentPermissions } from "../src/apps/home/components/permissions/lazy-agent-permissions";
import { toastFailure } from "../src/lib/load-failure";

beforeEach(() => {
  state.missing = true;
  state.asked = 0;
  state.toast.mockClear();
});
afterEach(() => vi.restoreAllMocks());

it("gives a way back when the document editor is missing", async () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const view = await mount(h(DocsWorkspace));
  await vi.waitFor(() =>
    expect(state.toast).toHaveBeenCalledWith(expect.stringContaining("You're offline")),
  );
  expect(document.querySelector("main#main-content [role=alert]")?.textContent).toContain("editor");
  expect(document.querySelector("main button")?.textContent).toBe("Reload");
  await view.unmount?.();
});

// A failed load once left Home without this block until the page was opened again.
it("asks for Home's agent permissions again when the device is back online", async () => {
  const view = await mount(h(LazyAgentPermissions));
  await vi.waitFor(() => expect(state.asked).toBe(1));
  expect(document.body.textContent).not.toContain("Your agent");
  state.missing = false;
  await act(async () => {
    window.dispatchEvent(new Event("online"));
  });
  await vi.waitFor(() => expect(document.body.textContent).toContain("Your agent"));
  await view.unmount?.();
});

it("says to reload when code is gone, and only then", () => {
  const gone = Object.assign(new Error("Loading chunk 1 failed."), { name: "ChunkLoadError" });
  toastFailure(new TypeError("Demo pod is offline", { cause: gone }), "Try again.");
  expect(state.toast).toHaveBeenLastCalledWith(
    expect.stringContaining("Reload the page"),
    expect.objectContaining({ action: expect.objectContaining({ label: "Reload" }) }),
  );
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  toastFailure(gone, "Try again.");
  expect(state.toast).toHaveBeenLastCalledWith(expect.stringContaining("You're offline"));
  toastFailure(new Error("Refused"), "Try again.");
  expect(state.toast).toHaveBeenLastCalledWith("Try again.");
});
