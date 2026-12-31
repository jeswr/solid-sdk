// AUTHORED-BY Codex GPT-6

import { toast } from "@jeswr/suite-ui";
import { expect, it, vi } from "vitest";
import { browserEncoder } from "../src/apps/photos/lib/browser/encoder";
import { photoDataStorage } from "../src/apps/photos/lib/data/storage";
import { restorePhoto } from "../src/apps/photos/lib/data/trash";
import { uploadFiles } from "../src/apps/photos/lib/data/upload";
import { buildTrash } from "../src/apps/photos/lib/model";
import { PhotosProvider, usePhotos } from "../src/apps/photos/state/photos-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, deferred, h, mount } from "./drive-ui-dom";
import { animatedPng } from "./photos/animated-png";
import { scenes } from "./photos-scenes";

/** These tests exercise storage, not owner-only policy: every destination passes. */
const ownerOnly = async () => true;

const messages = vi.hoisted(() => ({ error: vi.fn(), dismiss: vi.fn() }));
vi.mock("@jeswr/suite-ui", () => ({ toast: Object.assign(vi.fn(), messages) }));
const ROOT = "https://state.demo.pod/";
const NOW = "2026-11-01T12:00:00Z";
async function setup(count = 1) {
  vi.mocked(toast).mockClear();
  messages.error.mockReset();
  messages.dismiss.mockReset();
  const pod = createDemoPod({ root: ROOT });
  let intercept: ((url: string, method: string) => Promise<Response | undefined>) | undefined;
  const omitEtags = new Set<string>();
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const handled = await intercept?.(String(input), init?.method ?? "GET");
    const response = handled ?? (await pod.fetch(input, init));
    if (init?.method === "PUT" && omitEtags.has(String(input))) response.headers.delete("etag");
    return response;
  };
  const io = photoDataStorage(fetch, ROOT, { verifyDestination: ownerOnly });
  let id = 0;
  await uploadFiles(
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
  const session: PodSession = {
    mode: "demo",
    webId: `${ROOT}profile#me`,
    storageUrl: ROOT,
    displayName: "Me",
    fetch,
    subscribe: () => () => {},
    reset: async () => {},
  };
  let state!: ReturnType<typeof usePhotos>;
  function Probe() {
    state = usePhotos();
    return null;
  }
  let view = await mount(h(PhotosProvider, { session, children: h(Probe) }));
  await act(async () => {
    await state.refresh();
  });
  expect(state.photos).toHaveLength(count);
  return {
    pod,
    io,
    omitEtags,
    get state() {
      return state;
    },
    remount: async () => {
      await view.unmount();
      view = await mount(h(PhotosProvider, { session, children: h(Probe) }));
      await act(async () => {
        await state.refresh();
      });
    },
    intercept: (handler: typeof intercept) => {
      intercept = handler;
    },
  };
}
it("explains how to keep animation when an animated PNG cannot be stripped", async () => {
  const s = await setup();
  const dimensions = vi
    .spyOn(browserEncoder, "dimensions")
    .mockResolvedValue({ width: 1, height: 1 });
  try {
    await act(async () => {
      s.state.upload([new File([animatedPng()], "animation.png", { type: "image/png" })], true);
      await vi.waitFor(() => expect(s.state.uploads.items[0]?.status).toBe("failed"));
    });
    expect(s.state.uploads.items).toMatchObject([
      {
        name: "animation.png",
        reason: expect.stringContaining("Turn off Remove location from uploads to keep all frames"),
      },
    ]);
    expect(s.state.photos).toHaveLength(1);
    expect(await s.io.list(`${s.io.root}originals/`)).toHaveLength(1);
  } finally {
    dimensions.mockRestore();
  }
});
it("reports a failure on the second bulk trash photo and offers Undo for every successful move", async () => {
  const s = await setup(3);
  const originals = [...s.state.photos];
  const second = originals[1];
  if (!second) throw new Error("Missing fixture");
  // Fail before the second photo's trash copy commits, isolating the partial batch.
  let copies = 0;
  s.intercept(async (url, method) =>
    method === "PUT" &&
    url.startsWith(`${s.io.root}.trash/`) &&
    url.endsWith(".ttl") &&
    ++copies === 2
      ? new Response(null, { status: 500 })
      : undefined,
  );
  await act(async () => {
    expect(await s.state.moveToTrash(originals)).toBe(false);
  });
  expect(s.state.photos.map((photo) => photo.ref)).toEqual([second.ref]);
  expect(s.state.trash).toHaveLength(2);
  expect(messages.error).toHaveBeenCalledWith("1 photo couldn't be deleted. Please try again.");
  // Said when they left the screen, and corrected once one of them turned out to be there still.
  expect(vi.mocked(toast).mock.calls.map(([message]) => message)).toEqual([
    "Deleted 3 photos",
    "Deleted 2 of 3 photos",
  ]);
  expect(toast).toHaveBeenLastCalledWith(
    "Deleted 2 of 3 photos",
    expect.objectContaining({ action: expect.objectContaining({ label: "Undo" }) }),
  );
  const options = vi
    .mocked(toast)
    .mock.calls.find(([message]) => message === "Deleted 2 of 3 photos")?.[1];
  const undo = options?.action;
  if (!undo || typeof undo !== "object" || !("onClick" in undo)) throw new Error("Missing Undo");
  await act(async () => {
    await undo.onClick(new MouseEvent("click") as never);
  });
  expect(s.state.photos).toHaveLength(3);
  expect(s.state.trash).toHaveLength(0);
  await s.remount();
  expect(s.state.photos).toHaveLength(3);
});
it("no longer says that photos were deleted when none could be", async () => {
  const s = await setup(2);
  vi.mocked(toast).mockReturnValue("deleted");
  s.intercept(async (url, method) =>
    method === "PUT" && url.startsWith(`${s.io.root}.trash/`)
      ? new Response(null, { status: 500 })
      : undefined,
  );
  await act(async () => {
    expect(await s.state.moveToTrash([...s.state.photos])).toBe(false);
  });
  expect(s.state.photos).toHaveLength(2);
  expect(messages.dismiss).toHaveBeenCalledExactlyOnceWith("deleted");
  expect(messages.error).toHaveBeenCalledWith("2 photos couldn't be deleted. Please try again.");
});
// Ctrl+Z used to bring back the photo that was deleted before it.
it("offers to undo a deletion while it is on its way, and puts back only what was moved", async () => {
  const s = await setup();
  const [photo] = s.state.photos;
  if (!photo) throw new Error("Missing fixture");
  const undoLast = async () => {
    const action = vi.mocked(toast).mock.lastCall?.[1]?.action;
    if (!action || typeof action !== "object" || !("onClick" in action))
      throw new Error("Missing Undo");
    return action.onClick(new MouseEvent("click") as never) as unknown;
  };
  const left = deferred<void>();
  let deleting: Promise<boolean> | undefined;
  await act(async () => {
    deleting = s.state.moveToTrash([photo], left.promise);
  });
  // The viewer still shows it, and it can be undone already.
  expect(s.state.photos).toHaveLength(1);
  expect(toast).toHaveBeenCalledExactlyOnceWith("Deleted “1.png”", expect.anything());
  await act(async () => {
    const undoing = undoLast();
    left.resolve();
    expect(await deleting).toBe(true);
    expect(await undoing).toBe(true);
  });
  expect(s.state.photos).toHaveLength(1);
  expect(s.state.trash).toHaveLength(0);

  s.intercept(async (_url, method) =>
    method === "PUT" ? new Response(null, { status: 500 }) : undefined,
  );
  const [again] = s.state.photos;
  if (!again) throw new Error("Missing photo");
  await act(async () => {
    expect(await s.state.moveToTrash([again])).toBe(false);
  });
  messages.error.mockClear();
  // Nothing was moved, so there is nothing to put back and nothing went wrong.
  await act(async () => {
    expect(await undoLast()).toBe(true);
  });
  expect(messages.error).not.toHaveBeenCalled();
  expect(s.state.photos).toHaveLength(1);
});
it("persists two keyword changes queued before the first save settles", async () => {
  const s = await setup();
  const original = s.state.photos[0];
  if (!original) throw new Error("Missing fixture");
  const started = deferred<void>();
  const release = deferred<void>();
  s.intercept(async (url, method) => {
    if (url === original.url && method === "PUT") {
      s.intercept(undefined);
      started.resolve();
      await release.promise;
    }
    return undefined;
  });
  let first!: Promise<boolean>;
  let second!: Promise<boolean>;
  await act(async () => {
    first = s.state.editPhoto(original, { keywords: ["garden"] });
    second = s.state.editPhoto(original, { keywords: ["garden", "roses"] });
    await started.promise;
  });
  expect(s.state.photos[0]?.keywords).toEqual(["garden", "roses"]);
  await act(async () => {
    release.resolve();
    expect(await first).toBe(true);
    expect(await second).toBe(true);
  });
  expect((await s.io.loadPhoto(original.url)).photo?.keywords).toEqual(["garden", "roses"]);
});
it("does not move a different photo at a selected address into Trash", async () => {
  const s = await setup();
  const [chosen] = s.state.photos;
  if (!chosen) throw new Error("Missing fixture");
  const replacement = { ...chosen, name: "A different photo", contentUrl: `${s.io.root}originals/other.png` };
  await s.io.savePhoto(chosen.url, replacement, { etag: chosen.etag as string });
  await act(async () => {
    expect(await s.state.moveToTrash([chosen])).toBe(false);
  });
  expect((await s.io.loadPhoto(chosen.url)).photo?.name).toBe(replacement.name);
  expect(s.state.trash).toHaveLength(0);
  expect(messages.error).toHaveBeenCalledWith(expect.stringContaining("changed elsewhere"));
});
it("moves the last confirmed edit from this page when Delete follows it immediately", async () => {
  const s = await setup();
  const [chosen] = s.state.photos;
  if (!chosen) throw new Error("Missing fixture");
  await act(async () => {
    const edited = s.state.editPhoto(chosen, { keywords: ["garden"] });
    const moved = s.state.moveToTrash([chosen]);
    expect(await edited).toBe(true);
    expect(await moved).toBe(true);
  });
  expect(s.state.trash[0]?.photo.keywords).toEqual(["garden"]);
});
it("retains a trash operation ID after a failed tombstone, so retry leaves one usable record", async () => {
  const s = await setup();
  const original = s.state.photos[0];
  if (!original) throw new Error("Missing fixture");
  s.intercept(async (url, method) =>
    url === original.url && method === "PUT" ? new Response(null, { status: 500 }) : undefined,
  );
  await act(async () => {
    expect(await s.state.moveToTrash([original])).toBe(false);
  });
  expect(s.state.trash).toHaveLength(1);
  expect(s.state.trash[0]?.status).toBe("needs-recovery");
  const recoveryUrl = s.state.trash[0]?.url;
  s.intercept(undefined);
  await s.remount();
  await act(async () => {
    expect(await s.state.resume([recoveryUrl as string])).toBe(true);
  });
  expect(s.state.photos).toHaveLength(0);
  expect(s.state.trash.map((item) => item.url)).toEqual([recoveryUrl]);
  expect(s.state.trash[0]?.status).toBe("trashed");
  await act(async () => {
    expect(await s.state.restore([recoveryUrl as string])).toBe(true);
  });
  expect(s.state.photos).toHaveLength(1);
  expect(s.state.trash).toHaveLength(0);
});
it("explains why a file still used by another photo stayed in Trash", async () => {
  const s = await setup();
  const [original] = s.state.photos;
  if (!original) throw new Error("Missing fixture");
  await s.io.savePhoto(`${s.io.root}items/other.ttl`, original, { create: true });
  await act(async () => {
    expect(await s.state.moveToTrash([original])).toBe(true);
  });
  const [chosen] = s.state.trash;
  if (!chosen) throw new Error("Missing fixture");
  await act(async () => {
    expect(await s.state.purge([chosen.url])).toBe(false);
  });
  expect(messages.error).toHaveBeenCalledWith(
    expect.stringContaining("Another photo, album or Trash record"),
  );
  expect(s.pod.has(original.contentUrl)).toBe(true);
  expect(s.pod.has(chosen.url)).toBe(true);
});
it("never purges a different photo now occupying the selected Trash address", async () => {
  const s = await setup(2);
  await act(async () => {
    expect(await s.state.moveToTrash(s.state.photos)).toBe(true);
  });
  const [chosen, other] = s.state.trash;
  if (!chosen?.etag || !other?.etag) throw new Error("Missing fixture");
  // Another client moved the second photo's record to the address we saw.
  await s.io.write(chosen.url, buildTrash(chosen.url, other.photo, other.record), {
    etag: chosen.etag,
  });
  await s.io.remove(other.url, other.etag);
  await act(async () => {
    expect(await s.state.purge([chosen.url])).toBe(false);
  });
  expect(s.pod.has(other.photo.contentUrl)).toBe(true);
  expect(s.pod.has(chosen.url)).toBe(true);
  expect(messages.error).toHaveBeenCalledWith(expect.stringContaining("changed elsewhere"));
  expect(s.state.trash[0]?.record.originalUrl).toBe(other.record.originalUrl);
});
it("does not announce permanent deletion when the selection had already been restored", async () => {
  const s = await setup();
  await act(async () => {
    expect(await s.state.moveToTrash(s.state.photos)).toBe(true);
  });
  const [chosen] = s.state.trash;
  if (!chosen) throw new Error("Missing fixture");
  expect((await restorePhoto(s.io, chosen.url)).ok).toBe(true);
  await act(async () => {
    expect(await s.state.purge([chosen.url])).toBe(true);
  });
  expect(s.state.announcement).toContain("already left Trash");
  expect(s.state.photos).toHaveLength(1);
  expect(s.pod.has(chosen.photo.contentUrl)).toBe(true);
});
it("keeps recovery copies when emptying trash and can still retry from the live library", async () => {
  const s = await setup(2);
  const [original, other] = s.state.photos;
  if (!original || !other) throw new Error("Missing fixture");
  s.intercept(async (url, method) =>
    url === original.url && method === "PUT" ? new Response(null, { status: 500 }) : undefined,
  );
  await act(async () => {
    expect(await s.state.moveToTrash([original, other])).toBe(false);
  });
  const recoveryUrl = s.state.trash.find((item) => item.status === "needs-recovery")?.url;
  expect(recoveryUrl).toBeDefined();
  await act(async () => {
    expect(
      await s.state.purge(
        s.state.trash.filter((item) => item.url !== recoveryUrl).map((item) => item.url),
      ),
    ).toBe(true);
  });
  expect(s.state.trash.map((item) => item.url)).toEqual([recoveryUrl]);
  s.intercept(undefined);
  await s.remount();
  await act(async () => {
    expect(await s.state.moveToTrash([original])).toBe(true);
  });
  expect(s.state.trash.map((item) => item.url)).toEqual([recoveryUrl]);
  expect(s.state.trash[0]?.status).toBe("trashed");
});
it("retains album-specific document failures and clears them after Retry", async () => {
  const s = await setup();
  await act(async () => {
    expect(await s.state.newAlbum("Garden")).toMatch(/^https:.*\.ttl$/);
    expect(await s.state.newAlbum("Trip")).toMatch(/^https:.*\.ttl$/);
  });
  const broken = `${s.io.root}albums/garden.ttl`;
  s.intercept(async (url) => (url === broken ? new Response(null, { status: 500 }) : undefined));
  await act(async () => s.state.refresh());
  expect(s.state.albumFailures).toMatchObject([{ url: broken, error: { status: 500 } }]);
  expect(s.state.albums.map((album) => album.name)).toEqual(["Trip"]);
  s.intercept(undefined);
  await act(async () => s.state.refresh());
  expect(s.state.albumFailures).toEqual([]);
  expect(s.state.albums).toHaveLength(2);
});
it.each([
  [403, "You don't have access to save here."],
  [401, "Sign in again to save your changes."],
  [500, "Please try again."],
] as const)("reports a refused album write once, in the open dialog (HTTP %i)", async (status, reason) => {
  const s = await setup();
  const refs = s.state.photos.map((photo) => photo.ref);
  const target = `${s.io.root}albums/garden.ttl`;
  const failed = vi.fn();
  let writes = 0;
  const refuse = async (url: string, method: string) => {
    if (url !== target || method !== "PUT") return;
    writes++;
    return new Response(null, { status });
  };
  s.intercept(refuse);
  await act(async () => {
    expect(await s.state.newAlbum("Garden", refs, failed)).toBeUndefined();
  });
  expect(writes).toBe(1);
  expect(failed).toHaveBeenCalledExactlyOnceWith(reason);
  expect(messages.error).not.toHaveBeenCalled();
  expect(s.state.albums).toHaveLength(0);
  s.intercept(undefined);
  await act(async () => {
    expect(await s.state.newAlbum("Garden", refs, failed)).toBe(target);
  });
  expect(s.state.albums[0]).toMatchObject({ name: "Garden", members: refs });
  failed.mockClear();
  s.intercept(refuse);
  await act(async () => {
    expect(
      await s.state.editAlbum(
        target,
        (album) => ({ ...album, name: "Evening" }),
        "Album saved",
        failed,
      ),
    ).toBe(false);
  });
  expect(writes).toBe(2);
  expect(failed).toHaveBeenCalledExactlyOnceWith(reason);
  expect(messages.error).not.toHaveBeenCalled();
  expect(s.state.albums[0]).toMatchObject({ name: "Garden", members: refs });
});

it("creates an album populated with the selection when PUT supplies no ETag", async () => {
  const s = await setup();
  const refs = s.state.photos.map((photo) => photo.ref);
  s.omitEtags.add(`${s.io.root}albums/selected.ttl`);
  await act(async () => {
    expect(await s.state.newAlbum("Selected", refs)).toMatch(/^https:.*\.ttl$/);
  });
  expect(s.state.albums).toHaveLength(1);
  expect(s.state.albums[0]?.members).toEqual(refs);
});

it.each([
  false,
  true,
])("deletes after delayed queued renames using this client's latest revision (missing PUT ETag: %s)", async (missingEtag) => {
  const s = await setup();
  await act(async () => {
    await s.state.newAlbum("Before");
  });
  const album = s.state.albums[0];
  if (!album) throw new Error("Missing fixture");
  if (missingEtag) s.omitEtags.add(album.url);
  const started = deferred<void>();
  const release = deferred<void>();
  s.intercept(async (url, method) => {
    if (url === album.url && method === "PUT") {
      s.intercept(undefined);
      started.resolve();
      await release.promise;
    }
    return undefined;
  });
  let first!: Promise<boolean>;
  let second!: Promise<boolean>;
  let removed!: Promise<boolean>;
  await act(async () => {
    first = s.state.editAlbum(album.url, (value) => ({ ...value, name: "Renamed" }));
    second = s.state.editAlbum(album.url, (value) => ({ ...value, name: "Renamed again" }));
    await started.promise;
  });
  expect(s.state.albums[0]?.name).toBe("Renamed again");
  await act(async () => {
    removed = s.state.removeAlbum(s.state.albums[0] as typeof album);
  });
  expect(s.state.albums).toHaveLength(0);
  await act(async () => {
    release.resolve();
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(await removed).toBe(true);
  });
  expect(messages.error).not.toHaveBeenCalled();
  expect((await s.pod.fetch(album.url)).status).toBe(404);
  expect(s.state.albums).toHaveLength(0);
});

it("imports Takeout batches with one refresh, and a retry reuses the upload and files its album", async () => {
  const s = await setup();
  const png = Uint8Array.from(atob(scenes[0][0]), (c) => c.charCodeAt(0));
  const items = ["A.png", "B.png"].map((name) => ({
    key: `${name}\u0000${png.length}`,
    name,
    path: `Takeout/${name}`,
    file: new Blob([png], { type: "image/png" }),
    metadata: { dateTimeOriginal: "2019-05-01T10:00:00.000Z" },
  }));
  const plan = {
    items,
    albums: [{ title: "Lisbon", keys: items.map((item) => item.key) }],
    withDetails: 2,
    videos: 0,
    unsupported: 0,
    duplicates: 0,
    trashed: 0,
  };
  const spies = [
    vi.spyOn(browserEncoder, "dimensions").mockResolvedValue({ width: 160, height: 100 }),
    vi.spyOn(browserEncoder, "stripLocation").mockImplementation(async (value) => value),
    vi
      .spyOn(browserEncoder, "thumbnail")
      .mockResolvedValue(new Blob(["t"], { type: "image/webp" })),
  ];
  try {
    // B's original fails once; library listings are counted to show one refresh per import.
    const originals: string[] = [];
    let listings = 0;
    s.intercept(async (url, method) => {
      if (method === "GET" && url.endsWith("/items/")) listings += 1;
      if (method !== "PUT" || !url.includes("/photos/originals/") || url.endsWith("/"))
        return undefined;
      originals.push(url);
      // Only B's first attempt fails.
      return originals.length === 2 ? new Response(null, { status: 500 }) : undefined;
    });
    let first!: Awaited<ReturnType<typeof s.state.importTakeout>>;
    await act(async () => {
      first = await s.state.importTakeout(plan, true, {});
    });
    expect(first).toMatchObject({ saved: 1, albums: 1, failedAlbums: 0 });
    expect(first.retry?.items.map((item) => item.name)).toEqual(["B.png"]);
    expect(s.state.photos).toHaveLength(2);
    // The retry reuses B's upload ID, so it writes to the same original URL.
    const failedUrl = originals[1];
    let second!: typeof first;
    listings = 0;
    await act(async () => {
      second = await s.state.importTakeout(first.retry as typeof plan, true);
    });
    expect(second).toEqual({ saved: 1, albums: 1, failedAlbums: 0, unreadable: [] });
    expect(originals.at(-1)).toBe(failedUrl);
    expect(listings).toBe(1);
    expect(s.state.photos).toHaveLength(3);
    expect(s.state.albums.map((album) => [album.name, album.members.length])).toEqual([
      ["Lisbon", 2],
    ]);
    expect(messages.error).not.toHaveBeenCalled();
    // A discarded retry starts again with a new upload ID.
    const c = { ...(items[0] as (typeof items)[number]), key: "C" };
    const count = originals.length;
    s.intercept(async (url, method) => {
      if (method === "PUT" && url.includes("/photos/originals/") && !url.endsWith("/")) {
        originals.push(url);
        return new Response(null, { status: 500 });
      }
      return undefined;
    });
    await act(async () => {
      await s.state.importTakeout({ ...plan, items: [c], albums: [] }, false);
      await s.state.importTakeout({ ...plan, items: [c], albums: [] }, false);
    });
    expect(originals[count]).toBe(originals[count + 1]);
    s.state.discardTakeout([c]);
    await act(async () => {
      await s.state.importTakeout({ ...plan, items: [c], albums: [] }, false);
    });
    expect(originals[count + 2]).not.toBe(originals[count]);
    // A status about the one photo is reported, not offered for retry.
    s.intercept(async (url, method) =>
      method === "PUT" && url.includes("/photos/originals/") && !url.endsWith("/")
        ? new Response(null, { status: 413 })
        : undefined,
    );
    let refused!: typeof first;
    await act(async () => {
      refused = await s.state.importTakeout(
        { ...plan, items: [{ ...c, key: "D" }], albums: [] },
        false,
      );
    });
    expect(refused.retry).toBeUndefined();
    expect(refused.unreadable).toEqual([
      { key: "D", name: "A.png", reason: "Your pod refused this photo (error 413)." },
    ]);
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
});
