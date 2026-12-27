// AUTHORED-BY Codex GPT-6
import { serializeBookmark } from "@jeswr/solid-bookmark";
import { newDeck, newSlide } from "@jeswr/solid-slides";
import { describe, expect, it, vi } from "vitest";
import type { DriveClient } from "@/apps/drive/lib/client/client";
import {
  changeDocumentAccess,
  type FolderDocument,
} from "@/apps/drive/lib/documents/document-access";
import { listDocuments } from "@/apps/drive/lib/documents/documents";
import {
  folderDocuments,
  folderPeople,
  personChange,
  sharingSession,
} from "@/apps/drive/lib/documents/folder-sharing";
import { placeDocument } from "@/apps/drive/lib/documents/shortcuts";
import { createFolder } from "@/apps/drive/lib/operations/operations";
import { loadSharing } from "@/apps/drive/lib/sharing/adapter";
import { DriveSharingAdapter } from "@/apps/drive/lib/sharing/share-adapter";
import { CommentAccess } from "@/apps/slides/lib/data/comment-access";
import { connectSlides } from "@/apps/slides/lib/data/connect";
import { DEMO_ROOT, DEMO_WEBID } from "@/lib/demo-pod/seed";
import type { PodSession } from "@/lib/session/pod-session";
import type { SharingAdapter, SharingState } from "@/shell/share/types";

import { brief, change, removal, signal, story, viewer, webId } from "./drive-folder-pod";

describe("a folder's named people", () => {
  it("limits simultaneous bookmark reads and stops starting them when the dialog closes", async () => {
    const folder = `${DEMO_ROOT}drive/large/`;
    const links = Array.from({ length: 90 }, (_, n) => ({
      url: `${folder}${n}.shortcut.ttl`,
      kind: "file" as const,
      name: String(n),
    }));
    let active = 0;
    let peak = 0;
    const controller = new AbortController();
    const readRdf = vi.fn(async () => {
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      return undefined;
    });
    const client = {
      storageUrl: DEMO_ROOT,
      list: async () => links,
      readRdf,
    } as unknown as DriveClient;
    expect(await folderDocuments(client, folder)).toEqual([]);
    expect(readRdf).toHaveBeenCalledTimes(links.length);
    expect(peak).toBeLessThanOrEqual(8);
    readRdf.mockClear().mockImplementationOnce(async () => {
      controller.abort();
      return undefined;
    });
    await expect(folderDocuments(client, folder, controller.signal)).rejects.toThrow();
    expect(readRdf.mock.calls.length).toBeLessThanOrEqual(8);
  });

  it("changes the one document in both folders but never copies either folder's other people", async () => {
    const { client, session, folder, role, run, grant, writes } = await story();
    const otherFolder = await createFolder(client, `${DEMO_ROOT}drive/`, "Other");
    const other = "https://other.example/me";
    const sharing = new DriveSharingAdapter(session);
    await sharing.load(otherFolder, signal());
    await sharing.setPerson(otherFolder, other, "editor");
    await sharing.setPerson(otherFolder, webId, "editor");
    for (const parent of [folder, otherFolder]) await placeDocument(client, parent, { url: brief });
    const docs = await folderDocuments(client, folder);
    const [second] = await folderDocuments(client, otherFolder);
    expect(second?.url).toBe(brief);
    writes.length = 0;
    await grant("viewer");
    expect((await run(viewer, docs)).failed).toEqual([]);
    expect(await role(brief)).toBe("viewer");
    expect((await loadSharing(session, brief)).state.people.map((p) => p.webId)).not.toContain(
      other,
    );
    await grant(null);
    expect((await run(removal, docs)).failed).toEqual([]);
    expect(await role(brief)).toBeUndefined();
    expect(await role(otherFolder)).toBe("editor");
    expect(writes).not.toContain(`${otherFolder}.acl`);
  });
  it("counts a document once even when two pointers name it, using the document's own title", async () => {
    const { client, folder, session } = await story();
    await placeDocument(client, folder, { url: brief, title: "Old name" });
    const shortcut = `${folder}Else.shortcut.ttl`;
    const saved = await session.fetch(shortcut, {
      method: "PUT",
      headers: { "content-type": "text/turtle", "if-none-match": "*" },
      body: await serializeBookmark(shortcut, {
        url: brief,
        title: "Something else",
        created: new Date(),
      }),
    });
    expect(saved.ok).toBe(true);
    const documents = await folderDocuments(client, folder);
    expect(documents).toHaveLength(1);
    expect(documents[0]).toMatchObject({ name: "Harbour Map brief", url: brief, app: "docs" });
  }, 30000);

  it("only grants the chosen person access to pictures and comments, even with other readers and a public deck", async () => {
    const { client, session, folder, grant, run, denied, role, writes } = await story();
    const repository = await connectSlides(session);
    const saved = await repository.create(newDeck("deck", new Date()));
    const deck = saved.url;
    const upload = () =>
      repository.uploadImage(new Blob(["image"], { type: "image/png" }), "plot.png", deck);
    const picture = await upload();
    const former = await upload();
    await repository.save(saved, {
      ...saved.deck,
      slides: [{ ...newSlide("slide"), image: picture }],
    });
    const other = "https://other.example/me";
    const sharing = new DriveSharingAdapter(session);
    await sharing.load(deck, signal());
    await sharing.setPerson(deck, other, "editor");
    await sharing.setGeneral(deck, { mode: "link", role: "viewer" });
    await placeDocument(client, folder, { url: deck });
    const documents = await folderDocuments(client, folder);
    const comments = new CommentAccess(session, deck);
    await grant("editor");
    denied.add(`PUT ${picture}.acl`);
    expect((await run(change("editor"), documents)).failed).toEqual(documents);
    expect(await role(deck)).toBeUndefined();
    denied.clear();
    denied.add(`PUT ${comments.folder}.acl`);
    expect((await run(change("editor"), documents)).failed).toEqual(documents);
    expect(await role(deck)).toBe("editor");
    denied.clear();
    expect((await run(change("editor"), documents)).failed).toEqual([]);
    expect(await role(picture)).toBe("viewer");
    const image = await loadSharing(session, picture);
    expect(image.state.link).toBe("none");
    expect(image.state.people.map((p) => p.webId)).not.toContain(other);
    expect(await comments.read()).toEqual(new Map([[webId, "editor"]]));
    for (const resource of [comments.folder, deck, picture, former]) {
      await grant("editor");
      expect((await run(change("editor"), documents)).failed).toEqual([]);
      await sharing.load(former, signal());
      await sharing.setPerson(former, webId, "viewer");
      await grant(null);
      writes.length = 0;
      denied.add(`PUT ${resource}.acl`);
      const attempt = await run(removal, documents);
      expect(writes, resource).toContain(`${resource}.acl`);
      expect(attempt.failed, resource).toEqual(documents);
      if (resource === comments.folder) expect((await comments.read()).get(webId)).toBe("editor");
      else expect(await role(resource)).toBeTruthy();
      denied.clear();
    }
    const result = await run(removal, documents);
    expect(result.failed).toEqual([]);
    expect(result.remaining[0]).toContain("link or group");
    for (const resource of [deck, picture, former]) expect(await role(resource)).toBeUndefined();
    expect(await comments.read()).toEqual(new Map());
    expect(
      (await loadSharing(session, deck)).state.people.find((p) => p.webId === other)?.role,
    ).toBe("editor");
  }, 60000);

  it("uses each app to add, reduce and remove access, including presentation comments", async () => {
    const { client, session, folder, grant, run, role } = await story();
    const { items } = await listDocuments(client);
    for (const app of ["docs", "sheets", "slides", "notes"]) {
      const item = items.find((item) => (app === "docs" ? item.url === brief : item.app === app));
      if (!item) throw new Error(`Missing ${app} fixture`);
      await placeDocument(client, folder, { url: item.url, title: "Old name" });
    }
    const documents = await folderDocuments(client, folder);
    expect(documents.map((d) => d.app).sort()).toEqual(["docs", "notes", "sheets", "slides"]);
    expect(documents.find((d) => d.app === "docs")?.name).toBe("Harbour Map brief");
    const deck = documents.find((d) => d.app === "slides") as FolderDocument;
    const comments = new CommentAccess(session, deck.url);
    for (const action of [change("editor"), change("viewer", true), removal]) {
      await grant(action.role);
      const result = await run(action, documents);
      expect(result.failed.map((d) => d.app)).toEqual([]);
      expect(result.added.length).toBe(action.role === "editor" ? 4 : 0);
      for (const document of documents)
        expect(await role(document.url)).toBe(action.role ?? undefined);
      expect((await comments.read()).get(webId)).toBe(
        action.role === "editor" ? "editor" : undefined,
      );
    }
  }, 60000);

  it("won't act on an unread pointer, a replaced pointer or another folder's pointer", async () => {
    const { client, folder, denied, grant, role, run } = await story();
    const { url } = await placeDocument(client, folder, { url: brief });
    denied.add(`GET ${url}`);
    await expect(folderDocuments(client, folder)).rejects.toThrow();
    denied.clear();
    denied.add(`GET ${DEMO_ROOT}docs/`);
    await expect(folderDocuments(client, folder)).rejects.toThrow();
    denied.clear();
    const documents = await folderDocuments(client, folder);
    const first = documents[0] as FolderDocument;
    await grant("viewer");
    const changed = { ...first, shortcut: `${DEMO_ROOT}drive/elsewhere.shortcut.ttl` };
    expect((await run(viewer, [changed])).failed).toEqual([changed]);
    denied.add(`GET ${url}`);
    expect((await run(viewer, documents)).failed).toEqual(documents);
    denied.clear();
    vi.spyOn(client, "readRdf").mockResolvedValueOnce(undefined);
    expect((await run(viewer, documents)).failed).toEqual(documents);
    expect(await role(brief)).toBeUndefined();
  }, 30000);

  it("ignores owner and group changes, and never expands multiple people as a single change", async () => {
    const { client, folder, session, writes, grant } = await story();
    const before = await loadSharing(session, folder);
    const owner = before.state.people.find((person) => person.webId === session.webId);
    if (!owner) throw new Error("Missing folder owner");
    for (const role of ["owner", "commenter"] as const)
      expect(
        personChange(before, {
          ...before.state,
          people: [...before.state.people, { webId, role }],
        }),
      ).toBeUndefined();
    expect(personChange(before, { ...before.state, people: [] })).toBeUndefined();
    expect(
      personChange(before, {
        ...before.state,
        people: [
          ...before.state.people,
          { webId, role: "viewer" },
          { webId: "https://other.example/me", role: "editor" },
        ],
      }),
    ).toBeUndefined();
    await grant("editor");
    const editable = await loadSharing(session, folder);
    await grant("viewer");
    const read = await loadSharing(session, folder);
    expect(personChange(editable, read.state)).toEqual(change("viewer", true));
    expect(personChange(read, editable.state)).toEqual(change("editor"));
    expect(
      folderPeople(
        {
          ...before,
          state: {
            ...before.state,
            groups: ["Team"],
            people: [
              ...before.state.people,
              { ...owner, webId, role: "owner" },
              { ...owner, webId: "https://other.example/me", role: "commenter" },
            ],
          },
        },
        session.webId,
      ),
    ).toEqual([]);
    writes.length = 0;
    const list = vi.spyOn(client, "list");
    await expect(folderDocuments(client, brief)).rejects.toThrow();
    await expect(folderDocuments(client, "https://elsewhere.example/drive/")).rejects.toThrow();
    expect(list).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  }, 30000);

  it("reports a refused document write, retries it alone, and rechecks the folder before each retry", async () => {
    const { client, folder, denied, grant, session, role, run, writes } = await story();
    await placeDocument(client, folder, { url: brief });
    const deck = (await listDocuments(client)).items.find((item) => item.app === "slides");
    if (!deck) throw new Error("Missing deck");
    await placeDocument(client, folder, { url: deck.url });
    const documents = await folderDocuments(client, folder);
    const before = await loadSharing(session, folder);
    await grant("viewer");
    const after = await loadSharing(session, folder);
    expect(personChange(before, after.state)).toEqual(viewer);
    expect(personChange(after, before.state)).toEqual(removal);
    expect(personChange(after, { ...after.state, link: "editor" })).toBeUndefined();
    expect(folderPeople(after, session.webId)).toContainEqual(viewer);
    expect(folderPeople({ ...after, contentsDiffer: true }, session.webId)).toEqual([]);
    writes.length = 0;
    denied.add(`PUT ${brief}.acl`);
    const { failed, added } = await run(viewer, documents);
    expect(failed.map((doc) => doc.url)).toEqual([brief]);
    expect(added.map((doc) => doc.url)).toEqual([deck.url]);
    expect(await role(deck.url)).toBe("viewer");
    expect(await role(brief)).toBeUndefined();
    denied.clear();
    await grant(null);
    expect((await run(viewer, failed)).failed).toEqual(failed);
    expect(await role(brief)).toBeUndefined();
    await grant("viewer");
    writes.length = 0;
    expect((await run(viewer, failed)).failed).toEqual([]);
    expect(writes).not.toContain(`${folder}.acl`);
    expect(writes).not.toContain(`${deck.url}.acl`);
    expect(await role(brief)).toBe("viewer");
    await grant(null);
    denied.add(`PUT ${brief}.acl`);
    const partial = await run(removal, documents);
    expect(partial.failed).toEqual(failed);
    expect(await role(brief)).toBe("viewer");
    denied.clear();
    expect((await run(removal, partial.failed)).failed).toEqual([]);
    expect(await role(brief)).toBeUndefined();
  }, 60000);
});

it("stops later adapter requests on timeout or switching account, including public notices", async () => {
  const controller = new AbortController();
  let active = true;
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(null));
  const publicFetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(null));
  const session = sharingSession(
    {
      mode: "solid",
      webId: DEMO_WEBID,
      storageUrl: DEMO_ROOT,
      displayName: "Alice",
      fetch,
      publicFetch,
      subscribe: () => () => {},
      active: () => active,
    },
    controller.signal,
  );
  if (session.mode !== "solid") throw new Error("Missing public transport");
  await session.fetch(brief, { signal: signal() });
  const sent = fetch.mock.calls[0]?.[1]?.signal;
  expect(sent?.aborted).toBe(false);
  active = false;
  expect(() => session.fetch(brief, { method: "PUT" })).toThrow();
  active = true;
  controller.abort();
  expect(sent?.aborted).toBe(true);
  expect(() => session.publicFetch(webId)).toThrow();
  expect(fetch).toHaveBeenCalledOnce();
  expect(publicFetch).not.toHaveBeenCalled();
});

it("respects both an app's Request signal and the folder timeout", async () => {
  const controller = new AbortController();
  const own = new AbortController();
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(null));
  const scoped = sharingSession(
    { ...session, mode: "demo", fetch, reset: vi.fn() },
    controller.signal,
  );
  await scoped.fetch(new Request(brief, { signal: own.signal }));
  const sent = fetch.mock.calls[0]?.[1]?.signal;
  expect(sent?.aborted).toBe(false);
  own.abort();
  expect(sent?.aborted).toBe(true);
  expect(controller.signal.aborted).toBe(false);
});

const session = { webId: DEMO_WEBID, storageUrl: DEMO_ROOT } as PodSession;
const doc: FolderDocument = {
  shortcut: `${DEMO_ROOT}drive/plan.shortcut.ttl`,
  url: brief,
  name: "Plan",
  app: "docs",
};
const privateState: SharingState = { canManage: true, general: { mode: "restricted" }, people: [] };
const shared: SharingState = { ...privateState, people: [{ webId, role: "viewer" }] };

function fixture(action = viewer, target = doc) {
  const before = action.role ? privateState : shared;
  const after = action.role ? shared : privateState;
  const load = vi
    .fn<SharingAdapter["load"]>()
    .mockResolvedValueOnce(before)
    .mockResolvedValue(after);
  const setPerson = vi.fn<SharingAdapter["setPerson"]>().mockResolvedValue();
  const clearInside = vi.fn<NonNullable<SharingAdapter["clearInside"]>>().mockResolvedValue({
    changed: [],
    remaining: [],
    unchecked: [],
  });
  const confirm = vi.fn(async () => {});
  const check = vi.fn(async (): Promise<string | undefined> => undefined);
  const controller = new AbortController();
  const inviting = new Set<string>();
  const run = () =>
    changeDocumentAccess(session, target, action, controller.signal, confirm, {
      inviting,
      open: async () => ({
        adapter: { load, setPerson, clearInside, setGeneral: vi.fn() },
        check,
      }),
    });
  return { load, setPerson, clearInside, confirm, check, controller, run, before, after };
}

describe.each([viewer, removal])("safety of a $role change", (action) => {
  it.each([
    "read",
    "recheck",
    "write",
    "read-back",
    "parts",
  ] as const)("fails closed on %s failure", async (step) => {
    const { run, load, confirm, setPerson, check, before } = fixture(action);
    const refused = new Error(step);
    if (step === "read") load.mockReset().mockRejectedValue(refused);
    if (step === "recheck") confirm.mockRejectedValue(refused);
    if (step === "write") setPerson.mockRejectedValue(refused);
    if (step === "read-back")
      load.mockReset().mockResolvedValueOnce(before).mockRejectedValue(refused);
    if (step === "parts") check.mockRejectedValue(refused);
    await expect(run()).rejects.toThrow(step);
    expect(setPerson).toHaveBeenCalledTimes(["read", "recheck"].includes(step) ? 0 : 1);
  });
  it.each([
    { canManage: false },
    { readOnly: "forbidden" as const },
    { pendingAccess: true },
    { updateWarning: "Picture was left" },
    { grantDisabledReason: "No pictures" },
    { behind: { people: [webId], resource: "Files" } },
  ])("checks the read-back for %o", async (partial) => {
    const { run, load, after } = fixture(action);
    load.mockResolvedValue({ ...after, ...partial });
    await expect(run()).rejects.toThrow();
  });
  it("treats an unchanged role as failure", async () => {
    const { run, load, before } = fixture(action);
    load.mockResolvedValue(before);
    await expect(run()).rejects.toThrow();
  });
  it("stops before a timed-out grant or removal", async () => {
    const { run, controller, confirm, setPerson } = fixture(action);
    confirm.mockImplementation(async () => controller.abort());
    await expect(run()).rejects.toThrow();
    expect(setPerson).not.toHaveBeenCalled();
  });

  it("checks before the app opens the document and again after the app reads its access", async () => {
    const { run, load, confirm, setPerson } = fixture(action);
    confirm.mockRejectedValueOnce(new Error("No longer there"));
    await expect(run()).rejects.toThrow("No longer there");
    expect(load).not.toHaveBeenCalled();
    confirm.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("Folder changed"));
    await expect(run()).rejects.toThrow("Folder changed");
    expect(load).toHaveBeenCalledOnce();
    expect(setPerson).not.toHaveBeenCalled();
  });
  it("doesn't announce a change if the folder or pointer changed while the app was writing", async () => {
    const { run, confirm, setPerson, check } = fixture(action);
    confirm
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("Changed during save"));
    await expect(run()).rejects.toThrow("Changed during save");
    expect(setPerson).toHaveBeenCalledOnce();
    expect(check).toHaveBeenCalledOnce();
  });
});

it("counts an invitation confirmed on retry, without counting someone already there", async () => {
  const adding = fixture(viewer);
  adding.load.mockRejectedValueOnce(new Error("Read-back failed"));
  await expect(adding.run()).rejects.toThrow("Read-back failed");
  expect(adding.setPerson).toHaveBeenCalledOnce();
  expect((await adding.run()).added).toBe(true);
  const existing = fixture(viewer);
  existing.load.mockReset().mockResolvedValue(shared);
  expect((await existing.run()).added).toBe(false);
});

it("never turns a downgrade into a grant or an invitation into a demotion", async () => {
  const less = fixture(change("viewer", true));
  const more = fixture(viewer);
  more.load.mockReset().mockResolvedValue({ ...shared, people: [{ webId, role: "editor" }] });
  for (const test of [less, more]) {
    expect(await test.run()).toEqual({ added: false });
    expect(test.setPerson).not.toHaveBeenCalled();
  }
});
it("refuses the account owner or an app that doesn't match the document before opening it", async () => {
  for (const test of [
    fixture({ ...removal, webId: DEMO_WEBID }),
    fixture(viewer, { ...doc, app: "slides" }),
    fixture(viewer, { ...doc, url: "https://elsewhere.example/docs/plan.ttl" }),
  ]) {
    await expect(test.run()).rejects.toThrow();
    expect(test.confirm).not.toHaveBeenCalled();
    expect(test.load).not.toHaveBeenCalled();
    expect(test.setPerson).not.toHaveBeenCalled();
  }
});
it.each<Partial<SharingState>>([
  { canManage: false },
  { readOnly: "forbidden" },
  { pendingAccess: true },
  { people: [{ webId, role: "viewer", inherited: { from: DEMO_ROOT, fromName: "Home" } }] },
  { people: [{ webId, role: "owner" }] },
])("refuses a removal the app can't make before any write (%o)", async (state) => {
  const { run, load, setPerson } = fixture(removal);
  load.mockReset().mockResolvedValue({ ...shared, ...state });
  await expect(run()).rejects.toThrow();
  expect(setPerson).not.toHaveBeenCalled();
});
it("reports other ways to edit on a downgrade even without a named grant", async () => {
  const { load, run, setPerson } = fixture(change("viewer", true));
  load
    .mockReset()
    .mockResolvedValue({ ...privateState, general: { mode: "link", role: "editor" } });
  expect((await run()).remaining).toMatch(/link/);
  load.mockReset().mockResolvedValue({ ...privateState, groups: ["team"] });
  expect((await run()).remaining).toMatch(/group/);
  load.mockReset().mockResolvedValue({ ...privateState, updateWarning: "Comments unchecked" });
  await expect(run()).rejects.toThrow();
  expect(setPerson).not.toHaveBeenCalled();
});
it("detects a new editor while confirming a downgrade that started with no named grant", async () => {
  const { load, run, setPerson } = fixture(change("viewer", true));
  load.mockResolvedValue({ ...shared, people: [{ webId, role: "editor" }] });
  await expect(run()).rejects.toThrow();
  expect(setPerson).not.toHaveBeenCalled();
});
it("retries removal even when the entry point has already changed", async () => {
  const { load, run, setPerson } = fixture(removal);
  load.mockReset().mockResolvedValue({ ...privateState, groups: ["team"] });
  expect((await run()).remaining).toMatch(/group/);
  expect(setPerson).toHaveBeenCalledWith(
    brief,
    webId,
    null,
    expect.objectContaining({ narrowOnly: true }),
  );
});
it.each([
  { next: {} as never },
  { unchecked: ["cell"] },
])("keeps an unfinished spreadsheet walk visible", async (result) => {
  const { run, clearInside } = fixture(removal, {
    ...doc,
    app: "sheets",
    url: `${DEMO_ROOT}sheets/plan/`,
  });
  clearInside.mockResolvedValue({ changed: [], remaining: [], unchecked: [], ...result });
  await expect(run()).rejects.toThrow();
});

it("checks every spreadsheet page and keeps separate grants visible even on the first page", async () => {
  const url = `${DEMO_ROOT}sheets/plan/`;
  const { run, clearInside, setPerson, controller } = fixture(removal, {
    ...doc,
    app: "sheets",
    url,
  });
  const next = {
    folder: url,
    cursor: { folder: url, agent: webId, pending: [{ url, depth: 0, reaches: null }], sources: [] },
  };
  clearInside.mockResolvedValueOnce({
    changed: [],
    remaining: [`${url}file`],
    unchecked: [],
    next,
  });
  expect((await run()).remaining).toContain("separate access");
  expect(setPerson).toHaveBeenCalledOnce();
  expect(clearInside).toHaveBeenCalledTimes(2);
  expect(clearInside).toHaveBeenLastCalledWith(
    url,
    { type: "webid", id: webId },
    {
      signal: controller.signal,
      from: next,
    },
  );
  clearInside.mockClear().mockResolvedValue({ changed: [], remaining: [], unchecked: [], next });
  await expect(run()).rejects.toThrow();
  expect(clearInside).toHaveBeenCalledTimes(2);
});
