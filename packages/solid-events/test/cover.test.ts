// AUTHORED-BY Claude Opus 5.6
// An event's own cover photo is as private as the event: on the memory pod, through the real
// pod-access code, with both access models.
import { createAccessClient } from "@jeswr/pod-access";
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  EarlierRepliesError,
  type EventData,
  type Invitation,
  MAX_COVER_BYTES,
  ownCover,
  PublicationError,
  readCover,
  UnshareError,
} from "../src/index.js";
import { eventData, OWNER, open, ROOT, refuse } from "./harness.js";

vi.mock("@jeswr/storage-client", async (original) => ({
  ...(await original<typeof import("@jeswr/storage-client")>()),
  createPodClient: vi.fn(),
}));
vi.mock("@jeswr/ldp-container", () => ({ readContainerMembers: vi.fn() }));
vi.mock("@jeswr/pod-type-index", () => ({ createTypeIndex: vi.fn() }));
beforeEach(() => vi.clearAllMocks());

const BOB = "https://bob.example/me";
const CLEO = "https://cleo.example/me";
const guest = (webId: string) => ({ webId, event: `${ROOT}pending#it`, invitedAt: new Date() });
const named = (patch: Partial<EventData> = {}): EventData => ({
  ...eventData(),
  visibility: "invitees",
  ...patch,
});
const folder = `${ROOT}events/supper/`;
const replies = `${folder}rsvps/`;
type Pod = Awaited<ReturnType<typeof open>>;

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** A picture that differs from the next by its last byte. */
const photo = (last: number) => new Blob([new Uint8Array([...PNG, last])]);
const covers = async ({ storage }: Pick<Pod, "storage">) => {
  const found: string[] = [];
  try {
    for await (const { url } of storage.listAll(folder)) if (/\.png$/.test(url)) found.push(url);
  } catch (error) {
    if (!(error instanceof StorageError)) throw error;
  }
  return found;
};
const bytes = async ({ storage }: Pod, url: string) => [
  ...(await (await storage.read(url)).bytes()),
];
const only = async (pod: Pod) => (await pod.repository.list())[0] as Invitation;
const readers = (pod: Pod, target: string) => pod.modes(target).then(Object.keys);
async function published(pod: Pod, cover = photo(1), guests = [BOB]) {
  const event = await pod.repository.create(named(), guests.map(guest), "supper", cover);
  return { event, cover: ownCover(event) as string };
}

describe.each(["wac", "acp"] as const)("on %s", (model) => {
  it("stores the photo privately with a draft, and opens it to exactly the guests on publishing", async () => {
    const pod = await open(model);
    const draft = await pod.repository.create(
      named({ publication: "draft" }),
      [guest(BOB)],
      "supper",
      photo(1),
    );
    const cover = ownCover(draft) as string;
    expect(cover).toMatch(/\/events\/supper\/cover-[0-9a-f]{32}\.png$/);
    expect(await covers(pod)).toEqual([cover]);
    expect(await bytes(pod, cover)).toEqual([...PNG, 1]);
    expect(await pod.modes(cover)).toEqual({});
    const event = await pod.repository.update(draft, { ...draft, publication: "published" });
    expect(await pod.modes(cover)).toEqual({ [BOB]: ["read"] });

    await pod.repository.addInvitees(event, [guest(CLEO)]);
    expect(await pod.modes(cover)).toEqual({ [BOB]: ["read"], [CLEO]: ["read"] });
    await pod.repository.reshare(event);
    expect(await pod.modes(cover)).toEqual({ [BOB]: ["read"], [CLEO]: ["read"] });
    await pod.repository.removeInvitee(event, BOB);
    expect(await pod.modes(cover)).toEqual({ [CLEO]: ["read"] });

    // Cancelling keeps the event readable, and its photo with it.
    const cancelled = await pod.repository.update(event, {
      ...event,
      eventStatus: "https://schema.org/EventCancelled",
    });
    expect(await pod.modes(cover)).toEqual({ [CLEO]: ["read"] });
    await pod.repository.remove(cancelled);
    expect(await covers(pod)).toEqual([]);
    expect(await pod.repository.list()).toEqual([]);
  });

  it("opens a link event's photo to everyone, and closes it when sharing stops", async () => {
    const pod = await open(model);
    const event = await pod.repository.create(eventData(), [], "supper", photo(1));
    const cover = ownCover(event) as string;
    expect(await pod.modes(cover)).toEqual({ public: ["read"] });
    const changed = await pod.repository.update(event, event, photo(2));
    const next = ownCover(changed) as string;
    expect(await pod.modes(next)).toEqual({ public: ["read"] });
    const draft = await pod.repository.unshare(changed);
    expect(await pod.modes(next)).toEqual({});
    expect(await pod.repository.isShared(draft)).toBe(false);
  });

  it("gives a photo changed on a published event the event's readers, and deletes the old one", async () => {
    const pod = await open(model);
    const { event, cover } = await published(pod, photo(1), [BOB, CLEO]);
    // Cleo is on the list, but can't open the event just now: the photo follows the event.
    await pod.access.revoke(event.url, CLEO);
    const changed = await pod.repository.update(event, event, photo(2));
    const next = ownCover(changed) as string;
    expect(next).not.toBe(cover);
    expect(changed.coverWarning).toBeUndefined();
    expect(await covers(pod)).toEqual([next]);
    expect(await pod.modes(next)).toEqual({ [BOB]: ["read"] });
    // The same photo again is no change, and writes no picture.
    const create = vi.spyOn(pod.storage, "create");
    const same = await pod.repository.update(changed, { ...changed, name: "Tea" }, photo(2));
    expect(same.image).toBe(next);
    expect(create).not.toHaveBeenCalled();
    const { image: _image, ...without } = same;
    const bare = await pod.repository.update(same, without);
    expect(bare.image).toBeUndefined();
    expect(await covers(pod)).toEqual([]);
  });

  it("stores a chosen photo again when its file has gone, for the same guests", async () => {
    const pod = await open(model);
    const { event, cover } = await published(pod);
    // A server deletes a file's access rules with it.
    for (const at of [cover, cover + pod.suffix])
      await pod.storage.delete(at, { ifMatch: (await pod.storage.head(at)).etag as string });
    // An event whose photo was deleted elsewhere can still be shared and edited.
    await pod.repository.reshare(event);
    await pod.repository.addInvitees(event, [guest(CLEO)]);
    const saved = await pod.repository.update(event, event, photo(1));
    expect(await bytes(pod, cover)).toEqual([...PNG, 1]);
    expect(Object.keys(await pod.modes(cover)).sort()).toEqual([BOB, CLEO]);
    expect(saved.image).toBe(cover);
  });

  it("says when guests can't see a new photo, keeps it private, and repairs that on request", async () => {
    const pod = await open(model);
    const { event } = await published(pod);
    const write = pod.storage.write.bind(pod.storage);
    let sealed = false;
    let on = true;
    pod.storage.write = async (at, ...rest) => {
      // The first access rules written are the ones that keep it private.
      if (on && /cover-.*\.ac[lr]$/.test(at) && sealed) throw new Error("offline");
      const result = await write(at, ...rest);
      if (/cover-.*\.png$/.test(at)) sealed = true;
      return result;
    };
    const saved = await pod.repository.update(event, { ...event, name: "Tea" }, photo(2));
    expect(saved).toMatchObject({ name: "Tea", coverWarning: expect.stringContaining("photo") });
    const cover = ownCover(saved) as string;
    expect(await pod.modes(cover)).toEqual({});
    on = false;
    await pod.repository.reshare(saved);
    expect(await pod.modes(cover)).toEqual({ [BOB]: ["read"] });
  });

  it("withdraws the photo from somebody who lost the event while it was being shared", async () => {
    const pod = await open(model);
    const { event } = await published(pod, photo(1), [BOB, CLEO]);
    const write = pod.storage.write.bind(pod.storage);
    let rules = 0;
    pod.storage.write = async (at, ...rest) => {
      const result = await write(at, ...rest);
      if (/cover-.*\.ac[lr]$/.test(at) && ++rules === 2) {
        pod.storage.write = write;
        await pod.access.revoke(event.url, CLEO);
      }
      return result;
    };
    const saved = await pod.repository.update(event, event, photo(2));
    expect(await pod.modes(ownCover(saved) as string)).toEqual({ [BOB]: ["read"] });
  });

  it("gives up on a photo whose event's readers never settle, and leaves it private", async () => {
    const pod = await open(model);
    const { event } = await published(pod);
    const write = pod.storage.write.bind(pod.storage);
    let stored: string | undefined;
    pod.storage.write = async (at, ...rest) => {
      const result = await write(at, ...rest);
      if (/cover-.*\.png$/.test(at)) stored = at;
      else if (stored?.concat(pod.suffix) === at) {
        // Whatever the photo's readers have just become, the event's are now the opposite.
        if (BOB in (await pod.modes(stored))) await pod.access.revoke(event.url, BOB);
        else await pod.access.share(event.url, { agent: BOB, modes: ["read"] }, {});
      }
      return result;
    };
    const saved = await pod.repository.update(event, event, photo(2));
    expect(saved.coverWarning).toBeDefined();
    expect(await pod.modes(ownCover(saved) as string)).toEqual({});
  });

  /** Lose the connection at the nth change: the pod makes it and nothing later. */
  function drop(storage: StorageClient, nth: number) {
    let seen = 0;
    const state = { hit: false, on: true };
    for (const name of ["create", "write", "delete"] as const) {
      const real = storage[name].bind(storage) as (...args: unknown[]) => Promise<unknown>;
      (storage as unknown as Record<string, unknown>)[name] = async (...args: unknown[]) => {
        if (!state.on) return real(...args);
        if (!state.hit && ++seen < nth) return real(...args);
        if (!state.hit) {
          state.hit = true;
          await real(...args);
        }
        throw new StorageError("network", { url: String(args[0]), method: "PUT" });
      };
    }
    return state;
  }
  const actions: [string, (pod: Pod, event: Invitation | undefined) => Promise<unknown>][] = [
    [
      "creating",
      (pod) => pod.repository.create(named(), [guest(BOB), guest(CLEO)], "supper", photo(1)),
    ],
    [
      "changing the photo",
      (pod, event) => pod.repository.update(event as Invitation, event as Invitation, photo(2)),
    ],
    ["inviting", (pod, event) => pod.repository.addInvitees(event as Invitation, [guest(CLEO)])],
    ["removing a guest", (pod, event) => pod.repository.removeInvitee(event as Invitation, BOB)],
    ["sharing again", (pod, event) => pod.repository.reshare(event as Invitation)],
    ["opening it to its link", (pod, event) => pod.repository.openToLink(event as Invitation)],
    ["stopping sharing", (pod, event) => pod.repository.unshare(event as Invitation)],
  ];
  it.each(
    actions,
  )("never leaves the photo more open than the event when %s stops half way", async (name, act) => {
    for (let nth = 1; ; nth++) {
      const pod = await open(model);
      const event = name === "creating" ? undefined : (await published(pod)).event;
      const connection = drop(pod.storage, nth);
      await act(pod, event).catch(() => undefined);
      connection.on = false;
      const url = `${folder}index.ttl`;
      for (const cover of await covers(pod)) {
        // One without rules of its own is as private as the folder, which only the organiser opens.
        const seen = await readers(pod, cover).catch(() => []);
        const invited = seen.length ? await readers(pod, url) : [];
        expect(
          seen.filter((agent) => !invited.includes(agent)),
          `change ${nth}`,
        ).toEqual([]);
      }
      if (!connection.hit) {
        expect(nth).toBeGreaterThan(2);
        return;
      }
    }
  });

  it("finishes one event with its photo wherever the connection was lost while it was saved", async () => {
    for (let nth = 1; ; nth++) {
      const pod = await open(model);
      const connection = drop(pod.storage, nth);
      const data = named();
      await pod.repository.create(data, [guest(BOB)], "supper", photo(1)).catch(() => undefined);
      connection.on = false;
      const saved = await pod.repository.create(data, [guest(BOB)], "supper", photo(1));
      const cover = ownCover(saved) as string;
      expect(await covers(pod), `change ${nth}`).toEqual([cover]);
      expect(await bytes(pod, cover)).toEqual([...PNG, 1]);
      expect(await pod.modes(cover)).toEqual({ [BOB]: ["read"] });
      if (!connection.hit) return;
    }
  });

  it("opens a guests' event to its link without showing guests what others reply", async () => {
    const pod = await open(model);
    const event = await pod.repository.create(
      named({ guestListVisible: true }),
      [guest(BOB)],
      "supper",
      photo(1),
    );
    expect((await pod.modes(replies))[BOB]).toContain("read");
    const opened = await pod.repository.openToLink(event);
    expect(opened).toMatchObject({
      visibility: "link",
      guestListVisible: false,
      publication: "published",
    });
    expect(await pod.modes(opened.url)).toEqual({ public: ["read"] });
    expect(await pod.modes(ownCover(opened) as string)).toEqual({ public: ["read"] });
    expect(await pod.modes(replies)).toEqual({ public: ["append"] });
    expect(await pod.list()).toEqual([BOB]);
    await expect(pod.repository.openToLink(opened)).rejects.toThrow("named guests");
  });

  it("leaves a private draft when opening an event to its link fails", async () => {
    for (const [target, error] of [
      ["index.ttl", PublicationError],
      ["rsvps/", PublicationError],
    ] as const) {
      const pod = await open(model);
      const { event } = await published(pod);
      const seal = target === "rsvps/";
      const write = pod.storage.write.bind(pod.storage);
      let puts = 0;
      pod.storage.write = async (at, body, ...rest) => {
        // The draft is written; publishing it again isn't, or its reply folder can't be shared.
        if (at === event.url && ++puts === 2 && !seal) throw new Error("offline");
        if (seal && puts === 2 && at.startsWith(replies)) throw new Error("offline");
        return write(at, body, ...rest);
      };
      await expect(pod.repository.openToLink(event)).rejects.toBeInstanceOf(error);
      pod.storage.write = write;
      expect(await only(pod)).toMatchObject({ publication: "draft" });
      expect(await pod.modes(event.url)).toEqual({});
      expect(await pod.modes(ownCover(event) as string)).toEqual({});
    }
    const pod = await open(model);
    const { event } = await published(pod);
    refuse(pod.storage, `${event.url}${pod.suffix}`);
    await expect(pod.repository.openToLink(event)).rejects.toBeInstanceOf(UnshareError);
  });

  it("lets a draft change who it is for, unless earlier replies would be shown", async () => {
    const pod = await open(model);
    const draft = await pod.repository.create(
      { ...eventData(), publication: "draft" },
      [guest(BOB)],
      "supper",
    );
    const wide = await pod.repository.update(draft, { ...draft, guestListVisible: true });
    expect(wide).toMatchObject({ visibility: "link", guestListVisible: false });
    const mine = await pod.repository.update(wide, {
      ...wide,
      visibility: "invitees",
      guestListVisible: true,
    });
    expect(mine).toMatchObject({ visibility: "invitees", guestListVisible: true });
    const back = await pod.repository.update(mine, { ...mine, visibility: "link" });
    await pod.storage.create(replies, "", { name: "one.ttl", contentType: "text/turtle" });
    await expect(
      pod.repository.update(back, { ...back, visibility: "invitees", guestListVisible: true }),
    ).rejects.toBeInstanceOf(EarlierRepliesError);
    const hidden = await pod.repository.update(back, { ...back, visibility: "invitees" });
    await pod.storage.delete(replies, {
      ifMatch: (await pod.storage.head(replies)).etag as string,
      recursive: true,
    });
    const shown = await pod.repository.update(hidden, { ...hidden, guestListVisible: true });
    expect(shown.guestListVisible).toBe(true);
  });

  it("can't confirm a withdrawal without knowing every photo, but withdraws the rest", async () => {
    const pod = await open(model);
    const { event } = await published(pod);
    const list = pod.storage.listAll.bind(pod.storage);
    pod.storage.listAll = (at, options) => {
      if (at === folder) throw new Error("offline");
      return list(at, options);
    };
    await expect(pod.repository.unshare(event)).rejects.toMatchObject({ sharingWithdrawn: false });
    pod.storage.listAll = list;
    expect(await pod.modes(event.url)).toEqual({});
    // Its photo is still open, and the event says so rather than call itself private.
    expect(await pod.repository.isShared(event)).toBe(true);
    await pod.repository.unshare(await only(pod));
    expect(await pod.repository.isShared(event)).toBe(false);
  });
});

it("treats an unreadable photo's rules as unknown, and one without rules as private", async () => {
  const pod = await open("wac");
  const { event, cover } = await published(pod);
  const read = pod.storage.read.bind(pod.storage);
  pod.storage.read = async (at, ...rest) => {
    if (at === `${cover}.acl`) throw new Error("offline");
    return read(at, ...rest);
  };
  await expect(pod.repository.isShared(event)).rejects.toThrow("offline");
  pod.storage.read = read;
  const rules = `${cover}.acl`;
  await pod.storage.delete(rules, { ifMatch: (await pod.storage.head(rules)).etag as string });
  await pod.repository.unshare(event);
  expect(await pod.repository.isShared(event)).toBe(false);
});

it("starts over without the photo of an earlier attempt that is no longer wanted", async () => {
  const pod = await open("wac");
  const write = pod.storage.write.bind(pod.storage);
  pod.storage.write = async (at, ...rest) => {
    if (/cover-.*png$/.test(at)) throw new Error("offline");
    return write(at, ...rest);
  };
  await expect(pod.repository.create(named(), [], "supper", photo(1))).rejects.toThrow("offline");
  expect(await covers(pod)).toHaveLength(1);
  pod.storage.write = write;
  const saved = await pod.repository.create(named(), [], "supper");
  expect(saved.image).toBeUndefined();
  expect(await covers(pod)).toEqual([]);
});

it("finds an event whose document has another name beside its photo", async () => {
  const pod = await open("wac");
  const { event } = await published(pod);
  const { etag } = await pod.storage.head(event.url);
  const body = await (await pod.storage.read(event.url)).text();
  await pod.storage.delete(event.url, { ifMatch: etag as string });
  await pod.storage.create(folder, body.replaceAll("index.ttl", "other.ttl"), {
    name: "other.ttl",
    contentType: "text/turtle",
  });
  expect((await only(pod)).url).toBe(`${folder}other.ttl`);
});

it("refuses a photo that the pod renames or gives no version", async () => {
  const pod = await open("wac");
  const create = pod.storage.create.bind(pod.storage);
  const renamed = vi
    .spyOn(pod.storage, "create")
    .mockImplementation((parent, body, options) =>
      create(
        parent,
        body,
        options?.name?.startsWith("cover-") ? { ...options, name: "elsewhere.png" } : options,
      ),
    );
  await expect(pod.repository.create(named(), [], "supper", photo(1))).rejects.toThrow("name");
  expect(await covers(pod)).toEqual([]);
  // The empty file may be left; no photo was sent to it.
  const real = pod.storage.delete.bind(pod.storage);
  const remove = vi.spyOn(pod.storage, "delete").mockImplementation(async (at, options) => {
    if (at.endsWith("elsewhere.png")) throw new Error("offline");
    return real(at, options);
  });
  await expect(pod.repository.create(named(), [], "supper", photo(1))).rejects.toThrow("name");
  remove.mockRestore();
  renamed.mockRestore();
  pod.storage.create = create;
  const head = pod.storage.head.bind(pod.storage);
  pod.storage.head = async (at, ...rest) => {
    const result = await head(at, ...rest);
    return /cover-.*png$/.test(at) ? { ...result, etag: null } : result;
  };
  await expect(pod.repository.create(named(), [], "tea", photo(1))).rejects.toThrow("version");
});

it("still says what was saved when the photo that was replaced can't be deleted", async () => {
  const pod = await open("wac");
  const { event, cover } = await published(pod);
  const remove = pod.storage.delete.bind(pod.storage);
  pod.storage.delete = async (at, ...rest) => {
    if (at === cover) throw new Error("offline");
    return remove(at, ...rest);
  };
  const saved = await pod.repository.update(event, event, photo(2));
  expect(await covers(pod)).toContain(cover);
  // Whoever is taken off loses both.
  await pod.repository.removeInvitee(saved, BOB);
  expect(await pod.modes(cover)).toEqual({});
  pod.storage.delete = remove;
  await pod.repository.update(saved, saved, photo(3));
  expect(await covers(pod)).toHaveLength(1);
});

it("shares nothing when an event names a photo that isn't stored", async () => {
  const pod = await open("wac");
  const { event } = await published(pod);
  const image = `${folder}cover-${"b".repeat(32)}.png`;
  const saved = await pod.repository.update(event, { ...event, image });
  expect(saved.image).toBe(image);
  expect(saved.coverWarning).toBeUndefined();
  expect(await covers(pod)).toEqual([]);
});

it("refuses to delete a folder that holds a picture Events didn't store", async () => {
  const pod = await open("wac");
  const draft = await pod.repository.create(named({ publication: "draft" }), [], "supper");
  await pod.storage.create(folder, "x", { name: "cover.png", contentType: "image/png" });
  await expect(pod.repository.remove(draft)).rejects.toThrow("other files");
});

it("knows its own photo by its place and name alone", () => {
  const url = `${folder}index.ttl`;
  const name = `cover-${"a".repeat(32)}.jpg`;
  expect(ownCover({ url, image: `${folder}${name}` })).toBe(`${folder}${name}`);
  for (const image of [
    undefined,
    `${ROOT}events/other/${name}`,
    `${folder}rsvps/${name}`,
    `${folder}${name}?size=1`,
    `${folder}cover-1.jpg`,
    `https://images.example/events/supper/${name}`,
  ])
    expect(ownCover({ url, image })).toBeUndefined();
});

it("accepts pictures by what they contain", async () => {
  const pod = await open("wac");
  const start = (text: string) => new Blob([Uint8Array.from(text, (char) => char.charCodeAt(0))]);
  for (const [index, [text, extension]] of (
    [
      ["\xff\xd8\xff\xe0", "jpg"],
      ["GIF89a.", "gif"],
      ["RIFF\0\0\0\0WEBPVP8 ", "webp"],
      ["\0\0\0\x1cftypavif", "avif"],
    ] as const
  ).entries()) {
    const event = await pod.repository.create(
      named({ publication: "draft" }),
      [],
      `kind-${index}`,
      start(text),
    );
    expect(event.image).toMatch(new RegExp(`\\.${extension}$`));
  }
  const svg = new Blob(["<svg xmlns='http://www.w3.org/2000/svg'/>"], { type: "image/png" });
  await expect(pod.repository.create(named(), [], "supper", svg)).rejects.toThrow("JPEG");
  const large = new Blob([new Uint8Array(PNG), new Uint8Array(MAX_COVER_BYTES)]);
  await expect(pod.repository.create(named(), [], "supper", large)).rejects.toThrow("2 MB");
});

describe("reading a photo", () => {
  const image = `${folder}cover-${"a".repeat(32)}.png`;
  const event = { url: `${folder}index.ttl`, image };
  it("asks without a referrer, and takes its type from its bytes", async () => {
    const fetch = vi.fn(
      async () => new Response(photo(1), { headers: { "content-type": "text/html" } }),
    );
    const blob = await readCover(fetch, event);
    expect(blob.type).toBe("image/png");
    expect(blob.size).toBe(9);
    expect(fetch).toHaveBeenCalledWith(
      image,
      expect.objectContaining({ redirect: "error", referrerPolicy: "no-referrer" }),
    );
  });
  it("refuses other addresses, refusals, other files and large ones", async () => {
    const answer = (body: BodyInit | null, init?: ResponseInit) => async () =>
      new Response(body, init);
    await expect(
      readCover(vi.fn(), { ...event, image: "https://images.example/a.png" }),
    ).rejects.toThrow("no photo");
    await expect(readCover(answer("no", { status: 403 }), event)).rejects.toMatchObject({
      status: 403,
    });
    await expect(readCover(answer(null, { status: 404 }), event)).rejects.toThrow("load");
    await expect(readCover(answer("<svg/>"), event)).rejects.toThrow("picture");
    await expect(readCover(answer(null), event)).rejects.toThrow("picture");
    await expect(
      readCover(answer("", { headers: { "content-length": "9999999" } }), event),
    ).rejects.toThrow("load");
    await expect(readCover(answer(new Uint8Array(MAX_COVER_BYTES + 1)), event)).rejects.toThrow(
      "large",
    );
  });
});

it("says who can read what the way the access client does", async () => {
  const pod = await open("wac");
  const { cover } = await published(pod);
  const grants = await createAccessClient({ storage: pod.storage }).grants(cover);
  expect(new Set(grants.map(({ agent }) => agent))).toEqual(new Set([OWNER, BOB]));
});
