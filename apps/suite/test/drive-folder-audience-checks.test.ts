// AUTHORED-BY Codex GPT-6
import { beforeEach, expect, it, vi } from "vitest";
import { docContainerUrls } from "@/apps/docs/lib/model/layout";
import { audienceChange } from "@/apps/drive/lib/documents/audience";
import {
  applyToDocuments,
  checkAudienceDocuments,
  folderDocuments,
  linkChange,
  stillChosen,
} from "@/apps/drive/lib/documents/folder-sharing";
import { changeGroupAccess } from "@/apps/drive/lib/documents/group-access";
import { placeDocument } from "@/apps/drive/lib/documents/shortcuts";
import { createFolder } from "@/apps/drive/lib/operations/operations";
import { loadSharing } from "@/apps/drive/lib/sharing/adapter";
import { DriveSharingAdapter } from "@/apps/drive/lib/sharing/share-adapter";
import { readAudience } from "@/apps/drive/state/placement-offers";
import { setup } from "./drive-audience-pod";
import { brief, signal, webId } from "./drive-folder-pod";
import { overAcp } from "./forms-pod";
import "./drive-ui-dom";

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("fetch", async () => new Response(null, { status: 401 }));
});

it.each([
  "public",
  "acp",
] as const)("a refused %s folder write never changes the document or starts a wider retry", async (model) => {
  const { folder, client, set, denied, writes, run, access } = await setup(model);
  await placeDocument(client, folder, { url: brief });
  const documents = await folderDocuments(client, folder);
  for (const [before, role] of [
    [null, "viewer"],
    ["viewer", "editor"],
    ["editor", "viewer"],
    ["viewer", null],
  ] as const) {
    denied.add(`PUT ${folder}.acl`);
    writes.length = 0;
    await expect(set(folder, before, role)).rejects.toThrow();
    expect(await access(folder)).toBe(before);
    expect((await run(before, role, true)).failed).toEqual(documents);
    expect(writes).toEqual([`${folder}.acl`]);
    expect(await access(brief)).toBeNull();
    denied.clear();
    await set(folder, before, role);
  }
}, 60000);

it("unreadable group membership blocks new access while a confirmed removal can still close the exact group", async () => {
  const { session, folder, client, set, audience, denied, check, writes, run, access } =
    await setup("group");
  if (audience.kind !== "group") throw new Error("Missing group");
  await placeDocument(client, folder, { url: brief });
  await set(folder, null, "viewer");
  expect((await run(null, "viewer")).failed).toEqual([]);
  denied.add(`GET ${audience.id.split("#")[0]}`);
  writes.length = 0;
  await expect(check("viewer", "editor")).rejects.toThrow(/group/i);
  expect(writes).toEqual([]);
  expect((await readAudience(session, folder))?.groupWarning).toMatch(/group/i);
  const removal = await check("viewer", null);
  expect(removal.documents).toHaveLength(1);
  await set(folder, "viewer", null);
  expect((await run("viewer", null)).failed).toEqual([]);
  expect(await access(brief)).toBeNull();
  expect(await access(docContainerUrls(brief).container)).toBeNull();
});

it("names a document that cannot accept a group even when the folder can", async () => {
  const { folder, client, session, change, writes, access } = await setup("group");
  await placeDocument(client, folder, { url: brief });
  const documents = await folderDocuments(client, folder);
  const acp = overAcp(session.fetch);
  // The folder and group directory support groups. The document is served over ACP.
  const mixed: typeof session.fetch = (input, init) =>
    String(input).startsWith(`${session.storageUrl}docs/`)
      ? acp(input, init)
      : session.fetch(input, init);
  writes.length = 0;
  await expect(
    checkAudienceDocuments(
      { ...session, fetch: mixed },
      client,
      folder,
      change(null, "viewer"),
      documents,
      signal(),
    ),
  ).rejects.toThrow(/can't change group access to Harbour Map brief.*Nothing was changed/);
  expect(writes).toEqual([]);
  expect(await access(folder)).toBeNull();
  expect(await access(brief)).toBeNull();
});

it.each([
  "group",
  "public",
  "acp",
] as const)("offers inherited %s access on placement and checks the effective folder role again", async (model) => {
  const { session, folder, client, set, access, change, writes } = await setup(model);
  await set(folder, null, "viewer");
  const nested = await createFolder(client, folder, "Nested");
  await placeDocument(client, nested, { url: brief });
  const documents = await folderDocuments(client, nested);
  const choice = change(null, "viewer");
  const offered = await readAudience(session, nested);
  expect(offered?.choices).toEqual([choice]);
  const original = await loadSharing(session, nested);
  expect(stillChosen(original, choice)).toBe(false);
  expect(stillChosen(original, choice, true)).toBe(true);
  const apply = () =>
    applyToDocuments(session, client, nested, { change: choice, documents }, signal(), undefined, {
      placement: true,
    });
  await set(folder, "viewer", "editor");
  writes.length = 0;
  expect((await apply()).failed).toEqual(documents);
  expect(writes).toEqual([]);
  await set(folder, "editor", "viewer");
  expect((await apply()).failed).toEqual([]);
  expect(await access(brief)).toBe("viewer");
}, 60000);

it.each([
  "public",
  "acp",
  "group",
] as const)("a missing permission version blocks a %s change before sharing the folder", async (model) => {
  const { session, folder, client, writes, change, set } = await setup(model);
  await placeDocument(client, folder, { url: brief });
  const docs = await folderDocuments(client, folder);
  const root = docContainerUrls(brief).container;
  await set(root, null, "viewer");
  await set(brief, null, "viewer");
  await set(folder, null, "viewer");
  for (const url of [brief, root]) {
    const noVersion: typeof session.fetch = async (input, init) => {
      const response = await session.fetch(input, init);
      if (String(input) !== `${url}.${model === "acp" ? "acr" : "acl"}` || !response.ok)
        return response;
      const headers = new Headers(response.headers);
      headers.delete("etag");
      return new Response(response.body, { status: response.status, headers });
    };
    writes.length = 0;
    await expect(
      checkAudienceDocuments(
        { ...session, fetch: noVersion },
        client,
        folder,
        change("viewer", "editor"),
        docs,
        signal(),
      ),
    ).rejects.toThrow(/Nothing was changed/);
    expect(writes).toEqual([]);
  }
});

it("doesn't turn a combined selection or a link inherited from elsewhere into permission to share a document", async () => {
  const { session, folder } = await setup("public");
  const snapshot = await loadSharing(session, folder);
  const link = { ...snapshot.state, link: "viewer" as const, public: "viewer" as const };
  const expected = audienceChange({ kind: "public" }, null, "viewer");
  expect(linkChange(snapshot, link)).toEqual(expected);
  expect(linkChange(snapshot, snapshot.state)).toBeUndefined();
  expect(() => linkChange(snapshot, { ...link, public: "none" })).toThrow();
  expect(() => linkChange(snapshot, { ...link, people: [] })).toThrow();
  expect(() => linkChange(snapshot, { ...link, people: [{ webId, role: "editor" }] })).toThrow();
  expect(() => linkChange({ ...snapshot, contentsDiffer: true }, link)).toThrow();
  const inherited = {
    ...snapshot,
    state: { ...link, general: { ...link.general, inherited: true } },
  };
  expect(() => linkChange(inherited, snapshot.state)).toThrow();
  expect(stillChosen(inherited, expected)).toBe(false);
  expect(stillChosen({ ...snapshot, state: link, canManage: false }, expected)).toBe(false);
  expect(stillChosen({ ...snapshot, state: link }, expected)).toBe(true);
});

it("reports refusal at the folder itself, never follows an unrelated folder role and verifies a lost reply", async () => {
  const { folder, session, client, writes, set, denied, access, change, run } =
    await setup("group");
  await placeDocument(client, folder, { url: brief });
  const docs = await folderDocuments(client, folder);
  const policy = `${folder}.acl`;
  const grant = change(null, "viewer");
  if (grant.kind !== "group") throw new Error("Missing group");
  for (const [before, role] of [
    [null, "viewer"],
    ["viewer", "editor"],
    ["editor", "viewer"],
    ["viewer", null],
  ] as const) {
    writes.length = 0;
    denied.add(`PUT ${policy}`);
    await expect(set(folder, before, role)).rejects.toThrow(/not saved/);
    expect(await access(folder)).toBe(before);
    expect(writes).toEqual([policy]);
    denied.clear();
    expect((await run(before, role)).failed).toEqual(docs);
    expect(writes).toEqual([policy]);
    const lostReply: typeof session.fetch = async (input, init) => {
      const result = await session.fetch(input, init);
      return init?.method === "PUT" && String(input) === policy
        ? new Response(null, { status: 502 })
        : result;
    };
    await changeGroupAccess(
      { ...session, fetch: lostReply },
      folder,
      { ...grant, before, role, narrowOnly: !role || before === "editor" },
      signal(),
    );
    expect(await access(folder)).toBe(role);
  }
  expect(await access(brief)).toBeNull();
});

it("a folder edit cannot repair other people on a document's independently shared history", async () => {
  const { folder, client, session, set, check, access, writes } = await setup("public");
  await placeDocument(client, folder, { url: brief });
  const root = docContainerUrls(brief).container;
  const sharing = new DriveSharingAdapter(session);
  await sharing.load(root, signal());
  await sharing.setPerson(root, webId, "editor");
  writes.length = 0;
  const checked = await check(null, "viewer");
  expect(checked.documents).toEqual([]);
  expect(checked.remaining[0]).toMatch(/Harbour Map brief.*different access/);
  expect(writes).toEqual([]);
  await set(folder, null, "viewer");
  expect(await access(brief)).toBeNull();
  expect(await access(root)).toBeNull();
  expect((await sharing.load(root, signal())).people.find((p) => p.webId === webId)?.role).toBe(
    "editor",
  );
});

it.each([
  "public",
  "group",
] as const)("stops the next %s write when the bookmark moves after a companion was saved", async (model) => {
  const { session, folder, client, writes, change, set, access } = await setup(model);
  const { url: shortcut } = await placeDocument(client, folder, { url: brief });
  const documents = await folderDocuments(client, folder);
  await set(folder, null, "viewer");
  const root = docContainerUrls(brief).container;
  const narrowing = model === "group";
  if (narrowing) {
    await set(brief, null, "viewer");
    await set(root, null, "viewer");
    await set(folder, "viewer", null);
  }
  let moved = false;
  const read = client.readRdf.bind(client);
  vi.spyOn(client, "readRdf").mockImplementation((url, ...args) =>
    moved && url === shortcut ? Promise.resolve(undefined) : read(url, ...args),
  );
  const moving: typeof session.fetch = async (input, init) => {
    const response = await session.fetch(input, init);
    if (init?.method === "PUT" && String(input) === `${root}.acl` && response.ok) moved = true;
    return response;
  };
  writes.length = 0;
  const result = await applyToDocuments(
    { ...session, fetch: moving },
    client,
    folder,
    {
      change: narrowing ? change("viewer", null) : change(null, "viewer"),
      documents,
    },
    signal(),
  );
  expect(moved).toBe(true);
  expect(result.failed).toEqual(documents);
  expect(writes).not.toContain(`${brief}.acl`);
  expect(await access(brief)).toBe(narrowing ? "viewer" : null);
});
