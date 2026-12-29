// AUTHORED-BY Claude Opus 5.5
// Set up the DOM before Radix chooses its browser layout effects.
import "./drive-ui-dom";

import { expect, it, vi } from "vitest";
import { FolderRepair } from "../src/apps/health/components/folder-repair";
import type { HealthFolderState } from "../src/apps/health/lib/model/io";
import { act, click, deferred, h, mount } from "./drive-ui-dom";

const button = (host: Element) => host.querySelector("button");
function store(state: HealthFolderState, seal = vi.fn(async () => {})) {
  return { inspectFolder: vi.fn(async () => state), sealFolder: seal };
}

it("offers to seal a repairable folder and seals it only when the owner confirms", async () => {
  const sealing = deferred<void>();
  const repair = store(
    { state: "repairable" },
    vi.fn(() => sealing.promise),
  );
  const onSealed = vi.fn();
  const view = await mount(h(FolderRepair, { store: repair, onSealed }));
  await act(async () => {});
  expect(view.host.textContent).toContain("It is still empty");
  expect(repair.sealFolder).not.toHaveBeenCalled();
  await click(button(view.host) as Element);
  expect(repair.sealFolder).toHaveBeenCalledOnce();
  expect(button(view.host)?.disabled).toBe(true);
  expect(view.host.textContent).toContain("Making it private");
  await act(async () => sealing.resolve());
  expect(onSealed).toHaveBeenCalledOnce();
});

it("reports a seal that failed, without retrying it", async () => {
  const repair = store(
    { state: "repairable" },
    vi.fn(async () => {
      throw new Error("refused");
    }),
  );
  const onSealed = vi.fn();
  const view = await mount(h(FolderRepair, { store: repair, onSealed }));
  await act(async () => {});
  await click(button(view.host) as Element);
  expect(view.host.querySelector('[role="alert"]')?.textContent).toContain(
    "couldn't make your Health folder private",
  );
  expect(onSealed).not.toHaveBeenCalled();
  expect(button(view.host)).toBeNull();
});

it.each([
  [{ state: "not-repairable", reason: "own-policy" }, "its own sharing settings"],
  [{ state: "not-repairable", reason: "contents" }, "files Health didn't put there"],
] as const)("explains, with no action, why %j is left as it is", async (state, text) => {
  const view = await mount(h(FolderRepair, { store: store(state), onSealed: vi.fn() }));
  await act(async () => {});
  expect(view.host.textContent).toContain(text);
  expect(view.host.textContent).toContain("pod's sharing settings");
  expect(button(view.host)).toBeNull();
});

it.each([
  { state: "private" },
  { state: "not-repairable", reason: "unknown" },
] as const)("adds nothing for %j", async (state) => {
  const view = await mount(h(FolderRepair, { store: store(state), onSealed: vi.fn() }));
  await act(async () => {});
  expect(view.host.textContent).toBe("");
});

it("ignores an inspection that finishes after it is gone", async () => {
  const late = deferred<HealthFolderState>();
  const repair = { inspectFolder: vi.fn(() => late.promise), sealFolder: vi.fn() };
  const view = await mount(h(FolderRepair, { store: repair, onSealed: vi.fn() }));
  expect(view.host.textContent).toBe("");
  await view.unmount();
  await act(async () => late.resolve({ state: "repairable" }));
  expect(view.host.textContent).toBe("");
});
