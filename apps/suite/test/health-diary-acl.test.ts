// AUTHORED-BY Claude Opus 5.5
// sst-kgcp (Diary F10): diary containers are created through Health's file-write path, which
// gives them no ACL of their own. Check that each new container's effective access is still
// owner-only, using the same WAC evaluation (with inheritance) that pod-access applies.
import { checkOwnerOnly } from "@jeswr/pod-access";
import { createPodClient } from "@jeswr/storage-client";
import { Authorization } from "@solid/object";
import { DataFactory } from "n3";
import { expect, it } from "vitest";
import { createDiaryStore, type DiaryDraft } from "../src/apps/health/lib/data/diary";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { toTurtle } from "../src/apps/health/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const ROOT = "https://diary-acl.test/";
const OWNER = `${ROOT}profile#me`;
const meal: DiaryDraft = {
  kind: "meal",
  at: new Date("2026-11-01T12:00:00Z"),
  foods: ["Oats"],
  ingredients: "",
  tags: [],
  note: "",
};

async function ownerOnly(fetch: typeof globalThis.fetch, url: string) {
  const { storage } = await createPodClient({ fetch, storage: ROOT });
  return checkOwnerOnly({ storage, url, ownerWebId: OWNER, accessModel: "wac" });
}

it("gives every diary container it creates owner-only effective access", async () => {
  const pod = createDemoPod({ root: ROOT });
  const diary = createDiaryStore(pod.fetch, ROOT, OWNER);
  for (const url of [diary.base, `${diary.base}2026-11/`])
    expect((await pod.fetch(url, { method: "HEAD" })).status).toBe(404);
  const saved = await diary.save(meal, "acl-check");
  for (const url of [diary.base, `${diary.base}2026-11/`, saved.url]) {
    expect((await pod.fetch(url, { method: "HEAD" })).ok, url).toBe(true);
    expect(await ownerOnly(pod.fetch, url), url).toEqual({ private: true });
  }
});

it("would report a new diary container that inherits public access (the check is not vacuous)", async () => {
  const pod = createDemoPod({ root: ROOT });
  const diary = createDiaryStore(pod.fetch, ROOT, OWNER);
  const saved = await diary.save(meal, "acl-check");
  const month = `${diary.base}2026-11/`;
  // Widen the Health root's inherited rules after the fact: the containers below inherit them.
  const health = createHealthDataStore(pod.fetch, ROOT, OWNER);
  const { document, etag } = await health.read(".acl");
  const publicRule = new Authorization(`${health.base}.acl#public`, document, DataFactory);
  publicRule.type.add("http://www.w3.org/ns/auth/acl#Authorization");
  publicRule.agentClass.add("http://xmlns.com/foaf/0.1/Agent");
  publicRule.accessTo = health.base;
  publicRule.default = health.base;
  publicRule.canRead = true;
  const written = await pod.fetch(`${health.base}.acl`, {
    method: "PUT",
    headers: { "content-type": "text/turtle", "if-match": etag as string },
    body: await toTurtle(document),
  });
  expect(written.ok).toBe(true);
  for (const url of [diary.base, month, saved.url])
    expect((await ownerOnly(pod.fetch, url)).private, url).toBe(false);
});
