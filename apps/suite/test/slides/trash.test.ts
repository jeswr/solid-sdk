// AUTHORED-BY Claude Opus 5.6
import { DeckVersionError, newDeck, newSlide } from "@jeswr/solid-slides";
import { expect, it, vi } from "vitest";
import { createSolidDriveClient } from "../../src/apps/drive/lib/client/client";
import {
  deleteForever,
  listTrash,
  restoreItems,
} from "../../src/apps/drive/lib/operations/operations";
import { closePictures } from "../../src/apps/slides/lib/data/close-pictures";
import { CommentAccess, commentsFolder } from "../../src/apps/slides/lib/data/comment-access";
import { connectSlides } from "../../src/apps/slides/lib/data/connect";
import { deletingToTrash } from "../../src/apps/slides/lib/data/trash";
import { DeckVersions, keepingVersions } from "../../src/apps/slides/lib/data/versions";
import { DeckSharingAdapter } from "../../src/apps/slides/lib/sharing";
import { createDemoPod } from "../../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../../src/lib/demo-pod/seed";
import type { PodSession } from "../../src/lib/session/pod-session";
import { VerifiedWacSharingAdapter } from "../../src/shell/share/verified-wac-adapter";

const setup = async (refuse: (method: string, url: string) => boolean = () => false) => {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(Date.now(), { calendar: false }),
  });
  const session: PodSession = {
    mode: "demo",
    fetch: pod.fetch,
    webId: DEMO_WEBID,
    storageUrl: DEMO_ROOT,
    displayName: "Demo",
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  const refusing: typeof fetch = async (input, init) =>
    refuse(init?.method ?? "GET", String(input instanceof Request ? input.url : input))
      ? new Response(null, { status: 403 })
      : pod.fetch(input, init);
  const opened = await connectSlides(session);
  await opened.initialise();
  const client = createSolidDriveClient({
    storageUrl: DEMO_ROOT,
    webId: DEMO_WEBID,
    fetch: pod.fetch,
  });
  const drive = new URL("drive/", DEMO_ROOT).href;
  const stillOpen = vi.fn();
  return {
    opened,
    session,
    pod,
    stillOpen,
    repository: deletingToTrash(opened, { ...session, fetch: refusing }, stillOpen),
    client,
    drive,
  };
};

it("puts a deleted presentation in Drive's Trash under its title, and it comes back whole", async () => {
  const { opened, repository, client, drive } = await setup();
  expect(repository.container).toBe(opened.container);
  const item = await repository.create({ ...newDeck(), name: "Quarterly plan" });
  await repository.remove(item);
  expect((await opened.list()).decks.map(({ url }) => url)).not.toContain(item.url);
  const entries = await listTrash(client, drive);
  expect(entries.map(({ name, original }) => ({ name, original }))).toEqual([
    { name: "Quarterly plan", original: item.url },
  ]);
  await restoreItems(client, drive, entries);
  expect((await opened.read(item.url)).deck.name).toBe("Quarterly plan");
});

it("only trashes the presentation version that was chosen", async () => {
  const { opened, repository, client, drive } = await setup();
  const first = await repository.create(newDeck("Original"));
  const second = await repository.save(first, { ...first.deck, name: "Later" });
  await expect(repository.remove(first)).rejects.toBeInstanceOf(DeckVersionError);
  await expect(repository.remove({ ...second, etag: "" })).rejects.toBeInstanceOf(DeckVersionError);
  expect((await opened.read(second.url)).deck.name).toBe("Later");
  expect(await listTrash(client, drive)).toEqual([]);
  await repository.remove({ ...second, etag: `W/${second.etag}` });
  expect((await listTrash(client, drive)).map((entry) => entry.name)).toEqual(["Later"]);
});

it("takes a presentation that is already gone as deleted", async () => {
  const { opened, repository, client, drive } = await setup();
  const item = await repository.create(newDeck());
  await opened.remove(item);
  await expect(repository.remove(item)).resolves.toBeUndefined();
  expect(await listTrash(client, drive)).toEqual([]);
});
it("keeps access as it is when Drive reports no completed move", async () => {
  const { opened, repository, item, picture, audience } = await shared();
  const operations = await import("../../src/apps/drive/lib/operations/operations");
  const move = vi.spyOn(operations, "trashItems").mockResolvedValueOnce({ done: [], failed: [] });
  try {
    await expect(repository.remove(await opened.read(item.url))).rejects.toThrow("wasn't moved");
    expect(move).toHaveBeenCalledOnce();
    expect((await opened.read(item.url)).deck.name).toBe(item.deck.name);
    expect(await audience(picture)).toEqual(["link", FRIEND]);
  } finally {
    move.mockRestore();
  }
});

it("says so when a presentation can't be moved, and leaves it where it is", async () => {
  for (const methods of [
    ["GET", "HEAD"],
    ["PUT", "POST", "DELETE", "PATCH"],
  ]) {
    const { opened, repository } = await setup((method) => methods.includes(method));
    const item = await repository.create({ ...newDeck(), name: "" });
    await expect(repository.remove(item)).rejects.toThrow();
    expect((await opened.read(item.url)).url).toBe(item.url);
  }
});

const FRIEND = "https://bob.example/card#me";
const signal = new AbortController().signal;
/** A presentation with a picture, shared by link and with one person. */
const shared = async (...options: Parameters<typeof setup>) => {
  const all = await setup(...options);
  const { opened, session } = all;
  let item = await opened.create({ ...newDeck(), name: "Board figures" });
  const png = new Blob([Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0])], {
    type: "image/png",
  });
  const picture = await opened.uploadImage(png, "figures.png", item.url);
  item = await opened.save(item, {
    ...item.deck,
    slides: [{ ...newSlide("s1"), image: picture }],
  });
  const share = new DeckSharingAdapter(session, item.url, item.deck, () =>
    opened.pictures(item.url),
  );
  await share.load(item.url, signal);
  await share.setGeneral(item.url, { mode: "link", role: "viewer" });
  await share.setPerson(item.url, FRIEND, "viewer");
  const files = new VerifiedWacSharingAdapter(session);
  const audience = async (url: string) => {
    const { general, people } = await files.load(url, signal);
    return [general.mode, ...people.filter(({ role }) => role !== "owner").map((p) => p.webId)];
  };
  expect(await audience(picture)).toEqual(["link", FRIEND]);
  return { ...all, item, picture, audience, share };
};
it("leaves the pictures of a deleted presentation to their owner alone, and restores it as private", async () => {
  const { opened, repository, client, drive, item, picture, audience, stillOpen, share } =
    await shared();
  await repository.remove(await opened.read(item.url));
  expect(await audience(picture)).toEqual(["restricted"]);
  expect(stillOpen).not.toHaveBeenCalled();
  await restoreItems(client, drive, await listTrash(client, drive));
  expect((await opened.read(item.url)).deck.slides[0]?.image).toBe(picture);
  expect([await audience(item.url), await audience(picture)]).toEqual([
    ["restricted"],
    ["restricted"],
  ]);
  // Sharing it again shares its picture as well.
  await share.load(item.url, signal);
  await share.setPerson(item.url, FRIEND, "viewer");
  expect(await audience(picture)).toEqual(["restricted", FRIEND]);
});
it("removes the pictures of a presentation that is deleted forever, and no others", async () => {
  const { opened, repository, client, drive, item, picture, pod } = await shared();
  const other = await opened.create(newDeck());
  const kept = await opened.uploadImage(
    new Blob([Uint8Array.from([137, 80, 78, 71])], { type: "image/png" }),
    "kept.png",
    other.url,
  );
  await repository.remove(await opened.read(item.url));
  const { failed } = await deleteForever(client, drive, await listTrash(client, drive));
  expect(failed).toEqual([]);
  expect((await pod.fetch(picture)).status).toBe(404);
  expect((await pod.fetch(kept)).status).toBe(200);
});
it.each([
  "in the list",
  "in Trash",
])("keeps a picture that another presentation still shows, one %s", async (place) => {
  // Deleting a presentation forever used to remove pictures that a copy of it still showed.
  const { opened, repository, client, drive, item, picture, pod } = await shared();
  const copy = await opened.create({ ...item.deck, name: "Copy" });
  if (place === "in Trash") await repository.remove(copy);
  await repository.remove(await opened.read(item.url));
  const { done, failed } = await deleteForever(
    client,
    drive,
    (await listTrash(client, drive)).filter(({ original }) => original === item.url),
  );
  expect([done.length, failed]).toEqual([1, []]);
  expect((await pod.fetch(picture)).status).toBe(200);
});
it("removes the pictures only when the last presentation that shows them goes too", async () => {
  const { opened, repository, client, drive, item, picture, pod } = await shared();
  const copy = await opened.create({ ...item.deck, name: "Copy" });
  await repository.remove(await opened.read(item.url));
  await repository.remove(copy);
  const { failed } = await deleteForever(client, drive, await listTrash(client, drive));
  expect(failed).toEqual([]);
  expect((await pod.fetch(picture)).status).toBe(404);
});
it("keeps the pictures while a presentation beside them can't be read", async () => {
  const { repository, opened, client, drive, item, picture, pod } = await shared();
  await pod.fetch(new URL("broken.ttl", opened.container), {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: "not turtle",
  });
  await repository.remove(await opened.read(item.url));
  const { failed } = await deleteForever(client, drive, await listTrash(client, drive));
  expect(failed).toEqual([]);
  expect((await pod.fetch(picture)).status).toBe(200);
});
it("leaves the pictures to their owner alone when an earlier deletion stopped half way", async () => {
  // A deletion taken up again found the file gone and left its pictures shared.
  const { opened, repository, item, picture, audience, stillOpen } = await shared();
  await opened.remove(await opened.read(item.url));
  await repository.remove(item);
  expect(await audience(picture)).toEqual(["restricted"]);
  expect(stillOpen).not.toHaveBeenCalled();
});
it("says so when the pictures of a presentation that is already gone can't be reached", async () => {
  const { opened, repository, stillOpen } = await setup();
  const item = await repository.create({ ...newDeck(), name: "" });
  await opened.remove(item);
  vi.spyOn(opened, "pictures").mockRejectedValue(new Error("offline"));
  await repository.remove(item);
  expect(stillOpen).toHaveBeenCalledExactlyOnceWith(
    "Untitled presentation",
    { pictures: 1, comments: false },
    expect.any(Function),
  );
});
it("says how many pictures others may still open, and tries again when asked", async () => {
  let refusing = true;
  const { opened, repository, item, picture, audience, stillOpen } = await shared(
    (method, url) => refusing && method === "PUT" && /figures\.png/.test(url),
  );
  await repository.remove(await opened.read(item.url));
  expect(await audience(picture)).toEqual(["link", FRIEND]);
  expect(stillOpen).toHaveBeenCalledExactlyOnceWith(
    "Board figures",
    { pictures: 1, comments: false },
    expect.any(Function),
  );
  const retry = stillOpen.mock.calls[0]?.[2] as () => Promise<unknown>;
  expect(await retry()).toEqual({ pictures: 1, comments: false });
  refusing = false;
  expect(await retry()).toBeUndefined();
  expect(await audience(picture)).toEqual(["restricted"]);
});
it("respects a new sharing choice made after the presentation returned from Trash", async () => {
  const { opened, repository, client, drive, item, picture, audience, stillOpen, share } =
    await shared((method, url) => method === "PUT" && /figures\.png/.test(url));
  await repository.remove(await opened.read(item.url));
  const retry = stillOpen.mock.calls[0]?.[2] as () => Promise<unknown>;
  await restoreItems(client, drive, await listTrash(client, drive));
  await share.load(item.url, signal);
  await share.setPerson(item.url, FRIEND, "viewer");
  const intended = await audience(picture);
  expect(intended).toContain(FRIEND);
  expect(await retry()).toBe("back");
  expect(await audience(picture)).toEqual(intended);
});
it("counts a presentation whose pictures can't be listed, and a picture a group can open", async () => {
  const { opened, session, repository, stillOpen } = await setup();
  const item = await repository.create({ ...newDeck(), name: "" });
  vi.spyOn(opened, "pictures").mockRejectedValue(new Error("offline"));
  await repository.remove(item);
  expect(stillOpen).toHaveBeenCalledExactlyOnceWith(
    expect.any(String),
    { pictures: 1, comments: false },
    expect.any(Function),
  );
  const grouped = {
    load: async () => ({
      people: [{ webId: session.webId, role: "manager" as const }],
      general: { mode: "restricted" as const },
      groups: ["https://team.example/#group"],
      canManage: true,
    }),
    setPerson: vi.fn(),
    setGeneral: vi.fn(),
  };
  expect(await closePictures(session, ["https://pod.example/slides/a.png"], grouped)).toHaveLength(
    1,
  );
  expect(grouped.setPerson).not.toHaveBeenCalled();
});
it("closes the comments of a deleted presentation, or says that others may still read them", async () => {
  let refusing = false;
  let busy = false;
  const { opened, session, repository, stillOpen } = await setup(
    (method, url) =>
      (busy && method === "HEAD") ||
      (refusing && method === "PUT" && url.includes("/slides/comments/")),
  );
  for (refusing of [false, true]) {
    const item = await opened.create({ ...newDeck(), name: "Talk" });
    const access = new CommentAccess(session, item.url);
    await access.write(new Map([[FRIEND, "editor"]]));
    await repository.remove(item);
    // They used to stay open to everyone the presentation had been shared with.
    expect([...(await access.read()).keys()]).toEqual(refusing ? [FRIEND] : []);
    if (refusing) {
      expect(stillOpen).toHaveBeenCalledExactlyOnceWith(
        "Talk",
        { pictures: 0, comments: true },
        expect.any(Function),
      );
      refusing = false;
      const retry = stillOpen.mock.calls[0]?.[2] as () => Promise<unknown>;
      // It may have been restored and shared again: only "gone" says that it is still deleted.
      busy = true;
      await expect(retry()).rejects.toThrow("Couldn't look for the presentation");
      busy = false;
      expect([...(await access.read()).keys()]).toEqual([FRIEND]);
      expect(await retry()).toBeUndefined();
      expect([...(await access.read()).keys()]).toEqual([]);
    } else expect(stillOpen).not.toHaveBeenCalled();
  }
});
it("removes the comments and earlier versions with a presentation deleted forever, and no others", async () => {
  const { opened, session, repository, client, drive, pod } = await setup();
  const versions = new DeckVersions(session, opened.container);
  const made = [];
  for (const name of ["Gone", "Kept"]) {
    const item = await opened.create({ ...newDeck(), name });
    await new CommentAccess(session, item.url).write(new Map([[FRIEND, "commenter"]]));
    made.push(await keepingVersions(opened, versions).save(item, { ...item.deck, name: "Later" }));
    expect(await versions.list(item.url)).toHaveLength(1);
  }
  const [gone, kept] = made as [(typeof made)[0], (typeof made)[0]];
  await repository.remove(gone);
  expect((await deleteForever(client, drive, await listTrash(client, drive))).failed).toEqual([]);
  expect((await pod.fetch(commentsFolder(gone.url))).status).toBe(404);
  expect((await pod.fetch(commentsFolder(kept.url))).status).toBe(200);
  expect(await versions.list(gone.url)).toEqual([]);
  expect(await versions.list(kept.url)).toHaveLength(1);
});
it("closes what belongs to a presentation whose deletion was interrupted after the move", async () => {
  const { opened, repository, item, picture, audience, session, client, drive } = await shared();
  const access = new CommentAccess(session, item.url);
  await access.write(new Map([[FRIEND, "editor"]]));
  const current = await opened.read(item.url);
  // The page closed once the file was in Trash; the next visit used to take that as finished.
  await opened.remove(current);
  await repository.remove(current);
  expect(await audience(picture)).toEqual(["restricted"]);
  expect([...(await access.read()).keys()]).toEqual([]);
  expect(await listTrash(client, drive)).toEqual([]);
});

/** Drive on the same pod, which refuses some requests. */
const refusingDrive = (
  { pod }: Pick<Awaited<ReturnType<typeof setup>>, "pod">,
  refuse: (method: string, url: string) => boolean,
) =>
  createSolidDriveClient({
    storageUrl: DEMO_ROOT,
    webId: DEMO_WEBID,
    fetch: async (input, init) =>
      refuse(init?.method ?? "GET", String(input instanceof Request ? input.url : input))
        ? new Response(null, { status: 403 })
        : pod.fetch(input, init),
  });
it("names what couldn't be removed with a presentation deleted forever", async () => {
  const all = await shared();
  const { opened, repository, client, drive, item, picture, session } = all;
  await new CommentAccess(session, item.url).write(new Map([[FRIEND, "commenter"]]));
  const versions = new DeckVersions(session, opened.container);
  await keepingVersions(opened, versions).save(await opened.read(item.url), item.deck);
  await repository.remove(await opened.read(item.url));
  const entries = await listTrash(client, drive);
  const parts = refusingDrive(
    all,
    (method, url) => method === "DELETE" && url.startsWith(opened.container),
  );
  const { done, failed } = await deleteForever(parts, drive, entries);
  expect(done).toHaveLength(1);
  expect(failed.map(({ url }) => url)).toEqual([picture, commentsFolder(item.url), item.url]);
});
it("says so when what lies beside a presentation deleted forever can't be listed", async () => {
  const all = await shared();
  const { opened, repository, client, drive, item } = all;
  await repository.remove(await opened.read(item.url));
  const entries = await listTrash(client, drive);
  const { failed } = await deleteForever(
    refusingDrive(all, (method, url) => method === "GET" && url === opened.container),
    drive,
    entries,
  );
  expect(failed.map(({ url }) => url)).toEqual([item.url]);
});
it("keeps the pictures beside a file that isn't a presentation, and not for one that is gone", async () => {
  const { repository, opened, client, drive, item, picture, pod } = await shared();
  const lost = await opened.create(newDeck());
  await repository.remove(lost);
  const other = new URL("other.ttl", opened.container);
  await pod.fetch(other, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: "<#a> <#b> <#c>.",
  });
  await repository.remove(await opened.read(item.url));
  const [first, second] = await listTrash(client, drive);
  const [gone, deck] = first?.original === lost.url ? [first, second] : [second, first];
  await pod.fetch(gone?.url as string, { method: "DELETE" });
  await deleteForever(client, drive, [deck as NonNullable<typeof deck>]);
  expect((await pod.fetch(picture)).status).toBe(200);
});
it("removes the pictures when Trash has no list any more and the server names no file types", async () => {
  const { repository, opened, client, drive, item, picture, pod } = await shared();
  await repository.remove(await opened.read(item.url));
  const entries = await listTrash(client, drive);
  const list = client.list.bind(client);
  const readRdf = client.readRdf.bind(client);
  let emptied = false;
  vi.spyOn(client, "list").mockImplementation(async (...args) => {
    // Another window empties Trash while what lies beside the presentation is looked up.
    emptied ||= args[0] === opened.container;
    return (await list(...args)).map(({ contentType: _type, ...file }) => file);
  });
  vi.spyOn(client, "readRdf").mockImplementation(async (...args) =>
    emptied && args[0].includes("rash") ? undefined : readRdf(...args),
  );
  expect((await deleteForever(client, drive, entries)).failed).toEqual([]);
  expect(emptied).toBe(true);
  expect((await pod.fetch(picture)).status).toBe(404);
});
