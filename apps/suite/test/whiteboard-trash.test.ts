// AUTHORED-BY Claude Opus 5.6
import { emptyScene, rectangle, type Scene } from "@jeswr/excalidraw-scene";
import { expect, it, vi } from "vitest";
import { createSolidDriveClient } from "../src/apps/drive/lib/client/client";
import { trashRows } from "../src/apps/drive/lib/documents/trashed";
import {
  deleteForever,
  listTrash,
  purgeExpired,
  restoreItems,
} from "../src/apps/drive/lib/operations/operations";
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
const drawing = (...ids: string[]): Scene => ({
  ...emptyScene(),
  elements: ids.map((id, i) => rectangle(i * 20, 0, 10, 10, { id })),
});
type Refusal = (method: string, url: string) => boolean | number;
const setup = async () => {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(Date.now(), { calendar: false }),
  });
  const refusing: { when: Refusal } = { when: () => false };
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const refused = refusing.when(
      init?.method ?? "GET",
      String(input instanceof Request ? input.url : input),
    );
    return refused
      ? new Response(null, { status: refused === true ? 403 : refused })
      : pod.fetch(input, init);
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

it.each([
  "deleted forever",
  "purged after 30 days",
])("leaves nothing in the pod of a board that is %s", async (way) => {
  const { boards, board, client, status, parts, share, trash } = await setup();
  const other = await boards.create("Other", drawing("x"), "plan-2");
  await share();
  await boards.remove(board);
  for (const url of parts) expect(await status(url)).toBe(200);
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
  // Nothing is known here of the drawing's version, so there is nothing to compare.
  await boards.remove({ ...renamed, etag: null });
  expect(await trash()).toHaveLength(1);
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

it("deletes for good where Trash can't take a board", async () => {
  const { boards, board, status, parts, trash } = await setup();
  boards.toTrash = undefined;
  expect(boards.goesToTrash(board)).toBe(false);
  await boards.remove(board);
  for (const url of parts) expect(await status(url)).toBe(404);
  expect(await trash()).toEqual([]);
});
