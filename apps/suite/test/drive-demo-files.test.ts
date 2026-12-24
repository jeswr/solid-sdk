// AUTHORED-BY Claude Opus 5.6
import { statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEMO_STARS } from "@/apps/drive/demo/stars";
import { loadSharing } from "@/apps/drive/lib/sharing/adapter";
import { sharedSnapshotLabel } from "@/apps/drive/lib/view/sharing-summary";
import { assetOf } from "@/lib/demo-pod/assets";
import { DEMO_ROOT, DEMO_WEBID } from "@/lib/demo-pod/constants";
import { createDemoPod } from "@/lib/demo-pod/pod";
import { DRIVE_SAMPLES, driveFiles, drivePaths } from "@/lib/demo-pod/story/drive";

const now = Date.parse("2026-12-23T10:00:00Z");
const publicFile = (path: string) =>
  statSync(fileURLToPath(new URL(`../public${path}`, import.meta.url))).size;

describe("the demo's Drive", () => {
  it("names shipped files with their real sizes, and keeps the saved demo small", async () => {
    const files = await driveFiles(now);
    const assets = files.flatMap(({ body }) => {
      const asset = typeof body === "string" ? undefined : assetOf(body);
      return asset ? [asset] : [];
    });
    expect(assets.length).toBeGreaterThan(Object.keys(DRIVE_SAMPLES).length);
    for (const { path, size } of assets) expect(publicFile(path), path).toBe(size);
    const stored = files.reduce((sum, { body }) => sum + body.length, 0);
    expect(stored).toBeLessThan(40_000);
    for (const { path, modified } of files) expect(modified, path).toBeLessThan(now);
    expect(new Set(files.map(({ path }) => path)).size).toBe(files.length);
  });

  it("stars things that exist, and says who each shared folder is shared with", async () => {
    const pod = createDemoPod({ root: DEMO_ROOT, seed: await driveFiles(now) });
    for (const path of [...DEMO_STARS, ...drivePaths(now).map(({ path }) => path)])
      expect(pod.has(`${DEMO_ROOT}${path}`), path).toBe(true);
    const session = { fetch: pod.fetch, storageUrl: DEMO_ROOT, webId: DEMO_WEBID };
    const label = async (path: string) =>
      sharedSnapshotLabel(await loadSharing(session, `${DEMO_ROOT}drive/${path}`), DEMO_WEBID);
    expect(await label("Harbour%20Map/")).toBe("2 people");
    expect(await label("Work/")).toBe("1 person");
    expect(await label("Photos/Waffle%20on%20the%20way.jpg")).toBe("Link");
  });
});
