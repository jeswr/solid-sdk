// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
/** A board in someone else's pod, opened from its link: two files, read and saved by address. */
import { LIMITS, parseSceneStream, type Scene, serializeScene } from "@jeswr/excalidraw-scene";
import { refuseRedirects } from "@jeswr/guarded-fetch";
import { parseSceneTtl } from "@jeswr/solid-drawing";
import { StorageError, wacAllowOf, wacUserAllow, withWriteAccess } from "@jeswr/storage-client";
import { isStrongEtag } from "@/lib/strong-etag";
import { isSameScene } from "../state/history";
import { shapeCount } from "./boards";
import { withoutComments } from "./comments";
import { type Board, boundedText } from "./drawing-io";
import { BoardRemarks, remarksOf } from "./remarks";
import type { BoardAccess } from "./repository";
import { editorSnapshot, VERSION_EVERY, versionsOf } from "./versions";

const DESCRIPTOR_LIMIT = 256 * 1024;
const REFUSALS = {
  private: "This board is private. If its owner has shared it with you, open it with your account.",
  denied: "Your account doesn’t have access to this board. Ask its owner to share it with you.",
  readonly: "Its owner doesn’t let you change this board, so your drawing can’t be saved to it.",
};
/** What a shared board's pod refuses: to a stranger, to the reader's account, or an edit. */
export class PrivateBoardError extends Error {
  constructor(
    readonly reason: keyof typeof REFUSALS,
    /** The pod's answer: a 401 may only mean that a sign-in has run out. */
    readonly status?: number,
  ) {
    super(REFUSALS[reason]);
  }
}
/** Whether an open board has been taken away from its reader, or from everyone. */
export const isTakenAway = (error: unknown) =>
  error instanceof PrivateBoardError
    ? error.reason === "private" || error.status === 403
    : error instanceof StorageError && error.code === "not-found";
/** The board's two files, when a link names a board file in another pod. */
export function sharedBoardFiles(id: string, ownRoot: string): readonly [string, string] | null {
  try {
    const url = new URL(id);
    if (
      url.href !== id ||
      id.startsWith(ownRoot) ||
      url.protocol !== new URL(ownRoot).protocol ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !/^(?:\/[^/%\\]+)+\.ttl$/.test(url.pathname) ||
      /\.(?:acl|acr|meta)\./i.test(url.pathname)
    )
      return null;
    return [id, id.replace(/\.ttl$/, ".excalidraw")];
  } catch {
    return null;
  }
}
/**
 * A board anyone may read is answered without asking who is reading, so what it says of access is
 * about a stranger. Leaving that out has the server asked, as one that says nothing is.
 */
const aboutTheReader =
  (http: typeof fetch): typeof fetch =>
  async (input, init) => {
    const response = await http(input, init);
    if (wacUserAllow(response.headers).state !== "unknown") return response;
    const headers = new Headers(response.headers);
    headers.delete("wac-allow");
    return new Response(response.body, { status: response.status, headers });
  };
export interface SharedBoard extends BoardAccess {
  /** Whether the pod says this reader may change the drawing. Known once it has been read. */
  readonly canEdit: boolean;
  /** Where to leave comments, when the pod lets this reader. Known once it has been read. */
  readonly remarks: BoardRemarks | undefined;
}
const strong = (etag: string | null) => (isStrongEtag(etag) ? etag : null);
/** `account` sends the reader's sign-in, and is used only after they agreed to for this board. */
export function openSharedBoard(
  files: readonly [string, string],
  account?: typeof fetch,
  onVersionMissed?: () => void,
) {
  // A server that doesn't say whether the reader may write is asked, about the description.
  const http = account
    ? withWriteAccess(aboutTheReader(refuseRedirects(account)))
    : refuseRedirects(globalThis.fetch);
  const [descriptor, canvas] = files;
  let canEdit = false;
  let lastVersion = -Infinity;
  let remarks: BoardRemarks | undefined;
  const ask = async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const response = await http(url, {
      ...init,
      cache: "no-store",
      ...(account ? {} : { credentials: "omit" as const }),
    });
    if (response.ok) return response;
    void response.body?.cancel().catch(() => {});
    if (response.status === 401 || response.status === 403)
      throw new PrivateBoardError(
        !account ? "private" : method === "PUT" ? "readonly" : "denied",
        response.status,
      );
    const code =
      response.status === 404 || response.status === 410
        ? "not-found"
        : response.status === 412
          ? "precondition-failed"
          : "invalid-response";
    throw new StorageError(code, { url, method });
  };
  /**
   * The version of the drawing, but only while the pod still has exactly `body`: someone else may
   * have saved since, and theirs must not pass for this reader's own.
   */
  const versionOf = async (body: string): Promise<string | null> => {
    const response = await ask(canvas, { headers: { accept: "application/json" } });
    const etag = strong(response.headers.get("etag"));
    return etag && (await boundedText(response.body, canvas)) === body ? etag : null;
  };
  const keepEarlier = async (before: Scene | undefined, scene: Scene, keepalive: boolean) => {
    // Only the writer whose conditional save succeeded knows which drawing was
    // replaced. A resumed draft may not have that drawing at all.
    const now = Date.now();
    if (!canEdit || !before || now - lastVersion < VERSION_EVERY || !shapeCount(before)) return;
    const drawing = withoutComments(before);
    if (isSameScene(drawing, withoutComments(scene))) return;
    lastVersion = now;
    try {
      const folder = versionsOf(descriptor);
      const slug = editorSnapshot(now);
      const previous = serializeScene(drawing);
      const kept = await ask(folder, {
        method: "POST",
        headers: { "content-type": "application/json", slug },
        body: previous,
        keepalive: keepalive && previous.length < 16_384,
        signal: AbortSignal.timeout(8000),
      });
      // The server chooses the address. Never follow it or try to repair
      // an unexpected address by writing another file.
      if (new URL(kept.headers.get("location") ?? "", folder).href !== folder + slug)
        onVersionMissed?.();
    } catch (error) {
      // Older shares and public links may let this person draw only.
      if (!isTakenAway(error)) onVersionMissed?.();
    }
  };
  const access: SharedBoard = {
    get canEdit() {
      return canEdit;
    },
    get remarks() {
      return remarks;
    },
    async read() {
      const described = await ask(descriptor, { headers: { accept: "text/turtle" } });
      const text = await described.text();
      if (text.length > DESCRIPTOR_LIMIT) throw new Error("This board can’t be read.");
      const metadata = await parseSceneTtl(
        descriptor,
        text,
        described.headers.get("content-type") ?? "text/turtle",
      );
      // Only the drawing kept beside the board is ever asked for, whatever its description says.
      if (!metadata || metadata.sceneDocument !== canvas)
        throw new Error("This link isn’t a board that can be opened here.");
      const drawing = await ask(canvas, { headers: { accept: "application/json" } });
      const etag = drawing.headers.get("etag");
      const allowed = wacAllowOf(drawing.headers) ?? wacAllowOf(described.headers);
      canEdit = !!account && !!allowed?.write && isStrongEtag(etag);
      if (account && !remarks) {
        const place = new BoardRemarks(remarksOf(descriptor), account);
        if (await place.open()) remarks = place;
      }
      return {
        id: descriptor,
        title: metadata.title ?? "Untitled board",
        scene: await parseSceneStream(drawing.body),
        descriptor,
        blob: canvas,
        etag,
        descriptorEtag: described.headers.get("etag"),
        descriptorText: text,
        metadata,
      } satisfies Board;
    },
    async save(board, scene, keepalive = false, before) {
      const body = serializeScene(scene);
      const version = board.etag ?? (await versionOf(serializeScene(board.scene)));
      if (!isStrongEtag(version))
        throw new StorageError("precondition-failed", { url: canvas, method: "PUT" });
      let etag: string | null;
      try {
        const response = await ask(canvas, {
          method: "PUT",
          body,
          headers: { "content-type": "application/json", "if-match": version },
          keepalive: keepalive && body.length < LIMITS.bytes / 256,
        });
        // Community Solid Server names no version here. The drawing is saved all the same:
        // without one the next save looks at what is there first.
        etag = strong(response.headers.get("etag")) ?? (await versionOf(body).catch(() => null));
      } catch (error) {
        // A connection can drop after the pod commits the change. Only the
        // exact bytes and a strong validator can settle an unanswered write.
        if (!(error instanceof TypeError)) throw error;
        etag = await versionOf(body).catch(() => null);
        if (!etag) throw error;
      }
      await keepEarlier(before, scene, keepalive);
      return { ...board, scene, etag };
    },
    async version() {
      return (await ask(canvas, { method: "HEAD" })).headers.get("etag");
    },
  };
  return access;
}
