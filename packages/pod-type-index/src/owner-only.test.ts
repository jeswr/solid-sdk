// AUTHORED-BY Claude Opus 5.6
// The default check, for a pod whose server reports nobody's access (Community Solid Server with
// ACP). No app passed a check of its own, so a new person's pod there never got a Type Index.
import type { StorageClient } from "@jeswr/storage-client";
import { beforeEach, expect, it, vi } from "vitest";
import { createTypeIndex } from "./index.js";
import { createMemoryStorage } from "./testing.js";

const ROOT = "https://pod.example/alice/";
const WEBID = `${ROOT}profile/card#me`;
const CLASS = "https://schema.org/Recipe";
const LOCATION = { container: `${ROOT}recipes/` };

const access = vi.hoisted(() => ({ checkOwnerOnlyAuto: vi.fn(), checkPresetAccess: vi.fn() }));
vi.mock("@jeswr/pod-access", () => access);

beforeEach(() => {
  access.checkOwnerOnlyAuto.mockReset().mockResolvedValue({ private: true });
  access.checkPresetAccess.mockReset().mockResolvedValue(true);
});

/** A pod with a bare profile, on a server that says of nothing what the session may do. */
async function silentPod() {
  const storage = createMemoryStorage({ root: ROOT });
  await storage.write(`${ROOT}profile/card`, "", { contentType: "text/turtle", ifMatch: "*" });
  const rules = `${ROOT}.acr`;
  const silent: StorageClient = {
    ...storage,
    head: async (url, options) => ({
      ...(await storage.head(url === rules ? ROOT : url, options)),
      url,
      allow: null,
      links: new Map(url === ROOT ? [["acl", [{ target: rules, params: {} }]]] : []),
    }),
  };
  const create = vi.spyOn(silent, "create");
  const index = createTypeIndex({ storage: silent, features: silent.features, profile: WEBID });
  return { index, create };
}

it("creates the first index where the access rules leave it to its owner", async () => {
  const { index } = await silentPod();
  await index.register(CLASS, LOCATION);
  expect(await index.find(CLASS)).toEqual([LOCATION.container]);
  const [folder] = access.checkOwnerOnlyAuto.mock.calls.at(-1) as [object];
  expect(folder).toMatchObject({
    url: `${ROOT}settings/`,
    ownerWebId: WEBID,
    forNewMember: true,
    signal: expect.any(AbortSignal),
  });
  const documents = access.checkPresetAccess.mock.calls.map(([asked]) => asked.url);
  expect(new Set(documents)).toEqual(
    new Set([`${ROOT}settings/prefs.ttl`, `${ROOT}settings/privateTypeIndex.ttl`]),
  );
  expect(access.checkPresetAccess.mock.calls[0]?.[0]).toMatchObject({ acpDialect: "detect" });
});

it("creates nothing where others can reach what is made in the pod", async () => {
  access.checkOwnerOnlyAuto.mockResolvedValue({ private: false, reasons: [] });
  const { index, create } = await silentPod();
  await expect(index.register(CLASS, LOCATION)).rejects.toMatchObject({ code: "forbidden" });
  expect(create).not.toHaveBeenCalled();
});

it("creates no index where rules already wait under its name", async () => {
  access.checkPresetAccess.mockResolvedValue(false);
  const { index, create } = await silentPod();
  await expect(index.register(CLASS, LOCATION)).rejects.toMatchObject({ code: "forbidden" });
  expect(create.mock.calls.map(([parent]) => parent)).toEqual([ROOT]);
});
