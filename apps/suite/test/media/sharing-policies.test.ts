// AUTHORED-BY Codex GPT-6
// Use the access adapters against a pod enforcing the rules for each reader.
import { createMediaRepository } from "@jeswr/solid-media-log";
import { afterEach, expect, it, vi } from "vitest";
import { mediaFiles } from "../../src/apps/media/lib/pod-files";
import {
  checkMember,
  closeToOthers,
  privateSharingFolder,
  sharingSession,
} from "../../src/apps/media/lib/shared/access";
import { descriptionOf, listDigest } from "../../src/apps/media/lib/shared/address";
import { binding, sharedRoot } from "../../src/apps/media/lib/shared/binding";
import { contentsOf } from "../../src/apps/media/lib/shared/contents";
import { removal, sharedFiles } from "../../src/apps/media/lib/shared/files";
import { privateContainerCheck } from "../../src/lib/private-container";
import { openPodClient } from "../../src/lib/session/pod-client";
import { VerifiedWacSharingAdapter } from "../../src/shell/share/verified-wac-adapter";
import { ALICE, BOB, createWacPod, overAcp, ROOT } from "../forms-pod";

afterEach(() => vi.unstubAllGlobals());

it.each([
  "WAC",
  "ACP",
])("only opens the selected list on %s and revokes its viewer even when the pod refuses deletion", async (model) => {
  const pod = createWacPod();
  await pod.ready;
  const transport = (who?: string) => (model === "ACP" ? overAcp(pod.as(who)) : pod.as(who));
  const owner = transport(ALICE);
  const visitor = transport();
  const friend = transport(BOB);
  vi.stubGlobal("fetch", visitor);
  const changes: string[] = [];
  let block = "";
  let pauseNextGrant = false;
  const sent = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const send: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (method === "PUT" && /\.(?:acl|acr)$/u.test(url)) {
      changes.push(url);
      if (pauseNextGrant) {
        pauseNextGrant = false;
        sent.resolve();
        await release.promise;
      }
    }
    if (method === block) return new Response(null, { status: 503 });
    const response = await owner(input, init);
    // Both servers live at ROOT. Never reuse one server’s discovery for the other.
    if (url === ROOT || url.includes("/.well-known/"))
      response.headers.set("cache-control", "max-age=0");
    return response;
  };
  const session = { ...pod.session(), fetch: send, publicFetch: visitor };
  const repo = await createMediaRepository({
    knownSolid: session.mode === "demo",
    fetch: send,
    storage: ROOT,
    webId: ALICE,
  });
  const { storage } = await openPodClient(session);
  const work = await repo.save({
    title: "Snow in summer",
    kind: "book",
    status: "finished",
    privateNote: "My private note",
    review: "A private review",
  });
  const list = await repo.createList((url) => ({
    purpose: "collection",
    title: "With Bob",
    items: [{ id: `${url}#first`, item: `${work.url}#work`, note: "Read together" }],
  }));
  const other = await repo.createList(() => ({
    purpose: "collection",
    title: "Another list",
    items: [],
  }));
  const files = sharedFiles(
    storage,
    privateSharingFolder(session),
    removal(send, ROOT),
    (folder) => closeToOthers(session, folder),
    (url) => checkMember(session, url, storage),
  );
  const records = [work];
  const prepare = (data: typeof list) =>
    files.prepare(data.url, contentsOf(data.data, records, ROOT));
  const folder = await prepare(list);
  const second = await prepare(other);
  const settings = mediaFiles(storage, privateContainerCheck(session, "Media"), (url) =>
    checkMember(session, url, storage),
  );
  expect(await settings.goals()).toEqual({});
  await settings.saveGoal("2026-book", 12);
  expect(await settings.goals()).toEqual({ "2026-book": 12 });
  const file = descriptionOf(folder);
  const policy = `${folder}.${model === "ACP" ? "acr" : "acl"}`;
  const pointer = binding(storage, await listDigest(list.url));
  const adapter = new VerifiedWacSharingAdapter(sharingSession(session, folder, { list, records }));
  const { signal } = new AbortController();
  await adapter.load(folder, signal);
  changes.length = 0;
  expect((await friend(file)).status).toBe(403);
  block = "PUT";
  await expect(adapter.setPerson(folder, BOB, "viewer")).rejects.toThrow();
  expect((await friend(file)).status).toBe(403);
  block = "";
  await adapter.setPerson(folder, BOB, "viewer");
  const opened = await friend(file);
  expect(opened.status).toBe(200);
  const text = await opened.text();
  expect(text).toContain("Read together");
  expect(text).toContain("Snow in summer");
  expect(text).not.toMatch(/private (?:note|review)/u);
  expect((await visitor(file)).status).toBe(401);
  const privateUrls = [
    `${ROOT}media/`,
    `${ROOT}media/settings/goals.json`,
    sharedRoot(storage),
    pointer.url,
    list.url,
    work.url as string,
    second,
    descriptionOf(second),
  ];
  for (const url of privateUrls) expect((await friend(url)).status).toBe(403);
  expect((await friend(file, { method: "DELETE" })).status).toBe(403);
  // A personal invitation must not open the link. Giving everyone with the
  // link access is a separate choice, still confined to this one copy.
  const link = { mode: "link", role: "viewer" } as const;
  block = "PUT";
  await expect(adapter.setGeneral(folder, link)).rejects.toThrow();
  expect((await visitor(file)).status).toBe(401);
  block = "";
  await adapter.setGeneral(folder, link);
  expect((await visitor(file)).status).toBe(200);
  expect((await visitor(file, { method: "DELETE" })).status).toBe(401);
  for (const url of privateUrls) expect((await visitor(url)).status, url).toBe(401);
  block = "DELETE";
  await expect(files.end(folder)).rejects.toMatchObject({ closed: true });
  expect((await owner(file)).status).toBe(200);
  expect((await visitor(file)).status).toBe(401);
  expect((await friend(file)).status).toBe(403);
  expect((await pointer.read())?.retired).toBe(true);
  await expect(adapter.setPerson(folder, BOB, "viewer")).rejects.toThrow();
  expect((await friend(file)).status).toBe(403);
  expect(changes.length).toBeGreaterThanOrEqual(5);
  expect(new Set(changes)).toEqual(new Set([policy]));
  block = "";
  await files.end(folder);
  expect((await owner(folder)).status).toBe(404);
  expect((await owner(descriptionOf(second))).status).toBe(200);

  // One device sends the very first grant. While that write is in transit, a
  // second device ends sharing. The folder still looks private at that point.
  const next = new VerifiedWacSharingAdapter(
    sharingSession(session, second, { list: other, records }),
  );
  await next.load(second, signal);
  pauseNextGrant = true;
  const pending = next.setPerson(second, BOB, "viewer");
  await sent.promise;
  block = "DELETE";
  await expect(files.end(second)).rejects.toMatchObject({ closed: true });
  release.resolve();
  await expect(pending).rejects.toThrow();
  expect((await friend(descriptionOf(second))).status).toBe(403);
  block = "";
  await files.end(second);
  expect((await owner(second)).status).toBe(404);
});
