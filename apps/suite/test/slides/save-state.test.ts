// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { h, mount } from "../drive-ui-dom";

const now = vi.hoisted(() => ({ pending: 0, error: false, online: "online" }));
vi.mock("@/shell/sync/connection-state", () => ({ useConnectionState: () => now.online }));
vi.mock("../../src/apps/slides/state/slides-context", () => ({
  useSlides: () => ({ ...now, refused: [], store: { flush: vi.fn() } }),
}));

import { SaveState } from "../../src/apps/slides/components/save-state";

/** What a screen reader is told after each change, and what is on screen. */
async function watch() {
  Object.assign(now, { pending: 0, error: false, online: "online" });
  const view = await mount(h(SaveState));
  const after = async (change: Partial<typeof now>) => {
    Object.assign(now, change);
    await view.render(h(SaveState));
    return view.host.querySelector("[role='status']")?.textContent;
  };
  return { ...view, after };
}
// Every pause in typing used to be announced: "Saving", "Saved", over the person's own words.
it("shows ordinary saving without saying it aloud", async () => {
  const { after, host, unmount } = await watch();
  expect(await after({ pending: 1 })).toBe("");
  expect(host.textContent).toBe("Saving…");
  expect(await after({ pending: 0 })).toBe("");
  expect(host.textContent).toBe("Saved");
  await unmount();
});
it("says when work can't be saved, and once when it is safe again", async () => {
  const { after, unmount } = await watch();
  expect(await after({ pending: 1, error: true })).toBe("Not saved. Kept on this device");
  expect(await after({ error: false })).toBe("");
  expect(await after({ pending: 0 })).toBe("Saved");
  expect(await after({ pending: 1 })).toBe("");
  expect(await after({ pending: 0 })).toBe("");
  expect(await after({ online: "offline" })).toBe("Offline. Saved on this device");
  expect(await after({ online: "online" })).toBe("Saved");
  await unmount();
});
