// AUTHORED-BY Codex GPT-6
import { beforeEach, expect, it, vi } from "vitest";
import {
  applyToDocuments,
  checkAudienceDocuments,
  folderDocuments,
} from "@/apps/drive/lib/documents/folder-sharing";
import { loadSharing } from "@/apps/drive/lib/sharing/adapter";
import { DriveSharingAdapter } from "@/apps/drive/lib/sharing/share-adapter";
import { workbookLayout } from "@/apps/sheets/lib/model";
import { allApps, setup } from "./drive-audience-pod";
import { signal, webId } from "./drive-folder-pod";
import "./drive-ui-dom";

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("fetch", async () => new Response(null, { status: 401 }));
});

it.each([
  "group",
  "public",
  "acp",
] as const)("leaves a note alone when giving %s access would leave its private picture behind", async (model) => {
  const data = await setup(model);
  const { session, writes, access, check } = data;
  const { note, image } = await allApps(data);
  const rules = new DriveSharingAdapter(session);
  await rules.load(note.url, signal());
  await rules.setPerson(note.url, webId, "editor");
  writes.length = 0;
  const result = await check(null, "viewer");
  expect(result.documents.map((doc) => doc.url)).not.toContain(note.url);
  expect(result.remaining).toEqual([
    expect.stringMatching(/Patio.*picture has different access.*Notes/),
  ]);
  expect(writes).toEqual([]);
  expect(await access(note.url)).toBeNull();
  expect(await access(image)).toBeNull();
  expect((await rules.load(image, signal())).people.some((p) => p.webId === webId)).toBe(false);
}, 60000);

it.each([
  "group",
  "public",
  "acp",
] as const)("rechecks the bookmark before the %s grant to the note after granting its picture", async (model) => {
  const data = await setup(model);
  const { session, client, folder, change, set, writes, access } = data;
  const { note, image } = await allApps(data);
  const documents = (await folderDocuments(client, folder)).filter((doc) => doc.url === note.url);
  const pointer = documents[0]?.shortcut;
  expect(pointer).toBeTruthy();
  await set(folder, null, "viewer");
  writes.length = 0;
  const read = client.readRdf.bind(client);
  vi.spyOn(client, "readRdf").mockImplementation((url, ...args) =>
    url === pointer && writes.includes(`${image}.acl`)
      ? Promise.resolve(undefined)
      : read(url, ...args),
  );
  const result = await applyToDocuments(
    session,
    client,
    folder,
    {
      change: change(null, "viewer"),
      documents,
    },
    signal(),
  );
  expect(result.failed).toEqual(documents);
  expect(writes).toEqual([`${image}.acl`]);
  expect(await access(note.url)).toBeNull();
}, 60000);

it.each([
  "group",
  "public",
  "acp",
] as const)("reports %s access left on a workbook, earlier note picture or former slide upload and retries just that document", async (model) => {
  const data = await setup(model);
  const { session, folder, client, denied, writes, access, set, change } = data;
  const { note, image, deck, picture, store, repository, book } = await allApps(data);
  const docs = await folderDocuments(client, folder);
  const select = (url: string) => docs.filter((doc) => doc.url === url);
  const run = async (url: string, remove: boolean, retry = false) => {
    const edit = remove ? change("editor", null) : change(null, "editor");
    const documents = select(url);
    expect(documents).toHaveLength(1);
    return applyToDocuments(
      session,
      client,
      folder,
      { change: edit, documents },
      signal(),
      undefined,
      { retry },
    );
  };
  await set(folder, null, "editor");
  for (const [url, parts] of [
    [deck, [picture, deck]],
    [note.url, [image, note.url]],
    [book.url, [book.url]],
  ] as const) {
    for (const resource of parts) {
      denied.add(`PUT ${resource}.acl`);
      writes.length = 0;
      expect((await run(url, false)).failed, resource).toEqual(select(url));
      expect(writes).toContain(`${resource}.acl`);
      expect(await access(url)).toBeNull();
      denied.clear();
    }
    expect((await run(url, false, true)).failed).toEqual([]);
    expect(await access(url)).toBe("editor");
  }
  const newImage = await store.uploadImage(new Blob(["data"], { type: "image/png" }));
  const saved = await store.save(note, { body: `<p><img src="${newImage}"></p>` }, note.etag);
  expect(saved.revisions.some(({ body }) => body.includes(image))).toBe(true);
  const former = await repository.uploadImage(
    new Blob(["old"], { type: "image/png" }),
    "old.png",
    deck,
  );
  const file = workbookLayout(book.url).sheet(1).csv;
  // A separate grant inside the spreadsheet is independent of the workbook's old role.
  const fileAccess = new DriveSharingAdapter(session);
  await fileAccess.load(file, signal());
  await fileAccess.setPerson(file, webId, "viewer");
  for (const resource of [former, newImage]) await set(resource, null, "viewer");
  for (const [url, resource] of [
    [deck, former],
    [note.url, image],
  ] as const) {
    denied.add(`GET ${resource}.acl`);
    writes.length = 0;
    await expect(
      checkAudienceDocuments(
        session,
        client,
        folder,
        change("editor", null),
        select(url),
        signal(),
      ),
    ).rejects.toThrow(/Nothing was changed/);
    expect(writes).toEqual([]);
    expect(await access(folder)).toBe("editor");
    expect(await access(url)).toBe("editor");
    denied.clear();
  }
  await set(folder, "editor", null);
  for (const [url, parts] of [
    [deck, [deck, picture, former]],
    [note.url, [note.url, newImage, image]],
    [book.url, [book.url]],
  ] as const) {
    for (const resource of parts) {
      if ((await access(resource)) === null) await set(resource, null, "viewer");
      denied.add(`PUT ${resource}.acl`);
      writes.length = 0;
      expect((await run(url, true, true)).failed, resource).toEqual(select(url));
      expect(writes, resource).toContain(`${resource}.acl`);
      expect(writes).not.toContain(`${folder}.acl`);
      expect(await access(resource)).toBeTruthy();
      denied.clear();
    }
    if (url === book.url) {
      denied.add(`GET ${file}.acl`);
      expect((await run(url, true, true)).failed).toEqual(select(url));
      denied.clear();
    }
    expect((await run(url, true, true)).failed).toEqual([]);
    for (const resource of parts) expect(await access(resource)).toBeNull();
  }
  expect((await loadSharing(session, file)).state.people.find((p) => p.webId === webId)?.role).toBe(
    "viewer",
  );
}, 120000);

it.each([
  "public",
  "group",
  "acp",
] as const)("a withdrawal reports and preserves separate %s access to a single worksheet", async (model) => {
  const data = await setup(model);
  const { session, folder, client, set, change, writes, access } = data;
  const { book } = await allApps(data);
  const documents = (await folderDocuments(client, folder)).filter((doc) => doc.url === book.url);
  const file = workbookLayout(book.url).sheet(1).csv;
  await set(file, null, "viewer");
  await set(folder, null, "editor");
  await set(book.url, null, "editor");
  await set(folder, "editor", null);
  writes.length = 0;
  const result = await applyToDocuments(
    session,
    client,
    folder,
    {
      change: change("editor", null),
      documents,
    },
    signal(),
  );
  expect(result.failed).toEqual([]);
  expect(result.remaining).toEqual([
    `${documents[0]?.name} — Some spreadsheet files have separate access.`,
  ]);
  expect(writes).not.toContain(`${file}.acl`);
  expect(await access(book.url)).toBeNull();
  expect(await access(file)).toBe("viewer");
}, 60000);

it.each([
  "public",
  "group",
  "acp",
] as const)("keeps a picture shared through another note and explains the remaining %s permission", async (model) => {
  const data = await setup(model);
  const { folder, session, client, set, access, change, writes } = data;
  const { image, note, store } = await allApps(data);
  const documents = (await folderDocuments(client, folder)).filter((doc) => doc.url === note.url);
  const other = await store.create({ title: "Elsewhere", body: note.body });
  await set(folder, null, "viewer");
  await set(other.url, null, "viewer");
  const result = await applyToDocuments(
    session,
    client,
    folder,
    { change: change(null, "viewer"), documents },
    signal(),
  );
  expect(result.failed).toEqual([]);
  expect(await access(image)).toBe("viewer");
  await set(folder, "viewer", null);
  writes.length = 0;
  const after = await applyToDocuments(
    session,
    client,
    folder,
    { change: change("viewer", null), documents },
    signal(),
  );
  expect(after.failed).toEqual([]);
  expect(after.remaining[0]).toMatch(/Patio.*shared through other notes/);
  expect(writes).not.toContain(`${image}.acl`);
  expect(await access(image)).toBe("viewer");
  expect(await access(other.url)).toBe("viewer");
  expect(await access(note.url)).toBeNull();
}, 60000);
