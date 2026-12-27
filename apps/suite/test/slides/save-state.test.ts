// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { h, mount } from "../drive-ui-dom";

const now = vi.hoisted(() => ({
  pending: 0,
  error: false,
  online: "online",
  deviceError: false,
  refused: [] as string[],
}));
vi.mock("@/shell/sync/connection-state", () => ({ useConnectionState: () => now.online }));
vi.mock("../../src/apps/slides/state/slides-context", () => ({
  useSlides: () => ({ ...now, store: { flush: vi.fn() } }),
}));

import { SaveState } from "../../src/apps/slides/components/save-state";

/** What a screen reader is told after each change, and what is on screen. */
async function watch() {
  Object.assign(now, {
    pending: 0,
    error: false,
    online: "online",
    deviceError: false,
    refused: [],
  });
  const view = await mount(h(SaveState));
  const after = async (change: Partial<typeof now>) => {
    Object.assign(now, change);
    await view.render(h(SaveState));
    return view.host.querySelector("[role='status']")?.textContent;
  };
  return { ...view, after };
}
// Every pause in typing used to be announced: "Saving", "Saved", over the person's own words.
it("explains a refusal and makes no promise of a local copy when the device cannot keep one", async () => {
  const { after, host, unmount } = await watch();
  expect(await after({ pending: 1, error: true, refused: ["a"] })).toMatch(/permission/i);
  expect(host.textContent).toContain("Try again");
  expect(await after({ deviceError: true, online: "offline" })).toContain("Keep this page open");
  expect(host.textContent).not.toContain("on this device");
  expect(
    await after({ deviceError: false, online: "online", error: false, refused: [], pending: 0 }),
  ).toBe("Saved");
  await unmount();
});
it("reads the saved location and time as one phrase", async () => {
  Object.assign(now, {
    pending: 0,
    error: false,
    online: "online",
    deviceError: false,
    refused: [],
  });
  const view = await mount(h(SaveState, { modified: new Date(), place: "to your pod" }));
  expect(view.host.textContent).toBe("Saved to your pod · just now");
  await view.unmount();
});
it("shows ordinary saving without saying it aloud", async () => {
  const { after, host, unmount } = await watch();
  expect(await after({ pending: 1 })).toBe("");
  expect(host.textContent).toBe("Saving…");
  expect(await after({ pending: 0 })).toBe("");
  expect(host.textContent).toBe("Saved");
  await unmount();
});
it("warns while a conflict is still waiting for a backup", async () => {
  const { after, unmount } = await watch();
  expect(await after({ deviceError: true, pending: 0 })).toContain("Keep this page open");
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
