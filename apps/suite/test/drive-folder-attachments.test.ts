// AUTHORED-BY Codex GPT-6
import { beforeEach, expect, it } from "vitest";
import { docContainerUrls } from "@/apps/docs/lib/model/layout";
import { listDocuments } from "@/apps/drive/lib/documents/documents";
import { folderDocuments } from "@/apps/drive/lib/documents/folder-sharing";
import { placeDocument } from "@/apps/drive/lib/documents/shortcuts";
import { loadSharing } from "@/apps/drive/lib/sharing/adapter";
import { DriveSharingAdapter } from "@/apps/drive/lib/sharing/share-adapter";
import { createNotesStore } from "@/apps/notes/lib/model/store";
import { workbookLayout } from "@/apps/sheets/lib/model";
import { DEMO_ROOT } from "@/lib/demo-pod/seed";
import { brief, change, removal, signal, story, viewer, webId } from "./drive-folder-pod";
import "./drive-ui-dom";

beforeEach(() => localStorage.clear());

const body = (picture: string) => `<p><img src="${picture}"></p>`;
const notes = async () => {
  const context = await story();
  const { session, client, folder } = context;
  const store = createNotesStore({
    webId: session.webId,
    fetch: session.fetch,
    podRoot: session.storageUrl,
  });
  const upload = () => store.uploadImage(new Blob(["data"], { type: "image/png" }));
  const picture = await upload();
  const note = await store.create({ title: "Patio", body: body(picture) });
  await placeDocument(client, folder, { url: note.url });
  const docs = await folderDocuments(client, folder);
  expect(docs.map((d) => d.url)).toEqual([note.url]);
  return { ...context, store, upload, picture, note, docs };
};

it("can retry each Notes failure without leaving a current or former picture accessible", async () => {
  const { grant, run, denied, picture, note, docs, store, upload, role, writes, session } =
    await notes();
  await grant("editor");
  for (const resource of [picture, note.url]) {
    denied.add(`PUT ${resource}.acl`);
    expect((await run(change("editor"), docs)).failed).toEqual(docs);
    expect(await role(note.url)).toBeUndefined();
    denied.clear();
  }
  expect((await run(change("editor"), docs)).failed).toEqual([]);
  expect(await role(picture)).toBe("viewer");
  expect(await role(note.url)).toBe("editor");
  const next = await upload();
  const updated = await store.save(note, { body: body(next) }, note.etag);
  expect(updated.revisions.some((entry) => entry.body.includes(picture))).toBe(true);
  const sharing = new DriveSharingAdapter(session);
  await sharing.load(next, signal());
  await sharing.setPerson(next, webId, "viewer");
  await grant(null);
  for (const resource of [note.url, next, picture]) {
    if (resource === picture) {
      await sharing.load(picture, signal());
      await sharing.setPerson(picture, webId, "viewer");
    }
    writes.length = 0;
    denied.add(`PUT ${resource}.acl`);
    const result = await run(removal, docs);
    expect(writes, resource).toContain(`${resource}.acl`);
    expect(result.failed, resource).toEqual(docs);
    expect(await role(resource)).toBeTruthy();
    denied.clear();
  }
  expect(await run(removal, docs)).toEqual({ failed: [], added: [], remaining: [] });
  for (const resource of [note.url, next, picture]) expect(await role(resource)).toBeUndefined();
}, 60000);

it("includes a picture removed from the note that Notes still needs to close", async () => {
  const { grant, run, session, note, docs, role, upload, denied } = await notes();
  const dropped = await upload();
  const sharing = new DriveSharingAdapter(session);
  await sharing.load(dropped, signal());
  await sharing.setPerson(dropped, webId, "viewer");
  await grant("viewer");
  expect((await run(viewer, docs)).failed).toEqual([]);
  localStorage.setItem(
    `suite.notes.picture-access.v1:${session.webId}`,
    JSON.stringify([{ note: note.url, picture: dropped, want: "close", at: Date.now() }]),
  );
  await grant(null);
  denied.add(`PUT ${dropped}.acl`);
  expect((await run(removal, docs)).failed).toEqual(docs);
  expect(await role(dropped)).toBe("viewer");
  denied.clear();
  expect((await run(removal, docs)).failed).toEqual([]);
  expect(await role(dropped)).toBeUndefined();
}, 60000);

it("names an independent public picture link after removing a person from a private note", async () => {
  const { grant, run, session, picture, docs, role } = await notes();
  await grant("viewer");
  expect((await run(viewer, docs)).failed).toEqual([]);
  const sharing = new DriveSharingAdapter(session);
  await sharing.load(picture, signal());
  await sharing.setGeneral(picture, { mode: "link", role: "viewer" });
  await grant(null);
  const result = await run(removal, docs);
  expect(result.failed).toEqual([]);
  expect(result.remaining[0]).toContain("link or group");
  expect(await role(picture)).toBeUndefined();
  expect((await loadSharing(session, picture)).state.link).toBe("viewer");
}, 30000);

it("doesn't give access to pictures if the note disappears after choosing it", async () => {
  const { grant, run, session, note, docs, picture, role, writes } = await notes();
  await grant("viewer");
  writes.length = 0;
  const original = session.fetch;
  const fetch: typeof original = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === note.url && (init?.method ?? "GET") === "GET")
      return new Response(null, { status: 404 });
    return original(input, init);
  };
  Object.assign(session, { fetch });
  expect((await run(viewer, docs)).failed).toEqual(docs);
  expect(writes).toEqual([]);
  expect(await role(picture)).toBeUndefined();
}, 30000);

it("finishes sharing and withdrawing two notes that use the same picture", async () => {
  const { client, folder, grant, run, note, picture, role, store } = await notes();
  const other = await store.create({ title: "Garden", body: body(picture) });
  await placeDocument(client, folder, { url: other.url });
  const docs = await folderDocuments(client, folder);
  expect(docs).toHaveLength(2);
  await grant("viewer");
  expect((await run(viewer, docs)).failed).toEqual([]);
  for (const url of [picture, note.url, other.url]) expect(await role(url)).toBe("viewer");
  await grant(null);
  expect((await run(removal, docs)).failed).toEqual([]);
  for (const url of [picture, note.url, other.url]) expect(await role(url)).toBeUndefined();
}, 60000);

it("won't guess who else needs a picture when Notes can't read the other notes", async () => {
  const { grant, run, session, denied, note, picture, docs, role, store } = await notes();
  const other = await store.create({ title: "Garden", body: body(picture) });
  const sharing = new DriveSharingAdapter(session);
  await sharing.load(other.url, signal());
  await sharing.setPerson(other.url, webId, "viewer");
  await grant("viewer");
  expect((await run(viewer, docs)).failed).toEqual([]);
  await grant(null);
  for (const address of [`${DEMO_ROOT}notes/`, other.url, `${other.url}.acl`]) {
    denied.add(`GET ${address}`);
    expect((await run(removal, docs)).failed, address).toEqual(docs);
    expect(await role(picture)).toBe("viewer");
    denied.clear();
  }
  expect(await role(note.url)).toBeUndefined();
  const settled = await run(removal, docs);
  expect(settled.failed).toEqual([]);
  expect(settled.remaining[0]).toContain("other notes");
  expect(await role(other.url)).toBe("viewer");
  expect(await role(picture)).toBe("viewer");
}, 60000);

it("won't give away a private picture added to a note somebody else can edit", async () => {
  const { grant, run, session, note, picture, docs, role } = await notes();
  const sharing = new DriveSharingAdapter(session);
  const editor = "https://editor.example/me";
  await sharing.load(note.url, signal());
  await sharing.setPerson(note.url, editor, "editor");
  await grant("viewer");
  const result = await run(viewer, docs);
  expect(result.failed).toEqual(docs);
  expect(await role(picture)).toBeUndefined();
  expect((await loadSharing(session, picture)).state.people.map((p) => p.webId)).not.toContain(
    editor,
  );
}, 30000);

it("confirms the Docs companion tree on both grant and removal and can finish the latter after the main entry cleared", async () => {
  const { client, folder, grant, run, denied, role, writes } = await story();
  const { container } = docContainerUrls(brief);
  await placeDocument(client, folder, { url: brief });
  const docs = await folderDocuments(client, folder);
  await grant("viewer");
  denied.add(`PUT ${container}.acl`);
  expect((await run(viewer, docs)).failed).toEqual(docs);
  expect(await role(brief)).toBeUndefined();
  denied.clear();
  expect((await run(viewer, docs)).failed).toEqual([]);
  expect(await role(container)).toBe("viewer");
  expect(await role(brief)).toBe("viewer");
  await grant(null);
  denied.add(`PUT ${container}.acl`);
  expect((await run(removal, docs)).failed).toEqual(docs);
  expect(await role(brief)).toBeUndefined();
  expect(await role(container)).toBe("viewer");
  denied.clear();
  writes.length = 0;
  expect((await run(removal, docs)).failed).toEqual([]);
  expect(writes).toContain(`${container}.acl`);
  expect(await role(container)).toBeUndefined();
}, 60000);

it("doesn't copy other readers to a private Docs companion on the strength of a folder checkbox", async () => {
  const { client, folder, session, grant, run, role, writes } = await story();
  const { container } = docContainerUrls(brief);
  await placeDocument(client, folder, { url: brief });
  const docs = await folderDocuments(client, folder);
  const sharing = new DriveSharingAdapter(session);
  const other = "https://reader.example/me";
  await sharing.load(brief, signal());
  await sharing.setPerson(brief, other, "viewer");
  await grant("viewer");
  writes.length = 0;
  expect((await run(viewer, docs)).failed).toEqual(docs);
  expect(writes).not.toContain(`${container}.acl`);
  expect(await role(brief)).toBeUndefined();
  expect((await loadSharing(session, container)).state.people.map((p) => p.webId)).not.toContain(
    other,
  );
}, 30000);

it.each([
  "viewer",
  "editor",
] as const)("a downgrade never grants a private Docs history to someone with only %s on the document", async (roleBefore) => {
  const { client, folder, session, grant, run, role, writes } = await story();
  const { container } = docContainerUrls(brief);
  await placeDocument(client, folder, { url: brief });
  const docs = await folderDocuments(client, folder);
  const sharing = new DriveSharingAdapter(session);
  await sharing.load(brief, signal());
  await sharing.setPerson(brief, webId, roleBefore);
  await grant("editor");
  await grant("viewer");
  expect(await role(container)).toBeUndefined();
  writes.length = 0;
  const result = await run(change("viewer", true), docs);
  expect(await role(container)).toBeUndefined();
  expect(writes).not.toContain(`${container}.acl`);
  expect(result.failed).toEqual(docs);
});

it("rejects a spreadsheet that is now an ordinary folder before granting folder-wide access", async () => {
  const { client, folder, session, grant, run, role, writes } = await story();
  const book = (await listDocuments(client)).items.find((item) => item.app === "sheets");
  if (!book) throw new Error("Missing workbook");
  await placeDocument(client, folder, { url: book.url });
  const docs = await folderDocuments(client, folder);
  expect(docs.map((d) => d.url)).toEqual([book.url]);
  await grant("viewer");
  const snapshot = workbookLayout(book.url).snapshot;
  expect((await session.fetch(snapshot, { method: "DELETE" })).ok).toBe(true);
  expect((await client.stat(book.url)).workbook).toBeUndefined();
  writes.length = 0;
  const result = await run(viewer, docs);
  expect(await role(book.url)).toBeUndefined();
  expect(writes).not.toContain(`${book.url}.acl`);
  expect(result.failed).toEqual(docs);
});

it("reports a separate sheet editor on downgrade even when the workbook itself was never shared", async () => {
  const { client, session, folder, grant, run, role, denied } = await story();
  const book = (await listDocuments(client)).items.find((item) => item.app === "sheets");
  if (!book) throw new Error("Missing workbook");
  const file = workbookLayout(book.url).sheet(1).csv;
  await placeDocument(client, folder, { url: book.url });
  const docs = await folderDocuments(client, folder);
  const sharing = new DriveSharingAdapter(session);
  await sharing.load(file, signal());
  await sharing.setPerson(file, webId, "editor");
  await grant("editor");
  await grant("viewer");
  const downgrade = change("viewer", true);
  const result = await run(downgrade, docs);
  expect(await role(book.url)).toBeUndefined();
  expect(await role(file)).toBe("editor");
  expect(result.remaining[0]).toContain("separate access");
  denied.add(`GET ${file}.acl`);
  expect((await run(downgrade, docs)).failed).toEqual(docs);
}, 30000);

it("reports denied workbook changes, failures walking the sheets and independent file access", async () => {
  const { client, session, folder, grant, run, denied, role } = await story();
  const book = (await listDocuments(client)).items.find((d) => d.app === "sheets");
  if (!book) throw new Error("Missing workbook");
  const file = workbookLayout(book.url).sheet(1).csv;
  await placeDocument(client, folder, { url: book.url });
  const docs = await folderDocuments(client, folder);
  const sharing = new DriveSharingAdapter(session);
  await sharing.load(file, signal());
  await sharing.setPerson(file, webId, "editor");
  for (const action of [viewer, removal]) {
    await grant(action.role);
    denied.add(`PUT ${book.url}.acl`);
    expect((await run(action, docs)).failed).toEqual(docs);
    expect(await role(book.url)).toBe(action.role === "viewer" ? undefined : "viewer");
    denied.clear();
    if (action.role) expect((await run(action, docs)).failed).toEqual([]);
  }
  for (const address of [book.url, `${file}.acl`]) {
    denied.add(`GET ${address}`);
    expect((await run(removal, docs)).failed, address).toEqual(docs);
    denied.clear();
  }
  expect(await role(book.url)).toBeUndefined();
  const result = await run(removal, docs);
  expect(result.failed).toEqual([]);
  expect(result.remaining[0]).toContain("separate access");
  expect(await role(file)).toBe("editor");
}, 60000);

it("reports a picture grant restored between the adapter's confirmation and the final read", async () => {
  const { session, grant, run, note, picture, docs, role } = await notes();
  await grant("viewer");
  expect((await run(viewer, docs)).failed).toEqual([]);
  await grant(null);
  const acl = `${picture}.acl`;
  const original = session.fetch;
  const before = await (await original(acl)).text();
  let removed = false;
  let returned = false;
  const fetch: typeof original = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (removed && !returned && url === note.url && init?.method === "HEAD") {
      const response = await original(acl, {
        method: "PUT",
        headers: { "content-type": "text/turtle" },
        body: before,
      });
      returned = response.ok;
    }
    const response = await original(input, init);
    if (url === acl && init?.method === "PUT" && response.ok) removed = true;
    return response;
  };
  Object.assign(session, { fetch });
  const result = await run(removal, docs);
  expect(returned).toBe(true);
  expect(await role(picture)).toBe("viewer");
  expect(result.failed).toEqual(docs);
  expect((await run(removal, docs)).failed).toEqual([]);
  expect(await role(picture)).toBeUndefined();
}, 30000);
