// AUTHORED-BY Claude Opus 5.6
import { afterEach, expect, it, vi } from "vitest";
import type { DriveItem } from "../src/apps/drive/lib/client/client";
import type { DrivePreferences } from "../src/apps/drive/state/prefs";
import { act, h, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  prefs: { openedShared: [] } as unknown as DrivePreferences,
  updatePrefs: vi.fn(),
}));
const session = { webId: "https://owner.example/card#me", storageUrl: "https://owner.example/" };
vi.mock("../src/apps/drive/state/drive-context", () => ({
  useDrive: () => ({ session, updatePrefs: mocks.updatePrefs }),
}));

import { useRecordSharedOpen } from "../src/apps/drive/state/shared";

const url = "https://carol.example/docs/launch.ttl";
let record: (item: DriveItem) => void;
function Probe() {
  record = useRecordSharedOpen();
  return null;
}
afterEach(() => localStorage.clear());

// Opening a shared document again as a plain file used to list it as "launch.ttl".
it("a shared document opened again as a file keeps its title in Shared with me", async () => {
  mocks.updatePrefs.mockImplementation((change: (prefs: DrivePreferences) => DrivePreferences) => {
    mocks.prefs = change(mocks.prefs);
  });
  const view = await mount(h(Probe));
  const open = (name: string) => act(async () => record({ url, name, kind: "file" }));
  const names = () => mocks.prefs.openedShared.map((entry) => entry.name);
  await open("launch.ttl");
  expect(names()).toEqual(["launch.ttl"]);
  await open("Launch plan");
  expect(names()).toEqual(["Launch plan"]);
  await open("launch.ttl");
  expect(names()).toEqual(["Launch plan"]);
  await open("Launch plan, second draft");
  expect(names()).toEqual(["Launch plan, second draft"]);
  await view.unmount();
});
