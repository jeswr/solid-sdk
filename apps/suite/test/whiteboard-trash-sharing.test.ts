// AUTHORED-BY GPT-6.3 Astra
import { emptyScene, rectangle, serializeScene } from "@jeswr/excalidraw-scene";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { policyArchiveOf } from "../src/apps/drive/lib/client/ancestors";
import { createSolidDriveClient } from "../src/apps/drive/lib/client/client";
import {
  deleteForever,
  listTrash,
  purgeExpired,
  restoreItems,
} from "../src/apps/drive/lib/operations/operations";
import { remarksOf } from "../src/apps/whiteboard/lib/remarks";
import { openWhiteboards } from "../src/apps/whiteboard/lib/repository";
import { BoardSharingAdapter } from "../src/apps/whiteboard/lib/sharing";
import { editorSnapshot, versionsOf } from "../src/apps/whiteboard/lib/versions";
import * as clients from "../src/lib/session/pod-client";
import { VerifiedWacSharingAdapter } from "../src/shell/share/verified-wac-adapter";
import { ALICE, BOB, createWacPod, overAcp, ROOT } from "./forms-pod";

const drive = new URL("drive/", ROOT).href;
const signal = new AbortController().signal;
// The permissions fixture enforces ACP through equivalent WAC. Keep the actual ACR for
// conditional read-back too. Re-serialising it would split one policy into two different ones.
function acp(transport: typeof fetch): typeof fetch {
  const send = overAcp(transport);
  const documents = new Map<string, { text: string; etag: string | null }>();
  return async (input, init) => {
    const result = await send(input, init);
    const url = String(input);
    if (!url.endsWith(".acr") || !result.ok) return result;
    if (init?.method === "PUT") {
      const read = await send(input, { method: "HEAD" });
      documents.set(url, { text: String(init.body), etag: read.headers.get("etag") });
    }
    const stored = documents.get(url);
    if ((init?.method ?? "GET") === "GET" && stored && stored.etag === result.headers.get("etag"))
      return new Response(stored.text, { headers: result.headers });
    return result;
  };
}
const models = [
  ["WAC", (fetch: typeof globalThis.fetch) => fetch],
  ["ACP", acp],
] as const;
beforeEach(() => vi.stubGlobal("fetch", async () => new Response(null, { status: 401 })));
afterEach(() => vi.unstubAllGlobals());

async function shared(serve: typeof overAcp) {
  const { pod, session, ready, as } = createWacPod();
  await ready;
  const fetch = serve(session().fetch);
  const owner = { ...session(), fetch };
  const boards = await openWhiteboards(owner);
  await boards.registered;
  const drawing = { ...emptyScene(), elements: [rectangle(0, 0, 20, 40)] };
  const board = await boards.create("Planning", drawing, "plan");
  const version = await boards.versions.keep(board, drawing);
  const sharing = new BoardSharingAdapter(board, owner);
  await sharing.load(board.descriptor, signal);
  await sharing.setPerson(board.descriptor, BOB, "commenter");
  const client = createSolidDriveClient({ storageUrl: ROOT, webId: ALICE, fetch });
  const canOpen = async (url: string) => (await as(BOB)(url)).ok;
  const files = [board.descriptor, board.blob, remarksOf(board.descriptor), version.snapshot];
  const visible = () => Promise.all(files.map(canOpen));
  const trash = () => listTrash(client, drive);
  return { boards, board, client, pod, owner, files, visible, trash, canOpen };
}

it.each(models)("restores a shared board for its owner alone on %s", async (_, serve) => {
  const { boards, board, client, visible, trash, canOpen, owner } = await shared(serve);
  expect(await visible()).toEqual([true, true, true, false]);
  const warn = vi.fn();
  await boards.remove(await boards.read(board.id), warn);
  expect(warn).not.toHaveBeenCalled();
  expect(await visible()).toEqual([false, false, false, false]);
  const entries = await trash();
  expect(entries).toHaveLength(1);
  for (const entry of entries) {
    expect(await canOpen(entry.url)).toBe(false);
    // A tab using the original Drive restore algorithm replays this document verbatim.
    const rules = await owner.fetch(policyArchiveOf(entry.url) as string);
    expect(rules.ok).toBe(true);
    const text = await rules.text();
    expect(text).toContain(ALICE);
    expect(text).not.toContain(BOB);
  }
  expect((await restoreItems(client, drive, entries)).failed).toEqual([]);
  expect((await boards.read(board.id)).scene.elements).toHaveLength(1);
  expect(await visible()).toEqual([false, false, false, false]);
  const sharing = new BoardSharingAdapter(board, owner);
  await sharing.load(board.descriptor, signal);
  await sharing.setPerson(board.descriptor, BOB, "commenter");
  expect(await visible()).toEqual([true, true, true, false]);
});

it("requires a known owner to restore a board", async () => {
  const { boards, board, trash, owner } = await shared((fetch) => fetch);
  await boards.remove(await boards.read(board.id));
  const client = createSolidDriveClient({ storageUrl: ROOT, fetch: owner.fetch });
  const [entry] = await trash();
  if (!entry || !client.exclusive) throw new Error("Expected a Trash entry");
  const existing = await boards.create("Current board", emptyScene(), "current");
  await expect(
    client.exclusive([entry.url], async (scoped) =>
      scoped.bindAccess?.(entry.url, existing.descriptor),
    ),
  ).rejects.toMatchObject({ kind: "private-access-unavailable", cause: "Owner WebID unavailable" });
  expect((await restoreItems(client, drive, await trash())).failed).toHaveLength(1);
  expect((await owner.fetch(board.id)).status).toBe(404);
  expect(await trash()).toHaveLength(1);
});

it("uses only private grants when restoring an earlier archive", async () => {
  const { boards, board, client, visible, owner, trash, pod } = await shared((fetch) => fetch);
  const rules = await (await owner.fetch(`${board.id}.acl`)).text();
  expect(rules).toContain(BOB);
  await boards.remove(await boards.read(board.id));
  const entries = await trash();
  const url = entries[0]?.url as string;
  const archive = policyArchiveOf(url) as string;
  const saved = await (await owner.fetch(archive)).json();
  saved[url].turtle = rules;
  await pod.fetch(archive, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(saved),
  });
  expect((await restoreItems(client, drive, entries)).failed).toEqual([]);
  expect(await visible()).toEqual([false, false, false, false]);
});

it("checks the same private folders when discovery sends a Request", async () => {
  const { boards, board, visible } = await shared((fetch) => fetch);
  const open = clients.openPodClient;
  const requests = vi
    .spyOn(clients, "openPodClient")
    .mockImplementation(async (session, options) => {
      const transport = options?.send ?? session.fetch;
      return open(session, { send: (input, init) => transport(new Request(input), init) });
    });
  try {
    const warning = vi.fn();
    await boards.remove(await boards.read(board.id), warning);
    expect(requests).toHaveBeenCalled();
    expect(warning).not.toHaveBeenCalled();
    expect(await visible()).toEqual([false, false, false, false]);
  } finally {
    requests.mockRestore();
  }
});

it("offers to check sharing again after a failed pod discovery", async () => {
  const { boards, board, visible } = await shared((fetch) => fetch);
  const warning = vi.fn();
  const latest = await boards.read(board.id);
  const open = vi.spyOn(clients, "openPodClient").mockRejectedValue(new Error("Offline"));
  try {
    await boards.remove(latest, warning);
    expect(open).toHaveBeenCalled();
    open.mockRestore();
    expect(warning).toHaveBeenCalledOnce();
    const retry = warning.mock.calls[0]?.[0] as () => Promise<string>;
    expect(await retry()).toBe("closed");
    expect(await visible()).toEqual([false, false, false, false]);
  } finally {
    open.mockRestore();
  }
});

it.each(models)("closes separately shared version history on %s", async (_, serve) => {
  const { boards, board, visible, owner } = await shared(serve);
  const versions = boards.versions.folderOf(board) as string;
  const adapter = new VerifiedWacSharingAdapter(owner);
  await adapter.load(versions, signal);
  await adapter.setPerson(versions, BOB, "viewer");
  expect(await visible()).toEqual([true, true, true, true]);
  const warning = vi.fn();
  await boards.remove(await boards.read(board.id), warning);
  expect(warning).not.toHaveBeenCalled();
  expect(await visible()).toEqual([false, false, false, false]);
});

it.each(
  models,
)("takes back permission to add versions and removes the recorded drawing on %s", async (_, serve) => {
  const { boards, board, client, owner, canOpen, trash } = await shared(serve);
  const folder = versionsOf(board.descriptor);
  const drawing = folder + editorSnapshot(Date.now());
  const access = new BoardSharingAdapter(board, owner);
  await access.load(board.descriptor, signal);
  await access.setPerson(board.descriptor, BOB, "editor");
  const policy = () => owner.fetch(`${folder}.acl`).then((response) => response.text());
  expect(await policy()).toContain(BOB);
  const stored = await owner.fetch(drawing, {
    method: "PUT",
    headers: { "content-type": "application/json", "if-none-match": "*" },
    body: serializeScene(board.scene),
  });
  expect(stored.ok).toBe(true);
  expect(await canOpen(folder)).toBe(false);
  expect(await canOpen(drawing)).toBe(false);
  expect(await boards.versions.list(board)).toHaveLength(2);
  const warning = vi.fn();
  await boards.remove(await boards.read(board.id), warning);
  expect(warning).not.toHaveBeenCalled();
  expect(await policy()).not.toContain(BOB);
  expect((await owner.fetch(drawing)).ok).toBe(true);
  expect((await deleteForever(client, drive, await trash())).failed).toEqual([]);
  expect((await owner.fetch(drawing)).status).toBe(404);
  expect((await owner.fetch(folder)).status).toBe(404);
});

it.each(models)("closes individual snapshots with their board on %s", async (_, serve) => {
  const { boards, board, visible, owner, files } = await shared(serve);
  const snapshot = files[3] as string;
  const adapter = new VerifiedWacSharingAdapter(owner);
  await adapter.load(snapshot, signal);
  await adapter.setPerson(snapshot, BOB, "viewer");
  expect(await visible()).toEqual([true, true, true, true]);
  const warning = vi.fn();
  await boards.remove(await boards.read(board.id), warning);
  expect(await visible()).toEqual([false, false, false, false]);
  expect(warning).not.toHaveBeenCalled();
});

it("keeps comments private even when the boards folder can be read", async () => {
  const { boards, board, visible, owner, client, trash } = await shared((fetch) => fetch);
  const adapter = new VerifiedWacSharingAdapter(owner);
  await adapter.load(boards.container, signal);
  await adapter.setPerson(boards.container, BOB, "viewer");
  expect(await visible()).toEqual([true, true, true, true]);
  const warning = vi.fn();
  await boards.remove(await boards.read(board.id), warning);
  expect(await visible()).toEqual([false, false, false, false]);
  expect(warning).not.toHaveBeenCalled();
  expect((await restoreItems(client, drive, await trash())).failed).toEqual([]);
  expect(await visible()).toEqual([false, false, false, false]);
});

it.each(
  models,
)("removes the board and its private files after thirty days on %s", async (_, serve) => {
  const { boards, board, visible, files, owner, client, trash } = await shared(serve);
  await boards.remove(await boards.read(board.id));
  expect(await visible()).toEqual([false, false, false, false]);
  // Advance the pod as well as the client.
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());
  vi.setSystemTime(Date.now() + 31 * 86_400_000);
  const { failed, done } = await purgeExpired(client, drive);
  expect(failed).toEqual([]);
  expect(done).toHaveLength(1);
  for (const url of files) expect((await owner.fetch(url, { method: "HEAD" })).status).toBe(404);
  expect(await trash()).toEqual([]);
});

it("closes a drawing without a comments or history folder", async () => {
  const { ready, session } = createWacPod();
  await ready;
  const boards = await openWhiteboards(session());
  await boards.registered;
  const board = await boards.create("Ideas", emptyScene(), "ideas");
  const warning = vi.fn();
  await boards.remove(board, warning);
  expect(warning).not.toHaveBeenCalled();
  expect(await boards.inTrash?.(board.descriptor)).toBe("Ideas");
});

it("checks the access endpoint and the latest rules again when resuming a move", async () => {
  let refuse: "endpoint" | "read" | "write" | "etag" | "head" | "list" | undefined;
  let drawing: string;
  let versions: string;
  const { boards, board, pod, canOpen } = await shared((send) => async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url === drawing && method === "HEAD") {
      if (refuse === "head") return new Response(null, { status: 503 });
      if (refuse === "endpoint")
        return new Response(null, { headers: { link: `<${ROOT}other.acl>; rel="acl"` } });
    }
    if (url === versions && method === "GET" && refuse === "list") throw new Error("Offline");
    if (url === `${drawing}.acl`) {
      if (refuse === "write" && method === "PUT") return new Response(null, { status: 412 });
      if (method === "GET" && refuse === "read") return new Response(null, { status: 403 });
      if (method === "GET" && refuse === "etag") {
        const response = await send(input, init);
        response.headers.set("etag", 'W/"1"');
        return response;
      }
    }
    return send(input, init);
  });
  drawing = board.blob;
  versions = boards.versions.folderOf(board) as string;
  const captured = await boards.versions.capture(board);
  await pod.fetch(board.descriptor, { method: "DELETE" });
  const warn = vi.fn();
  refuse = "head";
  await boards.closeTrashed?.(board.id, warn, board.blob, board.etag, captured);
  expect(warn).toHaveBeenCalledOnce();
  const retry = warn.mock.calls[0]?.[0] as () => Promise<string>;
  for (const problem of ["endpoint", "read", "etag", "write"] as const) {
    refuse = problem;
    expect(await retry(), problem).toBe("open");
    expect(await canOpen(drawing)).toBe(true);
  }
  refuse = "list";
  expect(await retry()).toBe("open");
  expect(await canOpen(drawing)).toBe(false);
  refuse = undefined;
  expect(await retry()).toBe("closed");
});

it("asks for another check if a history folder contains an unexpected folder", async () => {
  const { boards, board, pod } = await shared((send) => send);
  const nested = `${boards.versions.folderOf(board)}backup/`;
  const write = await pod.fetch(nested, {
    method: "PUT",
    headers: { link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"' },
  });
  expect(write.ok).toBe(true);
  const warn = vi.fn();
  await boards.remove(await boards.read(board.id), warn);
  expect(warn).toHaveBeenCalledOnce();
  const retry = warn.mock.calls[0]?.[0] as () => Promise<string>;
  await pod.fetch(nested, { method: "DELETE" });
  expect(await retry()).toBe("closed");
});
