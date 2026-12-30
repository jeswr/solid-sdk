// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { emptyScene, rectangle, type Scene } from "@jeswr/excalidraw-scene";
import { createTypeIndex } from "@jeswr/pod-type-index";
import { DRAW_SCENE_IRI, serializeScene as describeScene } from "@jeswr/solid-drawing";
import { createPodClient } from "@jeswr/storage-client";
import { expect, it, onTestFinished, vi } from "vitest";
import { createSolidDriveClient } from "../src/apps/drive/lib/client/client";
import { trashRows } from "../src/apps/drive/lib/documents/trashed";
import * as driveOperations from "../src/apps/drive/lib/operations/operations";
import {
  deleteForever,
  listTrash,
  purgeExpired,
  restoreItems,
} from "../src/apps/drive/lib/operations/operations";
import {
  addTrashRecord,
  emptyTrashIndex,
  serializeTrashIndex,
  trashIndexFrom,
} from "../src/apps/drive/lib/operations/trash-index";
import { drawingDemoTransport } from "../src/apps/whiteboard/demo/transport";
import { placeAt, saidSince, startThread } from "../src/apps/whiteboard/lib/comments";
import { remarksOf } from "../src/apps/whiteboard/lib/remarks";
import { isConflict, openWhiteboards } from "../src/apps/whiteboard/lib/repository";
import { BoardSharingAdapter } from "../src/apps/whiteboard/lib/sharing";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/pod-session";
import { VerifiedWacSharingAdapter } from "../src/shell/share/verified-wac-adapter";

const BEN = "https://ben.example/card#me";
const DRIVE = new URL("drive/", DEMO_ROOT).href;
const signal = new AbortController().signal;
const scene = emptyScene();
const comment = JSON.stringify(
  saidSince(scene, startThread(scene, placeAt(scene, [3, 5]), BEN, "A question"))[0],
);
const drawing = (...ids: string[]): Scene => ({
  ...emptyScene(),
  elements: ids.map((id, i) => rectangle(i * 20, 0, 10, 10, { id })),
});
type Refusal = (method: string, url: string) => boolean | number;
const setup = async (
  filter?: (url: string, method: string, answer: Response) => Response | Promise<Response>,
  elsewhere = false,
) => {
  const server: { now?: number } = {};
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(Date.now(), { calendar: false }),
    now: () => server.now ?? Date.now(),
  });
  const refusing: { when: Refusal } = { when: () => false };
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const refused = refusing.when(
      init?.method ?? "GET",
      String(input instanceof Request ? input.url : input),
    );
    const response = refused
      ? new Response(null, { status: refused === true ? 403 : refused })
      : await pod.fetch(input, init);
    return filter ? filter(String(input), init?.method ?? "GET", response) : response;
  };
  const session: PodSession = {
    mode: "demo",
    fetch,
    webId: DEMO_WEBID,
    storageUrl: DEMO_ROOT,
    displayName: "Demo",
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  if (elsewhere) {
    const send = drawingDemoTransport(fetch, DEMO_ROOT);
    const { storage, features } = await createPodClient({ storage: DEMO_ROOT, fetch: send });
    const index = createTypeIndex({ storage, features, profile: DEMO_WEBID, fetch: send });
    const { url: container } = await storage.create(DEMO_ROOT, null, {
      name: "sketches",
      kind: "container",
    });
    await index.register(DRAW_SCENE_IRI, { container }, { index: "private" });
  }
  const boards = await openWhiteboards(session);
  await boards.registered;
  const board = await boards.create("Quarterly plan", drawing("a", "b"), "plan");
  await boards.versions.keep(board, drawing("a"));
  const client = createSolidDriveClient({ storageUrl: DEMO_ROOT, webId: DEMO_WEBID, fetch });
  const status = async (url: string) => (await pod.fetch(url)).status;
  const parts = [board.blob, boards.versions.folderOf(board) as string];
  const share = async () => {
    const adapter = new BoardSharingAdapter(board, session);
    await adapter.load(board.descriptor, signal);
    await adapter.setPerson(board.descriptor, BEN, "commenter");
  };
  const files = new VerifiedWacSharingAdapter({ ...session, fetch: pod.fetch });
  const audience = async (url: string) =>
    (await files.load(url, signal)).people
      .filter(({ role }) => role !== "owner")
      .map(({ webId }) => webId);
  const commentRules = () => status(`${remarksOf(board.descriptor)}.acl`);
  const trash = () => listTrash(client, DRIVE);
  return {
    server,
    pod,
    refusing,
    session,
    boards,
    board,
    client,
    status,
    parts,
    share,
    audience,
    commentRules,
    trash,
  };
};

it("puts a deleted board in Trash as one row under its title, and it comes back whole", async () => {
  const { boards, board, client, trash } = await setup();
  expect(boards.goesToTrash(board)).toBe(true);
  await boards.remove(board);
  expect((await boards.list()).map(({ id }) => id)).not.toContain(board.id);
  const entries = await trash();
  const rows = trashRows(entries, DEMO_ROOT);
  expect(rows).toMatchObject([{ name: "Quarterly plan", original: board.descriptor }]);
  // The size is that of the drawing as well.
  expect(rows[0]?.size).toBeGreaterThan(JSON.stringify(board.scene).length);
  expect((await restoreItems(client, DRIVE, entries)).failed).toEqual([]);
  const back = await boards.read(board.id);
  expect(back.title).toBe("Quarterly plan");
  expect(back.scene.elements.map(({ id }) => id)).toEqual(["a", "b"]);
  expect(await boards.versions.list(back)).toHaveLength(1);
  // It can be saved again.
  await boards.save(back, drawing("c"));
});

it("keeps an older tab's save separate from a drawing in Trash", async () => {
  const { boards, board, client, trash } = await setup();
  const earlier = await boards.read(board.id);
  await boards.remove(board);
  await expect(boards.save(earlier, drawing("later"))).rejects.toMatchObject({
    code: "precondition-failed",
  });
  expect((await restoreItems(client, DRIVE, await trash())).failed).toEqual([]);
  expect((await boards.read(board.id)).scene).toEqual(board.scene);
});

it.each([
  "deleted forever",
  "purged after 30 days",
])("leaves nothing in the pod of a board that is %s", async (way) => {
  const { boards, board, client, status, parts, share, trash, server } = await setup();
  const other = await boards.create("Other", drawing("x"), "plan-2");
  await share();
  await boards.remove(board);
  for (const url of parts) expect(await status(url)).toBe(200);
  server.now = Date.now() + 31 * 86_400_000;
  const { failed, done } =
    way === "deleted forever"
      ? await deleteForever(client, DRIVE, await trash())
      : await purgeExpired(client, DRIVE, { now: new Date(Date.now() + 31 * 86_400_000) });
  expect(failed).toEqual([]);
  expect(done).toHaveLength(1);
  for (const url of [...parts, remarksOf(board.descriptor)]) expect(await status(url)).toBe(404);
  expect(await trash()).toEqual([]);
  expect((await boards.read(other.id)).title).toBe("Other");
});

it.each([
  "later note",
  "existing note",
  "later version",
  "changed version",
  "changed comment",
  "new comments folder",
  "new nested folder",
  "recreated folder",
  "unrecorded history",
])("keeps the board and names the unconfirmed file when clearing Trash (%s)", async (change) => {
  const { boards, board, client, status, share, trash, server, pod } = await setup();
  const versions = boards.versions.folderOf(board) as string;
  const comments = remarksOf(board.id);
  const snapshot = (await boards.versions.list(board))[0]?.snapshot as string;
  if (change !== "new comments folder") await share();
  const target =
    change === "changed version"
      ? snapshot
      : change === "changed comment" || change === "new comments folder"
        ? `${comments}reply.json`
        : change === "new nested folder"
          ? `${versions}extra/notes.txt`
          : change === "later version"
            ? `${versions}2026-01-02T12-00-00-000Z-new.ttl`
            : change === "recreated folder"
              ? comments
              : change === "unrecorded history"
                ? versions
                : `${versions}notes.txt`;
  const put = (text: string) =>
    pod.fetch(target, {
      method: "PUT",
      headers: { "content-type": target.endsWith(".json") ? "application/json" : "text/plain" },
      body: text,
    });
  if (change === "changed comment") await put(comment);
  if (change === "existing note") await put("first");
  await boards.remove(await boards.read(board.id));
  const entries = await trash();
  if (change === "unrecorded history") {
    const url = `${DRIVE}.trash/index.ttl`;
    const current = await client.readRdf(url);
    if (!current) throw new Error("Expected the Trash index");
    const index = trashIndexFrom(current.dataset);
    const tags = index.record(entries[0]?.url as string).sourceVersions;
    for (const tag of tags) if (tag.includes(versions)) tags.delete(tag);
    await pod.fetch(url, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: await serializeTrashIndex(index),
    });
  } else if (change === "recreated folder") {
    expect((await pod.fetch(comments, { method: "DELETE" })).ok).toBe(true);
    expect((await pod.fetch(comments, { method: "PUT" })).ok).toBe(true);
  } else if (change !== "existing note") {
    expect((await put("keep these words")).ok).toBe(true);
  }
  const before = await (await pod.fetch(target)).text();
  server.now = Date.now() + 31 * 86_400_000;
  const result =
    change.startsWith("later") || change.startsWith("new")
      ? await purgeExpired(client, DRIVE, { now: new Date(server.now) })
      : await deleteForever(client, DRIVE, entries);
  expect(await status(target)).toBe(200);
  expect(await (await pod.fetch(target)).text()).toBe(before);
  expect(result.done).toEqual([]);
  expect(result.failed[0]?.error).toBeInstanceOf(driveOperations.BoardFilesKeptError);
  const message = (result.failed[0]?.error as Error | undefined)?.message;
  expect(message).toContain("stays in Trash");
  if (change === "later note") expect(message).toContain("notes.txt");
  expect(await status(board.blob)).toBe(200);
  expect(await status(snapshot)).toBe(200);
  expect(await trash()).toHaveLength(1);
  expect((await restoreItems(client, DRIVE, await trash())).failed).toEqual([]);
});

it.each([
  "new",
  "older",
])("keeps unrelated JSON in the comments folder with %s Trash records", async (when) => {
  const { boards, board, client, share, session, trash, pod, audience, status } = await setup();
  await share();
  const personal = `${remarksOf(board.id)}personal.json`;
  const body = JSON.stringify({ notes: "Keep these words" });
  await pod.fetch(personal, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body,
  });
  const access = new VerifiedWacSharingAdapter(session);
  await access.load(personal, signal);
  await access.setPerson(personal, BEN, "viewer");
  const parts = await boards.versions.capture(board);
  const tag = JSON.stringify([personal, (await client.stat(personal)).etag]);
  if (when === "new") expect(parts).not.toContain(tag);
  await boards.remove(await boards.read(board.id), vi.fn(), undefined, parts);
  if (when === "older") {
    const url = `${DRIVE}.trash/index.ttl`;
    const current = await client.readRdf(url);
    if (!current) throw new Error("Expected the Trash index");
    const index = trashIndexFrom(current.dataset);
    index.record((await trash())[0]?.url as string).sourceVersions.add(tag);
    await pod.fetch(url, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: await serializeTrashIndex(index),
    });
  }
  const result = await deleteForever(client, DRIVE, await trash());
  expect(await (await pod.fetch(personal)).text()).toBe(body);
  expect(await audience(personal)).toEqual([BEN]);
  expect(result.failed[0]?.error).toMatchObject({ url: personal });
  expect(await status(board.blob)).toBe(200);
});

it("removes a pending comment even when the pod selected its file name", async () => {
  const { boards, board, client, share, trash, pod, status, refusing } = await setup();
  await share();
  const pending = `${remarksOf(board.id)}renamed.json`;
  await pod.fetch(pending, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: comment,
  });
  await boards.remove(await boards.read(board.id));
  refusing.when = (method, url) => method === "GET" && url === pending;
  expect((await deleteForever(client, DRIVE, await trash())).failed[0]?.error).toMatchObject({
    url: pending,
  });
  expect(await status(pending)).toBe(200);
  expect(await status(board.blob)).toBe(200);
  refusing.when = () => false;
  expect((await deleteForever(client, DRIVE, await trash())).failed).toEqual([]);
  expect(await status(pending)).toBe(404);
});

it("leaves an unrelated file and its sharing in place during deletion", async () => {
  const { boards, board, pod, session, audience, status } = await setup();
  const note = `${boards.versions.folderOf(board)}notes.txt`;
  expect((await pod.fetch(note, { method: "PUT", body: "my notes" })).ok).toBe(true);
  const access = new VerifiedWacSharingAdapter(session);
  await access.load(note, signal);
  await access.setPerson(note, BEN, "viewer");
  const warn = vi.fn();
  await boards.remove(board, warn);
  expect(await status(note)).toBe(200);
  expect(await audience(note)).toEqual([BEN]);
  expect(warn).toHaveBeenCalledOnce();
});

it("leaves the access of a new comments folder alone during the Undo interval", async () => {
  const { boards, board, share, commentRules, client, trash } = await setup();
  const parts = await boards.versions.capture(board);
  await share();
  const warn = vi.fn();
  await boards.remove(await boards.read(board.id), warn, undefined, parts);
  expect(await commentRules()).toBe(200);
  expect(warn).toHaveBeenCalledOnce();
  expect((await deleteForever(client, DRIVE, await trash())).failed).toHaveLength(1);
  expect(await commentRules()).toBe(200);
});

it("checks each child even when the folder version stays the same during removal", async () => {
  let removing = false;
  let changed = "";
  const { boards, board, client, trash, status } = await setup((url, method, response) => {
    if (method === "DELETE" && url.endsWith("/plan.excalidraw")) removing = true;
    if (removing && url === changed && method === "HEAD") response.headers.set("etag", '"later"');
    return response;
  });
  changed = (await boards.versions.list(board))[0]?.snapshot as string;
  await boards.remove(board);
  const result = await deleteForever(client, DRIVE, await trash());
  expect(result.failed[0]?.error).toBeInstanceOf(driveOperations.BoardFilesKeptError);
  expect(await status(changed)).toBe(200);
  expect(await trash()).toMatchObject([{ status: "deleting" }]);
});

it("checks the captured children through the last removal and each retry", async () => {
  let replace: (() => Promise<unknown>) | undefined;
  const { boards, board, client, trash, pod, status } = await setup(
    async (url, method, response) => {
      if (method === "DELETE" && url.endsWith("/plan.excalidraw")) await replace?.();
      return response;
    },
  );
  const snapshot = (await boards.versions.list(board))[0]?.snapshot as string;
  await boards.remove(board);
  replace = () => pod.fetch(snapshot, { method: "PUT", body: "new words" });
  for (let attempt = 0; attempt < 2; attempt++) {
    expect((await deleteForever(client, DRIVE, await trash())).failed).toHaveLength(1);
    expect(await status(snapshot)).toBe(200);
    expect(await (await pod.fetch(snapshot)).text()).toBe("new words");
  }
});

it.each([
  "initial version",
  "weak version",
  "no folder access",
  "no listing",
  "no child access",
  "no current version",
  "no selected version",
])("keeps the complete board when the pod cannot verify its history (%s)", async (reason) => {
  let moved = false;
  const { board, boards, client, trash, refusing, status } = await setup(
    (url, method, response) => {
      if (method === "HEAD" && url.includes(".versions/") && url.endsWith(".ttl")) {
        if ((!moved && reason === "initial version") || (moved && reason === "no current version"))
          response.headers.delete("etag");
        if (!moved && reason === "weak version") response.headers.set("etag", 'W/"1"');
      }
      return response;
    },
  );
  const folder = boards.versions.folderOf(board) as string;
  await boards.remove(board);
  moved = true;
  const entries = await trash();
  if (reason === "no selected version") Reflect.deleteProperty(entries[0] as object, "etag");
  refusing.when = (method, url) =>
    (reason === "no folder access" && url === folder && method === "HEAD") ||
    (reason === "no listing" && url === folder && method === "GET") ||
    (reason === "no child access" &&
      url.startsWith(folder) &&
      url.endsWith(".ttl") &&
      method === "HEAD");
  const result = await deleteForever(client, DRIVE, entries);
  expect(result.failed[0]?.error).toBeInstanceOf(driveOperations.BoardFilesKeptError);
  refusing.when = () => false;
  expect(await status(board.blob)).toBe(200);
  expect(await boards.versions.list(board)).toHaveLength(1);
  expect(await trash()).toHaveLength(1);
});

it.each([
  "sharing",
  "permanent removal",
])("applies a folder receipt only to its recorded predecessor during %s", async (step) => {
  let selected = "";
  let withdraw: (() => Promise<void>) | undefined;
  const { boards, board, client, pod, trash, share, refusing, status } = await setup(
    async (url, method, response) => {
      if (url === selected && method === "DELETE") await withdraw?.();
      return response;
    },
  );
  const sharing = step === "sharing";
  const folder = sharing ? remarksOf(board.id) : (boards.versions.folderOf(board) as string);
  if (sharing) await share();
  selected = sharing ? `${folder}.acl` : folder;
  const indexUrl = `${DRIVE}.trash/index.ttl`;
  const read = async () => {
    const file = await client.readRdf(indexUrl);
    if (!file) throw new Error("Expected the Trash index");
    const index = trashIndexFrom(file.dataset);
    const record = [...index.records].find((item) => item.originalLocation === board.descriptor);
    if (!record) throw new Error("Expected a board in Trash");
    return { index, versions: record.sourceVersions };
  };
  withdraw = async () => {
    const { index, versions } = await read();
    const previous = [...versions].find((part) => JSON.parse(part)[0] === folder);
    if (!previous) throw new Error("Expected the recorded folder");
    versions.delete(previous);
    await pod.fetch(indexUrl, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: await serializeTrashIndex(index),
    });
    withdraw = undefined;
  };
  const removal = boards.remove(await boards.read(board.id));
  if (sharing) {
    // Someone else changed the record of this move, so the board stays where it was.
    await expect(removal).rejects.toMatchObject({ kind: "partial-failure" });
    expect(await status(board.id)).toBe(200);
    expect((await boards.read(board.id)).scene).toEqual(board.scene);
  } else {
    await removal;
    refusing.when = (method, url) => method === "DELETE" && url === folder;
    expect((await deleteForever(client, DRIVE, await trash())).failed).toHaveLength(1);
    expect(await trash()).toHaveLength(1);
  }
  expect(withdraw).toBeUndefined();
  expect([...(await read()).versions].some((part) => JSON.parse(part)[0] === folder)).toBe(false);
  expect(await status(folder)).toBe(200);
});

it.each([
  "refused",
  "no receipt",
])("retains the recovery copy when closing comments is unconfirmed (%s)", async (reason) => {
  const { boards, board, trash, client, share, status, refusing } = await setup(
    (url, method, response) => {
      if (method === "DELETE" && url.endsWith(".comments/.acl"))
        response.headers.delete("x-solid-drive-parent-validators");
      return response;
    },
  );
  await share();
  const folder = remarksOf(board.id);
  refusing.when = (method, url) =>
    reason === "refused" && method === "DELETE" && url === `${folder}.acl`;
  const warn = vi.fn();
  await boards.remove(await boards.read(board.id), warn);
  if (reason === "refused") {
    expect(warn).toHaveBeenCalledOnce();
    refusing.when = () => false;
    expect(await warn.mock.calls[0]?.[0]()).toBe("closed");
  }
  expect((await deleteForever(client, DRIVE, await trash())).failed).toHaveLength(1);
  expect(await status(folder)).toBe(200);
  expect(await status(board.blob)).toBe(200);
  expect(await trash()).toHaveLength(1);
});

it("resumes a changed history folder only from receipts for its own removals", async () => {
  const { boards, board, client, trash, refusing, status } = await setup();
  const folder = boards.versions.folderOf(board) as string;
  await boards.remove(board);
  refusing.when = (method, url) => method === "DELETE" && url === folder;
  expect((await deleteForever(client, DRIVE, await trash())).failed).toHaveLength(1);
  expect(await status(folder)).toBe(200);
  refusing.when = () => false;
  expect((await deleteForever(client, DRIVE, await trash())).failed).toEqual([]);
  expect(await status(folder)).toBe(404);
});

it("keeps a changed recovery file even when another board occupies the original address", async () => {
  const { boards, board, client, pod, trash, status } = await setup();
  await boards.remove(board);
  const url = (await trash())[0]?.url as string;
  for (const target of [board.id, url])
    await pod.fetch(target, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: "",
    });
  expect((await deleteForever(client, DRIVE, await trash())).failed).toHaveLength(1);
  for (const file of [board.id, board.blob, url]) expect(await status(file)).toBe(200);
});

it("keeps the row of a board whose drawing can't be removed, to try again from", async () => {
  const { boards, board, client, status, refusing, trash } = await setup();
  await boards.remove(board);
  refusing.when = (method, url) => method === "DELETE" && url === board.blob;
  const { failed, done } = await deleteForever(client, DRIVE, await trash());
  expect([failed.length, done]).toEqual([1, []]);
  refusing.when = () => false;
  expect((await deleteForever(client, DRIVE, await trash())).failed).toEqual([]);
  expect(await status(board.blob)).toBe(404);
});

it("keeps the drawing when an older copy of a board that is there is deleted forever", async () => {
  const { boards, board, client, status, trash, pod } = await setup();
  const text = await (await pod.fetch(board.descriptor)).text();
  await boards.remove(board);
  await pod.fetch(board.descriptor, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: text,
  });
  expect((await deleteForever(client, DRIVE, await trash())).failed).toEqual([]);
  expect(await status(board.blob)).toBe(200);
});

it("takes the board, its drawing and its comments away from the people it was shared with", async () => {
  const { boards, board, client, share, audience, commentRules, trash } = await setup();
  await share();
  expect(await audience(board.blob)).toEqual([BEN]);
  expect(await commentRules()).toBe(200);
  const stillOpen = vi.fn();
  await boards.remove(await boards.read(board.id), stillOpen);
  expect(stillOpen).not.toHaveBeenCalled();
  expect(await audience(board.blob)).toEqual([]);
  expect(await commentRules()).toBe(404);
  await restoreItems(client, DRIVE, await trash());
  expect(await audience(board.descriptor)).toEqual([]);
  // And it can be shared again.
  await share();
  expect(await audience(board.blob)).toEqual([BEN]);
});

it("closes separate grants on a demo snapshot and a pending comment", async () => {
  const { boards, board, session, share, audience, pod, status } = await setup();
  await share();
  const snapshot = (await boards.versions.list(board))[0]?.snapshot as string;
  const pending = `${remarksOf(board.id)}message.json`;
  await pod.fetch(pending, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: comment,
  });
  const files = new VerifiedWacSharingAdapter(session);
  for (const url of [snapshot, pending]) {
    await files.load(url, signal);
    await files.setPerson(url, BEN, "viewer");
    expect(await audience(url)).toEqual([BEN]);
  }
  const warn = vi.fn();
  await boards.remove(await boards.read(board.id), warn);
  expect(warn).not.toHaveBeenCalled();
  for (const url of [snapshot, pending]) {
    expect(await status(url)).toBe(200);
    expect(await audience(url)).toEqual([]);
  }
});

it("says so when others may still open what belongs to a board, and tries again when asked", async () => {
  const { boards, board, client, share, audience, refusing, trash } = await setup();
  await share();
  const stillOpen = vi.fn();
  const rules = `${board.blob}.acl`;
  refusing.when = (method, url) => method !== "GET" && method !== "HEAD" && url === rules;
  await boards.remove(await boards.read(board.id), stillOpen);
  expect(stillOpen).toHaveBeenCalledOnce();
  const retry = stillOpen.mock.calls[0]?.[0] as () => Promise<string>;
  expect(await retry()).toBe("open");
  refusing.when = (_method, url) => url === rules && 503;
  expect(await retry()).toBe("open");
  refusing.when = (_method, url) => url === board.descriptor && 503;
  await expect(retry()).rejects.toThrow("Couldn't look for the board");
  refusing.when = () => false;
  expect(await retry()).toBe("closed");
  expect(await audience(board.blob)).toEqual([]);
  await restoreItems(client, DRIVE, await trash());
  expect(await retry()).toBe("back");
});

it("leaves a board that has changed since, and says that it has", async () => {
  const { boards, board, trash } = await setup();
  const drawn = await boards.save(board, drawing("a", "b", "c"));
  const renamed = await boards.rename(drawn, "Yearly plan");
  for (const old of [board, drawn, { ...renamed, etag: board.etag }]) {
    const error = await boards.remove(old).catch((error: unknown) => error);
    expect(isConflict(error)).toBe(true);
  }
  expect((await boards.read(board.id)).title).toBe("Yearly plan");
  expect(await trash()).toEqual([]);
  // A missing version can be confirmed against the exact bytes that were read.
  await boards.remove({ ...renamed, etag: null });
  expect(await trash()).toHaveLength(1);
});

it.each([
  "new drawing",
  "same bytes",
  "no version",
  "read refused",
  "no HEAD version",
])("binds a board listed without a drawing version to the bytes that were seen (%s)", async (change) => {
  let omit = false;
  let listedOnce = false;
  const { boards, board, trash, status } = await setup((url, method, response) => {
    if (listedOnce && url.endsWith("/plan.excalidraw")) {
      if (change === "read refused" && method === "GET") return new Response(null, { status: 403 });
      if (change === "no HEAD version" && method === "HEAD") response.headers.delete("etag");
    }
    if (omit && method === "GET" && url.endsWith("/plan.excalidraw"))
      response.headers.delete("etag");
    return response;
  });
  omit = true;
  const listed = (await boards.list()).find(({ id }) => id === board.id);
  if (!listed) throw new Error("Expected the board");
  expect(listed.etag).toBeNull();
  listedOnce = true;
  omit = change === "no version";
  if (change === "same bytes") {
    await boards.remove(listed);
    expect(await trash()).toHaveLength(1);
    return;
  }
  const current = change === "new drawing" ? await boards.save(board, drawing("later")) : board;
  await expect(boards.remove(listed)).rejects.toMatchObject({ code: "precondition-failed" });
  listedOnce = false;
  expect((await boards.read(board.id)).scene).toEqual(current.scene);
  expect(await status(board.descriptor)).toBe(200);
  expect(await trash()).toEqual([]);
});

it("records a missing drawing only while its address stays empty", async () => {
  let publish: (() => Promise<unknown>) | undefined;
  const { boards, board, pod, status } = await setup(async (url, method, response) => {
    if (publish && method === "PUT" && url.includes("/.trash/") && url.endsWith("/plan.ttl")) {
      await publish();
      publish = undefined;
    }
    if (url.endsWith("/plan.excalidraw") && method === "HEAD") response.headers.delete("etag");
    return response;
  });
  await pod.fetch(board.blob, { method: "DELETE" });
  publish = () => pod.fetch(board.blob, { method: "PUT", body: JSON.stringify(drawing("new")) });
  await expect(boards.remove(board)).rejects.toMatchObject({ code: "precondition-failed" });
  expect(await status(board.id)).toBe(200);
  expect(await status(board.blob)).toBe(200);
});

it.each([
  'W/"v1"',
  "*",
])("requires a single strong drawing version before moving a board (%s)", async (etag) => {
  const { boards, board, trash } = await setup((url, method, response) => {
    if (method === "HEAD" && url.endsWith("/plan.excalidraw")) response.headers.set("etag", etag);
    return response;
  });
  await expect(boards.remove({ ...board, etag })).rejects.toMatchObject({
    code: "precondition-failed",
  });
  expect(await trash()).toEqual([]);
});

it("says that a board has changed when that happens as it moves, and loses none of it", async () => {
  const { boards, board, client, status, refusing, trash } = await setup();
  refusing.when = (method, url) => method === "DELETE" && url === board.descriptor && 412;
  const error = await boards.remove(board).catch((error: unknown) => error);
  expect(isConflict(error)).toBe(true);
  refusing.when = () => false;
  expect((await boards.read(board.id)).title).toBe("Quarterly plan");
  // Drive keeps the copy it had made. Deleting that must not take the drawing from the board, nor
  // from the board in Trash.
  const [copy] = await trash();
  expect(copy?.status).toBe("partial");
  const forget = () => deleteForever(client, DRIVE, copy ? [copy] : []);
  await boards.remove(board);
  expect(await trash()).toHaveLength(2);
  expect((await forget()).failed).toEqual([]);
  expect(await status(board.blob)).toBe(200);
  const entries = await trash();
  expect(entries).toHaveLength(1);
  expect((await restoreItems(client, DRIVE, entries)).failed).toEqual([]);
  expect((await boards.read(board.id)).scene.elements).toHaveLength(2);
});

it("removes the drawing with the last of the rows that a board has in Trash", async () => {
  const { boards, board, client, status, refusing, trash } = await setup();
  refusing.when = (method, url) => method === "DELETE" && url === board.descriptor && 412;
  await boards.remove(board).catch(() => {});
  refusing.when = () => false;
  await boards.remove(board);
  const entries = await trash();
  expect(entries).toHaveLength(2);
  expect((await deleteForever(client, DRIVE, entries)).failed).toEqual([]);
  expect(await status(board.blob)).toBe(404);
});

it("counts only recovery copies that are still in Trash when removing the last board", async () => {
  const { boards, board, client, pod, status, parts, refusing, trash } = await setup();
  refusing.when = (method, url) => method === "DELETE" && url === board.descriptor && 412;
  await boards.remove(board).catch(() => {});
  refusing.when = () => false;
  await boards.remove(board);
  const [stale, last] = await trash();
  if (!stale || !last) throw new Error("Expected two copies in Trash");
  // Another tab removed the first file and closed before updating the index.
  expect((await pod.fetch(stale.url, { method: "DELETE" })).ok).toBe(true);
  expect((await deleteForever(client, DRIVE, [last])).failed).toEqual([]);
  for (const url of [last.url, ...parts]) expect(await status(url)).toBe(404);
  expect(await trash()).toEqual([]);
});

it("closes what is left of a board that has gone already", async () => {
  const { pod, boards, board, share, audience, trash } = await setup();
  await share();
  const now = await boards.read(board.id);
  await pod.fetch(board.descriptor, { method: "DELETE" });
  await expect(boards.remove(now)).resolves.toBeUndefined();
  expect(await audience(board.blob)).toEqual([]);
  await expect(boards.closeTrashed?.(board.id, vi.fn())).resolves.toBeUndefined();
  expect(await trash()).toEqual([]);
});

it.each([
  false,
  true,
])("closes the remaining files when the original disappears before a version check (registered %s)", async (elsewhere) => {
  const { boards, board, share, pod, audience, commentRules, status, refusing } = await setup(
    undefined,
    elsewhere,
  );
  await share();
  const saved = { ...(await boards.read(board.id)), descriptorEtag: null };
  refusing.when = (method, url) => method === "GET" && url === board.id && 503;
  await expect(boards.remove(saved)).rejects.toThrow();
  expect(await audience(board.blob)).toEqual([BEN]);
  refusing.when = () => false;
  await pod.fetch(board.id, { method: "DELETE" });
  const warn = vi.fn();
  await boards.remove(saved, warn);
  expect(warn).not.toHaveBeenCalled();
  expect(await commentRules()).toBe(404);
  if (elsewhere) expect(await status(board.blob)).toBe(404);
  else expect(await audience(board.blob)).toEqual([]);
});

it("moves a board whose drawing is missing, and one whose move is refused stays", async () => {
  const { pod, boards, board, refusing, trash } = await setup();
  for (const when of [
    (method: string, url: string) => method === "HEAD" && url === board.blob,
    (method: string, url: string) => method === "PUT" && url.includes("/.trash/"),
  ]) {
    refusing.when = when;
    const error = await boards.remove(board).catch((error: unknown) => error);
    expect(error).toBeInstanceOf(Error);
    expect(isConflict(error)).toBe(false);
  }
  refusing.when = () => false;
  expect((await boards.read(board.id)).title).toBe("Quarterly plan");
  await pod.fetch(board.blob, { method: "DELETE" });
  await boards.remove(board);
  expect(await trash()).toHaveLength(1);
});

it.each([
  "missing",
  "changed",
] as const)("offers to remove only the Trash entry for a board whose drawing is %s", async (issue) => {
  const { boards, board, client, pod, trash, status, server, parts, share } = await setup();
  await share();
  const comments = remarksOf(board.id);
  const note = `${comments}question.json`;
  expect((await pod.fetch(note, { method: "PUT", body: comment })).ok).toBe(true);
  const seen = await boards.read(board.id);
  if (issue === "missing")
    expect((await pod.fetch(board.blob, { method: "DELETE" })).ok).toBe(true);
  await boards.remove(seen);
  const replacement = JSON.stringify(drawing("later"));
  if (issue === "changed") {
    const stale = await trash();
    expect(stale[0]?.boardIssue).toBeUndefined();
    expect((await pod.fetch(board.blob, { method: "PUT", body: replacement })).ok).toBe(true);
    expect((await deleteForever(client, DRIVE, stale)).done).toEqual([]);
  }
  const entries = await trash();
  expect(entries[0]?.boardIssue).toBe(issue);
  expect((await restoreItems(client, DRIVE, entries)).done).toEqual([]);
  server.now = Date.now() + 31 * 86400000;
  expect((await purgeExpired(client, DRIVE, { now: new Date(server.now) })).done).toEqual([]);
  expect(await trash()).toHaveLength(1);
  expect((await deleteForever(client, DRIVE, entries)).failed).toEqual([]);
  expect(await trash()).toEqual([]);
  expect(await status(board.id)).toBe(404);
  if (issue === "changed") expect(await (await pod.fetch(board.blob)).text()).toBe(replacement);
  else expect(await status(board.blob)).toBe(404);
  expect(await status(parts[1] as string)).toBe(200);
  expect(await (await pod.fetch(note)).text()).toBe(comment);
});

it("checks the drawing again before removing a lone Trash entry", async () => {
  const { boards, board, client, pod, trash, status, parts } = await setup();
  await boards.remove(board);
  const stale = await trash();
  const original = await (await pod.fetch(board.blob)).text();
  expect((await pod.fetch(board.blob, { method: "DELETE" })).ok).toBe(true);
  expect((await deleteForever(client, DRIVE, stale)).done).toEqual([]);
  const missing = await trash();
  expect(missing[0]?.boardIssue).toBe("missing");
  expect((await pod.fetch(board.blob, { method: "PUT", body: original })).ok).toBe(true);
  expect((await deleteForever(client, DRIVE, missing)).done).toEqual([]);
  for (const url of parts) expect(await status(url)).toBe(200);
  expect(await trash()).toHaveLength(1);
});

it("deletes for good where Trash can't take a board", async () => {
  const { boards, board, status, parts, trash } = await setup();
  boards.toTrash = undefined;
  expect(boards.goesToTrash(board)).toBe(false);
  await boards.remove(board);
  for (const url of parts) expect(await status(url)).toBe(404);
  expect(await trash()).toEqual([]);
});

it("keeps the Trash copy at its own address while the original address is in use", async () => {
  const { boards, board, client, pod, trash } = await setup();
  await boards.remove(board);
  const response = await pod.fetch(board.descriptor, {
    method: "PUT",
    headers: { "content-type": "text/turtle", "if-none-match": "*" },
    body: "",
  });
  expect(response.ok).toBe(true);
  const entries = await trash();
  const result = await restoreItems(client, DRIVE, entries);
  expect(result.done).toEqual([]);
  expect(result.failed).toMatchObject([{ error: { kind: "conflict" } }]);
  expect((await trash()).map(({ url }) => url)).toEqual(entries.map(({ url }) => url));
  expect(await (await pod.fetch(board.descriptor)).text()).toBe("");
});

it("dates a board from the pod even when the deleting device is a month behind", async () => {
  const { boards, board, trash, client, status, server } = await setup();
  server.now = Date.UTC(2026, 10, 15, 12);
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());
  vi.setSystemTime(server.now - 31 * 86_400_000);
  await boards.remove(board);
  vi.setSystemTime(server.now);
  const [entry] = await trash();
  expect(await purgeExpired(client, DRIVE)).toEqual({ done: [], failed: [] });
  expect(entry?.trashedAt.getTime()).toBe(server.now);
  expect(await status(board.blob)).toBe(200);
  expect(await trash()).toHaveLength(1);
});

it.each([
  "fast device",
  "old index",
  "no date",
  "no last change",
  "no tag",
  "unreadable date",
  "exactly thirty days",
])("keeps a board until the pod confirms more than thirty days (%s)", async (reason) => {
  let cleared = false;
  const { boards, board, trash, client, pod, server, status } = await setup(
    (url, method, response) => {
      if (reason === "no date") response.headers.delete("date");
      if (cleared && method === "HEAD" && url.includes("/.trash/") && url.endsWith("/plan.ttl")) {
        if (reason === "unreadable date") response.headers.set("date", "unknown");
        if (reason === "no last change") response.headers.delete("last-modified");
        if (reason === "no tag") response.headers.delete("etag");
      }
      return response;
    },
  );
  const first = Date.now();
  server.now = first;
  await boards.remove(board);
  const [entry] = await trash();
  if (!entry) throw new Error("Expected a board in Trash");
  let now = new Date(first + 32 * 86_400_000);
  if (reason === "old index") {
    const url = `${DRIVE}.trash/index.ttl`;
    const current = await client.readRdf(url);
    if (!current) throw new Error("Expected an index");
    const index = trashIndexFrom(current.dataset);
    index.record(entry.url).trashedAt = new Date(first - 31 * 86_400_000);
    await pod.fetch(url, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: await serializeTrashIndex(index),
    });
    now = new Date(first);
  } else if (reason !== "fast device") {
    server.now += (reason === "exactly thirty days" ? 30 : 31) * 86_400_000;
  }
  cleared = true;
  const result = await purgeExpired(client, DRIVE, { now });
  expect(result.done).toEqual([]);
  if (["no date", "no last change", "no tag", "unreadable date"].includes(reason))
    expect(result.failed).toMatchObject([
      {
        error: {
          message:
            "Couldn't confirm when “Quarterly plan” went to Trash. The board stays in Trash.",
        },
      },
    ]);
  expect(await status(entry.url)).toBe(200);
  expect(await status(board.blob)).toBe(200);
  expect(await trash()).toHaveLength(1);
});

it.each([
  "unrecorded history",
  "unversioned child",
])("counts only verified boards towards the cleanup limit (%s)", async (reason) => {
  const { boards, board, client, server, pod, status, trash, refusing } = await setup(
    (url, method, response) => {
      if (
        reason === "unversioned child" &&
        method === "HEAD" &&
        url.includes(".versions/") &&
        url.endsWith(".excalidraw")
      )
        response.headers.delete("etag");
      return response;
    },
  );
  const now = Date.now();
  const files = [`${DRIVE}next.txt`, `${DRIVE}last.txt`];
  for (const [index, url] of files.entries()) {
    expect((await pod.fetch(url, { method: "PUT", body: "Old file" })).ok).toBe(true);
    const moved = await driveOperations.trashItems(client, DRIVE, [await client.stat(url)], {
      now: new Date(now - (index + 1) * 5000),
      webId: DEMO_WEBID,
    });
    expect(moved.failed).toEqual([]);
  }
  await boards.remove(
    board,
    undefined,
    undefined,
    reason === "unrecorded history" ? [] : undefined,
  );
  expect((await trash()).map((entry) => entry.original)).toEqual([board.id, ...files]);
  server.now = now + 31 * 86400000;
  refusing.when = (method, url) =>
    reason === "unrecorded history" && method === "PUT" && url === `${DRIVE}.trash/index.ttl`;
  const result = await purgeExpired(client, DRIVE, { now: new Date(server.now), limit: 1 });
  expect(result.failed[0]?.error).toBeInstanceOf(driveOperations.BoardFilesKeptError);
  expect(result.done.map((entry) => entry.original)).toEqual([files[0]]);
  if (reason === "unrecorded history") expect(result.warnings).toHaveLength(1);
  refusing.when = () => false;
  expect((await trash()).map((entry) => entry.original)).toEqual([board.id, files[1]]);
  expect(await status(board.blob)).toBe(200);
});

it("keeps a board for thirty whole days and checks the drawing before disposal", async () => {
  const { boards, board, trash, client, pod, server, status, refusing } = await setup();
  await boards.remove(board);
  const [entry] = await trash();
  const last = (entry?.trashedAt.getTime() as number) + 30 * 86_400_000;
  server.now = last;
  const reads: string[] = [];
  refusing.when = (_, url) => {
    reads.push(url);
    return false;
  };
  expect(await purgeExpired(client, DRIVE, { now: new Date(last) })).toEqual({
    done: [],
    failed: [],
  });
  expect(reads).not.toContain(board.blob);
  await pod.fetch(board.blob, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(drawing("c")),
  });
  // HTTP dates are recorded to the second. Both clocks must have crossed the boundary.
  server.now += 1000;
  const result = await purgeExpired(client, DRIVE, { now: new Date(last + 1) });
  expect(result.failed).toHaveLength(1);
  expect(await status(board.blob)).toBe(200);
  expect((await restoreItems(client, DRIVE, await trash())).failed).toHaveLength(1);
  expect(await status(board.id)).toBe(404);
  expect((await (await pod.fetch(board.blob)).json()).elements[0]?.id).toBe("c");
  expect(await trash()).toHaveLength(1);
});

it.each([
  "replaced",
  "missing",
  "without a version",
  "unrecorded",
  "during restore",
])("restores a board only with its recorded drawing (%s)", async (condition) => {
  let changed: (() => Promise<unknown>) | undefined;
  let hide = false;
  const { boards, board, trash, client, pod, status, parts } = await setup(
    async (url, method, response) => {
      if (method === "PUT" && url === `${DRIVE}.trash/index.ttl` && changed) {
        await changed();
        changed = undefined;
      }
      if (hide && method === "HEAD" && url.endsWith("/plan.excalidraw"))
        response.headers.delete("etag");
      return response;
    },
  );
  await boards.remove(board);
  const entries = await trash();
  const entry = entries[0];
  if (!entry) throw new Error("Expected a recovery copy");
  const replacement = JSON.stringify(drawing("different"));
  const replace = () =>
    pod.fetch(board.blob, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: replacement,
    });
  if (condition === "replaced") await replace();
  if (condition === "during restore") changed = replace;
  if (condition === "missing") await pod.fetch(board.blob, { method: "DELETE" });
  if (condition === "without a version") hide = true;
  if (condition === "unrecorded") {
    const url = `${DRIVE}.trash/index.ttl`;
    const current = await client.readRdf(url);
    if (!current) throw new Error("Expected the Trash index");
    const index = trashIndexFrom(current.dataset);
    index.record(entry.url).sourceVersions.clear();
    await pod.fetch(url, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: await serializeTrashIndex(index),
    });
  }
  const result = await restoreItems(client, DRIVE, entries);
  expect(result.done).toEqual([]);
  expect(result.failed).toHaveLength(1);
  expect(await status(board.id)).toBe(404);
  expect(await status(entry.url)).toBe(200);
  expect(await status(parts[1] as string)).toBe(200);
  if (["replaced", "during restore"].includes(condition))
    expect(await (await pod.fetch(board.blob)).text()).toBe(replacement);
  if (condition === "unrecorded" || condition === "without a version") {
    const unchecked = await trash();
    expect(unchecked[0]?.boardIssue).toBe("unchecked");
    expect((await deleteForever(client, DRIVE, unchecked)).done).toEqual([]);
  }
  expect(await trash()).toHaveLength(1);
});

it("checks the selected Trash item before removing any of its parts", async () => {
  const { boards, board, trash, client, pod, status, parts } = await setup();
  await boards.remove(board);
  const entries = await trash();
  const url = entries[0]?.url as string;
  const body = await (await pod.fetch(url)).text();
  await pod.fetch(url, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `${body}\n`,
  });
  expect((await deleteForever(client, DRIVE, entries)).failed).toHaveLength(1);
  for (const file of parts) expect(await status(file)).toBe(200);
  // Refresh cannot turn a replacement into the board's original recovery file.
  expect((await restoreItems(client, DRIVE, await trash())).failed).toHaveLength(1);
  expect((await deleteForever(client, DRIVE, await trash())).failed).toHaveLength(1);
  expect(await (await pod.fetch(url)).text()).toBe(`${body}\n`);
  for (const file of parts) expect(await status(file)).toBe(200);
});

it("removes only the drawing named by the board", async () => {
  const { boards, board, trash, client, pod, status } = await setup();
  const beside = `${board.blob}.json`;
  await pod.fetch(beside, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  await boards.remove(board);
  expect((await deleteForever(client, DRIVE, await trash())).failed).toEqual([]);
  expect(await status(board.blob)).toBe(404);
  expect(await status(beside)).toBe(200);
});

it("keeps the drawing with an added file extension together with its board", async () => {
  const { boards, board, trash, client, pod, status } = await setup();
  const blob = `${board.blob}.json`;
  await pod.fetch(blob, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(board.scene),
  });
  await pod.fetch(board.id, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: await describeScene(board.id, { ...board.metadata, sceneDocument: blob }),
  });
  const withJson = await boards.read(board.id);
  await boards.remove(withJson);
  await boards.closeTrashed?.(board.id, vi.fn(), blob);
  expect(await boards.inTrash?.(board.id)).toBe(board.title);
  expect((await restoreItems(client, DRIVE, await trash())).failed).toEqual([]);
  expect((await boards.read(board.id)).blob).toEqual(blob);
  await boards.remove(await boards.read(board.id));
  expect((await deleteForever(client, DRIVE, await trash())).failed).toEqual([]);
  expect(await status(blob)).toBe(404);
  expect(await status(board.blob)).toBe(200);
});

it("leaves an unrelated drawing and both folders alone if the description has changed", async () => {
  const { boards, board, trash, client, pod, status, share, parts } = await setup();
  const other = await boards.create("Spare", drawing("spare"));
  await share();
  await boards.remove(await boards.read(board.id));
  const url = (await trash())[0]?.url as string;
  await pod.fetch(url, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: await describeScene(board.id, { ...board.metadata, sceneDocument: other.blob }),
  });
  expect((await deleteForever(client, DRIVE, await trash())).failed).toMatchObject([
    { error: { kind: "invalid-trash-record" } },
  ]);
  for (const part of [other.blob, ...parts, remarksOf(board.id)])
    expect(await status(part)).toBe(200);
  expect(await trash()).toHaveLength(1);
});

it("requires a fresh drawing check before permanent deletion", async () => {
  const { boards, board, trash, client, refusing, status } = await setup();
  await boards.remove(board);
  refusing.when = (method, url) => method === "HEAD" && url === board.blob && 503;
  expect((await deleteForever(client, DRIVE, await trash())).failed).toHaveLength(1);
  expect(await status(board.blob)).toBe(200);
  refusing.when = () => false;
  expect((await restoreItems(client, DRIVE, await trash())).failed).toEqual([]);
});
it("honours the choice to restore before a 30-day purge can start", async () => {
  const { boards, board, trash, client, refusing, server, status } = await setup();
  await boards.remove(board);
  const entries = await trash();
  refusing.when = (method, url) => method === "PUT" && url === board.id;
  expect((await restoreItems(client, DRIVE, entries)).failed).toHaveLength(1);
  refusing.when = () => false;
  server.now = Date.now() + 31 * 86_400_000;
  expect(
    (await purgeExpired(client, DRIVE, { now: new Date(Date.now() + 31 * 86400000) })).failed,
  ).toHaveLength(1);
  expect(await status(board.blob)).toBe(200);
  expect((await restoreItems(client, DRIVE, await trash())).failed).toEqual([]);
  expect((await boards.read(board.id)).scene).toEqual(board.scene);
});

it.each([
  "refused",
  "offline",
  "earlier reservation",
])("allows an explicit permanent deletion after a restore left the destination empty (%s)", async (failure) => {
  const { boards, board, trash, client, refusing, status, parts, server, pod } = await setup();
  await boards.remove(board);
  const stale = await trash();
  let offline = false;
  refusing.when = (method, url) => {
    if (method === "PUT" && url === board.id) {
      offline = failure === "offline";
      return offline ? 503 : 403;
    }
    return offline && 503;
  };
  expect((await restoreItems(client, DRIVE, stale)).failed).toHaveLength(1);
  refusing.when = () => false;
  if (failure === "earlier reservation") {
    const url = `${DRIVE}.trash/index.ttl`;
    const current = await client.readRdf(url);
    if (!current || !stale[0]) throw new Error("Expected a board in Trash");
    const index = trashIndexFrom(current.dataset);
    const record = index.record(stale[0].url);
    expect(record.restoredLocation).toBe(board.id);
    record.leaseOwner = undefined;
    record.leaseUntil = undefined;
    await pod.fetch(url, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: await serializeTrashIndex(index),
    });
  }
  expect(await status(board.id)).toBe(404);
  server.now = Date.now() + 31 * 86400000;
  expect((await purgeExpired(client, DRIVE, { now: new Date(server.now) })).done).toEqual([]);
  expect((await deleteForever(client, DRIVE, stale)).done).toEqual([]);
  const entries = await trash();
  expect(entries).toHaveLength(1);
  expect((await deleteForever(client, DRIVE, entries)).failed).toEqual([]);
  for (const url of parts) expect(await status(url)).toBe(404);
  expect(await trash()).toEqual([]);
});

it("keeps a board reserved while its restore is still running", async () => {
  const sent = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const renewed = Promise.withResolvers<void>();
  let pending = false;
  const { boards, board, trash, client, refusing, status } = await setup(
    async (url, method, response) => {
      if (method === "PUT" && url.endsWith("/whiteboards/plan.ttl") && response.status === 403) {
        pending = true;
        sent.resolve();
        await finish.promise;
      }
      if (pending && method === "PUT" && url === `${DRIVE}.trash/index.ttl`) renewed.resolve();
      return response;
    },
  );
  await boards.remove(board);
  refusing.when = (method, url) => method === "PUT" && url === board.id;
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
  onTestFinished(() => void vi.useRealTimers());
  const attempt = restoreItems(client, DRIVE, await trash());
  try {
    await sent.promise;
    await vi.advanceTimersByTimeAsync(15000);
    await renewed.promise;
    expect((await trash())[0]?.boardRestore).toBeUndefined();
  } finally {
    finish.resolve();
  }
  expect((await attempt).failed).toHaveLength(1);
  expect((await trash())[0]?.boardRestore).toBeTruthy();
  expect(await status(board.blob)).toBe(200);
});

it("can finish removing a board after interruption while removing comments", async () => {
  const { boards, board, trash, client, refusing, share, status } = await setup();
  await share();
  await boards.remove(await boards.read(board.id));
  const folder = remarksOf(board.descriptor);
  refusing.when = (method, url) => method === "DELETE" && url === folder;
  expect((await deleteForever(client, DRIVE, await trash())).failed).toHaveLength(1);
  expect(await status(folder)).toBe(200);
  refusing.when = () => false;
  const pending = await trash();
  expect(pending).toMatchObject([{ status: "deleting" }]);
  expect(trashRows(pending, DEMO_ROOT)).toMatchObject([{ status: "deleting" }]);
  expect(await boards.inTrash?.(board.id)).toBeUndefined();
  expect((await restoreItems(client, DRIVE, pending)).failed).toHaveLength(1);
  expect(await status(board.descriptor)).toBe(404);
  expect((await deleteForever(client, DRIVE, pending)).failed).toEqual([]);
  expect(await status(folder)).toBe(404);
  expect(await trash()).toEqual([]);
});

it("keeps edits made while a board is being moved at their own address", async () => {
  const { boards, board, trash, status, refusing, pod } = await setup();
  let change: Promise<Response> | undefined;
  refusing.when = (method, url) => {
    if (method === "PUT" && url.endsWith("/plan.ttl") && url.includes("/.trash/") && !change)
      change = pod.fetch(board.blob, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(drawing("last")),
      });
    return false;
  };
  await expect(boards.remove(board)).rejects.toThrow();
  await change;
  expect(await status(board.descriptor)).toBe(200);
  expect((await boards.read(board.id)).scene.elements[0]?.id).toBe("last");
  for (const entry of await trash()) expect(entry.status).toBe("partial");
});

it("closes sharing before the board leaves its folder", async () => {
  const { boards, board, share, refusing, audience, commentRules } = await setup();
  await share();
  let seen: Promise<unknown> | undefined;
  const order: string[] = [];
  refusing.when = (method, url) => {
    if (method === "DELETE" && url === board.descriptor) {
      order.push("removed");
      seen = Promise.all([audience(board.blob), commentRules()]);
    }
    return false;
  };
  await boards.remove(await boards.read(board.id), vi.fn(), () => order.push("prepared"));
  expect(order).toEqual(["prepared", "removed"]);
  expect(await seen).toEqual([[], 404]);
});

it("leaves a restored board's access alone on resuming an earlier move", async () => {
  const { boards, board, share, audience, commentRules } = await setup();
  await share();
  await boards.closeTrashed?.(board.descriptor, vi.fn());
  expect(await audience(board.blob)).toEqual([BEN]);
  expect(await commentRules()).toBe(200);
});

it("looks up just this board in Trash without starting a Drive operation", async () => {
  const { boards, board, client, trash, refusing, pod } = await setup();
  expect(await boards.inTrash?.(board.id)).toBeUndefined();
  const other = await boards.create("Another", drawing("p"), "other");
  await boards.remove(other);
  expect(await boards.inTrash?.(board.id)).toBeUndefined();
  await boards.remove(board);
  const sent: string[] = [];
  refusing.when = (method, url) => {
    sent.push(`${method} ${url}`);
    return false;
  };
  expect(await boards.inTrash?.("https://outside.example/whiteboards/plan.ttl")).toBeUndefined();
  expect(await boards.inTrash?.(`${board.id}?from=mail`)).toBeUndefined();
  expect(sent).toEqual([]);
  expect(await boards.inTrash?.(board.id)).toBe("Quarterly plan");
  expect(sent.every((request) => /^(GET|HEAD) /.test(request))).toBe(true);
  expect(sent.some((request) => request.endsWith("other.ttl"))).toBe(false);
  const entries = await trash();
  const here = entries.find((entry) => entry.original === board.id);
  await pod.fetch(here?.url as string, { method: "DELETE" });
  expect(await boards.inTrash?.(board.id)).toBeUndefined();
  expect(
    (
      await restoreItems(
        client,
        DRIVE,
        entries.filter((entry) => entry.original === other.id),
      )
    ).failed,
  ).toEqual([]);
});

it("finishes an interrupted move only for a board in this pod", async () => {
  const { boards, board, share, audience, refusing, pod } = await setup();
  await share();
  const warning = vi.fn();
  const sent: string[] = [];
  refusing.when = (method, url) => {
    sent.push(url);
    return method === "DELETE" && url === `${board.blob}.acl`;
  };
  await boards.closeTrashed?.("https://another.example/whiteboards/plan.ttl", warning);
  expect(sent).toEqual([]);
  await pod.fetch(board.id, { method: "DELETE" });
  await boards.remove(board);
  await boards.closeTrashed?.(board.id, warning);
  expect(warning).toHaveBeenCalledOnce();
  refusing.when = () => false;
  const retry = warning.mock.calls[0]?.[0] as () => Promise<string>;
  expect(await retry()).toBe("closed");
  expect(await audience(board.blob)).toEqual([]);
});

it("keeps the drawing when a save arrives while the access rules are changing", async () => {
  const { boards, board, pod, share, refusing, status } = await setup();
  await share();
  let change: Promise<Response> | undefined;
  refusing.when = (method, url) => {
    if (method === "DELETE" && url === `${board.blob}.acl`)
      change = pod.fetch(board.blob, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(drawing("later")),
      });
    return false;
  };
  await expect(boards.remove(await boards.read(board.id))).rejects.toMatchObject({
    code: "precondition-failed",
  });
  expect((await change)?.ok).toBe(true);
  expect(await status(board.id)).toBe(200);
  expect((await boards.read(board.id)).scene.elements[0]?.id).toBe("later");
});

it("waits for confirmation of the move even without an estimated file size", async () => {
  const { boards, board, status } = await setup((_url, method, response) => {
    if (method === "HEAD" && response.ok) response.headers.delete("content-length");
    return response;
  });
  const move = vi
    .spyOn(driveOperations, "trashItems")
    .mockResolvedValueOnce({ done: [], failed: [] });
  onTestFinished(() => move.mockRestore());
  await expect(boards.remove(board)).rejects.toThrow("wasn't moved to Trash");
  expect(move.mock.calls[0]?.[2][0]?.size).toBe(0);
  expect(await status(board.id)).toBe(200);
});

it("keeps the recovery file if only the content request reports it missing", async () => {
  const { boards, board, client, status, trash, refusing } = await setup();
  await boards.remove(board);
  const entries = await trash();
  const url = entries[0]?.url as string;
  refusing.when = (method, target) => method === "GET" && target === url && 404;
  expect((await deleteForever(client, DRIVE, entries)).failed).toHaveLength(1);
  expect(await status(board.blob)).toBe(200);
  expect(await status(url)).toBe(200);
});

it("keeps every board file when a recorded version is withdrawn during the final check", async () => {
  let withdraw: (() => Promise<void>) | undefined;
  const { boards, board, client, pod, status, parts, trash } = await setup(
    async (url, method, response) => {
      if (withdraw && method === "HEAD" && url.endsWith("/plan.excalidraw")) {
        await withdraw();
        withdraw = undefined;
      }
      return response;
    },
  );
  await boards.remove(board);
  const entries = await trash();
  const url = `${DRIVE}.trash/index.ttl`;
  const current = await client.readRdf(url);
  const entry = entries[0];
  if (!current || !entry) throw new Error("Expected a board in Trash");
  const index = trashIndexFrom(current.dataset);
  const drawing = JSON.stringify([board.blob, (await client.stat(board.blob)).etag]);
  expect(index.record(entry.url).sourceVersions.delete(drawing)).toBe(true);
  withdraw = async () => {
    expect(
      (
        await pod.fetch(url, {
          method: "PUT",
          headers: { "content-type": "text/turtle" },
          body: await serializeTrashIndex(index),
        })
      ).ok,
    ).toBe(true);
  };
  expect((await deleteForever(client, DRIVE, entries)).failed).toMatchObject([
    { error: { kind: "conflict", status: 409 } },
  ]);
  expect(withdraw).toBeUndefined();
  for (const file of [entry.url, ...parts]) expect(await status(file)).toBe(200);
});

it("respects a deletion claimed between reading and updating the Trash index", async () => {
  let replacement: string | undefined;
  let indexReads = 0;
  const { boards, board, client, status, trash } = await setup((url, method, response) => {
    if (replacement && url === `${DRIVE}.trash/index.ttl` && method === "GET" && ++indexReads === 2)
      return new Response(replacement, { headers: response.headers });
    return response;
  });
  await boards.remove(board);
  const entries = await trash();
  const index = await client.readRdf(`${DRIVE}.trash/index.ttl`);
  if (!index || !entries[0]) throw new Error("Expected a board in Trash");
  const changed = trashIndexFrom(index.dataset);
  changed.record(entries[0].url).status = "deleting";
  replacement = await serializeTrashIndex(changed);
  expect((await restoreItems(client, DRIVE, entries)).failed).toMatchObject([
    { error: { kind: "invalid-trash-record" } },
  ]);
  expect(await status(board.id)).toBe(404);
  expect(await status(board.blob)).toBe(200);
});

it("checks for a restored board again after claiming its parts", async () => {
  let rescue: (() => Promise<void>) | undefined;
  const { boards, board, client, pod, status, trash } = await setup(
    async (url, method, response) => {
      if (method === "PUT" && url === `${DRIVE}.trash/index.ttl` && rescue) {
        await rescue();
        rescue = undefined;
      }
      return response;
    },
  );
  const descriptor = await (await pod.fetch(board.id)).text();
  await boards.remove(board);
  const entries = await trash();
  rescue = async () => {
    await pod.fetch(board.id, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: descriptor,
    });
  };
  expect((await deleteForever(client, DRIVE, entries)).failed).toEqual([]);
  expect(await status(board.blob)).toBe(200);
  expect((await boards.read(board.id)).scene).toEqual(board.scene);
});

it("recognises a completed move when the last delete response is lost", async () => {
  let selected: string | undefined;
  let interrupted = false;
  const { boards, board, client, status, trash, share, audience } = await setup(
    (url, method, response) => {
      if (url === selected && method === "DELETE" && response.ok && !interrupted) {
        interrupted = true;
        throw new TypeError("Interrupted");
      }
      return response;
    },
  );
  await share();
  selected = board.id;
  await boards.remove(await boards.read(board.id));
  expect(interrupted).toBe(true);
  expect(await status(board.descriptor)).toBe(404);
  expect(await audience(board.blob)).toEqual([]);
  expect(await boards.inTrash?.(board.id)).toBe(board.title);
  const entries = await trash();
  expect(entries).toHaveLength(1);
  expect(entries[0]?.status).toBeUndefined();
  expect((await restoreItems(client, DRIVE, entries)).failed).toEqual([]);
  expect((await boards.read(board.id)).scene).toEqual(board.scene);
  expect(await audience(board.blob)).toEqual([]);
});

it("keeps a recovery copy separate when the original name is reused during deletion", async () => {
  let replacement: (() => Promise<void>) | undefined;
  const { boards, board, pod, status, trash } = await setup(async (url, method, response) => {
    if (method === "DELETE" && url.endsWith("/whiteboards/plan.ttl") && replacement) {
      await replacement();
      replacement = undefined;
      throw new TypeError("Interrupted");
    }
    return response;
  });
  replacement = async () => {
    await pod.fetch(board.id, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: "",
    });
  };
  await expect(boards.remove(board)).rejects.toMatchObject({ kind: "partial-failure" });
  expect(await status(board.id)).toBe(200);
  expect(await (await pod.fetch(board.id)).text()).toBe("");
  expect(await status(board.blob)).toBe(200);
  expect(await trash()).toMatchObject([{ status: "partial" }]);
});

it("preserves both sides of a move when the pod cannot confirm deletion", async () => {
  const { boards, board, client, status, trash, refusing, pod } = await setup();
  refusing.when = (method, url) => {
    if (method === "DELETE" && url === board.id) throw new TypeError("Interrupted");
    return false;
  };
  await expect(boards.remove(board)).rejects.toMatchObject({ kind: "partial-failure" });
  expect(await status(board.id)).toBe(200);
  expect(await status(board.blob)).toBe(200);
  expect(await trash()).toMatchObject([{ status: "partial" }]);
  // The delayed request completes. Drive can release its protection on the copy.
  await pod.fetch(board.id, { method: "DELETE" });
  expect(await client.recheckDeletions?.()).toEqual([]);
});

it("keeps unrecorded files on resuming an earlier deletion in the registered folder", async () => {
  const { boards, board, pod, status, parts } = await setup(undefined, true);
  await pod.fetch(board.id, { method: "DELETE" });
  await pod.fetch(board.blob, { method: "DELETE" });
  const warn = vi.fn();
  await boards.closeTrashed?.(board.id, warn, board.blob);
  expect(warn).toHaveBeenCalledWith(expect.any(Function), "left");
  expect(await status(parts[1] as string)).toBe(200);
  expect(await boards.versions.list(board)).toHaveLength(1);
});

it("keeps a comment arriving after a permanent deletion began in the registered folder", async () => {
  const { boards, board, pod, share, status, refusing } = await setup(undefined, true);
  await share();
  refusing.when = (method, url) => method === "DELETE" && url === board.blob;
  const warn = vi.fn();
  await boards.remove(await boards.read(board.id), warn);
  refusing.when = () => false;
  const later = `${remarksOf(board.id)}reply.json`;
  expect((await pod.fetch(later, { method: "PUT", body: "new words" })).ok).toBe(true);
  expect(await warn.mock.calls[0]?.[0]()).toBe("left");
  expect(await status(later)).toBe(200);
});

it("completes a permanent deletion in the registered folder after an interruption", async () => {
  const { boards, board, share, pod, session, parts, status, commentRules } = await setup(
    undefined,
    true,
  );
  expect(boards.container).toBe(`${DEMO_ROOT}sketches/`);
  expect(boards.goesToTrash(board)).toBe(false);
  await share();
  const folder = remarksOf(board.descriptor);
  await pod.fetch(`${folder}question.json`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: comment,
  });
  const captured = await boards.versions.capture(board);
  await pod.fetch(board.id, { method: "DELETE" });
  await pod.fetch(board.blob, { method: "DELETE" });
  const again = await openWhiteboards(session);
  await again.registered;
  const warn = vi.fn();
  await again.closeTrashed?.(board.id, warn, board.blob, undefined, captured);
  expect(warn).not.toHaveBeenCalled();
  expect(await status(folder)).toBe(404);
  expect(await commentRules()).toBe(404);
  expect(await status(parts[1] as string)).toBe(404);
});

it("finishes clearing a registered board when the pod accepts the deletion but the reply is lost", async () => {
  let address: string | undefined;
  const { boards, board, share, status, parts } = await setup((url, method, response) => {
    if (method === "DELETE" && url === address && response.ok) throw new TypeError("Interrupted");
    return response;
  }, true);
  await share();
  address = board.id;
  const warn = vi.fn();
  const prepared = vi.fn();
  await boards.remove(await boards.read(board.id), warn, prepared);
  expect(prepared).toHaveBeenCalledOnce();
  expect(warn).not.toHaveBeenCalled();
  for (const url of [board.id, ...parts, remarksOf(board.id)]) expect(await status(url)).toBe(404);
});

it("keeps a registered board and its history while someone else has a newer drawing", async () => {
  const { boards, board, parts, status, refusing } = await setup(undefined, true);
  refusing.when = (method, url) => method === "DELETE" && url === board.id;
  await expect(boards.remove(board)).rejects.toMatchObject({ code: "forbidden" });
  refusing.when = () => false;
  const newer = await boards.save(board, drawing("mine", "theirs"));
  await expect(boards.remove(board)).rejects.toMatchObject({ code: "precondition-failed" });
  expect((await boards.read(board.id)).scene).toEqual(newer.scene);
  expect(await status(parts[1] as string)).toBe(200);
});

it("retries only the drawing version recorded with a permanent deletion", async () => {
  const { boards, board, share, status, pod, refusing, parts } = await setup(undefined, true);
  await share();
  const warn = vi.fn();
  refusing.when = (method, url) => method === "DELETE" && url === board.blob;
  await boards.remove(await boards.read(board.id), warn);
  expect(warn).toHaveBeenCalledWith(expect.any(Function), "left");
  expect(await status(parts[1] as string)).toBe(200);
  refusing.when = () => false;
  await pod.fetch(board.blob, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  const retry = warn.mock.calls[0]?.[0] as () => Promise<string>;
  expect(await retry()).toBe("left");
  expect(await status(board.blob)).toBe(200);
  expect(await status(parts[1] as string)).toBe(200);
  await pod.fetch(board.blob, { method: "DELETE" });
  expect(await retry()).toBe("removed");
  expect(await status(parts[1] as string)).toBe(404);
});

it("checks an unavailable drawing before removing a registered board", async () => {
  const { boards, board, status, pod, refusing, parts } = await setup(undefined, true);
  refusing.when = (method, url) => method === "HEAD" && url === board.blob && 503;
  await expect(boards.remove(board)).rejects.toThrow();
  refusing.when = () => false;
  await expect(boards.remove({ ...board, etag: null })).rejects.toMatchObject({
    code: "precondition-failed",
  });
  expect(await status(board.id)).toBe(200);
  await pod.fetch(board.blob, { method: "DELETE" });
  await boards.remove(board);
  for (const url of [board.id, ...parts]) expect(await status(url)).toBe(404);
});

it("requires a precise drawing version to resume removing the drawing", async () => {
  const { boards, board, pod, status, parts } = await setup(undefined, true);
  const captured = await boards.versions.capture(board);
  await pod.fetch(board.id, { method: "DELETE" });
  const warn = vi.fn();
  await boards.closeTrashed?.(board.id, warn, board.blob, "*", captured);
  expect(warn).toHaveBeenCalledWith(expect.any(Function), "left");
  for (const url of parts) expect(await status(url)).toBe(200);
  await boards.closeTrashed?.(board.id, warn, board.blob, board.etag, captured);
  for (const url of parts) expect(await status(url)).toBe(404);
});

it("keeps the history of a present drawing when an earlier request has no drawing version", async () => {
  const { boards, board, pod, status, parts, refusing } = await setup(undefined, true);
  const captured = await boards.versions.capture(board);
  await pod.fetch(board.id, { method: "DELETE" });
  const warn = vi.fn();
  await boards.closeTrashed?.(board.id, warn, board.blob, undefined, captured);
  expect(warn).toHaveBeenCalledWith(expect.any(Function), "left");
  for (const url of parts) expect(await status(url)).toBe(200);
  const retry = warn.mock.calls[0]?.[0] as () => Promise<string>;
  refusing.when = (method, url) => method === "HEAD" && url === board.blob && 503;
  expect(await retry()).toBe("left");
  refusing.when = () => false;
  await pod.fetch(board.blob, { method: "DELETE" });
  expect(await retry()).toBe("removed");
  for (const url of parts) expect(await status(url)).toBe(404);
});

it("rechecks the original address before clearing any remaining files", async () => {
  const { boards, board, share, audience, parts, status, refusing, pod } = await setup(
    undefined,
    true,
  );
  await share();
  const folder = remarksOf(board.id);
  const warn = vi.fn();
  await boards.closeTrashed?.(board.id, warn, board.blob);
  expect(await audience(board.blob)).toEqual([BEN]);
  expect(await status(folder)).toBe(200);
  refusing.when = (method, url) => method === "DELETE" && url === folder;
  await boards.remove(await boards.read(board.id), warn);
  expect(warn).toHaveBeenCalledOnce();
  const retry = warn.mock.calls[0]?.[0] as () => Promise<string>;
  expect(await status(parts[1] as string)).toBe(404);
  expect(await status(folder)).toBe(200);
  expect(await retry()).toBe("left");
  refusing.when = () => false;
  await pod.fetch(board.id, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: "",
  });
  expect(await retry()).toBe("back");
  expect(await status(folder)).toBe(200);
});

it("waits for a confirmed absence and stops if the board returns while closing access", async () => {
  const { boards, board, share, pod, status, refusing } = await setup(undefined, true);
  await share();
  const captured = await boards.versions.capture(board);
  await pod.fetch(board.id, { method: "DELETE" });
  const folder = remarksOf(board.descriptor);
  const warn = vi.fn();
  refusing.when = (method, url) => method === "HEAD" && url === board.id && 503;
  await boards.closeTrashed?.(board.id, warn, board.blob, undefined, captured);
  expect(warn).toHaveBeenCalledWith(expect.any(Function), "open");
  const retry = warn.mock.calls[0]?.[0] as () => Promise<string>;
  let checks = 0;
  refusing.when = (method, url) => method === "HEAD" && url === board.id && ++checks === 2 && 200;
  expect(await retry()).toBe("back");
  expect(await status(folder)).toBe(200);
  expect(await status(board.blob)).toBe(200);
});

it("removes private leftovers on retry and leaves other folders alone", async () => {
  const { boards, board, share, status, refusing, pod } = await setup(undefined, true);
  await share();
  const captured = await boards.versions.capture(board);
  const folder = remarksOf(board.id);
  await pod.fetch(board.id, { method: "DELETE" });
  await pod.fetch(board.blob, { method: "DELETE" });
  refusing.when = (method, url) => method === "DELETE" && url === folder;
  const warn = vi.fn();
  await boards.closeTrashed?.(board.id, warn, `${DEMO_ROOT}other.excalidraw`);
  await boards.closeTrashed?.(`${DEMO_ROOT}other.ttl`, warn, `${DEMO_ROOT}other.excalidraw`);
  expect(warn).not.toHaveBeenCalled();
  expect(await status(folder)).toBe(200);
  await boards.closeTrashed?.(board.id, warn, board.blob, undefined, captured);
  expect(warn).toHaveBeenCalledOnce();
  const retry = warn.mock.calls[0]?.[0] as () => Promise<string>;
  refusing.when = () => false;
  expect(await retry()).toBe("removed");
  expect(await status(folder)).toBe(404);
});

/** The index could not record that a move finished, so its slot keeps a receipt of its own. A
 * later attempt takes the record over, and must not leave that receipt naming an earlier owner. */
it.each([
  ["restored", "restored"],
  ["restored", "deleted forever"],
  ["deleted forever", "deleted forever"],
])("can still be finished when being %s stopped halfway, by being %s", async (first, then) => {
  const { boards, board, client, status, parts, trash, refusing } = await setup();
  const act = (way: string) => async (entries: Awaited<ReturnType<typeof trash>>) =>
    way === "restored"
      ? restoreItems(client, DRIVE, entries)
      : deleteForever(client, DRIVE, entries);
  let moved = false;
  refusing.when = (method, url) => {
    if (method === "DELETE" && url === board.id) moved = true;
    return moved && method === "PUT" && url === `${DRIVE}.trash/index.ttl`;
  };
  await boards.remove(await boards.read(board.id));
  refusing.when = () => false;
  const [entry] = await trash();
  if (!entry) throw new Error("Expected a board in Trash");
  const receipt = new URL("partial.ttl", entry.url).href;
  expect(await status(receipt)).toBe(200);

  refusing.when = (method, url) =>
    first === "restored"
      ? method === "PUT" && url === board.id
      : method === "DELETE" && url === entry.url;
  expect((await act(first)([entry])).failed).toHaveLength(1);
  expect(await status(entry.url)).toBe(200);

  refusing.when = () => false;
  expect((await act(then)(await trash())).failed).toEqual([]);
  expect(await trash()).toEqual([]);
  expect(await status(receipt)).toBe(404);
  if (then === "restored") expect((await boards.read(board.id)).scene).toEqual(board.scene);
  else for (const url of [board.id, ...parts]) expect(await status(url)).toBe(404);
});

it("settles a board receipt after an index outage without taking over a live lease", async () => {
  const { boards, board, client, pod, status, trash, refusing } = await setup();
  await boards.remove(board);
  const [entry] = await trash();
  const index = `${DRIVE}.trash/index.ttl`;
  const current = await client.readRdf(index);
  if (!entry || !current) throw new Error("Expected a board in Trash");
  const receipt = new URL("partial.ttl", entry.url).href;
  const data = trashIndexFrom(current.dataset);
  const record = data.record(entry.url);
  record.status = "pending";
  record.leaseOwner = "urn:uuid:other-tab";
  record.leaseUntil = new Date(Date.now() + 60_000);
  // The other tab recorded completion beside the board while the index was unwritable.
  const marker = emptyTrashIndex();
  addTrashRecord(marker, entry);
  marker.record(entry.url).status = "complete";
  marker.record(entry.url).leaseOwner = record.leaseOwner;
  for (const [url, contents] of [
    [receipt, marker],
    [index, data],
  ] as const) {
    const response = await pod.fetch(url, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: await serializeTrashIndex(contents),
    });
    expect(response.ok).toBe(true);
  }
  const outage = ["PUT", "GET"];
  refusing.when = (method, url) => {
    if (url !== index || method !== outage[0]) return false;
    outage.shift();
    return 503;
  };
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  onTestFinished(() => warning.mockRestore());
  const result = await restoreItems(client, DRIVE, [entry]);
  expect(outage).toEqual([]);
  expect(warning).toHaveBeenCalledWith(
    expect.objectContaining({ kind: "trash-index-persistence" }),
  );
  expect(result.failed).toMatchObject([
    { error: { kind: "conflict", status: 409, url: entry.url } },
  ]);
  const settled = await client.readRdf(index);
  if (!settled) throw new Error("Missing Trash index");
  expect(trashIndexFrom(settled.dataset).record(entry.url)).toMatchObject({
    status: "complete",
    leaseOwner: record.leaseOwner,
  });
  expect(await status(receipt)).toBe(404);
  expect(await status(entry.url)).toBe(200);
  expect(await status(board.blob)).toBe(200);
  expect(await status(board.id)).toBe(404);
});

it("leaves no receipt of an earlier owner when another tab takes the record over", async () => {
  const indexUrl = `${DRIVE}.trash/index.ttl`;
  let meanwhile: (() => Promise<unknown>) | undefined;
  let receipt = "";
  let checked = false;
  const { boards, board, client, session, status, trash, refusing } = await setup(
    async (url, method, response) => {
      // The listing has seen the receipt, and read the index that it is about to write.
      if (meanwhile && url === receipt) checked = true;
      if (method === "GET" && url === indexUrl && meanwhile && checked) {
        const act = meanwhile;
        meanwhile = undefined;
        await act();
      }
      return response;
    },
  );
  let moved = false;
  refusing.when = (method, url) => {
    if (method === "DELETE" && url === board.id) moved = true;
    return moved && method === "PUT" && url === indexUrl;
  };
  await boards.remove(await boards.read(board.id));
  // Neither the listing nor the index knows yet that the move finished.
  const [entry] = await trash();
  if (!entry) throw new Error("Expected a board in Trash");
  receipt = new URL("partial.ttl", entry.url).href;
  expect(await status(receipt)).toBe(200);

  // Another tab has its own queues and leases, and waits for the first one's to run out.
  let later = Date.now() + 10 * 60_000;
  vi.spyOn(Date, "now").mockImplementation(() => later);
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
  vi.resetModules();
  const [tab, { createSolidDriveClient: connect }] = await Promise.all([
    import("../src/apps/drive/lib/operations/operations"),
    import("../src/apps/drive/lib/client/client"),
  ]);
  const other = connect({ storageUrl: DEMO_ROOT, webId: DEMO_WEBID, fetch: session.fetch });
  refusing.when = (method, url) => method === "PUT" && url === board.id;
  let failed: unknown[] = [];
  meanwhile = async () => {
    failed = (await tab.restoreItems(other, DRIVE, await tab.listTrash(other, DRIVE))).failed;
  };
  await trash();
  // Its write to the board's own address was refused, after it had taken the record over.
  expect(failed).toMatchObject([{ error: { url: board.id } }]);
  expect(await status(receipt)).toBe(404);

  refusing.when = () => false;
  later += 10 * 60_000;
  expect((await restoreItems(client, DRIVE, await trash())).failed).toEqual([]);
  expect((await boards.read(board.id)).scene).toEqual(board.scene);
});
