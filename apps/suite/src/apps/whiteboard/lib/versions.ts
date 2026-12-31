// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
/**
 * Earlier versions of a board, each a whole drawing with a description beside it, in a folder of
 * the board's own: `<id>.versions/`. The descriptions are the ones Docs keeps for its documents.
 * Invited editors may add a drawing to the folder. Only the owner can open it.
 */
import { newId, parseSceneStream, type Scene, serializeScene } from "@jeswr/excalidraw-scene";
import { serializeTurtle } from "@jeswr/solid-docs";
import { isDirectChild } from "@jeswr/solid-docs/layout";
import { buildVersion, type DocumentVersion, readVersion } from "@jeswr/solid-docs/versions";
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { mapConcurrent } from "@/lib/parallel";
import { isStrongEtag } from "@/lib/strong-etag";
import { shapeCount } from "./boards";
import { MAX_REMARK_BYTES, readRemark } from "./comments";
import { type Board, boundedText, namedTogether } from "./drawing-io";
import { remarksOf } from "./remarks";

export type BoardVersion = DocumentVersion & { fromEditor?: true };
export const versionsOf = (descriptor: string) => descriptor.replace(/\.ttl$/, ".versions/");
// One POST keeps an editor's entire drawing. No need for a grant to name, read or
// replace an earlier file, or for a second write to finish a pair after sign-out.
export const editorSnapshot = (now: number) =>
  `${new Date(now).toISOString().replace(/[:.]/g, "-")}-editor-${crypto.randomUUID()}.json`;
function fromEditor(url: string): BoardVersion | undefined {
  const fields =
    /\.versions\/(\d{4}-\d\d-\d\dT\d\d)-(\d\d)-(\d\d)-(\d{3})Z-editor-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.json$/.exec(
      url,
    );
  if (!fields) return;
  const [, day, minute, second, ms] = fields;
  const created = `${day}:${minute}:${second}.${ms}Z`;
  const time = Date.parse(created);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== created) return;
  return { url, snapshot: url, created, kind: "automatic", fromEditor: true };
}
/** Drawing for longer than this keeps another version. */
export const VERSION_EVERY = 10 * 60_000;
/** Versions kept without being asked for, and how much room they may take together. */
const MOST = 50;
const FEWEST = 5;
const ROOM = 40 * 1024 * 1024;
/** In the name of a version somebody asked for, which is never cleared away. */
const NAMED = "-named";
const versionName = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-[\w-]+\.(?:ttl|excalidraw)$/;
export const MAX_VERSION_NAME = 100;

export class BoardVersions {
  /** When each board last had a version kept from here. */
  private readonly kept = new Map<string, number>();
  constructor(private readonly storage: StorageClient) {}

  /** Where a board's versions are. Storage that names files itself has no such place. */
  folderOf({ descriptor, blob }: Pick<Board, "descriptor" | "blob">): string | null {
    return this.storage.protocol === "solid" && namedTogether(descriptor, blob)
      ? versionsOf(descriptor)
      : null;
  }
  /** The files in a board's folder, the newest first. */
  private async files(folder: string): Promise<string[]> {
    const urls: string[] = [];
    try {
      for await (const { kind, url } of this.storage.listAll(folder))
        if (kind === "resource" && isDirectChild(url, folder)) urls.push(url);
    } catch (error) {
      if (error instanceof StorageError && error.code === "not-found") return [];
      throw error;
    }
    return urls.sort().reverse();
  }
  async list(board: Board): Promise<BoardVersion[]> {
    const folder = this.folderOf(board);
    if (!folder) return [];
    const files = await this.files(folder);
    const read = await mapConcurrent(
      files.filter((url) => url.endsWith(".ttl") || url.endsWith(".json")),
      async (url): Promise<BoardVersion | null> => {
        if (url.endsWith(".json")) return fromEditor(url) ?? null;
        try {
          const version = readVersion(url, (await this.storage.readRdf(url)).dataset);
          // Whatever a description says, only the drawing beside it is ever read.
          return version.snapshot === snapshotOf(url) && files.includes(version.snapshot)
            ? { url, ...version }
            : null;
        } catch {
          // One that can't be read doesn't hide the others.
          return null;
        }
      },
    );
    return read.filter((version) => version !== null);
  }
  async load(version: BoardVersion): Promise<Scene> {
    const { body } = await this.storage.read(snapshotOf(version.url), {
      accept: "application/json",
    });
    return parseSceneStream(body);
  }
  async keep(
    board: Board,
    scene: Scene,
    { name, creator, now = new Date() }: { name?: string; creator?: string; now?: Date } = {},
  ): Promise<BoardVersion> {
    const folder = this.folderOf(board);
    if (!folder) throw new Error("This board can't keep earlier versions");
    const created = now.toISOString();
    const id = `${created.replace(/[:.]/g, "-")}-${newId()}${name ? NAMED : ""}`;
    const version: BoardVersion = {
      url: `${folder}${id}.ttl`,
      snapshot: `${folder}${id}.excalidraw`,
      created,
      kind: name ? "named" : "automatic",
      name: name?.trim().slice(0, MAX_VERSION_NAME) || undefined,
      creator,
    };
    try {
      await this.storage.create(new URL(".", board.descriptor).href, null, {
        exactUrl: folder,
        kind: "container",
      });
    } catch (error) {
      if (!(error instanceof StorageError) || error.code !== "conflict") throw error;
    }
    const json = serializeScene(scene);
    // The drawing first: a description is never without one.
    await this.storage.create(folder, json, {
      name: `${id}.excalidraw`,
      contentType: "application/json",
    });
    await this.storage.create(folder, await serializeTurtle(buildVersion(version)), {
      name: `${id}.ttl`,
      contentType: "text/turtle",
    });
    this.kept.set(board.id, now.getTime());
    await this.clear(folder, json.length).catch(() => {});
    return version;
  }
  private async drop(url: string) {
    const etag = await this.partVersion(url);
    if (!isStrongEtag(etag)) return false;
    await this.storage.delete(url, { ifMatch: etag });
    return true;
  }
  /** Lets the oldest go once there are many, or fewer for a board with large pictures. */
  private async clear(folder: string, size: number) {
    const most = Math.max(FEWEST, Math.min(MOST, Math.floor(ROOM / size)));
    const all = await this.files(folder);
    // Editors cannot evict an owner's automatic versions by adding their own.
    for (const url of all.filter(fromEditor).slice(most)) await this.drop(url);
    const files = new Set(all.filter((url) => versionName.test(url.slice(folder.length))));
    const old = [...files]
      .filter(
        (url) =>
          url.endsWith(".ttl") && !url.endsWith(`${NAMED}.ttl`) && files.has(snapshotOf(url)),
      )
      .slice(most);
    for (const url of old) {
      if (await this.drop(url)) await this.drop(snapshotOf(url));
    }
    // A drawing left without its description, and not one being kept just now.
    for (const url of files)
      if (
        url.endsWith(".excalidraw") &&
        !files.has(url.replace(/\.excalidraw$/, ".ttl")) &&
        Date.now() - timeOf(url) > VERSION_EVERY
      )
        await this.drop(url);
  }
  /**
   * Told of every save. Keeps the drawing as it was `before`, when somebody starts to change a
   * board and every so often while they go on.
   */
  async saved(board: Board, before: Scene, creator: string, now = Date.now()): Promise<void> {
    const recent = () => now - (this.kept.get(board.id) ?? 0) < VERSION_EVERY;
    if (recent() || !shapeCount(before)) return;
    const folder = this.folderOf(board);
    if (!folder) return;
    const known = this.kept.has(board.id);
    // Noted first, so a pod that refuses isn't asked again at each save.
    this.kept.set(board.id, now);
    if (!known) {
      // Opening the board again and again must not use up the versions that are kept.
      // A guest's clock is independent. Only a complete earlier pair here
      // counts towards the owner's interval.
      const files = await this.files(folder).catch((): string[] => []);
      const newest = files.find((url) => !fromEditor(url));
      const previous =
        newest?.endsWith(".ttl") && files.includes(snapshotOf(newest)) ? timeOf(newest) : 0;
      this.kept.set(board.id, previous <= now ? previous : 0);
      if (recent()) return;
      this.kept.set(board.id, now);
    }
    await this.keep(board, before, { creator, now: new Date(now) }).catch(() => {});
  }
  /** A pod can choose the name of a comment. Bind its contents and validator to one read. */
  private async partVersion(url: string) {
    if (!url.endsWith(".json")) return (await this.storage.head(url)).etag;
    const { body, etag } = await this.storage.read(url, {
      headers: { "Cache-Control": "no-store" },
    });
    if (fromEditor(url)) {
      // A file name alone never authorises deleting JSON supplied by someone else.
      return parseSceneStream(body).then(
        () => etag,
        () => null,
      );
    }
    const text = await boundedText(body, url, MAX_REMARK_BYTES);
    return readRemark(url.slice(url.lastIndexOf("/") + 1), text) ? etag : null;
  }
  /** Only identities, never instructions to follow a URL from a saved deletion. */
  async capture(board: Pick<Board, "descriptor" | "blob">): Promise<string[]> {
    const folder = this.folderOf(board);
    if (!folder) return [];
    const record = async (url: string) => {
      const etag = await this.partVersion(url);
      return isStrongEtag(etag) ? JSON.stringify([url, etag]) : null;
    };
    const capture = async (root: string) => {
      const parent = await record(root);
      const children: string[] = [];
      for await (const { url, kind } of this.storage.listAll(root, { maxBytes: 4 * 1024 * 1024 })) {
        if (kind !== "resource" || !isDirectChild(url, root)) continue;
        const name = url.slice(root.length);
        if (root === folder ? versionName.test(name) || fromEditor(url) : name.endsWith(".json"))
          children.push(url);
      }
      return [parent, ...(await mapConcurrent(children, record))].filter((part) => part !== null);
    };
    // An absent or unreadable folder grants no permission, even on a later retry.
    return (
      await Promise.all(
        [folder, remarksOf(board.descriptor)].map((root) => capture(root).catch(() => [])),
      )
    ).flat();
  }
  /** Clears away what was kept beside a board that has been deleted: versions and comments. */
  async remove(
    board: Pick<Board, "id" | "descriptor" | "blob">,
    drawingVersion?: string | null,
    parts: readonly string[] = [],
    clear?: () => Promise<boolean>,
  ): Promise<boolean> {
    const folder = this.folderOf(board);
    if (!folder) return true;
    // A permanent deletion can be resumed from a local record. Never send a wildcard
    // or take away the history while a different drawing is still there.
    if (drawingVersion) {
      if (!/^"[^"]*"$/.test(drawingVersion)) return false;
      await this.storage.delete(board.blob, { ifMatch: drawingVersion }).catch(() => {});
    }
    // Require a confirmed absence even for an older request with no drawing version.
    // A conditional DELETE can return 412 for a missing file, or its reply can be lost.
    const gone = await this.storage.head(board.blob).then(
      () => false,
      (error) => error instanceof StorageError && error.code === "not-found",
    );
    if (!gone) return false;
    this.kept.delete(board.id);
    if (clear) return clear();
    const versions = await this.removeFolder(folder, parts);
    const remarks = await this.removeFolder(remarksOf(board.descriptor), parts);
    return versions && remarks;
  }
  /** Storage without Drive's parent receipts must leave a changed folder alone. */
  private async removeFolder(folder: string, parts: readonly string[]): Promise<boolean> {
    try {
      const { etag } = await this.storage.head(folder);
      if (!etag || !parts.includes(JSON.stringify([folder, etag]))) return false;
      const removed = await mapConcurrent(await this.files(folder), async (url) => {
        const version = await this.partVersion(url);
        if (!version || !parts.includes(JSON.stringify([url, version]))) return false;
        const remove = () => this.storage.delete(url, { ifMatch: version });
        await remove().catch(remove);
        return true;
      });
      if (removed.includes(false)) return false;
      await this.storage.delete(folder, { ifMatch: etag });
      return true;
    } catch (error) {
      return error instanceof StorageError && error.url === folder && error.code === "not-found";
    }
  }
}
/** When a version was kept, which its name begins with. */
const timeOf = (url: string) => {
  const [, day, hour, minute, second] =
    /\/(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)[^/]*$/.exec(url) ?? [];
  return Date.parse(`${day}T${hour}:${minute}:${second}Z`) || 0;
};
const snapshotOf = (url: string) => url.replace(/\.ttl$/, ".excalidraw");
