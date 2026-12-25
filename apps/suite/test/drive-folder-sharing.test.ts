// AUTHORED-BY GPT-6.3 Astra
import { toast } from "@jeswr/suite-ui";
import { beforeEach, expect, it, vi } from "vitest";
import type { PodSession } from "@/lib/session/pod-session";
import { noteFolderSharing } from "../src/apps/drive/state/folder-sharing";

const load = vi.hoisted(() => vi.fn());
vi.mock("../src/apps/drive/lib/sharing/adapter", () => ({ loadSharing: load }));
vi.mock("@jeswr/suite-ui", () => ({ toast: vi.fn() }));
const webId = "https://pod.test/alice#me";
const session = { storageUrl: "https://pod.test/", webId } as PodSession;
const folder = "https://pod.test/drive/Trip/";
const owner = { link: "none", people: [{ webId }] };

beforeEach(() => vi.clearAllMocks());

it("keeps quiet in a private folder or if the account changed", async () => {
  load.mockResolvedValueOnce({ state: owner });
  await noteFolderSharing(session, folder, 1);
  load.mockResolvedValueOnce({ state: { ...owner, link: "viewer" } });
  await noteFolderSharing({ ...session, active: () => false }, folder, 1);
  expect(toast).not.toHaveBeenCalled();
});

it.each([
  { ...owner, groups: ["Team"] },
  { ...owner, link: "viewer" },
])("gives no head count for a group or link", async (state) => {
  load.mockResolvedValueOnce({ state });
  await noteFolderSharing(session, folder, 2);
  expect(toast).toHaveBeenCalledWith(
    "Trip is shared",
    expect.objectContaining({
      description: expect.stringContaining("doesn't share the documents"),
    }),
  );
});

it("does not guess who can read a folder when its settings differ or cannot be read", async () => {
  load
    .mockResolvedValueOnce({ state: owner, contentsDiffer: true })
    .mockRejectedValueOnce(new Error("Offline"));
  await noteFolderSharing(session, folder, 1);
  await noteFolderSharing(session, "https://pod.test/drive/", 1);
  expect(toast).toHaveBeenCalledWith("Check who can open Trip", expect.any(Object));
  expect(toast).toHaveBeenCalledWith("Check who can open My Drive", expect.any(Object));
});
