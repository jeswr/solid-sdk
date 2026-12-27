// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
/** Descriptor + blob I/O seam. Keep RDF behind solid-drawing until its codegen migration lands. */
import {
  emptyScene,
  LIMITS,
  newId,
  parseSceneStream,
  type Scene,
  serializeScene,
} from "@jeswr/excalidraw-scene";
import type { TypeHint } from "@jeswr/pod-type-index";
import {
  DRAW_SCENE_IRI,
  serializeScene as descriptorTtl,
  parseSceneTtl,
  type SceneData,
} from "@jeswr/solid-drawing";
import {
  type Entry,
  type StorageClient,
  StorageError,
  type WriteResult,
} from "@jeswr/storage-client";
import { mapConcurrent } from "@/lib/parallel";

export interface Board {
  id: string;
  title: string;
  scene: Scene;
  descriptor: string;
  blob: string;
  etag: string | null;
  descriptorEtag: string | null;
  /** Exact descriptor text observed with descriptorEtag; absent in legacy drafts. */
  descriptorText?: string | undefined;
  metadata: SceneData;
  /** Pictures left out of this browser's copy, to be read from the pod before it is saved. */
  awaiting?: string[] | undefined;
}
function validator(etag: string | null): string {
  if (!etag || etag.startsWith("W/"))
    throw new Error("Your pod did not provide a safe version for this board");
  return etag;
}
/** Boards looked at to tell whether a canvas belongs to only one of them. */
const NEIGHBOUR_LIMIT = 500;
/** Everyone who may edit a board can change which canvas its descriptor names. */
export class BoardCanvasError extends Error {
  constructor() {
    super("This board points to a canvas that may belong to another board, so it can't be saved.");
    this.name = "BoardCanvasError";
  }
}
/** `<id>.ttl` keeps its drawing in `<id>.excalidraw` beside it; some servers add an extension. */
export function namedTogether(descriptor: string, canvas: string): boolean {
  const from = new URL(descriptor);
  const to = new URL(canvas);
  const id = from.pathname.slice(from.pathname.lastIndexOf("/") + 1).replace(/\.ttl$/, "");
  const folder = from.pathname.slice(0, from.pathname.lastIndexOf("/") + 1);
  return (
    id !== "" &&
    from.origin === to.origin &&
    from.pathname.endsWith(".ttl") &&
    !to.search &&
    !to.hash &&
    [`${folder}${id}.excalidraw`, `${folder}${id}.excalidraw.json`].includes(to.pathname)
  );
}
/** Whether a listed file is a board's descriptor; storage that chooses names may add no `.ttl`. */
export function isBoardEntry(entry: Pick<Entry, "kind" | "url" | "types">): boolean {
  return (
    entry.kind === "resource" &&
    (entry.url.endsWith(".ttl") || entry.types.includes(DRAW_SCENE_IRI))
  );
}
const isTaken = (error: unknown) =>
  error instanceof StorageError && ["conflict", "precondition-failed"].includes(error.code);
/** In a canvas file: the board it belongs to, kept when the server chose the files' names. */
const BOARD_KEY = "board";
export interface DrawingAccess {
  read(url: string): Promise<Board>;
  create(title: string, scene?: Scene, name?: string): Promise<Board>;
  save(board: Board, scene: Scene, keepalive?: boolean): Promise<Board>;
  rename(board: Board, title: string): Promise<Board>;
  remove(board: Board): Promise<void>;
}
/** The public storage API exposes a stream but no bounded text reader. */
export async function boundedText(
  body: ReadableStream<Uint8Array> | null,
  url: string,
  most: number = LIMITS.bytes,
  /** Whether text that is not UTF-8 is refused, and not read as well as it can be. */
  strict = true,
): Promise<string> {
  if (!body) return "";
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true, fatal: strict });
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > most) {
        throw new StorageError("payload-too-large", { url, method: "GET" });
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}
const freshRead = { headers: { "Cache-Control": "no-cache, no-store" } };
export class DrawingIO implements DrawingAccess {
  constructor(
    readonly storage: StorageClient,
    readonly container: string,
    private hint?: TypeHint,
  ) {}
  /** A version is safe only when observed alongside the bytes it protects. */
  private async matchingVersion(url: string, bytes: string | undefined): Promise<string> {
    if (bytes === undefined) throw new StorageError("precondition-failed", { url, method: "GET" });
    const resource = await this.storage.read(url, freshRead);
    if (
      (await boundedText(resource.body, url)) !== bytes ||
      !resource.etag ||
      resource.etag.startsWith("W/")
    )
      throw new StorageError("precondition-failed", { url, method: "GET" });
    return resource.etag;
  }
  private async responseVersion(result: WriteResult, bytes: string): Promise<string> {
    if (result.etagSource === "response" && result.etag && !result.etag.startsWith("W/"))
      return result.etag;
    return this.matchingVersion(result.url, bytes);
  }
  /** Canvases seen to say that they belong to this descriptor, when the names don't. */
  private readonly linked = new Set<string>();
  private link(descriptor: string, canvas: string, scene: Scene): void {
    if (scene[BOARD_KEY] === descriptor) this.linked.add(`${descriptor} ${canvas}`);
  }
  /**
   * Whether the canvas this board names is its own. Only its own canvas is written or deleted:
   * the descriptor may name any file in the pod.
   */
  private async ownsCanvas({ descriptor, blob }: Board): Promise<boolean> {
    if (namedTogether(descriptor, blob)) return true;
    if (this.linked.has(`${descriptor} ${blob}`)) return true;
    const scene = await parseSceneStream(
      (await this.storage.read(blob, { ...freshRead, accept: "application/json" })).body,
    );
    this.link(descriptor, blob, scene);
    // Boards made before canvases recorded their board, on storage that chooses the names. The
    // next save records it.
    if (
      this.storage.protocol !== "solid" &&
      scene[BOARD_KEY] === undefined &&
      (await this.namedByNoOther(descriptor, blob))
    )
      this.linked.add(`${descriptor} ${blob}`);
    return this.linked.has(`${descriptor} ${blob}`);
  }
  /**
   * Whether the canvas is a file in the boards folder that no other board there names. False when
   * the folder holds too many boards to tell; a board that can't be read is an error, not an answer.
   */
  private async namedByNoOther(descriptor: string, canvas: string): Promise<boolean> {
    const others: string[] = [];
    let present = false;
    for await (const entry of this.storage.listAll(this.container, { maxBytes: 2 * 1024 * 1024 })) {
      if (entry.url === canvas) present = entry.kind === "resource";
      else if (entry.url !== descriptor && isBoardEntry(entry)) others.push(entry.url);
      if (others.length > NEIGHBOUR_LIMIT) return false;
    }
    if (!present) return false;
    const named = await mapConcurrent(others, async (url) => {
      try {
        const { body, contentType } = await this.storage.read(url, {
          ...freshRead,
          accept: "text/turtle",
        });
        return (await parseSceneTtl(url, await boundedText(body, url), contentType))?.sceneDocument;
      } catch (error) {
        if (error instanceof StorageError && error.code !== "not-found") throw error;
        // Gone, or not a board: it names no canvas.
        return undefined;
      }
    });
    return !named.includes(canvas);
  }
  async read(url: string): Promise<Board> {
    const description = await this.storage.read(url, { ...freshRead, accept: "text/turtle" });
    const descriptorText = await boundedText(description.body, url);
    const metadata = await parseSceneTtl(url, descriptorText, description.contentType);
    if (!metadata) throw new TypeError("This board has an invalid drawing descriptor");
    if (!this.storage.isWithinStorage(metadata.sceneDocument))
      throw new Error("This canvas is outside your pod");
    const canvas = await this.storage
      .read(metadata.sceneDocument, { ...freshRead, accept: "application/json" })
      .catch((error: unknown) => {
        // Only a missing descriptor means deleted; a missing canvas is a damaged board.
        if (error instanceof StorageError && error.code === "not-found")
          throw new Error("This board's canvas is missing from your pod");
        throw error;
      });
    const scene = await parseSceneStream(canvas.body);
    this.link(url, metadata.sceneDocument, scene);
    return {
      id: url,
      title: metadata.title ?? "Untitled board",
      scene,
      descriptor: url,
      blob: metadata.sceneDocument,
      etag: canvas.etag,
      descriptorEtag: description.etag,
      descriptorText,
      metadata,
    };
  }
  /** The version of a board's drawing now in the pod, without reading it. */
  async version(board: Board): Promise<string | null> {
    return (await this.storage.head(board.blob, freshRead)).etag;
  }
  /**
   * `name` stands for one new board, so asking twice makes one: the second time gives back what
   * the first one made, with the drawing it was made with.
   */
  async create(title: string, scene: Scene = emptyScene(), name?: string): Promise<Board> {
    try {
      return await this.make(title, scene, name ?? newId());
    } catch (error) {
      if (!name || !isTaken(error)) throw error;
      const made = await this.read(new URL(`${name}.ttl`, this.container).href).catch(() => null);
      // Given up half way: what is there is no board, so this one goes under another name.
      return made ?? this.make(title, scene, newId());
    }
  }
  private async make(title: string, scene: Scene, id: string): Promise<Board> {
    const titleValue = title.trim().slice(0, 200) || "Untitled board";
    let json = serializeScene(scene);
    let blob: WriteResult = await this.storage.create(this.container, json, {
      name: `${id}.excalidraw`,
      contentType: "application/json",
    });
    // Allocate before naming the descriptor subject: storage may assign its own URL.
    const descriptor = await this.storage.create(this.container, "", {
      name: `${id}.ttl`,
      contentType: "text/turtle",
      ...this.hint,
    });
    const fresh = await this.storage.read(descriptor.url, freshRead);
    if ((await boundedText(fresh.body, descriptor.url)) !== "")
      throw new Error("The new descriptor changed before it could be initialised");
    const metadata: SceneData = {
      sceneDocument: blob.url,
      title: titleValue,
      created: new Date().toISOString(),
      schemaVersion: "2",
    };
    const ttl = await descriptorTtl(descriptor.url, metadata);
    if (!namedTogether(descriptor.url, blob.url)) {
      // The server chose the names, so the canvas itself records which board it belongs to.
      const owned = { ...scene, [BOARD_KEY]: descriptor.url };
      const ifMatch = await this.responseVersion(blob, json);
      json = serializeScene(owned);
      blob = await this.storage.write(blob.url, json, {
        contentType: "application/json",
        ifMatch,
      });
      this.link(descriptor.url, blob.url, owned);
    }
    const written = await this.storage.write(descriptor.url, ttl, {
      contentType: "text/turtle",
      ifMatch: validator(fresh.etag),
    });
    return {
      id: descriptor.url,
      title: titleValue,
      scene,
      descriptor: descriptor.url,
      blob: blob.url,
      etag: await this.responseVersion(blob, json).catch(() => null),
      descriptorEtag: await this.responseVersion(written, ttl).catch(() => null),
      descriptorText: ttl,
      metadata,
    };
  }
  async save(board: Board, scene: Scene, keepalive = false): Promise<Board> {
    if (!(await this.ownsCanvas(board))) throw new BoardCanvasError();
    const json = serializeScene(
      namedTogether(board.descriptor, board.blob)
        ? scene
        : { ...scene, [BOARD_KEY]: board.descriptor },
    );
    const result = await this.storage.write(board.blob, json, {
      contentType: "application/json",
      ifMatch: board.etag
        ? validator(board.etag)
        : await this.matchingVersion(board.blob, serializeScene(board.scene)),
      keepalive: keepalive && new TextEncoder().encode(json).length <= 65536,
    });
    return { ...board, scene, etag: await this.responseVersion(result, json) };
  }
  async rename(board: Board, title: string): Promise<Board> {
    const value = title.trim().slice(0, 200);
    if (!value) throw new TypeError("Enter a board name");
    const metadata = { ...board.metadata, title: value, modified: new Date().toISOString() };
    const ttl = await descriptorTtl(board.descriptor, metadata);
    const result = await this.storage.write(board.descriptor, ttl, {
      contentType: "text/turtle",
      ifMatch: board.descriptorEtag
        ? validator(board.descriptorEtag)
        : await this.matchingVersion(board.descriptor, board.descriptorText),
    });
    return {
      ...board,
      title: value,
      metadata,
      descriptorEtag: await this.responseVersion(result, ttl),
      descriptorText: ttl,
    };
  }
  /** The version of the board's own file that this board was read from. */
  protected async descriptorVersion(board: Board): Promise<string> {
    return board.descriptorEtag
      ? validator(board.descriptorEtag)
      : this.matchingVersion(board.descriptor, board.descriptorText);
  }
  async remove(board: Board): Promise<void> {
    // Delete the descriptor first; an orphan blob is preferable to a broken visible board.
    await this.storage.delete(board.descriptor, { ifMatch: await this.descriptorVersion(board) });
    try {
      if (
        (await this.storage.parentOf(board.blob)) === this.container &&
        (await this.ownsCanvas(board))
      )
        await this.storage.delete(board.blob, { ifMatch: validator(board.etag) });
    } catch {
      // Descriptor deletion committed. A failed orphan cleanup must not resurrect the board.
    }
  }
}
