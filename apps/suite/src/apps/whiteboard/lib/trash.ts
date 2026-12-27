// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
/**
 * Deleted boards in Drive's Trash. The board's own file moves there, and everything else stays
 * beside the place it left, where nothing lists it: the drawing, its earlier versions and its
 * comments. So a restored board is whole again, and Drive removes them with a board that is
 * deleted forever. Meanwhile only their owner can open them.
 */
import { serializeScene } from "@jeswr/excalidraw-scene";
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { checkOwnerOnlyAuto } from "@jeswr/pod-access";
import { serializeTurtle } from "@jeswr/solid-docs";
import { isDirectChild } from "@jeswr/solid-docs/layout";
import { StorageError } from "@jeswr/storage-client";
import { mapConcurrent } from "@/lib/parallel";
import { openPodClient } from "@/lib/session/pod-client";
import type { PodSession } from "@/lib/session/pod-session";
import { wacView } from "@/lib/wac-view";
import { wacOnlyFetch } from "../../../shell/share/verified-wac-adapter";
import { privateAcl } from "../../drive/lib/client/access";
import { createSolidDriveClient, DriveError } from "../../drive/lib/client/client";
import { folderReceipt } from "../../drive/lib/client/server-gaps";
import {
  podTime,
  prepareBoardFolders,
  slotOf,
  trashFolderOf,
  trashItems,
} from "../../drive/lib/operations/operations";
import { trashEntries, trashIndexFrom } from "../../drive/lib/operations/trash-index";
import { drawingDemoTransport } from "../demo/transport";
import { type Board, boundedText } from "./drawing-io";
import { remarksOf } from "./remarks";
import type { WhiteboardRepository } from "./repository";
import { canvasOf } from "./sharing";

/**
 * Told when people whom a deleted board was shared with may still open its drawing or comments.
 * `retry` tries again, and answers what the board is now: closed, still open, or back because it
 * was restored meanwhile, when what is shared is meant to be.
 */
type Outcome = "closed" | "open" | "back" | "left" | "removed";
export type StillOpen = (retry: () => Promise<Outcome>, reason?: "left" | "open") => void;

const head = { method: "HEAD", cache: "no-store" } as const;
const missing = (status: number) => status === 404 || status === 410;

/** The isolated demo has no inherited collaborators. Clear its simulated sharing too. */
async function closeDemo(fetch: typeof globalThis.fetch, url: string): Promise<boolean> {
  const rules = `${url}.acl`;
  const current = await fetch(rules, head);
  if (missing(current.status)) return true;
  const etag = current.headers.get("etag");
  if (!current.ok || !etag || etag.startsWith("W/")) return false;
  await fetch(rules, { method: "DELETE", headers: { "if-match": etag } });
  return missing((await fetch(rules, head)).status);
}

/** Verify effective access, including inherited access, on the drawing and both folders. */
async function closed(
  session: PodSession,
  descriptor: string,
  drawing: string,
  parts: Set<string>,
  receipts?: Map<string, string>,
): Promise<boolean> {
  const { storageUrl: root, webId } = session;
  const send = createPodScopedFetch(root, { fetch: session.fetch });
  const folders = [remarksOf(descriptor), descriptor.replace(/\.ttl$/, ".versions/")];
  const urls = [drawing, ...folders];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    // Some pods change a folder's version when we close its access. Only
    // the response to that very write can certify the next folder version.
    const target = (input instanceof Request ? input.url : String(input)).replace(
      /\.a(?:cl|cr)$/,
      "",
    );
    const folder =
      (init?.method === "DELETE" || init?.method === "PUT") &&
      folders.find((url) => target.startsWith(url));
    const request = () => send(input, { ...init, cache: "no-store" });
    if (!folder) return request();
    const version = async (url: string) =>
      JSON.stringify([url, (await send(url, head)).headers.get("etag")]);
    const previous = await version(folder);
    if (!parts.has(previous) || (target !== folder && !parts.has(await version(target))))
      throw new Error("The board files changed");
    const response = await request();
    if (response.ok) {
      const etag = folderReceipt(response.headers, folder);
      if (etag) {
        parts.delete(previous);
        const next = JSON.stringify([folder, etag]);
        parts.add(next);
        receipts?.set(previous, next);
      }
    }
    return response;
  };
  const { storage } = await openPodClient(session, {
    send: session.mode === "demo" ? drawingDemoTransport(fetch, root) : fetch,
  });
  const access = wacOnlyFetch(wacView(fetch, root));
  const close = async (url: string): Promise<boolean> => {
    if (session.mode === "demo") return closeDemo(fetch, url);
    const current = await access(url, head);
    if (missing(current.status)) return true;
    const rules = `${url}.acl`;
    if (!current.ok || !current.headers.get("link")?.includes(`<${rules}>; rel="acl"`))
      return false;
    const privateNow = async () =>
      (
        await checkOwnerOnlyAuto({
          storage,
          url,
          ownerWebId: webId,
          publicFetch: session.publicFetch,
        })
      ).private;
    if (await privateNow()) return true;
    // Deleting an ACL could admit everyone with access to the boards folder.
    // Read + Append on a comments folder is more precise than a general folder role.
    // Replace only this exact endpoint and version through the verified WAC/ACP view.
    const own = await access(rules);
    const etag = own.headers.get("etag");
    if (own.ok ? !etag || etag.startsWith("W/") : own.status !== 404) return false;
    const write = await access(rules, {
      method: "PUT",
      headers: {
        "content-type": "text/turtle",
        ...(own.ok ? { "if-match": etag as string } : { "if-none-match": "*" }),
      },
      body: await serializeTurtle(privateAcl(url, webId)),
    });
    if (!write.ok) return false;
    return privateNow();
  };
  const closeTree = async (url: string) => {
    if (!(await close(url))) return false;
    if (!url.endsWith("/")) return true;
    // An individual version or pending comment can have grants of its own. Only
    // inspect the flat files of this folder, never names reached through their data.
    const files: string[] = [];
    try {
      for await (const entry of storage.listAll(url, { maxBytes: 4 * 1024 * 1024 })) {
        if (entry.kind !== "resource" || !isDirectChild(entry.url, url)) return false;
        files.push(entry.url);
      }
    } catch (error) {
      if (error instanceof StorageError && error.code === "not-found") return true;
      throw error;
    }
    return (await mapConcurrent(files, close, 4)).every(Boolean);
  };
  return (await Promise.allSettled(urls.map(closeTree))).every(
    (result) => result.status === "fulfilled" && result.value,
  );
}

function retryClosing(
  session: PodSession,
  descriptor: string,
  drawing: string,
  parts: Set<string>,
  clear?: () => Promise<boolean>,
) {
  return async (): Promise<Outcome> => {
    const send = createPodScopedFetch(session.storageUrl, { fetch: session.fetch });
    const back = async () => {
      const { ok, status } = await send(descriptor, head);
      if (!ok && !missing(status)) throw new Error(`Couldn't look for the board (${status})`);
      return ok;
    };
    if (await back()) return "back";
    if (!(await closed(session, descriptor, drawing, parts))) return "open";
    if (!clear) return "closed";
    if (await back()) return "back";
    return (await clear()) ? "removed" : "left";
  };
}

const drive = (session: PodSession) =>
  createSolidDriveClient({
    storageUrl: session.storageUrl,
    webId: session.webId,
    fetch: createPodScopedFetch(session.storageUrl, { fetch: session.fetch }),
  });

const ownBoard = (session: PodSession, descriptor: string) =>
  isDirectChild(descriptor, new URL("whiteboards/", session.storageUrl).href) &&
  /[^/]\.ttl$/.test(descriptor) &&
  new URL(descriptor).href === descriptor;

/** Read only the matching board. Opening a link must never reconcile or change Drive's index. */
export async function inTrash(
  session: PodSession,
  descriptor: string,
): Promise<string | undefined> {
  if (!ownBoard(session, descriptor)) return;
  const client = drive(session);
  const root = new URL("drive/", session.storageUrl).href;
  const file = await client.readRdf(`${trashFolderOf(root)}index.ttl`);
  if (!file) return;
  const index = trashIndexFrom(file.dataset);
  for (const entry of trashEntries(index)) {
    if (entry.original !== descriptor || index.record(entry.url).status === "deleting") continue;
    slotOf(root, entry);
    const send = createPodScopedFetch(session.storageUrl, { fetch: session.fetch });
    const answer = await send(entry.url, head);
    if (answer.ok) return entry.name;
  }
}

/** Resume an interrupted move only for this pod's own boards and never after Restore. */
export async function closeBoardParts(
  session: PodSession,
  descriptor: string,
  stillOpen: StillOpen,
  blob?: string,
  repository?: WhiteboardRepository,
  etag?: string | null,
  parts: readonly string[] = [],
): Promise<void> {
  // Only a permanent deletion in the registered folder may clear its two folders.
  // An older marker without the drawing's exact address cannot authorise that.
  const board = { id: descriptor, descriptor, blob: blob ?? "" };
  const approved = new Set(parts);
  const clear =
    repository &&
    isDirectChild(descriptor, repository.container) &&
    isDirectChild(board.blob, repository.container) &&
    repository.versions.folderOf(board) &&
    !repository.goesToTrash(board)
      ? async () => {
          try {
            const removeFolders = await prepareBoardFolders(drive(session), descriptor, approved);
            return await repository.versions.remove(board, etag, parts, async () => {
              await removeFolders();
              return true;
            });
          } catch {
            return false;
          }
        }
      : undefined;
  if (!clear && !ownBoard(session, descriptor)) return;
  const drawing = canvasOf(descriptor);
  const retry = retryClosing(
    session,
    descriptor,
    blob === `${drawing}.json` ? blob : drawing,
    approved,
    clear,
  );
  const result = await retry().catch(() => "open" as const);
  if (result === "open" || result === "left") stillOpen(retry, result);
}

/** Drive's word for what went wrong with this file, as the pod would have said it. */
function asStorageError(error: unknown, url: string): unknown {
  for (let cause = error; cause instanceof Error; cause = cause.cause)
    if (cause instanceof DriveError && cause.url === url) {
      if (cause.kind === "not-found") return new StorageError("not-found", { url, method: "HEAD" });
      if (cause.kind === "conflict")
        return new StorageError("precondition-failed", { url, method: "DELETE" });
    }
  return error;
}
/**
 * Moves a board to Trash under its title, unless it or its drawing has changed since `board` was
 * read. `version` is that of the board's own file.
 */
export async function trashBoard(
  session: PodSession,
  board: Pick<Board, "title" | "descriptor" | "blob" | "etag" | "scene">,
  version: string,
  stillOpen: StillOpen,
  prepared?: () => void,
  parts: readonly string[] = [],
): Promise<void> {
  const { descriptor, blob, etag, title } = board;
  const client = drive(session);
  const approved = new Set(parts);
  let privateParts: boolean | undefined;
  try {
    const canvas = () =>
      client.stat(blob).catch((error: unknown) => {
        // A board without its drawing can be deleted too.
        if (error instanceof DriveError && error.kind === "not-found") return undefined;
        throw error;
      });
    // Prefer the pod's clock for the date shown in Trash. Purge separately
    // checks the age of the recovery file, including for older entries.
    let now = new Date();
    const [item, drawing] = await Promise.all([
      client.stat(descriptor, {
        ifMatch: version,
        verifyHeaders: (headers) => {
          const time = podTime(headers);
          if (Number.isFinite(time)) now = new Date(time);
        },
      }),
      canvas(),
    ]);
    if (drawing && !/^"[^"]*"$/.test(drawing.etag ?? ""))
      throw new DriveError("conflict", 412, descriptor);
    if (drawing && !etag) {
      // A HEAD alone cannot tell whether this is the drawing the owner saw.
      // Accept a version only alongside those exact bytes, as for saving.
      const fetch = createPodScopedFetch(session.storageUrl, { fetch: session.fetch });
      const read = await fetch(blob, {
        cache: "no-store",
        headers: { accept: "application/json" },
      });
      if (
        !read.ok ||
        read.headers.get("etag") !== drawing.etag ||
        (await boundedText(read.body, blob)) !== serializeScene(board.scene)
      )
        throw new DriveError("conflict", 412, descriptor);
    } else if (drawing && drawing.etag !== etag) {
      throw new DriveError("conflict", 412, descriptor);
    }
    const confirmDrawing = async () => {
      const current = await canvas();
      if (drawing ? current?.etag !== drawing.etag : current !== undefined)
        throw new DriveError("conflict", 412, descriptor);
    };
    const { done, failed } = await trashItems(
      client,
      new URL("drive/", session.storageUrl).href,
      // One row in Trash, with the size of the board and its drawing.
      [
        {
          ...item,
          name: title,
          size: (item.size ?? 0) + (drawing?.size ?? 0),
          drawing: { url: blob, etag: drawing?.etag ?? null, parts },
          beforeDelete: async () => {
            await confirmDrawing();
            // Drive checks again at commit. Recheck the drawing each time, but walk the
            // history and close the comments only once for this move.
            if (privateParts !== undefined) return;
            // Close before the last DELETE so even a lost acknowledgement leaves the parts private.
            const receipts = new Map<string, string>();
            privateParts = await closed(session, descriptor, blob, approved, receipts).catch(
              () => false,
            );
            await confirmDrawing();
            // An identical restore can have the same ETags. Never replay the final DELETE.
            prepared?.();
            return receipts;
          },
        },
      ],
      { webId: session.webId, now },
    );
    if (failed[0]) throw failed[0].error;
    if (!done.length) throw new Error("The board wasn't moved to Trash");
  } catch (error) {
    const told = asStorageError(error, descriptor);
    // Gone already, such as when the page closed during an earlier attempt. What it left may not
    // have been closed yet.
    if (!(told instanceof StorageError && told.code === "not-found")) throw told;
    return closeBoardParts(session, descriptor, stillOpen, blob, undefined, etag, parts);
  }
  if (!privateParts) stillOpen(retryClosing(session, descriptor, blob, approved));
}
