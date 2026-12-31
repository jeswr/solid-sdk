// AUTHORED-BY Codex GPT-6
import { ownerPolicy, writeWac } from "@jeswr/pod-access";
import { beforeEach, expect, it, vi } from "vitest";
import { DocumentCommentStore } from "@/apps/docs/lib/model/comments";
import { docContainerUrls } from "@/apps/docs/lib/model/layout";
import {
  applyDocumentSharing,
  loadDocumentSharing,
} from "@/apps/docs/lib/sharing/document-sharing";
import { type AudienceRole, audienceChange } from "@/apps/drive/lib/documents/audience";
import { folderDocuments } from "@/apps/drive/lib/documents/folder-sharing";
import { changeGroupAccess } from "@/apps/drive/lib/documents/group-access";
import { placeDocument } from "@/apps/drive/lib/documents/shortcuts";
import { DriveSharingAdapter } from "@/apps/drive/lib/sharing/share-adapter";
import { allApps, setup } from "./drive-audience-pod";
import { brief, signal, webId } from "./drive-folder-pod";
import "./drive-ui-dom";
import { overAcp } from "./forms-pod";

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("fetch", async () => new Response(null, { status: 401 }));
});

it.each([
  "group",
  "public",
  "acp",
] as const)("changes only the chosen %s audience on documents, history, a workbook and pictures", async (model) => {
  const data = await setup(model);
  const { documents, image, picture } = await allApps(data);
  const { set, access, folder, check, run, writes } = data;
  let before: AudienceRole = null;
  for (const role of ["viewer", "editor", "viewer", null] as const) {
    writes.length = 0;
    const batch = await check(before, role);
    expect(batch.remaining).toEqual([]);
    expect(batch.documents).toHaveLength(4);
    expect(writes).toEqual([]);
    await set(folder, before, role);
    const result = await run(before, role);
    expect(result).toEqual({ failed: [], added: [], remaining: [] });
    for (const url of [folder, ...documents, docContainerUrls(brief).container])
      expect(await access(url), url).toBe(role);
    for (const url of [image, picture]) expect(await access(url), url).toBe(role ? "viewer" : null);
    // A reload during the last read can leave a reminder even when the write landed.
    writes.length = 0;
    expect(await run(before, role, true)).toEqual({ failed: [], added: [], remaining: [] });
    expect(writes).toEqual([]);
    before = role;
  }
}, 120000);

it.each([
  "group",
  "public",
] as const)("leaves a document's different %s role alone and names it, including when taking access away", async (model) => {
  const { client, folder, writes, set, run, access, check } = await setup(model);
  await placeDocument(client, folder, { url: brief });
  await set(brief, null, "editor");
  writes.length = 0;
  const first = await check(null, "viewer");
  expect(first.documents).toEqual([]);
  expect(first.remaining[0]).toMatch(/Harbour Map brief.*different access/);
  expect(writes).toEqual([]);
  await set(folder, null, "viewer");
  expect((await run(null, "viewer")).remaining[0]).toMatch(/Harbour Map brief.*different access/);
  await set(folder, "viewer", null);
  writes.length = 0;
  const result = await run("viewer", null);
  expect(result.remaining[0]).toMatch(/Harbour Map brief.*different access/);
  expect(result.remaining[0]).toContain("still has Editor access");
  expect(writes).toEqual([]);
  expect(await access(brief)).toBe("editor");
  expect(await access(docContainerUrls(brief).container)).toBeNull();
  await set(brief, "editor", null);
  await set(folder, null, "editor");
  await set(folder, "editor", "viewer");
  writes.length = 0;
  expect((await run("editor", "viewer")).remaining[0]).toMatch(
    /Harbour Map brief.*different access/,
  );
  expect(writes).toEqual([]);
  expect(await access(brief)).toBeNull();
});

it.each([
  "group",
  "public",
] as const)("refuses an unreadable %s document before any write, and rechecks the pointer and folder when saving", async (model) => {
  const { client, folder, denied, writes, check, set, run, access } = await setup(model);
  const { url: shortcut } = await placeDocument(client, folder, { url: brief });
  for (const target of [shortcut, `${brief}.acl`, `${docContainerUrls(brief).container}.acl`]) {
    denied.add(`GET ${target}`);
    writes.length = 0;
    await expect(check(null, "viewer")).rejects.toThrow();
    expect(writes).toEqual([]);
    denied.clear();
  }
  const { documents } = await check(null, "viewer");
  expect((await run(null, "viewer")).failed).toEqual(documents);
  await set(folder, null, "viewer");
  writes.length = 0;
  let reads = 0;
  const fetchRdf = client.readRdf.bind(client);
  vi.spyOn(client, "readRdf").mockImplementation((url, ...args) => {
    if (url === shortcut && ++reads === 3) return Promise.resolve(undefined);
    return fetchRdf(url, ...args);
  });
  const result = await run(null, "viewer");
  expect(result.failed).toEqual(documents);
  expect(writes).toEqual([]);
  expect(await access(brief)).toBeNull();
});

it.each([
  "group",
  "public",
  "acp",
] as const)("keeps %s retries within the original direction after a failed Docs grant, reduction or removal", async (model) => {
  const { client, folder, set, access, run, denied, writes } = await setup(model);
  await placeDocument(client, folder, { url: brief });
  const root = docContainerUrls(brief).container;
  const docs = await folderDocuments(client, folder);
  let before: AudienceRole = null;
  for (const role of ["viewer", "editor", "viewer", null] as const) {
    await set(folder, before, role);
    // Docs reduces the entry point first on a link change. A group grant starts
    // there, and a withdrawal keeps it visible until every other target is done.
    const narrowing = before === "editor" || role === null;
    const mainFirst = model === "group" ? !narrowing : narrowing;
    const targets = mainFirst ? [brief, root] : [root, brief];
    for (const target of targets) {
      writes.length = 0;
      denied.add(`PUT ${target}.acl`);
      const result = await run(before, role, true);
      expect(result.failed, target).toEqual(docs);
      expect(writes).toContain(`${target}.acl`);
      expect(writes).not.toContain(`${folder}.acl`);
      expect(await access(target)).toBe(before);
      if (target === targets[0]) {
        const untouched = target === brief ? root : brief;
        expect(writes).not.toContain(`${untouched}.acl`);
        expect(await access(untouched)).toBe(before);
      }
      denied.clear();
    }
    expect(await run(before, role, true)).toEqual({ added: [], failed: [], remaining: [] });
    for (const url of [root, brief]) expect(await access(url)).toBe(role);
    before = role;
  }
}, 120000);

it("refuses symbolic access on an ACP resource without expanding the group or touching its policies", async () => {
  const { audience, session, folder, writes } = await setup("group");
  const change = audienceChange(audience, null, "viewer");
  if (change.kind !== "group") throw new Error("Missing group");
  writes.length = 0;
  await expect(
    changeGroupAccess({ ...session, fetch: overAcp(session.fetch) }, folder, change, signal()),
  ).rejects.toThrow(/can't share with a group/);
  expect(writes).toEqual([]);
});

it("checks the selected group again, refuses a replacement and reports an unreadable or lost write response", async () => {
  const { audience, session, folder, writes, denied, set, access } = await setup("group");
  if (audience.kind !== "group") throw new Error("Missing group");
  denied.add(`GET ${audience.id.split("#")[0]}`);
  writes.length = 0;
  await expect(set(folder, null, "viewer")).rejects.toThrow();
  expect(writes).toEqual([]);
  denied.clear();
  await set(folder, null, "viewer");
  writes.length = 0;
  await expect(set(folder, null, "editor")).rejects.toThrow(/changed/);
  expect(writes).toEqual([]);
  const change = audienceChange(audience, "viewer", null);
  if (change.kind !== "group") throw new Error("Missing group");
  const dropped = {
    ...session,
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const result = await session.fetch(input, init);
      if (init?.method === "PUT" && String(input) === `${folder}.acl`) {
        denied.add(`GET ${folder}.acl`);
        throw new Error("Lost response");
      }
      return result;
    },
  };
  await expect(changeGroupAccess(dropped, folder, change, signal())).rejects.toThrow(/unknown/);
  denied.clear();
  expect(await access(folder)).toBeNull();
});

it.each([
  "group",
  "public",
] as const)("limits %s editors to reading annotations and keeps the author's own rights", async (model) => {
  const { session, client, folder, access, set, check, run, denied } = await setup(model);
  await placeDocument(client, folder, { url: brief });
  const start = await loadDocumentSharing(session, brief);
  await applyDocumentSharing(session, start, {
    ...start.state,
    people: [...start.state.people, { webId, role: "commenter" }],
  });
  const { comments } = docContainerUrls(brief);
  const store = new DocumentCommentStore(comments, brief, session.fetch);
  const quote = { exact: "Map", prefix: "", suffix: "", start: "AA==", end: "AQ==" };
  const annotation = await store.create("Looks good", webId, quote);
  const url = annotation.url;
  const acl = `${url}.acl`;
  const written = await session.fetch(acl, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: await writeWac(ownerPolicy(session.webId, false), url, acl),
  });
  expect(written.ok).toBe(true);
  const sharing = new DriveSharingAdapter(session);
  await sharing.load(url, signal());
  await sharing.setPerson(url, webId, "editor");
  const docs = (await check(null, "editor")).documents;
  expect(docs).toHaveLength(1);
  await set(folder, null, "editor");
  expect(await run(null, "editor")).toEqual({ added: [], failed: [], remaining: [] });
  expect(await access(url)).toBe("viewer");
  expect(await access(brief)).toBe("editor");
  const current = await loadDocumentSharing(session, brief);
  expect(current.notice).toBeUndefined();
  expect(current.state.people.find((person) => person.webId === webId)?.role).toBe("commenter");
  await set(folder, "editor", null);
  denied.add(`PUT ${comments}.acl`);
  expect((await run("editor", null)).failed).toEqual(docs);
  denied.clear();
  expect((await run("editor", null, true)).failed).toEqual([]);
  expect(await access(url)).toBeNull();
  await set(folder, null, "editor");
  denied.add(`PUT ${acl}`);
  expect((await run(null, "editor")).failed).toEqual(docs);
  expect(await access(url)).toBeNull();
  denied.clear();
  expect((await run(null, "editor", true)).failed).toEqual([]);
  expect(await access(url)).toBe("viewer");
  await set(folder, "editor", null);
  denied.add(`PUT ${acl}`);
  expect((await run("editor", null)).failed).toEqual(docs);
  expect(await access(url)).toBe("viewer");
  denied.clear();
  expect((await run("editor", null, true)).failed).toEqual([]);
  expect(await access(url)).toBeNull();
  expect(
    (await sharing.load(url, signal())).people.find((person) => person.webId === webId)?.role,
  ).toBe("editor");
  expect(
    (await loadDocumentSharing(session, brief)).state.people.find(
      (person) => person.webId === webId,
    )?.role,
  ).toBe("commenter");
}, 60000);
