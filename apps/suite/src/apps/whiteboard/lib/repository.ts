// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import type { Scene } from "@jeswr/excalidraw-scene";
import { createTypeIndex, findTolerant, type TypeIndex } from "@jeswr/pod-type-index";
import { DRAW_SCENE_IRI } from "@jeswr/solid-drawing";
import {
  createPodClient,
  type Entry,
  type StorageClient,
  StorageError,
} from "@jeswr/storage-client";
import { appFolderFetch } from "@/lib/app-folder";
import { mapConcurrent } from "@/lib/parallel";
import type { PodSession } from "@/lib/session/pod-session";
import { wacView } from "@/lib/wac-view";
import { drawingDemoTransport } from "../demo/transport";
import type { Board } from "./drawing-io";
import { DrawingIO, isBoardEntry } from "./drawing-io";
import { BoardRemarks, remarksOf } from "./remarks";
import type { StillOpen } from "./trash";
import { BoardVersions } from "./versions";

export type { Board } from "./drawing-io";
/**
 * Type Index registration is discovery metadata, never a precondition for using boards.
 * `pending`: still under way; `registered` on the repository settles with the outcome.
 * `unavailable`: the WebID profile is outside this storage, so there is no index to use.
 * `failed` keeps only the error code. It also covers a folder left unregistered on purpose,
 * because the index lookup was incomplete (`forbidden`, `invalid-response` or `not-rdf`).
 */
export type WhiteboardRegistration =
  | { state: "pending" }
  | { state: "registered" }
  | { state: "unavailable" }
  | { state: "failed"; reason: string };
const PAGE_SIZE = 100;
const missing = (error: unknown) => error instanceof StorageError && error.code === "not-found";
interface Listing {
  cursor: AsyncIterator<Entry>;
  buffer: string[];
  seen: Set<string>;
  loading?: Promise<Board[]>;
}

export class WhiteboardRepository extends DrawingIO {
  registration: WhiteboardRegistration = { state: "unavailable" };
  /** Settles, never rejects, once `registration` is final. */
  registered: Promise<void> = Promise.resolve();
  readonly unreadable: string[] = [];
  truncated = false;
  readonly versions = new BoardVersions(this.storage);
  /** Takes away the access that people had to the comments beside a board. */
  closeRemarks: ((descriptor: string) => Promise<void>) | undefined;
  /** Moves a board to Drive's Trash. Absent where there is none. */
  toTrash:
    | ((
        board: Board,
        version: string,
        stillOpen: StillOpen,
        prepared?: () => void,
        parts?: readonly string[],
      ) => Promise<void>)
    | undefined;
  /** Its title in Trash, if this is the owner and the recovery copy is still there. */
  inTrash: ((descriptor: string) => Promise<string | undefined>) | undefined;
  /** Closes what a board that is in Trash left in its place, if that was not done yet. */
  closeTrashed:
    | ((
        descriptor: string,
        stillOpen: StillOpen,
        blob?: string,
        etag?: string | null,
        parts?: readonly string[],
      ) => Promise<void>)
    | undefined;
  /**
   * Whether a deleted board can be restored from Trash. Drive has to know a board from its address,
   * so one in another folder, or on storage that names files itself, is deleted for good.
   */
  goesToTrash(board: Pick<Board, "descriptor" | "blob">): boolean {
    return (
      this.toTrash !== undefined &&
      this.versions.folderOf(board) !== null &&
      new URL(".", board.descriptor).href === new URL("whiteboards/", this.storage.root).href
    );
  }
  override async save(board: Board, scene: Scene, keepalive = false): Promise<Board> {
    // The drawing stays at its old address in Trash. A tab left open must keep its edit
    // as a draft if the board itself has gone, even while the drawing's ETag still matches.
    if (this.goesToTrash(board))
      await this.storage.head(board.descriptor).catch((error: unknown) => {
        if (error instanceof StorageError && error.code === "not-found")
          throw new StorageError("precondition-failed", { url: board.descriptor, method: "HEAD" });
        throw error;
      });
    return super.save(board, scene, keepalive);
  }
  override async remove(
    board: Board,
    stillOpen: StillOpen = () => {},
    prepared?: () => void,
    parts?: readonly string[],
  ): Promise<void> {
    const captured = parts ?? (await this.versions.capture(board));
    const move = this.goesToTrash(board) && this.toTrash;
    if (move || (this.closeTrashed && this.versions.folderOf(board))) {
      // For an older board the version check itself can be the first read to
      // find that its description has already gone. Its other files still matter.
      const ifMatch = await this.descriptorVersion(board).catch((error: unknown) => {
        if (!missing(error)) throw error;
      });
      if (ifMatch && move) return move(board, ifMatch, stillOpen, prepared, captured);
      if (ifMatch) await this.removeRegistered(board, ifMatch, prepared);
      return this.closeTrashed?.(board.descriptor, stillOpen, board.blob, board.etag, captured);
    }
    await super.remove(board);
    // First, so that nobody is still let into the folder if it can't be cleared away.
    if (this.versions.folderOf(board)) await this.closeRemarks?.(board.descriptor);
    await this.versions.remove(board, undefined, captured);
  }
  /** Outside Drive's layout the saved drawing version must survive until cleanup. */
  private async removeRegistered(board: Board, ifMatch: string, prepared?: () => void) {
    const drawing = await this.storage.head(board.blob).catch((error: unknown) => {
      if (!missing(error)) throw error;
    });
    if (drawing && (!board.etag || drawing.etag !== board.etag))
      throw new StorageError("precondition-failed", { url: board.blob, method: "HEAD" });
    prepared?.();
    try {
      await this.storage.delete(board.descriptor, { ifMatch });
    } catch (error) {
      // The server can commit a deletion even when the response never arrives.
      if (!(await this.storage.head(board.descriptor).then(() => false, missing))) throw error;
    }
  }
  private listing: Listing | undefined;
  private cursor() {
    return this.storage
      .listAll(this.container, { maxBytes: 2 * 1024 * 1024 })
      [Symbol.asyncIterator]();
  }
  /** Load only one page of drawings. The extra address tells us whether to offer another. */
  async list(): Promise<Board[]> {
    this.unreadable.length = 0;
    this.truncated = false;
    this.listing = { cursor: this.cursor(), buffer: [], seen: new Set() };
    return this.more();
  }
  more(): Promise<Board[]> {
    const page = this.listing;
    if (!page) return Promise.resolve([]);
    page.loading ??= this.readPage(page).finally(() => {
      delete page.loading;
    });
    return page.loading;
  }
  private async readPage(page: Listing): Promise<Board[]> {
    try {
      while (page.buffer.length <= PAGE_SIZE) {
        const entry = await page.cursor.next();
        if (entry.done) break;
        if (isBoardEntry(entry.value) && !page.seen.has(entry.value.url))
          page.buffer.push(entry.value.url);
      }
    } catch (error) {
      // A rejected iterator cannot be resumed. A new listing skips drawings already loaded.
      page.buffer = [];
      page.cursor = this.cursor();
      throw error;
    }
    const urls = page.buffer.splice(0, PAGE_SIZE);
    const read = await mapConcurrent(urls, (url) => this.read(url).catch(() => undefined));
    if (this.listing === page) {
      for (const url of urls) page.seen.add(url);
      this.unreadable.push(...urls.filter((_url, index) => !read[index]));
      this.truncated = page.buffer.length > 0;
      if (!this.truncated) this.listing = undefined;
    }
    return read
      .filter((board) => board !== undefined)
      .sort((a, b) => a.title.localeCompare(b.title));
  }
}
export async function prepareWhiteboards(
  storage: StorageClient,
  index: TypeIndex | undefined,
  /** Return before a Solid Type Index is updated: it only helps other apps find the boards. */
  options: { deferRegistration?: boolean } = {},
): Promise<WhiteboardRepository> {
  let container = new URL("whiteboards/", storage.root).href;
  // A definitive failure (absent, out-of-scope, forbidden or malformed index) only means there
  // is no usable index: the conventional folder is used instead. A transient failure surfaces,
  // so a registered folder is never missed and a duplicate created and registered.
  // After a degraded lookup nothing is registered in this session: a failing public index must
  // not make a duplicate collection get indexed. A later session with a clean lookup registers.
  // The lookup's error code is reported as a failed registration, so the user is told that
  // boards saved meanwhile are in a folder other apps cannot find yet.
  // A degraded lookup still reads the private index alone (`findTolerant`), so a folder
  // registered there is used instead of an unregistered conventional one (sst-6n0m).
  const lookup = await findTolerant(index, DRAW_SCENE_IRI);
  let degraded = lookup.degraded;
  let found = false;
  for (const url of lookup.locations.slice(0, 100)) {
    if (storage.isWithinStorage(url) && (await storage.head(url)).kind === "container") {
      container = url;
      // Found through a readable index: registering it again is safe, as in a clean session.
      degraded = undefined;
      found = true;
      break;
    }
  }
  try {
    // The loop above has just seen a registered folder.
    if (!found) await storage.head(container);
  } catch (error) {
    if (!(error instanceof StorageError) || error.code !== "not-found") throw error;
    try {
      container = (
        await storage.create(storage.root, null, { name: "whiteboards", kind: "container" })
      ).url;
    } catch (created) {
      if (!(created instanceof StorageError) || created.code !== "conflict") throw created;
      await storage.head(container);
    }
  }
  // Registration is best-effort: a failure leaves the boards readable and writable. Only the
  // private index is ever targeted.
  const register = async (types: TypeIndex) => {
    let hint: Awaited<ReturnType<TypeIndex["register"]>>;
    let registration: WhiteboardRegistration = { state: "registered" };
    try {
      hint = await types.register(DRAW_SCENE_IRI, { container }, { index: "private" });
    } catch (error) {
      registration = {
        state: "failed",
        reason: error instanceof StorageError ? error.code : "unknown",
      };
    }
    return { hint, registration };
  };
  if (!index || degraded) {
    const repository = new WhiteboardRepository(storage, container);
    if (degraded) repository.registration = { state: "failed", reason: degraded };
    return repository;
  }
  const registering = register(index);
  // On LWS registration sends nothing, and gives the hint that new boards are created with.
  if (options.deferRegistration && storage.protocol === "solid") {
    const repository = new WhiteboardRepository(storage, container);
    repository.registration = { state: "pending" };
    repository.registered = registering.then(({ registration }) => {
      repository.registration = registration;
    });
    return repository;
  }
  const { hint, registration } = await registering;
  const repository = new WhiteboardRepository(storage, container, hint);
  repository.registration = registration;
  return repository;
}
export async function openWhiteboards(session: PodSession) {
  const fetch =
    session.mode === "demo"
      ? drawingDemoTransport(session.fetch, session.storageUrl)
      : appFolderFetch(session, "whiteboard");
  // Read-back certification must bypass the browser HTTP cache.
  const freshFetch: typeof globalThis.fetch = (input, init) =>
    fetch(input, { ...init, cache: "no-store" });
  const client = await createPodClient({ fetch: freshFetch, storage: session.storageUrl });
  // A WebID outside this storage cannot be registered through it (`scope`); boards still work.
  let index: TypeIndex | undefined;
  try {
    index = createTypeIndex({
      storage: client.storage,
      features: client.features,
      profile: session.webId,
      fetch: freshFetch,
    });
  } catch (error) {
    if (!(error instanceof StorageError) || error.code !== "scope") throw error;
  }
  const repository = await prepareWhiteboards(client.storage, index, { deferRegistration: true });
  repository.closeRemarks = (descriptor) =>
    new BoardRemarks(remarksOf(descriptor), wacView(freshFetch, session.storageUrl)).close();
  // Drive's file operations load only when something is deleted.
  if (client.storage.protocol === "solid" && client.storage.root === session.storageUrl) {
    repository.inTrash = async (id) => (await import("./trash")).inTrash(session, id);
    repository.toTrash = async (...args) => (await import("./trash")).trashBoard(session, ...args);
    repository.closeTrashed = async (id, warn, blob, etag, parts) =>
      (await import("./trash")).closeBoardParts(session, id, warn, blob, repository, etag, parts);
  }
  return repository;
}
export function isConflict(error: unknown): boolean {
  return error instanceof StorageError && error.code === "precondition-failed";
}

export type BoardAccess = Pick<WhiteboardRepository, "read"> & {
  /** `before` is the drawing this replaces, when it is known, for the board's version history. */
  save: (board: Board, scene: Scene, keepalive?: boolean, before?: Scene) => Promise<Board>;
  /** Told when what someone else saved has taken the place of `before`. */
  replaced?: ((board: Board, before: Scene, now: Scene) => void) | undefined;
  /** The version of a board's drawing now in the pod, without reading it. */
  version?: ((board: Board) => Promise<string | null>) | undefined;
};
/** Retained drafts remain editable before a disconnected pod can be opened. */
export const disconnectedBoards: BoardAccess = {
  async save() {
    throw new Error("Reconnect to save this board");
  },
  async read() {
    throw new Error("Reconnect to load the other version");
  },
};
