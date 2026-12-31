// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// Who can open photos after a change to an album, driven through Photos' own state and a real
// (in-memory) pod: every expectation reads the pod's access rules, never what Photos says.
// First: the dialogs need the browser globals that this installs when they load.
import "./drive-ui-dom";
import { addGrant, readGrants } from "@jeswr/pod-access/roles";
import { toast } from "@jeswr/suite-ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { refuseIfInSharedAlbum, SharePhotos } from "../src/apps/photos/components/share-photos";
import { TrashScreen } from "../src/apps/photos/components/trash-screen";
import { browserEncoder } from "../src/apps/photos/lib/browser/encoder";
import { endAccess, keyOf, type Principal, sharedWith } from "../src/apps/photos/lib/data/access";
import { runJob, type Sealed } from "../src/apps/photos/lib/data/access-jobs";
import { changeMembers, createAlbum, type StoredAlbum } from "../src/apps/photos/lib/data/albums";
import { photoDataStorage } from "../src/apps/photos/lib/data/storage";
import { limitedFetch } from "../src/apps/photos/lib/data/time-limit";
import { trashPhoto } from "../src/apps/photos/lib/data/trash";
import { uploadFiles } from "../src/apps/photos/lib/data/upload";
import { AccessRunner, accessRunner, type NewJob } from "../src/apps/photos/state/access-runner";
import { PhotosProvider, usePhotos } from "../src/apps/photos/state/photos-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { beforeSignOut } from "../src/shell/session/sign-out-cleanup";
import { act, h, mount } from "./drive-ui-dom";
import { scenes } from "./photos-scenes";

const messages = vi.hoisted(() => ({
  error: vi.fn(),
  warning: vi.fn(),
  success: vi.fn(),
  dismiss: vi.fn(),
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<object>()),
  toast: Object.assign(vi.fn(), messages),
}));
vi.mock("../src/apps/photos/demo/sample", () => ({ ensureSample: async () => {} }));

const NOW = "2026-11-01T12:00:00Z";
const BOB: Principal = { type: "webid", id: "https://bob.example/#me" };
const CAROL: Principal = { type: "webid", id: "https://carol.example/#me" };
type Handler = (url: string, method: string) => Response | Promise<Response> | undefined;

beforeEach(() => {
  localStorage.clear();
  vi.mocked(toast).mockClear();
  for (const message of Object.values(messages)) message.mockReset();
});
afterEach(() => localStorage.clear());

let accounts = 0;
async function setup(count = 2) {
  const root = `https://access-${++accounts}.demo.pod/`;
  const pod = createDemoPod({ root });
  // The pod's own rules: everything is the owner's, as on a real server.
  await pod.fetch(`${root}.acl`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
<#owner> a acl:Authorization; acl:agent <${root}profile/card#me>;
  acl:accessTo <./>; acl:default <./>; acl:mode acl:Read, acl:Write, acl:Control.`,
  });
  let intercept: Handler | undefined;
  /** Carries out the request being intercepted. */
  let last = () => Promise.resolve(new Response());
  const fetch: typeof globalThis.fetch = async (input, init) => {
    last = () => pod.fetch(input, init);
    return (await intercept?.(String(input), init?.method ?? "GET")) ?? pod.fetch(input, init);
  };
  const session: PodSession = {
    mode: "demo",
    webId: `${root}profile/card#me`,
    storageUrl: root,
    displayName: "Me",
    fetch,
    subscribe: () => () => {},
    reset: async () => {},
  };
  const io = photoDataStorage(pod.fetch, root, { verifyDestination: async () => true });
  let id = 0;
  const uploaded = await uploadFiles(
    io,
    Array.from({ length: count }, (_, index) => ({
      name: `${index + 1}.png`,
      original: new Blob([Uint8Array.from(atob(scenes[0][0]), (c) => c.charCodeAt(0))], {
        type: "image/png",
      }),
    })),
    {
      verifyDestination: async () => true,
      confirmWrite: async () => true,
      encoder: {
        dimensions: async () => ({ width: 160, height: 100 }),
        stripLocation: async (v) => v,
        thumbnail: async () => new Blob(["thumb"], { type: "image/webp" }),
      },
      stripLocation: false,
      id: () => `photo-${++id}`,
      now: NOW,
    },
  );
  const refs = uploaded.map((result) => {
    if (!result.ok) throw new Error("Upload failed");
    return `${result.url}#it`;
  });
  const files = (index: number) => [
    `${io.root}items/photo-${index + 1}.ttl`,
    `${io.root}originals/photo-${index + 1}.png`,
    `${io.root}thumbs/photo-${index + 1}.webp`,
  ];
  const reader = { ...session, fetch: pod.fetch };
  const give = (urls: string[], agent: Principal) =>
    addGrant(
      urls,
      { agent, role: "viewer", inherited: false, source: "" },
      { fetch: pod.fetch, root, webId: session.webId, model: "wac", kind: "resource" },
    );
  /** An album shared with `who`, and its photos with it. */
  const share = async (name: string, members: number[], ...who: Principal[]) => {
    const album = await createAlbum(
      io,
      name,
      NOW,
      members.map((index) => refs[index] as string),
    );
    for (const one of who) await give([album.url, ...members.flatMap(files)], one);
    return album.url;
  };
  const who = async (url: string) => (await sharedWith(reader, url)).map(keyOf);
  /** Who can open a photo's original and thumbnail, wherever its document is. */
  const open = async (index: number) => {
    const [, original, thumb] = files(index) as [string, string, string];
    const lists = [await who(original), await who(thumb)];
    expect(lists[0]).toEqual(lists[1]);
    return lists[0];
  };
  /** One change by itself, as a browser that sees only what the server answers. */
  const sealed = new Map<string, Sealed>();
  const watched = photoDataStorage(fetch, root, { verifyDestination: async () => true });
  const run = (job: NewJob) =>
    runJob(
      { ...job, id: "job" },
      {
        session,
        io: watched,
        sealed: {
          get: (ref) => sealed.get(ref),
          set: (ref, value) => {
            if (value?.length) sealed.set(ref, value);
            else sealed.delete(ref);
          },
        },
        progress: () => {},
      },
    );
  /** Takes a photo's document out of the library, as moving it to the trash does. */
  const trash = async (index: number) => {
    const [item] = files(index) as [string, string, string];
    const body = await (await pod.fetch(item)).text();
    await pod.fetch(item, { method: "DELETE" });
    return () =>
      pod.fetch(item, { method: "PUT", headers: { "content-type": "text/turtle" }, body });
  };
  let photos!: ReturnType<typeof usePhotos>;
  const Probe = () => {
    photos = usePhotos();
    return null;
  };
  const visit = async (opened: PodSession = session) => {
    const view = await mount(h(PhotosProvider, { session: opened, children: h(Probe) }));
    await act(async () => {
      await photos.refresh();
    });
    return view;
  };
  return {
    pod,
    io,
    session,
    reader,
    refs,
    files,
    give,
    share,
    who,
    open,
    visit,
    run,
    sealed,
    trash,
    watched,
    last: () => last(),
    access: accessRunner(session),
    get photos() {
      return photos;
    },
    album: (url: string) => photos.albums.find((album) => album.url === url) as StoredAlbum,
    intercept: (handler: Handler | undefined) => {
      intercept = handler;
    },
  };
}
// What the sharing dialog needs beside the harness's own globals.
for (const name of ["HTMLFormElement", "DocumentFragment"] as const)
  vi.stubGlobal(name, (window as unknown as typeof globalThis)[name]);
vi.stubGlobal("matchMedia", () => ({
  matches: false,
  addEventListener: () => {},
  removeEventListener: () => {},
}));
const saved = () =>
  Object.keys(localStorage)
    .filter((key) => key.startsWith("suite.photos.access.v1:"))
    .map((key) => JSON.parse(localStorage.getItem(key) as string));
const without =
  (...refs: string[]) =>
  (album: StoredAlbum) =>
    changeMembers(album, refs, false);
const refusal = () => new Response(null, { status: 401 });

it.each([
  "shared",
  "unreadable",
  "no access rules offered",
  "anyone signed in",
  "creation refused",
] as const)("Takeout never shares a photo by matching an album name (%s)", async (condition) => {
  const s = await setup(1);
  const signedIn=condition==="anyone signed in";
  const url = signedIn ? await s.share("Trip",[0]) : await s.share("Trip", [0], BOB);
  if(signedIn){
    const opts={fetch:s.pod.fetch,root:s.session.storageUrl,webId:s.session.webId,model:"wac",kind:"resource"} as const;
    const agent={type:"authenticated"} as const;
    await addGrant([url],{agent,role:"viewer",inherited:false,source:""},opts);
    expect((await readGrants(url,opts)).grants.map(grant=>grant.agent)).toContainEqual(agent);
  }
  const view = await s.visit();
  const spies = [
    vi.spyOn(browserEncoder, "dimensions").mockResolvedValue({ width: 160, height: 100 }),
    vi
      .spyOn(browserEncoder, "thumbnail")
      .mockResolvedValue(new Blob(["thumb"], { type: "image/webp" })),
  ];
  const writes: string[] = [];
  s.intercept((file, method) => {
    if (condition === "unreadable" && file === `${url}.acl` && method === "GET") return refusal();
    if (condition === "no access rules offered" && file === url && method === "HEAD") return new Response(null,{status:200});
    if (method === "PUT" && file.includes("/albums/")) {
      writes.push(file);
      if (condition === "creation refused" && file !== url) return refusal();
    }
  });
  const name = "Private.png";
  const file = new Blob([Uint8Array.from(atob(scenes[0][0]), (c) => c.charCodeAt(0))], {
    type: "image/png",
  });
  try {
    const refused = condition === "creation refused";
    await act(async () => {
      const result = await s.photos.importTakeout(
        {
          items: [{ key: name, name, path: `Trip/${name}`, file }],
          albums: [{ title: "Trip", keys: [name] }],
          withDetails: 0,
          videos: 0,
          duplicates: 0,
          unsupported: 0,
          trashed: 0,
        },
        false,
      );
      await s.access.idle();
      expect(result).toMatchObject({
        saved: 1,
        albums: refused ? 0 : 1,
        failedAlbums: refused ? 1 : 0,
      });
    });
    const photo = s.photos.photos.find((item) => item.name === name);
    if (!photo?.thumbnailUrl || !photo.contentUrl) throw new Error("Missing imported file");
    for (const resource of [photo.url, photo.contentUrl, photo.thumbnailUrl])
      expect(await s.who(resource)).toEqual([]);
    expect(writes).not.toContain(url);
    expect((await s.io.loadAlbum(url)).album?.members).toEqual(s.refs);
    expect(await s.open(0)).toEqual(signedIn ? [] : [keyOf(BOB)]);
    const imported = s.photos.albums.find((album) => album.url !== url);
    if (refused) expect(imported).toBeUndefined();
    else {
      expect(imported).toMatchObject({ name: "Trip (imported)", members: [photo.ref] });
      if (!imported) throw new Error("Missing separate album");
      expect(await s.who(imported.url)).toEqual([]);
    }
  } finally {
    for (const spy of spies) spy.mockRestore();
    await view.unmount();
  }
});

it.each([
  "a new viewer",
  "an unreadable audience",
  "a refused write",
])("leaves the album and files alone after confirming an addition with %s", async (condition) => {
  const s = await setup();
  const url = await s.share("Trip", [0], BOB);
  await s.visit();
  const failed = vi.fn();
  let writes = 0;
  if (condition === "a new viewer") await s.give([url], CAROL);
  s.intercept((file, method) => {
    if (condition === "an unreadable audience" && file === `${url}.acl` && method === "GET")
      return refusal();
    if (file === url && method === "PUT") {
      writes++;
      return refusal();
    }
  });
  await act(async () => {
    expect(await s.photos.addToAlbum(url, s.refs.slice(1), [BOB], "", failed)).toBe(false);
    await s.access.idle();
  });
  expect(failed).toHaveBeenCalledOnce();
  expect(writes).toBe(condition === "a refused write" ? 1 : 0);
  expect((await s.io.loadAlbum(url)).album?.members).toEqual(s.refs.slice(0, 1));
  expect(await s.open(1)).toEqual([]);
  expect(await s.who(s.files(1)[0] as string)).toEqual([]);
  expect(saved()).toEqual([]);
});

it("gives access only to the people chosen, even when a second device shares during the write", async () => {
  const s = await setup();
  const url = await s.share("Trip", [0], BOB);
  await s.visit();
  s.intercept((file, method) => {
    if (file !== url || method !== "PUT") return;
    return s.last().then(async (result) => {
      await s.give([url], CAROL);
      return result;
    });
  });
  await act(async () => {
    expect(await s.photos.addToAlbum(url, s.refs.slice(1), [BOB], "")).toBe(true);
    await s.access.idle();
  });
  expect(await s.who(url)).toContain(keyOf(CAROL));
  expect(await s.open(1)).toEqual([keyOf(BOB)]);
  expect(await s.who(s.files(1)[0] as string)).toEqual([keyOf(BOB)]);
  expect(saved()).toEqual([]);
});

it("closes a photo that is taken out of a shared album, and leaves the album's others open", async () => {
  const s = await setup();
  const url = await s.share("Trip", [0, 1], BOB);
  await s.visit();
  await act(async () => {
    await s.photos.editAlbum(url, without(s.refs[0] as string));
    await s.access.idle();
  });
  expect(await s.open(0)).toEqual([]);
  expect(await s.who(s.files(0)[0] as string)).toEqual([]);
  expect(await s.open(1)).toEqual([keyOf(BOB)]);
  expect(messages.error).not.toHaveBeenCalled();
  expect(saved()).toEqual([]);
});

it("closes every photo of a deleted album, also those in the trash or unreadable", async () => {
  const s = await setup(3);
  const url = await s.share("Trip", [0, 1, 2], BOB, { type: "public" });
  await s.visit();
  // Neither is among the photos that the page has loaded.
  await s.pod.fetch(s.files(1)[0] as string, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: "",
  });
  await s.pod.fetch(s.files(2)[0] as string, { method: "DELETE" });
  await act(async () => {
    await s.photos.refresh();
  });
  expect(s.photos.photos.map(({ ref }) => ref)).toEqual([s.refs[0]]);
  await act(async () => {
    expect(await s.photos.removeAlbum(s.album(url))).toBe(true);
    await s.access.idle();
  });
  for (const index of [0, 1, 2]) expect(await s.open(index)).toEqual([]);
});

it("finishes after the person has moved to another app", async () => {
  const s = await setup();
  const url = await s.share("Trip", [0, 1], BOB);
  const view = await s.visit();
  let letGo = () => {};
  const held = new Promise<void>((resolve) => {
    letGo = resolve;
  });
  let waiting = false;
  s.intercept((address, method) => {
    if (method !== "PUT" || !address.includes("/originals/")) return undefined;
    waiting = true;
    return held.then(() => undefined as never);
  });
  await act(async () => {
    await s.photos.removeAlbum(s.album(url));
  });
  await vi.waitFor(() => expect(waiting).toBe(true));
  await view.unmount();
  const leaving = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leaving);
  expect(leaving.defaultPrevented).toBe(true);
  letGo();
  await s.access.idle();
  expect(await s.open(0)).toEqual([]);
  expect(await s.open(1)).toEqual([]);
  const later = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(later);
  expect(later.defaultPrevented).toBe(false);
});

it("reports what a closed session left, and takes it up the next time Photos opens", async () => {
  const s = await setup();
  const url = await s.share("Trip", [0, 1], BOB);
  const view = await s.visit();
  let gone = false;
  s.intercept((address) =>
    gone && /\/(originals|thumbs|items)\//.test(address) ? refusal() : undefined,
  );
  await act(async () => {
    const removing = s.photos.removeAlbum(s.album(url));
    gone = true;
    await removing;
  });
  await view.unmount();
  await s.access.idle();
  // Nothing was closed, and Photos says so instead of "removed".
  expect(await s.open(0)).toEqual([keyOf(BOB)]);
  expect(messages.error).toHaveBeenCalledWith(
    expect.stringContaining("may still be open to people you removed"),
    expect.objectContaining({ duration: Number.POSITIVE_INFINITY }),
  );
  expect(saved()[0].jobs).toMatchObject([{ op: "close", target: url }]);
  gone = false;
  await s.visit();
  await s.access.idle();
  expect(await s.open(0)).toEqual([]);
  expect(await s.open(1)).toEqual([]);
  expect(saved()).toEqual([]);
});

it("keeps a photo open to those who see it in another album, and names that album", async () => {
  const s = await setup();
  const url = await s.share("Trip", [0, 1], BOB, CAROL);
  await s.share("Family", [0], BOB);
  await s.visit();
  await act(async () => {
    await s.photos.removeAlbum(s.album(url));
    await s.access.idle();
  });
  expect(await s.open(0)).toEqual([keyOf(BOB)]);
  expect(await s.open(1)).toEqual([]);
  expect(toast).toHaveBeenCalledWith(
    "1 photo stays open to the same people, because it is also in “Family”.",
    expect.anything(),
  );
});

it("closes nothing, and says so, when another album's access can't be read", async () => {
  const s = await setup();
  const url = await s.share("Trip", [0], BOB);
  const family = await s.share("Family", [0], BOB);
  await s.visit();
  s.intercept((address, method) =>
    method === "GET" && address.startsWith(family) && address.endsWith(".acl")
      ? new Response(null, { status: 500 })
      : undefined,
  );
  await act(async () => {
    await s.photos.removeAlbum(s.album(url));
    await s.access.idle();
  });
  expect(await s.open(0)).toEqual([keyOf(BOB)]);
  expect(messages.error).toHaveBeenCalledWith(
    expect.stringContaining("may still be open"),
    expect.anything(),
  );
  expect(saved()[0].jobs).toHaveLength(1);
});

it("leaves the album alone when who can open it can't be read", async () => {
  const s = await setup();
  const url = await s.share("Trip", [0, 1], BOB);
  await s.visit();
  s.intercept((address) =>
    address.startsWith(url) && address.endsWith(".acl")
      ? new Response(null, { status: 500 })
      : undefined,
  );
  await act(async () => {
    expect(await s.photos.editAlbum(url, without(s.refs[0] as string))).toBe(false);
  });
  expect((await s.io.loadAlbum(url)).album?.members).toHaveLength(2);
  expect(messages.error).toHaveBeenCalled();
});

it("does not give access back when a failed share is retried after the person was removed", async () => {
  const s = await setup();
  const url = await s.share("Trip", [0]);
  await s.give([url], BOB);
  await s.visit();
  let refuse = true;
  s.intercept((address, method) =>
    refuse && method === "PUT" && /\/(items|originals|thumbs)\/.*\.acl$/.test(address)
      ? new Response(null, { status: 500 })
      : undefined,
  );
  await s.access.add({ op: "open", target: url, refs: [s.refs[0] as string], who: [BOB] });
  const [, options] = messages.error.mock.calls.at(-1) as [string, { action: { onClick(): void } }];
  refuse = false;
  // Bob is removed from the album before the old message is used.
  const album = (await s.io.loadAlbum(url)) as unknown;
  expect(album).toBeDefined();
  await endAccess(s.reader, url, [BOB]);
  options.action.onClick();
  await s.access.idle();
  expect(await s.open(0)).toEqual([]);
  expect(saved()).toEqual([]);
});

it("closes a deleted photo, and opens it again to the same people when it is restored", async () => {
  const s = await setup();
  await s.share("Trip", [0, 1], BOB);
  await s.visit();
  const photo = s.photos.photos.find(({ ref }) => ref === s.refs[0]);
  if (!photo) throw new Error("Missing photo");
  await act(async () => {
    expect(await s.photos.moveToTrash([photo])).toBe(true);
    await s.access.idle();
  });
  expect(await s.open(0)).toEqual([]);
  expect(await s.open(1)).toEqual([keyOf(BOB)]);
  await act(async () => {
    expect(await s.photos.restore(s.photos.trash.map(({ url }) => url))).toBe(true);
    await s.access.idle();
  });
  expect(await s.open(0)).toEqual([keyOf(BOB)]);
  expect(await s.who(s.files(0)[0] as string)).toEqual([keyOf(BOB)]);
  expect(saved()).toEqual([]);
});

it("restores a photo as private when its album was unshared while it was in the trash", async () => {
  const s = await setup();
  const url = await s.share("Trip", [0, 1], BOB);
  await s.visit();
  await act(async () => {
    await s.photos.moveToTrash(s.photos.photos.filter(({ ref }) => ref === s.refs[0]));
    await s.access.idle();
    await s.photos.removeAlbum(s.album(url));
    await s.access.idle();
    await s.photos.restore(s.photos.trash.map(({ url: trashed }) => trashed));
    await s.access.idle();
  });
  expect(await s.open(0)).toEqual([]);
});

it("refuses to close one photo that a shared album still shows, and names the album", async () => {
  const s = await setup();
  await s.share("Trip", [0], BOB);
  const context = { session: s.reader, io: s.io };
  const ref = s.refs[0] as string;
  await expect(refuseIfInSharedAlbum(context, ref, BOB)).rejects.toThrow("“Trip”");
  await expect(refuseIfInSharedAlbum(context, ref, CAROL)).resolves.toBeUndefined();
  await expect(refuseIfInSharedAlbum(context, s.refs[1] as string, BOB)).resolves.toBeUndefined();
  expect(await s.open(0)).toEqual([keyOf(BOB)]);
});

it("brings a deleted album back as it was, private to the owner", async () => {
  const s = await setup();
  const url = await s.share("Trip", [1, 0]);
  await s.visit();
  const album = s.album(url);
  await act(async () => {
    await s.photos.removeAlbum(album);
  });
  expect(s.photos.albums).toEqual([]);
  await act(async () => {
    expect(await s.photos.restoreAlbum(album)).toBe(true);
  });
  expect(s.album(url)).toMatchObject({ name: "Trip", members: [s.refs[1], s.refs[0]] });
  expect(await s.who(url)).toEqual([]);
});

it("keeps showing the library when a later refresh fails, and loads it on Try again", async () => {
  const s = await setup();
  await s.visit();
  s.intercept(() => new Response(null, { status: 503 }));
  await act(async () => {
    await s.photos.refresh();
  });
  expect(s.photos.status).toBe("ready");
  expect(s.photos.photos).toHaveLength(2);
  expect(messages.error).toHaveBeenCalledWith(
    "Couldn't refresh your photos. You're seeing them as they were.",
    expect.objectContaining({ action: expect.objectContaining({ label: "Try again" }) }),
  );
});

/** Lets the page work until something is true. */
const until = async (done: () => boolean) => {
  for (let tries = 0; !done(); tries += 1) {
    if (tries > 300) throw new Error(`The page never got there: ${document.body.textContent}`);
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  }
};
const dialog = () => document.querySelector('[role="dialog"], [role="alertdialog"]');
const button = (name: string, within: ParentNode = document) =>
  [...within.querySelectorAll<HTMLButtonElement>("button")].find(
    (one) => !one.disabled && one.textContent?.trim() === name,
  );
/** Presses a button once it is there and can be used. */
const press = async (name: string, within: () => ParentNode | null = () => document) => {
  const find = () => button(name, within() ?? undefined);
  await until(() => Boolean(within() && find()));
  await act(async () => find()?.click());
};
const savedKey = () =>
  Object.keys(localStorage).find((key) => key.startsWith("suite.photos.access.v1:")) as string;
/** A request that is held until it is let go. */
function gate() {
  let open = () => {};
  const held = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, held: held.then(() => undefined as never) };
}

describe("a change that is kept before its write", () => {
  /** Bob is on the album; his removal is prepared, but not written yet. */
  async function prepared() {
    const s = await setup();
    const url = await s.share("Trip", [0, 1], BOB);
    const opened = { session: s.session, io: s.watched };
    s.access.attach(opened);
    const change = { op: "close", target: url, refs: s.refs, who: [BOB] } as const;
    const closing = s.access.prepare(change);
    const tab = new AccessRunner(savedKey());
    return { ...s, s, url, opened, change, closing, tab };
  }
  it("stays kept, and does not run, while Photos opens again here or in another tab", async () => {
    const { s, url, opened, closing, tab } = await prepared();
    let asked = 0;
    s.intercept(() => {
      asked += 1;
      return undefined;
    });
    s.access.attach(opened);
    tab.attach(opened);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await Promise.all([s.access.idle(), tab.idle()]);
    expect(asked).toBe(0);
    expect(saved()[0].jobs).toHaveLength(1);
    // The write goes through, and then an original can't be closed: the change must stay kept.
    await endAccess(s.reader, url, [BOB]);
    const stuck = s.files(0)[1] as string;
    s.intercept(answer(500, (address, method) => method === "PUT" && address.startsWith(stuck)));
    expect(await closing.run()).toMatchObject({ failed: 1 });
    expect(saved()[0].jobs).toHaveLength(1);
    s.intercept(undefined);
    await vi.waitFor(async () => {
      await tab.idle();
      expect(saved()).toEqual([]);
    });
    expect(await s.open(0)).toEqual([]);
  });
  it("is kept again and looks afresh after the write, whatever ran before it", async () => {
    const { s, url, opened, closing, change } = await prepared();
    // Another tab that can't tell who is alive has begun on it, and still sees Bob on the album.
    const id = saved()[0].jobs[0].id;
    vi.spyOn(navigator, "locks", "get").mockReturnValue(undefined as never);
    const tab = new AccessRunner(savedKey());
    const early = gate();
    let begun = false;
    s.intercept((address, method) => {
      if (begun || method !== "GET" || !address.endsWith("/albums/")) return undefined;
      begun = true;
      return early.held;
    });
    tab.attach(opened);
    await vi.waitFor(() => expect(begun).toBe(true));
    await endAccess(s.reader, url, [BOB]);
    const late = gate();
    const [, original] = s.files(0) as [string, string];
    let writing = false;
    const real = s.pod.fetch;
    s.intercept((address, method) => {
      if (method !== "PUT" || !address.startsWith(original)) return undefined;
      writing = true;
      return late.held.then(() => real(address)) as never;
    });
    const done = closing.run();
    await vi.waitFor(() => expect(writing).toBe(true));
    // The early pass ends now. It must not take the record of the later one with it.
    early.open();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(saved()[0].jobs).toMatchObject([{ id, op: change.op }]);
    s.intercept(undefined);
    late.open();
    await done;
    await Promise.all([s.access.idle(), tab.idle()]);
    // What was held failed; the change is still kept, and finishes when Photos opens again.
    s.access.attach(opened);
    await s.access.idle();
    expect(await s.open(0)).toEqual([]);
    expect(await s.open(1)).toEqual([]);
    expect(saved()).toEqual([]);
    vi.restoreAllMocks();
  });
  it("never joins a run that began before the write", async () => {
    const { s, url, opened, closing } = await prepared();
    const early = gate();
    s.intercept((_, method) => (method === "GET" ? early.held : undefined));
    // Leaving Photos and coming back, while the album's own change is still being written.
    s.access.attach(opened);
    await new Promise((resolve) => setTimeout(resolve, 50));
    s.intercept(undefined);
    await endAccess(s.reader, url, [BOB]);
    const done = closing.run();
    early.open();
    expect(await done).toMatchObject({ failed: 0 });
    expect(await s.open(0)).toEqual([]);
    expect(await s.open(1)).toEqual([]);
    expect(saved()).toEqual([]);
  });
  it("runs once more after the write when its record was taken away", async () => {
    const { s, url, closing } = await prepared();
    localStorage.clear();
    await endAccess(s.reader, url, [BOB]);
    s.intercept(answer(500, (_, method) => method === "PUT"));
    expect(await closing.run()).toMatchObject({ failed: 6 });
    expect(saved()[0].jobs).toHaveLength(1);
  });
  it("is taken up once the tab that prepared it is gone, and again when its write has landed", async () => {
    // The tab closed with its write on the way: the first look still sees Bob on the album.
    vi.useFakeTimers({ toFake: ["setTimeout"], shouldAdvanceTime: true });
    const s = await setup();
    const url = await s.share("Trip", [0, 1], BOB);
    const opened = { session: s.session, io: s.watched };
    // What a tab leaves on the device, and the lock that lives as long as it does.
    const key = `suite.photos.access.v1:${JSON.stringify(["demo", s.session.webId, s.session.storageUrl])}`;
    const job = { id: "left", op: "close", target: url, refs: s.refs, who: [BOB] };
    localStorage.setItem(
      key,
      JSON.stringify({ jobs: [{ ...job, prepared: Date.now() }], sealed: {} }),
    );
    let die = () => {};
    void navigator.locks.request(
      `${key}:left`,
      () =>
        new Promise<void>((resolve) => {
          die = resolve;
        }),
    );
    let looked = 0;
    s.intercept((address, method) => {
      if (address === url && method === "GET") looked += 1;
      return undefined;
    });
    s.access.attach(opened);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(looked).toBe(0);
    die();
    await vi.waitFor(() => expect(looked).toBeGreaterThan(0));
    await s.access.idle();
    expect(saved()[0].jobs).toHaveLength(1);
    await endAccess(s.reader, url, [BOB]);
    expect(await s.open(0)).toEqual([keyOf(BOB)]);
    await vi.advanceTimersByTimeAsync(60_000);
    vi.useRealTimers();
    await vi.waitFor(() => expect(saved()).toEqual([]));
    expect(await s.open(0)).toEqual([]);
    expect(await s.open(1)).toEqual([]);
  });
  it("is dropped without tab locks only after a day", async () => {
    const s = await setup();
    const url = await s.share("Trip", [0], BOB);
    const opened = { session: s.session, io: s.watched };
    vi.spyOn(navigator, "locks", "get").mockReturnValue(undefined as never);
    const closing = s.access.prepare({ op: "close", target: url, refs: s.refs, who: [BOB] });
    const tab = new AccessRunner(savedKey());
    tab.attach(opened);
    await tab.idle();
    expect(saved()[0].jobs).toHaveLength(1);
    const state = saved()[0];
    state.jobs[0].prepared -= 25 * 60 * 60 * 1000;
    localStorage.setItem(savedKey(), JSON.stringify(state));
    new AccessRunner(savedKey()).attach(opened);
    await vi.waitFor(() => expect(saved()).toEqual([]));
    closing.cancel();
    vi.restoreAllMocks();
  });
});

it("closes a photo whose move to the trash was saved although its answer was lost", async () => {
  const s = await setup();
  await s.share("Trip", [0, 1], BOB);
  await s.visit();
  const [item] = s.files(0) as [string];
  let lost = false;
  s.intercept((address, method) => {
    if (lost || address !== item || method === "GET" || method === "HEAD") return undefined;
    lost = true;
    return s.last().then(() => Promise.reject(new TypeError("Failed to fetch")));
  });
  await act(async () => {
    const photo = s.photos.photos.filter(({ ref }) => ref === s.refs[0]);
    expect(await s.photos.moveToTrash(photo)).toBe(false);
    await s.access.idle();
    await s.photos.refresh();
  });
  expect(lost).toBe(true);
  expect(s.photos.photos.map(({ ref }) => ref)).toEqual([s.refs[1]]);
  expect(s.photos.trash).toHaveLength(1);
  expect(await s.open(0)).toEqual([]);
  expect(await s.open(1)).toEqual([keyOf(BOB)]);
  expect(saved()[0]?.jobs ?? []).toEqual([]);
});

it("leaves a photo open that could not be deleted", async () => {
  const s = await setup();
  await s.share("Trip", [0], BOB);
  await s.visit();
  s.intercept(answer(500, (address, method) => method === "PUT" && address.includes("/.trash/")));
  await act(async () => {
    expect(await s.photos.moveToTrash(s.photos.photos.slice())).toBe(false);
    await s.access.idle();
  });
  expect(await s.open(0)).toEqual([keyOf(BOB)]);
  expect(saved()).toEqual([]);
});

describe("the sharing window's groups", () => {
  /** An album shared with a group; `show` opens its sharing window. */
  async function sharing() {
    const s = await setup();
    const url = await s.share("Trip", [0, 1], GROUP);
    await s.share("Family", [0], GROUP);
    await s.visit();
    const closed = vi.fn();
    const Share = () => {
      const { status, albums } = usePhotos();
      const album = albums.find((one) => one.url === url);
      return status === "ready" && album
        ? h(SharePhotos, { target: { kind: "album", album }, onClose: closed })
        : null;
    };
    const show = () => mount(h(PhotosProvider, { session: s.session, children: h(Share) }));
    const rules = (address: string) => address.startsWith(url) && address.endsWith(".acl");
    return { s, url, closed, show, rules };
  }
  it("closes the window without a word when nothing was changed, also when albums can't be read", async () => {
    const { s, closed, show } = await sharing();
    const view = await show();
    await until(() => Boolean(button("Remove group access")));
    // Any look at the photos would fail now, and say that they may still be open.
    s.intercept(answer(500, (address) => address.includes("/albums/")));
    await press("Done");
    expect(closed).toHaveBeenCalledTimes(1);
    await view.unmount();
    await s.access.idle();
    expect(messages.error).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(saved()).toEqual([]);
    expect(await s.open(1)).toEqual([keyOf(GROUP)]);
  });
  it("closes the photos when a removal was saved although its answer was lost", async () => {
    const { s, url, closed, show, rules } = await sharing();
    const view = await show();
    await until(() => Boolean(button("Remove group access")));
    let lost = false;
    s.intercept((address, method) => {
      if (!rules(address)) return undefined;
      if (lost) return Promise.reject(new TypeError("Failed to fetch"));
      if (method === "GET" || method === "HEAD") return undefined;
      lost = true;
      return s.last().then(() => {
        // Only this answer and the check that follows it are lost.
        setTimeout(() => s.intercept(undefined), 5);
        return Promise.reject(new TypeError("Failed to fetch"));
      });
    });
    await press("Remove group access");
    await until(() => Boolean(document.body.textContent?.includes("Failed to fetch")));
    s.intercept(undefined);
    expect(await s.who(url)).toEqual([]);
    await press("Done");
    expect(closed).toHaveBeenCalledTimes(1);
    await view.unmount();
    // A look that came while the answers were lost is repeated when the connection is back.
    s.access.attach({ session: s.session, io: s.watched });
    await s.access.idle();
    expect(await s.open(1)).toEqual([]);
    expect(await s.open(0)).toEqual([keyOf(GROUP)]);
    expect(saved()).toEqual([]);
  });
  it.each([
    ["is answered", false],
    ["is lost", true],
  ])("closes the photos when the page is left before a removal %s", async (_, lost) => {
    const { s, url, show, rules } = await sharing();
    const view = await show();
    await until(() => Boolean(button("Remove group access")));
    const writing = gate();
    let sent = false;
    s.intercept((address, method) => {
      if (sent || !rules(address) || method === "GET" || method === "HEAD") return undefined;
      sent = true;
      const write = s.last;
      return writing.held.then(async () => {
        const response = await write();
        if (lost) throw new TypeError("Failed to fetch");
        return response;
      });
    });
    await press("Remove group access");
    await until(() => sent);
    await view.unmount();
    // Nothing is decided while the group is still on the album.
    await s.access.idle();
    expect(await s.who(url)).toEqual([keyOf(GROUP)]);
    expect(saved()[0].jobs).toMatchObject([{ op: "close", target: url, who: [GROUP] }]);
    writing.open();
    await vi.waitFor(() => expect(saved()).toEqual([]));
    await s.access.idle();
    expect(await s.who(url)).toEqual([]);
    expect(await s.open(1)).toEqual([]);
    expect(await s.open(0)).toEqual([keyOf(GROUP)]);
  });
});

it("undoes a delete, and saves other changes, while an unrelated change is stuck", async () => {
  const s = await setup();
  await s.share("Trip", [0], BOB);
  const other = await s.share("Other", [1]);
  await s.give([other], CAROL);
  await s.visit();
  const stuck = gate();
  let waiting = false;
  s.intercept((address, method) => {
    if (method !== "PUT" || !address.includes("photo-2")) return undefined;
    waiting = true;
    return stuck.held;
  });
  const sharing = s.access.add({ op: "open", target: other, refs: [s.refs[1] as string] });
  await vi.waitFor(() => expect(waiting).toBe(true));
  await act(async () => {
    await s.photos.moveToTrash(s.photos.photos.filter(({ ref }) => ref === s.refs[0]));
  });
  let undone!: Promise<boolean>;
  await act(async () => {
    const [, undo] = vi.mocked(toast).mock.calls.at(-1) as unknown as [
      string,
      { action: { onClick(): Promise<boolean> } },
    ];
    undone = undo.action.onClick();
    // The photo leaves the trash at once. A favourite is saved after it, within a few seconds.
    const favourite = s.photos.favourite([s.refs[1] as string], true);
    expect(
      await Promise.race([favourite, new Promise((resolve) => setTimeout(resolve, 6000, "late"))]),
    ).toBe(true);
  });
  expect(s.photos.trash).toEqual([]);
  expect(waiting).toBe(true);
  await act(async () => {
    expect(await undone).toBe(true);
  });
  expect(s.photos.photos.map(({ ref }) => ref).sort()).toEqual([...s.refs].sort());
  stuck.open();
  await sharing;
  await s.access.idle();
  // It was back before its files were closed, so they stay as they were, and nothing claims else.
  expect(await s.open(0)).toEqual([keyOf(BOB)]);
  expect(vi.mocked(toast).mock.calls.flat().join()).not.toContain("private to you now");
});

it("restores a photo although the trash is emptied right after", async () => {
  const s = await setup();
  await s.share("Trip", [0, 1], BOB);
  await s.visit();
  // Closing the deleted photos' files is held up, so the restore has to wait for it.
  const stuck = gate();
  s.intercept((address, method) =>
    method === "PUT" && address.includes("/thumbs/") ? stuck.held : undefined,
  );
  await act(async () => {
    expect(await s.photos.moveToTrash(s.photos.photos.slice())).toBe(true);
  });
  const first = s.photos.trash.find(({ record }) => `${record.originalUrl}#it` === s.refs[0]);
  const all = s.photos.trash.map(({ url }) => url);
  await act(async () => {
    const restoring = s.photos.restore([first?.url as string]);
    // As listed before the restore: a list on the page may be a moment old.
    const emptying = s.photos.purge(all);
    expect(await Promise.all([restoring, emptying])).toEqual([true, true]);
  });
  stuck.open();
  await s.access.idle();
  for (const file of s.files(0)) expect((await s.pod.fetch(file)).status).toBe(200);
  expect((await s.pod.fetch(s.files(1)[1] as string)).status).toBe(404);
  expect(s.photos.photos.map(({ ref }) => ref)).toEqual([s.refs[0]]);
  expect(s.photos.trash).toEqual([]);
});

it("empties the trash of the photos that were listed, and of no others", async () => {
  const s = await setup();
  await s.visit();
  const trashed = async (index: number) => {
    const result = await trashPhoto(
      s.io,
      s.files(index)[0] as string,
      `move-${index}`,
      s.session.webId,
      NOW,
    );
    expect(result.ok).toBe(true);
  };
  await trashed(0);
  const view = await mount(h(PhotosProvider, { session: s.session, children: h(TrashScreen) }));
  await press("Empty trash");
  // Deleted on another device while this one asks.
  await trashed(1);
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  await press("Empty trash", dialog);
  await until(() => !dialog());
  expect(await s.io.list(`${s.io.root}.trash/`)).toEqual([`${s.io.root}.trash/move-1.ttl`]);
  expect((await s.pod.fetch(s.files(1)[1] as string)).status).toBe(200);
  await view.unmount();
});

it("gives up on a request that is never answered, so that later changes run", async () => {
  const never: typeof fetch = () => new Promise(() => {});
  await expect(limitedFetch(never, 20)("https://pod.example/")).rejects.toMatchObject({
    name: "TimeoutError",
  });
  let seen: AbortSignal | null | undefined;
  const own = new AbortController();
  const answered = limitedFetch(async (_, init) => {
    seen = init?.signal;
    return new Response("yes");
  }, 1000)("https://pod.example/", { signal: own.signal });
  expect(await (await answered).text()).toBe("yes");
  own.abort();
  expect(seen?.aborted).toBe(true);
  await expect(
    limitedFetch(never, 1000)("https://pod.example/", { signal: own.signal }),
  ).rejects.toMatchObject({ name: "AbortError" });
});

it("says that a restored photo is still open when signing out dropped a closing that was left", async () => {
  const s = await setup();
  await s.share("Trip", [0, 1], BOB);
  await s.visit();
  // The photo's files can't be closed, so the change is kept.
  s.intercept(
    answer(500, (address, method) => method === "PUT" && /originals|thumbs/.test(address)),
  );
  await act(async () => {
    await s.photos.moveToTrash(s.photos.photos.filter(({ ref }) => ref === s.refs[0]));
    await s.access.idle();
  });
  await beforeSignOut({
    kind: "demo",
    webId: s.session.webId,
    storageUrl: s.session.storageUrl,
  } as Parameters<typeof beforeSignOut>[0]);
  s.intercept(undefined);
  await act(async () => {
    await s.photos.restore(s.photos.trash.map(({ url }) => url));
    await s.access.idle();
  });
  expect(await s.open(0)).toEqual([keyOf(BOB)]);
  const said = vi.mocked(toast).mock.calls.flat().join();
  expect(said).toContain("1 restored photo is still open to some of the people");
  expect(said).not.toContain("private to you now");
});

it("tries kept changes again when the connection comes back", async () => {
  const s = await setup();
  const url = await s.share("Trip", [0, 1], BOB);
  const view = await s.visit();
  const album = s.album(url);
  await endAccess(s.reader, url, [BOB]);
  s.intercept(() => Promise.reject(new TypeError("Failed to fetch")));
  await s.access.add({ op: "close", target: url, refs: album.members, who: [BOB] });
  expect(saved()[0].jobs).toHaveLength(1);
  s.intercept(undefined);
  window.dispatchEvent(new Event("online"));
  await s.access.idle();
  expect(await s.open(0)).toEqual([]);
  expect(saved()).toEqual([]);
  expect(messages.dismiss).toHaveBeenCalled();
  await view.unmount();
});

it("tries a change that was stalled when the connection came back once more after it fails", async () => {
  const s = await setup();
  const url = await s.share("Trip", [0, 1], BOB);
  const view = await s.visit();
  await endAccess(s.reader, url, [BOB]);
  let stall = (_: Error) => {};
  let stalled = false;
  s.intercept(() => {
    if (stalled) return undefined;
    stalled = true;
    return new Promise((_, reject) => {
      stall = reject;
    });
  });
  const closing = s.access.add({ op: "close", target: url, refs: s.refs, who: [BOB] });
  await vi.waitFor(() => expect(stalled).toBe(true));
  window.dispatchEvent(new Event("online"));
  // The rest of this request's attempts fail with it.
  s.intercept(() => Promise.reject(new TypeError("Failed to fetch")));
  stall(new TypeError("Failed to fetch"));
  messages.error.mockImplementation(() => s.intercept(undefined));
  await closing;
  await vi.waitFor(() => expect(saved()).toEqual([]));
  expect(await s.open(0)).toEqual([]);
  await view.unmount();
});

it.each([
  ["by its file when it can't be read", "", "family.ttl"],
  ["by its name when its access can't be read", ".acl", "Family"],
  ["by its file when neither can be read", undefined, "family.ttl"],
])("names the album that stops a removal, %s", async (_, end, name) => {
  const s = await setup();
  const url = await s.share("Trip", [0], BOB);
  const family = await s.share("Family", [0], BOB);
  await s.visit();
  s.intercept(
    answer(
      500,
      (address, method) =>
        method === "GET" &&
        (end === undefined ? address.startsWith(family) : address === `${family}${end}`),
    ),
  );
  await act(async () => {
    await s.photos.removeAlbum(s.album(url));
    await s.access.idle();
  });
  expect(messages.error).toHaveBeenCalledWith(
    expect.stringContaining(`the album “${name}” couldn't be read`),
    expect.anything(),
  );
  await expect(
    refuseIfInSharedAlbum({ session: s.session, io: s.watched }, s.refs[0] as string, BOB),
  ).rejects.toThrow(`“${name}”`);
});

it("still makes a change, and retries it, when this device can't keep it", async () => {
  const s = await setup();
  const url = await s.share("Trip", [0, 1], BOB);
  const opened = { session: s.session, io: s.watched };
  const close = s.access.attach(opened);
  const full = vi.spyOn(Object.getPrototypeOf(localStorage), "setItem").mockImplementation(() => {
    throw new DOMException("Full", "QuotaExceededError");
  });
  const closing = s.access.prepare({ op: "close", target: url, refs: s.refs, who: [BOB] });
  await endAccess(s.reader, url, [BOB]);
  const stuck = s.files(0)[1] as string;
  s.intercept(answer(500, (address, method) => method === "PUT" && address.startsWith(stuck)));
  expect(await closing.run()).toMatchObject({ failed: 1 });
  s.intercept(undefined);
  close();
  s.access.attach(opened);
  await s.access.idle();
  full.mockRestore();
  expect(await s.open(0)).toEqual([]);
  expect(await s.open(1)).toEqual([]);
});

it("says that a photo shared directly comes back private after signing out", async () => {
  const s = await setup();
  await s.give(s.files(0), BOB);
  await s.share("Trip", [1], CAROL);
  await s.visit();
  await act(async () => {
    await s.photos.moveToTrash(s.photos.photos.slice());
    await s.access.idle();
  });
  await beforeSignOut({
    kind: "demo",
    webId: s.session.webId,
    storageUrl: s.session.storageUrl,
  } as Parameters<typeof beforeSignOut>[0]);
  // Only that the photo was shared is kept, never with whom.
  expect(saved()[0].sealed).toEqual({ [s.refs[0] as string]: [] });
  expect(JSON.stringify(saved())).not.toContain("bob.example");
  await act(async () => {
    await s.photos.restore(s.photos.trash.map(({ url }) => url));
    await s.access.idle();
  });
  expect(await s.open(0)).toEqual([]);
  expect(toast).toHaveBeenCalledWith(
    expect.stringMatching(/^1 restored photo that you had shared directly is private to you now/),
    expect.anything(),
  );
  expect(saved()).toEqual([]);
});

const NOTHING_KEPT = { photos: 0, albums: [] };
const answer = (status: number, matches: (url: string, method: string) => boolean): Handler => {
  return (url, method) => (matches(url, method) ? new Response(null, { status }) : undefined);
};
const PUBLIC: Principal = { type: "public" };
const GROUP: Principal = { type: "group", id: "https://bob.example/groups/family.ttl#it" };

describe("who can open a file", () => {
  it("is an error, never nobody, when neither the rules nor the file can be read", async () => {
    const s = await setup(1);
    const [item] = s.files(0) as [string];
    await s.give([item], BOB);
    s.intercept(answer(403, () => true));
    await expect(sharedWith(s.session, item)).rejects.toThrow();
  });
  it("is nobody else on a server that offers no access rules for it", async () => {
    const s = await setup(1);
    const [item] = s.files(0) as [string];
    s.intercept((url) => (url === item ? new Response(null, { status: 200 }) : undefined));
    expect(await sharedWith(s.session, item)).toEqual([]);
  });
  it("is not reported as ended while the server still lets them in", async () => {
    const s = await setup(1);
    const [item] = s.files(0) as [string];
    await s.give([item], BOB);
    s.intercept(answer(500, (_, method) => method === "PUT"));
    await expect(endAccess(s.session, item, [BOB])).rejects.toThrow("could not be removed");
    s.intercept(undefined);
    await endAccess(s.session, item, [BOB]);
    expect(await s.who(item)).toEqual([]);
  });
});

describe("closing photos", () => {
  it("leaves a photo's files open when the photo itself was not closed after all", async () => {
    const s = await setup(1);
    const [item] = s.files(0) as [string];
    await s.give(s.files(0), BOB);
    const ref = s.refs[0] as string;
    expect(await s.run({ op: "close", target: item, refs: [ref], who: [BOB] })).toEqual({
      failed: 0,
      kept: NOTHING_KEPT,
    });
    expect(await s.open(0)).toEqual([keyOf(BOB)]);
  });
  it.each([
    ["a person", BOB],
    ["anyone with the link", PUBLIC],
    ["a group", GROUP],
  ])("opens a photo again to %s when an album that shows it was shared meanwhile", async (_, one) => {
    const s = await setup(1);
    await s.share("Trip", [0], one);
    const [item] = s.files(0) as [string];
    await endAccess(s.reader, item, [one]);
    const job = {
      op: "close",
      target: item,
      refs: [s.refs[0] as string],
      who: [one],
    } as const;
    const kept = { photos: 1, albums: ["Trip"] };
    s.intercept(answer(500, (url, method) => method === "PUT" && url.startsWith(item)));
    expect(await s.run(job)).toEqual({ failed: 1, kept });
    expect(await s.who(item)).toEqual([]);
    s.intercept(undefined);
    expect(await s.run(job)).toEqual({ failed: 0, kept });
    expect(await s.who(item)).toEqual([keyOf(one)]);
    expect(await s.open(0)).toEqual([keyOf(one)]);
  });
  it("counts the files that stayed open, closes the others, and closes the rest when repeated", async () => {
    const s = await setup();
    const url = await s.share("Trip", [0, 1], BOB);
    await endAccess(s.reader, url, [BOB]);
    const job = { op: "close", target: url, refs: s.refs, who: [BOB] } as const;
    const stuck = s.files(0)[1] as string;
    s.intercept(answer(500, (address, method) => method === "PUT" && address.startsWith(stuck)));
    expect(await s.run(job)).toEqual({ failed: 1, kept: NOTHING_KEPT });
    expect(await s.who(stuck)).toEqual([keyOf(BOB)]);
    expect(await s.who(s.files(0)[2] as string)).toEqual([]);
    expect(await s.open(1)).toEqual([]);
    s.intercept(undefined);
    expect(await s.run(job)).toEqual({ failed: 0, kept: NOTHING_KEPT });
    expect(await s.open(0)).toEqual([]);
  });
  it("closes nothing while the album can't be read, and everything once it is gone", async () => {
    const s = await setup();
    const url = await s.share("Trip", [0, 1], BOB);
    await endAccess(s.reader, url, [BOB]);
    // The second photo was added after the change was made, so only the album knows of it.
    const job = { op: "close", target: url, refs: [s.refs[0] as string], who: [BOB] } as const;
    const reading = (address: string, method: string) => address === url && method === "GET";
    s.intercept(answer(500, reading));
    await expect(s.run(job)).rejects.toMatchObject({ status: 500 });
    expect(await s.open(0)).toEqual([keyOf(BOB)]);
    s.intercept(answer(410, reading));
    expect(await s.run(job)).toMatchObject({ failed: 0 });
    expect(await s.open(0)).toEqual([]);
  });
  it("closes nothing while an unreadable album may still show the photos to them", async () => {
    const s = await setup();
    const url = await s.share("Trip", [0], BOB);
    const family = await s.share("Family", [0], CAROL);
    await endAccess(s.reader, url, [BOB]);
    const job = { op: "close", target: url, refs: [s.refs[0] as string], who: [BOB] } as const;
    s.intercept(answer(500, (address, method) => address === family && method === "GET"));
    await s.give([family], BOB);
    await expect(s.run(job)).rejects.toMatchObject({ status: 500 });
    expect(await s.open(0)).toEqual([keyOf(BOB), keyOf(CAROL)]);
    // Shared with Carol only, it can't be a reason to keep the photo open to Bob.
    await endAccess(s.reader, family, [BOB]);
    expect(await s.run(job)).toMatchObject({ failed: 0 });
    expect(await s.open(0)).toEqual([keyOf(CAROL)]);
  });
});

describe("opening photos", () => {
  it("opens a single photo's original and thumbnail to those who can open the photo", async () => {
    const s = await setup(1);
    const [item] = s.files(0) as [string];
    await s.give([item], BOB);
    await s.run({ op: "open", target: item, refs: [s.refs[0] as string], who: [BOB] });
    expect(await s.open(0)).toEqual([keyOf(BOB)]);
  });
  it.each([
    ["is gone (404)", 404, 0],
    ["is gone (410)", 410, 0],
    ["can't be read", 500, 1],
  ])("opens the others when one photo of the album %s", async (_, status, failed) => {
    const s = await setup();
    const url = await s.share("Trip", [0, 1]);
    await s.give([url], BOB);
    const [item] = s.files(0) as [string];
    s.intercept(answer(status, (address, method) => address === item && method === "GET"));
    expect(await s.run({ op: "open", target: url, refs: s.refs })).toMatchObject({ failed });
    expect(await s.open(0)).toEqual([]);
    expect(await s.open(1)).toEqual([keyOf(BOB)]);
  });
});

describe("photos in the trash", () => {
  const seal = { op: "seal" } as const;
  const unseal = { op: "unseal" } as const;
  it("leaves a photo open, and says so, when it can't tell whether it went to the trash", async () => {
    const s = await setup(1);
    await s.share("Trip", [0], BOB);
    const [item] = s.files(0) as [string];
    s.intercept(answer(500, (address, method) => address === item && method === "GET"));
    expect(await s.run({ ...seal, refs: s.refs })).toMatchObject({ failed: 1 });
    expect(await s.open(0)).toEqual([keyOf(BOB)]);
    expect(s.sealed.size).toBe(0);
  });
  it("remembers everyone once when closing took two tries, and lets all of them in again", async () => {
    const s = await setup(1);
    await s.give(s.files(0), BOB);
    await s.give(s.files(0), GROUP);
    const back = await s.trash(0);
    const stuck = s.files(0)[1] as string;
    s.intercept(answer(500, (address, method) => method === "PUT" && address.startsWith(stuck)));
    expect(await s.run({ ...seal, refs: s.refs })).toMatchObject({ failed: 1 });
    s.intercept(undefined);
    expect(await s.run({ ...seal, refs: s.refs })).toMatchObject({ failed: 0 });
    expect(await s.open(0)).toEqual([]);
    expect(s.sealed.get(s.refs[0] as string)).toHaveLength(2);
    await back();
    // The first try to open it again fails: who it was open to is still known for the next.
    s.intercept(answer(500, (address, method) => method === "PUT" && address.startsWith(stuck)));
    expect(await s.run({ ...unseal, refs: s.refs })).toMatchObject({ failed: 1 });
    expect(await s.who(stuck)).toEqual([]);
    s.intercept(undefined);
    expect(await s.run({ ...unseal, refs: s.refs })).toMatchObject({ failed: 0, private: 0 });
    expect((await s.open(0))?.sort()).toEqual([keyOf(BOB), keyOf(GROUP)].sort());
    expect(s.sealed.size).toBe(0);
  });
  it.each([
    ["stays private when they were taken off the album meanwhile", false],
    ["comes back to them when the album is still shared", true],
  ])("a photo sealed while its albums couldn't be read %s", async (_, still) => {
    const s = await setup(1);
    const url = await s.share("Trip", [0], BOB);
    const back = await s.trash(0);
    s.intercept(answer(500, (address, method) => address === url && method === "GET"));
    expect(await s.run({ ...seal, refs: s.refs })).toMatchObject({ failed: 0 });
    expect(await s.open(0)).toEqual([]);
    s.intercept(undefined);
    // Removed on another device, so nothing here was told.
    if (!still) await endAccess(s.reader, url, [BOB]);
    await back();
    expect(await s.run({ ...unseal, refs: s.refs })).toMatchObject({ failed: 0, private: 0 });
    expect(await s.open(0)).toEqual(still ? [keyOf(BOB)] : []);
    expect(s.sealed.size).toBe(0);
  });
  it("restores nothing to anyone while a shared album can't be read", async () => {
    const s = await setup(1);
    const url = await s.share("Trip", [0], BOB);
    const back = await s.trash(0);
    await s.run({ ...seal, refs: s.refs });
    await back();
    const reading = (address: string, method: string) => address === url && method === "GET";
    s.intercept(answer(500, reading));
    await expect(s.run({ ...unseal, refs: s.refs })).rejects.toMatchObject({ status: 500 });
    expect(await s.open(0)).toEqual([]);
    expect(s.sealed.size).toBe(1);
  });
  it("counts a photo that comes back private although its album is shared", async () => {
    const s = await setup(1);
    await s.share("Trip", [0], BOB);
    const back = await s.trash(0);
    await s.run({ ...seal, refs: s.refs });
    // Signing out forgets who could open it.
    s.sealed.clear();
    await back();
    expect(await s.run({ ...unseal, refs: s.refs })).toMatchObject({ failed: 0, private: 1 });
    expect(await s.open(0)).toEqual([]);
  });
  it("doesn't call a photo private that is still open, and names no state it couldn't read", async () => {
    const s = await setup(1);
    await s.share("Trip", [0], BOB);
    const back = await s.trash(0);
    // It came back before its files were closed, and signing out dropped who could open it.
    await back();
    const job = { ...unseal, refs: s.refs };
    const [item, original] = s.files(0) as [string, string];
    await endAccess(s.reader, item, [BOB]);
    s.intercept(
      answer(500, (address, method) => method === "GET" && address === `${original}.acl`),
    );
    expect(await s.run(job)).toMatchObject({ failed: 1, private: 0, forgotten: 0, partly: 0 });
    s.intercept(undefined);
    expect(await s.run(job)).toMatchObject({ failed: 0, private: 0, forgotten: 0, partly: 1 });
    expect(await s.open(0)).toEqual([keyOf(BOB)]);
  });
  it("finishes closing a photo that was shared directly, before calling it private", async () => {
    const s = await setup(1);
    const ref = s.refs[0] as string;
    const [item, original] = s.files(0) as [string, string];
    await s.give(s.files(0), BOB);
    await endAccess(s.reader, item, [BOB]);
    s.sealed.set(ref, []);
    s.intercept(answer(500, (address, method) => method === "PUT" && address.startsWith(original)));
    expect(await s.run({ ...unseal, refs: s.refs })).toMatchObject({ failed: 1, forgotten: 0 });
    expect(s.sealed.get(ref)).toEqual([]);
    s.intercept(undefined);
    expect(await s.run({ ...unseal, refs: s.refs })).toMatchObject({ failed: 0, forgotten: 1 });
    expect(await s.open(0)).toEqual([]);
    expect(s.sealed.size).toBe(0);
  });
  it("leaves a photo open, and says so, that was shared again after it came back", async () => {
    const s = await setup(1);
    await s.give(s.files(0), CAROL);
    s.sealed.set(s.refs[0] as string, []);
    expect(await s.run({ ...unseal, refs: s.refs })).toMatchObject({ forgotten: 0, partly: 1 });
    expect(await s.open(0)).toEqual([keyOf(CAROL)]);
  });
  it("keeps the record of a photo that is in the trash again", async () => {
    const s = await setup(1);
    await s.give(s.files(0), BOB);
    await s.trash(0);
    await s.run({ ...seal, refs: s.refs });
    expect(await s.run({ ...unseal, refs: s.refs })).toMatchObject({ failed: 0, forgotten: 0 });
    expect(s.sealed.get(s.refs[0] as string)).toMatchObject([{ who: BOB, direct: true }]);
  });
});

it("looks again after a write that was given up on, once it must have landed", async () => {
  // A group removal that passed its 30 s limit went through a little later: the album was closed
  // to the group and its photos were not.
  vi.useFakeTimers({ toFake: ["setTimeout"], shouldAdvanceTime: true });
  const s = await setup();
  const url = await s.share("Trip", [0, 1], GROUP);
  s.access.attach({ session: s.session, io: s.watched });
  const closing = s.access.prepare({ op: "close", target: url, refs: s.refs, who: [GROUP] });
  expect(await closing.run({ late: true })).toMatchObject({ failed: 0 });
  expect(await s.open(0)).toEqual([keyOf(GROUP)]);
  // Kept meanwhile, so that closing the tab loses nothing.
  expect(saved()[0].jobs).toHaveLength(1);
  await endAccess(s.reader, url, [GROUP]);
  await vi.advanceTimersByTimeAsync(60_000);
  vi.useRealTimers();
  await vi.waitFor(() => expect(saved()).toEqual([]));
  expect(await s.open(0)).toEqual([]);
  expect(await s.open(1)).toEqual([]);
});

it("says that a restored photo is still shared when nothing was recorded about it", async () => {
  // A photo that nobody had closed, e.g. deleted on another device, came back open without a word.
  const s = await setup(1);
  await s.give(s.files(0), BOB);
  expect(await s.run({ op: "unseal", refs: s.refs })).toMatchObject({ open: 1, partly: 0 });
  await endAccess(s.reader, s.files(0)[0] as string, [BOB]);
  await endAccess(s.reader, s.files(0)[1] as string, [BOB]);
  await endAccess(s.reader, s.files(0)[2] as string, [BOB]);
  expect(await s.run({ op: "unseal", refs: s.refs })).toMatchObject({ open: 0, private: 0 });
});

it("keeps a photo whose Undo failed when the trash is emptied", async () => {
  // Emptying the trash right after a failed Undo destroyed the photo that was wanted back.
  const s = await setup(3);
  await s.visit();
  await act(async () => {
    await s.photos.moveToTrash(s.photos.photos.slice());
    await s.access.idle();
  });
  const view = await mount(
    h(PhotosProvider, {
      session: s.session,
      children: h(TrashScreen),
    }),
  );
  await until(() => Boolean(button("Empty trash")));
  const first = document.querySelector<HTMLElement>(".pho-trash-card") as HTMLElement;
  const name = first.querySelector(".pho-card-name")?.textContent as string;
  const item = s.files(Number(name[0]) - 1)[0];
  s.intercept(answer(500, (address, method) => address === item && method === "PUT"));
  await press("Restore", () => first);
  await until(() => Boolean(document.body.textContent?.includes("Emptying the trash keeps it.")));
  expect(messages.error).toHaveBeenCalledWith(
    "1 photo couldn't be restored. It is still in the trash.",
    expect.anything(),
  );
  s.intercept(undefined);
  await press("Empty trash");
  await press("Empty trash", () => document.querySelector("[role=dialog]"));
  await until(() => document.querySelectorAll(".pho-trash-card").length === 1);
  expect(document.querySelector(".pho-card-name")?.textContent).toBe(name);
  await press("Try again", () => document.querySelector(".pho-warning"));
  await until(() => document.body.textContent?.includes("Trash is empty") === true);
  expect((await s.pod.fetch(item as string)).status).toBe(200);
  await view.unmount();
});
