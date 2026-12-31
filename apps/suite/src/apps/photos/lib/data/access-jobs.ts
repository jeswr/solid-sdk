// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { addGrant } from "@jeswr/pod-access/roles";
import { FOLLOWED_FULL } from "@jeswr/suite-groups";
import type { PodSession } from "@/lib/session/pod-session";
import { wacView } from "@/lib/wac-view";
import { groupDirectory } from "../../../../shell/groups/client";
import type { PhotoStorage } from "../model";
import { endAccess, has, type Principal, sharedFromHere, sharedWith, union } from "./access";
import { shareAddedPhotos } from "./album-groups";
import { listAlbums, type StoredAlbum } from "./albums";
import { giveAccess, libraryFiles, type NewShare, photoFiles } from "./photo-access";
import { children, collect, statusOf } from "./shared";

/**
 * A change to who can open photos that follows a change to an album, or to the photos themselves.
 * It says what to look at, never what to grant: each run reads the access that applies then, so
 * running it late, twice or after a newer change can't give access back or take away too much.
 */
export type AccessJob = {
  readonly id: string;
  /** Photo references that the job is about, beside the album's members. */
  readonly refs: readonly string[];
} & (
  | {
      /** `who` may no longer open the photos, except through another album. */
      readonly op: "close";
      /** The album's or the photo's document. */
      readonly target: string;
      readonly who: readonly Principal[];
    }
  | {
      /** Those who can open the target can open the photos too: `who` of them, or all. */
      readonly op: "open";
      readonly target: string;
      readonly who?: readonly Principal[];
      /** Only the groups. */
      readonly groups?: true;
    }
  /** Photos went to the trash: nobody else may open their files. */
  | { readonly op: "seal" }
  /** Photos came back from the trash: open them again to those who are still allowed. */
  | { readonly op: "unseal" }
);
/**
 * Who could open a photo when it went to the trash. `direct`: not through an album. Empty: it was
 * shared directly, and signing out dropped with whom.
 */
export type Sealed = readonly { readonly who: Principal; readonly direct: boolean }[];

export interface JobContext {
  readonly session: PodSession;
  readonly io: PhotoStorage;
  readonly sealed: {
    get(ref: string): Sealed | undefined;
    set(ref: string, value: Sealed | undefined): void;
  };
  progress(done: number, total: number): void;
}
export interface JobResult {
  /** Files that could not be changed, or photos that could not be read. */
  readonly failed: number;
  /** Photos that stay open because these other albums are shared with the same people. */
  readonly kept: { readonly photos: number; readonly albums: readonly string[] };
  /** Photos that came back private, although an album that holds them is shared. */
  readonly private?: number;
  /** Photos that came back private because signing out dropped who they were shared with. */
  readonly forgotten?: number;
  /** Photos that came back open to only some of the people who could open them. */
  readonly partly?: number;
  /** Photos that came back open to everyone who could open them. */
  readonly open?: number;
  /** Groups were given nothing more: no more of their access can be kept track of. */
  readonly full?: boolean;
}
/** An album whose photos or people can't be read, so nothing that depends on it is decided. */
export class UnreadableAlbumError extends Error {
  readonly status: number | undefined;
  constructor(
    /** The album's name, or its file's when that can't be read either. */
    readonly album: string,
    cause: unknown,
  ) {
    super(`The album ${album} couldn't be read`, { cause });
    this.status = statusOf(cause);
  }
}
const fileName = (url: string) => url.slice(url.lastIndexOf("/") + 1);
const DONE: JobResult = { failed: 0, kept: { photos: 0, albums: [] } };
const documentOf = (ref: string) => ref.split("#", 1)[0] as string;

export function runJob(job: AccessJob, context: JobContext): Promise<JobResult> {
  if (job.op === "close") return close(job, context);
  if (job.op === "open") return open(job, context);
  return job.op === "seal" ? seal(job.refs, context) : unseal(job.refs, context);
}

interface SharingAlbum {
  readonly url: string;
  readonly name: string;
  readonly members: ReadonlySet<string>;
  readonly who: readonly Principal[];
}
/**
 * The albums that hold some of the photos, with who can open them. An album that can't be read
 * might hold any photo, so it is an error unless it is shared with none of `who`.
 */
export async function sharingAlbums(
  { session, io }: Pick<JobContext, "session" | "io">,
  refs: (members: readonly string[]) => boolean,
  who?: readonly Principal[],
): Promise<SharingAlbum[]> {
  const { items, failures } = await listAlbums(io);
  const holding = new Map(
    items.filter(({ members }) => refs(members)).map((album) => [album.url, album]),
  );
  const read = await collect([...holding.keys()], async (url) => {
    const { name, members } = holding.get(url) as StoredAlbum;
    return [{ url, name, members: new Set(members), who: await sharedFromHere(session, url) }];
  });
  for (const { url, error } of read.failures)
    throw new UnreadableAlbumError((holding.get(url) as StoredAlbum).name, error);
  for (const { url, error } of failures) {
    const open = await sharedFromHere(session, url).catch((unknown: unknown) => {
      throw new UnreadableAlbumError(fileName(url), unknown);
    });
    if (who ? who.some((one) => has(open, one)) : open.length)
      throw new UnreadableAlbumError(fileName(url), error);
  }
  return read.items;
}
/** Each photo's files that exist, whether it is in the library, in the trash or unreadable. */
async function storedFiles(io: PhotoStorage) {
  const lists = await Promise.all(
    ["items/", "originals/", "thumbs/"].map((path) => children(io, path)),
  );
  return libraryFiles(io.root, lists.flat());
}
async function work<T>(
  items: readonly T[],
  progress: (done: number) => void,
  one: (item: T) => Promise<void>,
): Promise<number> {
  let failed = 0;
  let next = 0;
  let done = 0;
  await Promise.all(
    Array.from({ length: Math.min(6, items.length) }, async () => {
      while (next < items.length) {
        const item = items[next++] as T;
        try {
          await one(item);
        } catch {
          failed += 1;
        }
        progress(++done);
      }
    }),
  );
  return failed;
}
/** Ends the access that `who` have to a file, and leaves a file without it as it is. */
async function closeFile(session: PodSession, file: string, who: readonly Principal[]) {
  const open = await sharedWith(session, file);
  await endAccess(
    session,
    file,
    who.filter((one) => has(open, one)),
  );
}
/**
 * Drops the records of access that groups had through an album, once the server has confirmed
 * that it is gone. A record that stays changes nobody's access, so a failure here is no failure.
 */
async function forgetGroups(
  session: PodSession,
  match: (group: string, url: string) => boolean,
  any: boolean,
) {
  if (any)
    await groupDirectory(session)
      .then((directory) => directory.forget(match))
      .catch(() => {});
}
/** Photos that are gone for good need no record of the groups that could open them. */
export async function forgetPurged(
  { session, io }: Pick<JobContext, "session" | "io">,
  items: readonly string[],
): Promise<void> {
  const files = new Set(
    items.flatMap((item) => {
      const id =
        photoFiles(io.root, item, { contentUrl: "" }).length && fileName(item).slice(0, -4);
      return id
        ? ["items", "originals", "thumbs"].map((folder) => `${io.root}${folder}/${id}.`)
        : [];
    }),
  );
  await forgetGroups(
    session,
    (_group, url) => files.has(url.slice(0, url.lastIndexOf(".") + 1)),
    files.size > 0,
  );
}
async function close(
  job: Extract<AccessJob, { op: "close" }>,
  context: JobContext,
): Promise<JobResult> {
  const { session, io } = context;
  const photo = job.refs.length === 1 && documentOf(job.refs[0] as string) === job.target;
  const onTarget = await sharedFromHere(session, job.target);
  // The photo's own access was not removed after all.
  const who = photo ? job.who.filter((one) => !has(onTarget, one)) : job.who;
  if (!who.length) return DONE;
  const wanted = new Set(job.refs);
  const albums = await sharingAlbums(
    context,
    (members) => members.some((ref) => wanted.has(ref)),
    who,
  );
  // The album as it is now may hold more than when the change was made.
  if (!photo) {
    const loaded = await io.loadAlbum(job.target).catch((error: unknown) => {
      if (statusOf(error) === 404 || statusOf(error) === 410) return undefined;
      throw new UnreadableAlbumError(fileName(job.target), error);
    });
    const added = (loaded?.album?.members ?? []).filter((ref) => !wanted.has(ref));
    for (const ref of added) wanted.add(ref);
    if (added.length)
      albums.splice(
        0,
        albums.length,
        ...(await sharingAlbums(context, (members) => members.some((ref) => wanted.has(ref)), who)),
      );
  }
  const keptAlbums = new Set<string>();
  const keptPhotos = new Set<string>();
  const closing: { ref: string; who: Principal[] }[] = [];
  const reopen: Principal[] = [];
  for (const ref of wanted) {
    const leaving = who.filter((one) => {
      const through = albums.filter((album) => album.members.has(ref) && has(album.who, one));
      // Still in the album, and the album still shared with them: nothing was taken away.
      if (!through.some((album) => album.url === job.target))
        for (const album of through) {
          keptAlbums.add(album.name);
          keptPhotos.add(ref);
        }
      if (photo && through.length) reopen.push(one);
      return !through.length;
    });
    if (leaving.length) closing.push({ ref, who: leaving });
  }
  const kept = { photos: keptPhotos.size, albums: [...keptAlbums] };
  let failed = 0;
  if (closing.length) {
    const filesOf = await storedFiles(io);
    const files = closing.flatMap(({ ref, who: leaving }) =>
      filesOf(documentOf(ref)).map((file) => ({ file, who: leaving })),
    );
    const closed = new Set<string>();
    failed = await work(
      files,
      (done) => context.progress(done, files.length),
      async ({ file, who: leaving }) => {
        await closeFile(session, file, leaving);
        for (const one of leaving) if (one.type === "group") closed.add(`${one.id} ${file}`);
      },
    );
    await forgetGroups(session, (group, url) => closed.has(`${group} ${url}`), closed.size > 0);
    for (const { ref, who: leaving } of closing) {
      const before = context.sealed.get(ref);
      if (before?.length)
        context.sealed.set(
          ref,
          before.filter((entry) => !has(leaving, entry.who)),
        );
    }
  }
  // An album still shows this photo to them, which needs the photo's own document too.
  if (reopen.length) failed += await grant(context, [job.target], reopen);
  return { failed, kept };
}
/** Gives `who` Viewer access to the files. Returns how many files are not open to all of them. */
async function grant(
  { session }: Pick<JobContext, "session">,
  files: readonly string[],
  who: readonly Principal[],
  progress: (done: number) => void = () => {},
): Promise<number> {
  const changes = who.flatMap((one): NewShare[] =>
    one.type === "webid"
      ? [{ type: "person", webId: one.id }]
      : one.type === "public"
        ? [{ type: "link" }]
        : [],
  );
  const failed = new Set<string>();
  if (changes.length) {
    const { VerifiedWacSharingAdapter } = await import(
      "../../../../shell/share/verified-wac-adapter"
    );
    for (const file of await giveAccess(
      files,
      changes,
      () => new VerifiedWacSharingAdapter(session),
      progress,
    ))
      failed.add(file);
  }
  for (const agent of who)
    if (agent.type === "group") {
      const result = await addGrant(
        [...files],
        { agent, role: "viewer", inherited: false, source: "" },
        {
          fetch: wacView(session.fetch, session.storageUrl),
          root: session.storageUrl,
          webId: session.webId,
          model: "wac",
          kind: "resource",
        },
      );
      for (const { url } of result.failed) failed.add(url);
    }
  return failed.size;
}
/** The files of photos that are in the library now; one in the trash has none. */
async function liveFiles(io: PhotoStorage, refs: readonly string[]) {
  const items = refs
    .map(documentOf)
    .filter((item) => photoFiles(io.root, item, { contentUrl: "" }).length);
  return collect(items, async (item) => {
    try {
      const { photo } = await io.loadPhoto(item);
      return photo ? photoFiles(io.root, item, photo) : [];
    } catch (error) {
      if (statusOf(error) === 404 || statusOf(error) === 410) return [];
      throw error;
    }
  });
}
const GROUP_BATCH = 4;
async function open(
  job: Extract<AccessJob, { op: "open" }>,
  context: JobContext,
): Promise<JobResult> {
  const { session, io } = context;
  const now = await sharedFromHere(session, job.target);
  const who = now.filter(
    (one) => (!job.groups || one.type === "group") && (!job.who || has(job.who, one)),
  );
  if (!who.length) return DONE;
  let refs = job.refs;
  if (job.target.startsWith(`${io.root}albums/`)) {
    // Only photos that the owner put there or saw there, never one that someone else added since.
    const members = new Set((await io.loadAlbum(job.target)).album?.members);
    refs = refs.filter((ref) => members.has(ref));
  }
  const { items: files, failures } = await liveFiles(io, refs);
  let failed = failures.length;
  const people = who.filter(({ type }) => type !== "group");
  if (people.length)
    failed += await grant(context, files, people, (done) => context.progress(done, files.length));
  let full = false;
  if (people.length < who.length) {
    const readable = new Set(failures.map(({ url }) => url));
    const shared = refs.filter((ref) => !readable.has(documentOf(ref)));
    const directory = await groupDirectory(session);
    // The directory reads the album again. A group that appeared since confirmation
    // must never receive the files, including during later batches and retries.
    const onlyGroups = who.filter((one) => one.type === "group").map((one) => one.id);
    for (let at = 0; at < shared.length; at += GROUP_BATCH) {
      try {
        await shareAddedPhotos(
          directory,
          io,
          job.target,
          shared.slice(at, at + GROUP_BATCH),
          onlyGroups,
        );
      } catch (error) {
        failed += 1;
        full ||= error instanceof Error && error.message === FOLLOWED_FULL;
      }
      context.progress(Math.min(shared.length, at + GROUP_BATCH), shared.length);
    }
  }
  return { ...DONE, failed, ...(full ? { full } : {}) };
}
async function seal(refs: readonly string[], context: JobContext): Promise<JobResult> {
  const { session, io } = context;
  const filesOf = await storedFiles(io);
  const live = await liveFiles(io, refs);
  // A photo that is still in the library did not go to the trash.
  const present = new Set([...live.items, ...live.failures.map(({ url }) => url)]);
  const files = refs.flatMap((ref) =>
    present.has(documentOf(ref)) ? [] : filesOf(documentOf(ref)).map((file) => ({ ref, file })),
  );
  const found = new Map<string, Principal[]>();
  const open: { file: string; who: Principal[] }[] = [];
  let failed =
    live.failures.length +
    (await work(
      files,
      () => {},
      async ({ ref, file }) => {
        const who = await sharedFromHere(session, file);
        if (!who.length) return;
        found.set(ref, union(found.get(ref) ?? [], who));
        open.push({ file, who });
      },
    ));
  if (!open.length) return { ...DONE, failed };
  const albums = await sharingAlbums(context, (members) =>
    members.some((ref) => found.has(ref)),
  ).catch(() => undefined);
  // Kept first, so that restoring the photo can give the same access back.
  for (const [ref, who] of found) {
    const before = context.sealed.get(ref) ?? [];
    context.sealed.set(ref, [
      ...before,
      ...who
        .filter((one) => !before.some((entry) => has([entry.who], one)))
        .map((one) => ({
          who: one,
          // Unknown counts as through an album: restoring the photo then looks at the albums again,
          // rather than giving access back to someone who may have been removed from one.
          direct:
            albums !== undefined &&
            !albums.some((album) => album.members.has(ref) && has(album.who, one)),
        })),
    ]);
  }
  failed += await work(
    open,
    (done) => context.progress(done, open.length),
    ({ file, who }) => endAccess(session, file, who),
  );
  return { ...DONE, failed };
}
async function unseal(refs: readonly string[], context: JobContext): Promise<JobResult> {
  const wanted = new Set(refs);
  const albums = await sharingAlbums(context, (members) => members.some((ref) => wanted.has(ref)));
  const result = { failed: 0, private: 0, forgotten: 0, partly: 0, open: 0 };
  const emptied: string[] = [];
  const each = async (ref: string) => {
    const through = albums.filter((album) => album.members.has(ref));
    const before = context.sealed.get(ref);
    const who = (before ?? [])
      .filter((entry) => entry.direct || through.some((album) => has(album.who, entry.who)))
      .map((entry) => entry.who);
    const missing = union(...through.map((album) => album.who)).filter((one) => !has(who, one));
    // Also without a record: a photo that nobody closed is still open, and that has to be said.
    const access = await openAgain(context, ref, who, before !== undefined, through);
    // Nothing is said of a photo that is gone again. Its record is for the next time.
    if (access) {
      const lost = missing.some((one) => !access.every((open) => has(open, one)));
      const forgotten = before?.length === 0;
      if (access.some((open) => open.length)) result[lost || forgotten ? "partly" : "open"] += 1;
      else {
        result.private += lost ? 1 : 0;
        result.forgotten += forgotten ? 1 : 0;
      }
      if (forgotten) emptied.push(ref);
      else if (before) context.sealed.set(ref, undefined);
    }
  };
  result.failed = await work(refs, (done) => context.progress(done, refs.length), each);
  // A run that is repeated has to say it again.
  if (!result.failed) for (const ref of emptied) context.sealed.set(ref, undefined);
  return { ...DONE, ...result };
}
/**
 * Opens a restored photo's files to `who`. Returns who can open each of its files now, as the
 * server says; nothing for a photo that is not in the library. An error when a file couldn't be
 * opened, closed or read.
 */
async function openAgain(
  context: JobContext,
  ref: string,
  who: readonly Principal[],
  sealed: boolean,
  through: readonly SharingAlbum[],
): Promise<Principal[][] | undefined> {
  const { session, io } = context;
  const { items: files, failures } = await liveFiles(io, [ref]);
  if (failures.length || (await grant(context, files, who)))
    throw new Error("A restored photo could not be opened again");
  if (!files.length) return undefined;
  const access = await Promise.all(files.map((file) => sharedFromHere(session, file)));
  if (!sealed) return access;
  // Its files were being closed to everyone. That may have stopped halfway, so it is finished here
  // for those who can open neither the photo's document, which its sharing shows, nor an album.
  const known = union(access[0] as Principal[], ...through.map((album) => album.who));
  return Promise.all(
    files.map(async (file, index) => {
      const open = access[index] as Principal[];
      await endAccess(
        session,
        file,
        open.filter((one) => !has(known, one)),
      );
      return open.filter((one) => has(known, one));
    }),
  );
}
