// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2-Astra
// AUTHORED-BY GPT-6.3 Astra
import { Container, Resource } from "@solid/object";
import { DataFactory, Store } from "n3";
import { afterEach, expect, it, vi } from "vitest";
import { buildDocument } from "../src/apps/docs/lib/model/document";
import { serializeTurtle, writeRdf } from "../src/apps/docs/lib/model/rdf-io";
import {
  ImageCleanupBlockedError,
  NoteImageCleanup,
  OUTBOX_UNKNOWN,
  outboxWaiting,
  planUnusedNoteImages,
  storedDraftTexts,
} from "../src/apps/notes/lib/image-cleanup";
import { buildNote, type Note, parseNote } from "../src/apps/notes/lib/model/note";
import { createNotesStore } from "../src/apps/notes/lib/model/store";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import "./drive-ui-dom";

const POD = "https://cleanup.example/alice/";
const MEDIA = `${POD}notes/media/`;
const IMAGE = `${MEDIA}bird.png`;
const img = (url = IMAGE) => `<img src="${url}" alt="Bird">`;
const note = (body: string, location = "active" as Note["location"]): Note => {
  const url = `${POD}notes/${location === "active" ? "" : location === "archived" ? "archive/" : ".trash/"}note.ttl`;
  return parseNote(url, buildNote(url, { title: "", body }), location) as Note;
};

it("plans only unreferenced media, preserving images in any folder and retained history", () => {
  const revision = `${MEDIA}history.png`;
  const archived = `${MEDIA}archived.png`;
  const trash = `${MEDIA}trash.png`;
  const shared = note(img());
  shared.revisions = [
    { ...(shared.revisions[0] as Note["revisions"][number]), body: img(revision) },
  ];
  expect(
    planUnusedNoteImages(
      POD,
      [IMAGE, revision, archived, trash, `${MEDIA}unused.png`, `${MEDIA}unused.png`],
      [shared, note(img()), note(img(archived), "archived"), note(img(trash), "trashed")],
    ),
  ).toEqual([`${MEDIA}unused.png`]);
  expect(planUnusedNoteImages(POD, [], [])).toEqual([]);
});

it("protects relative, escaped and percent-encoded references, including query/hash aliases", () => {
  expect(
    planUnusedNoteImages(
      POD,
      [IMAGE, `${MEDIA}a&b.png`],
      [note('<img src="media/%62ird.png?download=1#preview"><img src="media/a&amp;b.png"><img>')],
    ),
  ).toEqual([]);
});

it.each([
  "https://elsewhere.example/notes/media/a.png",
  `${POD}docs/a/assets/image.png`,
  `${POD}notes/media-other/a.png`,
  `${MEDIA}../private.png`,
  `${MEDIA}nested/a.png`,
  `${MEDIA}nested%2fa.png`,
  `${MEDIA}a%255cb.png`,
  `${MEDIA}a.png?query`,
  `${MEDIA}a.png#fragment`,
  `${MEDIA}a.png.acl`,
  `${MEDIA}a.png.ACR`,
  `${MEDIA}a.png.a%63l`,
  `${MEDIA}a.png%2eacr`,
  MEDIA,
  "not a URL",
])("never plans an out-of-scope file or access document: %s", (url) => {
  expect(planUnusedNoteImages(POD, [url], [])).toEqual([]);
});

it("fails closed for unreadable notes and absent DOM support", () => {
  expect(() => planUnusedNoteImages(POD, [IMAGE], [undefined])).toThrow("could not be read");
  const browser = window;
  try {
    vi.stubGlobal("window", undefined);
    expect(() => planUnusedNoteImages(POD, [IMAGE], [])).toThrow("needs a browser");
  } finally {
    vi.stubGlobal("window", browser);
  }
});

const DAY = 24 * 60 * 60 * 1000;
afterEach(() => vi.useRealTimers());
it("never blocks on a malformed img src, but a malformed src naming an image protects it (C4)", () => {
  const bad = [note('<img src="http://["><img src="media/bad%xx">')];
  expect(planUnusedNoteImages(POD, [IMAGE], bad)).toEqual([IMAGE]);
  expect(
    planUnusedNoteImages(POD, [IMAGE], [note('<img src="http://[/notes/media/bird.png">')]),
  ).toEqual([]);
  expect(planUnusedNoteImages(POD, [IMAGE], [note('<img src="media/bird.png%xx">')], [])).toEqual(
    [],
  );
});

async function fixture() {
  // Images are written 31 days in the past, so the grace period has expired.
  vi.useFakeTimers({ toFake: ["Date"] });
  const present = Date.now();
  const pod = createDemoPod({ root: POD });
  const override = vi.fn<(url: string, init?: RequestInit) => Promise<Response | undefined>>();
  const http = vi.fn<typeof fetch>(
    async (input, init) => (await override(String(input), init)) ?? pod.fetch(input, init),
  );
  const store = createNotesStore({ fetch: http, podRoot: POD, webId: `${POD}#me` });
  await store.create({ title: "Plain note" });
  const putAt = async (age: number, url: string, body = "pixels", type = "image/png") => {
    vi.setSystemTime(present - age);
    try {
      await pod.fetch(url, { method: "PUT", headers: { "content-type": type }, body });
    } finally {
      vi.setSystemTime(present);
    }
  };
  const put = (url: string, body = "pixels", type = "image/png") =>
    putAt(31 * DAY, url, body, type);
  await put(IMAGE);
  const addNote = async (url: string, body: string) => {
    await writeRdf(url, buildNote(url, { title: "", body }), {
      createOnly: true,
      fetchImpl: pod.fetch,
    });
  };
  http.mockClear();
  return { pod, http, override, store, put, putAt, addNote };
}
const deletes = (http: ReturnType<typeof vi.fn<typeof fetch>>) =>
  http.mock.calls.filter(([, init]) => init?.method === "DELETE");

it("only offers Notes image and recording formats whose type agrees with the name", async () => {
  const { store, put, pod, http } = await fixture();
  const unrelated = [
    ["payslip.pdf", "application/pdf"],
    ["invoice.png", "application/pdf"],
    ["film.webm", "video/webm"],
    ["music.ogg", "application/octet-stream"],
    ["unknown.bin", "image/png"],
  ] as const;
  for (const [name, type] of unrelated) await put(MEDIA + name, "keep", type);
  await put(`${MEDIA}meeting.m4a`, "talk", "audio/mp4; codecs=mp4a.40.2");
  const plan = await store.imageCleanup.scan();
  expect(urls(plan).sort()).toEqual([IMAGE, `${MEDIA}meeting.m4a`]);
  expect(plan.totalBytes).toBe(10);
  await expect(
    store.imageCleanup.delete({
      ...plan,
      images: [...plan.images, { url: `${MEDIA}payslip.pdf`, bytes: 4, etag: '"file"' }],
    }),
  ).rejects.toThrow("inside Notes media");
  expect(deletes(http)).toEqual([]);
  await store.imageCleanup.delete(plan);
  for (const [name] of unrelated) expect(await (await pod.fetch(MEDIA + name)).text()).toBe("keep");
});

it("keeps files with an unknown or changed type even when the version tag still matches", async () => {
  const { store, http, override, pod } = await fixture();
  const plan = await store.imageCleanup.scan();
  expect(urls(plan)).toEqual([IMAGE]);
  for (const type of ["application/pdf", "audio/webm", null]) {
    override.mockImplementation(async (url, init) => {
      if (url !== IMAGE || init?.method !== "HEAD") return;
      const response = await pod.fetch(url, init);
      if (type) response.headers.set("content-type", type);
      else response.headers.delete("content-type");
      return response;
    });
    expect(urls(await store.imageCleanup.scan())).toEqual([]);
    expect(await store.imageCleanup.delete(plan)).toEqual({ kept: 1, deleted: 0, failed: 0 });
  }
  expect(deletes(http)).toEqual([]);
});

it("ignores a PDF with an image name even if its size and version are unavailable", async () => {
  const { store, put, override } = await fixture();
  const pdf = `${MEDIA}letter.png`;
  await put(pdf, "letter", "application/pdf");
  override.mockImplementation(async (url, init) =>
    url === pdf && init?.method === "HEAD"
      ? new Response(null, {
          headers: {
            "content-type": "application/pdf",
            "last-modified": new Date(0).toUTCString(),
          },
        })
      : undefined,
  );
  const plan = await store.imageCleanup.scan();
  expect(urls(plan)).toEqual([IMAGE]);
  expect(plan.unversioned).toBeUndefined();
});

it("protects links in notes and earlier versions, including links added after the scan", async () => {
  const { store, http, put, addNote, pod } = await fixture();
  const voice = `${MEDIA}talk.webm`;
  await put(voice, "talk", "audio/webm");
  const plan = await store.imageCleanup.scan();
  expect(urls(plan).sort()).toEqual([IMAGE, voice]);
  await addNote(`${POD}notes/links.ttl`, `<p><a href="${voice}">Family recording</a></p>`);
  const old = await store.create({
    title: "Album",
    body: '<a href="media/%62ird.png?full#photo">Original</a>',
  });
  await store.save(old, { body: "<p>Today</p>", preserveCurrent: true }, old.etag);
  expect(urls(await store.imageCleanup.scan())).toEqual([]);
  expect(await store.imageCleanup.delete(plan)).toEqual({ kept: 2, deleted: 0, failed: 0 });
  expect(deletes(http)).toEqual([]);
  expect(await (await pod.fetch(voice)).text()).toBe("talk");
  expect(planUnusedNoteImages(POD, [IMAGE], [note(`<p>See ${IMAGE}</p>`)])).toEqual([]);
});

it("keeps a recording in use, a recent one and one added to a note during review", async () => {
  const { store, pod, http, put, putAt, addNote, override } = await fixture();
  const inUse = `${MEDIA}walk.webm`;
  const recent = `${MEDIA}park.m4a`;
  const saved = `${MEDIA}sea.ogg`;
  await put(inUse, "footsteps", "audio/webm");
  await putAt(DAY, recent, "song", "audio/mp4");
  await put(saved, "waves", "audio/ogg");
  await addNote(`${POD}notes/archive/footpath.ttl`, img(inUse));
  override.mockImplementation(async (url, init) =>
    url === saved && init?.method === "HEAD" ? new Response(null, { status: 403 }) : undefined,
  );
  await expect(store.imageCleanup.scan()).rejects.toThrow(
    "You don't have access. A recording could not be checked.",
  );
  expect(deletes(http)).toEqual([]);
  override.mockReset();
  const plan = await store.imageCleanup.scan();
  expect(plan.hasRecordings).toBe(true);
  expect(plan.recent).toBe(1);
  expect(plan.images.map(({ url }) => url).sort()).toEqual([IMAGE, saved].sort());
  await addNote(`${POD}notes/shore.ttl`, img(saved));
  expect(await store.imageCleanup.delete(plan)).toEqual({ deleted: 1, kept: 1, failed: 0 });
  expect(deletes(http).map(([url]) => url)).toEqual([IMAGE]);
  for (const src of [inUse, recent, saved]) expect((await pod.fetch(src)).ok).toBe(true);
});

it("dry-runs count/size without mutations, then conditionally deletes an unreferenced image", async () => {
  const { store, http } = await fixture();
  const plan = await store.imageCleanup.scan();
  expect(plan).toEqual({
    images: [{ url: IMAGE, bytes: 6, etag: expect.stringMatching(/^"/) }],
    totalBytes: 6,
    recent: 0,
  });
  expect(deletes(http)).toEqual([]);
  http.mockClear();
  expect(await store.imageCleanup.delete(plan)).toEqual({ deleted: 1, kept: 0, failed: 0 });
  expect(deletes(http)).toEqual([
    [
      IMAGE,
      {
        method: "DELETE",
        redirect: "manual",
        cache: "no-store",
        headers: { "if-match": plan.images[0]?.etag },
      },
    ],
  ]);
  // The strict look at Notes and Docs, the walk over every folder there is in the pod, then
  // Notes and Docs once more right before the file goes.
  expect(http.mock.calls.map(([url]) => String(url)).filter((url) => url.endsWith("/"))).toEqual([
    `${POD}notes/`,
    `${POD}notes/archive/`,
    `${POD}notes/.trash/`,
    `${POD}docs/`,
    `${POD}pod-docs/`,
    `${POD}.trash/`,
    POD,
    `${POD}notes/`,
    `${POD}notes/.trash/`,
    `${POD}notes/archive/`,
    MEDIA,
    `${POD}notes/`,
    `${POD}notes/archive/`,
    `${POD}notes/.trash/`,
    `${POD}docs/`,
    `${POD}pod-docs/`,
  ]);
  for (const [, init] of http.mock.calls) expect(init?.redirect).toBe("manual");
});

it("reads active, archive and trash notes afresh, preserving images shared by copies", async () => {
  const { store, http, put, addNote } = await fixture();
  const archived = `${MEDIA}archived.png`;
  const trashed = `${MEDIA}trashed.png`;
  await put(archived);
  await put(trashed);
  await addNote(`${POD}notes/copy.ttl`, img());
  await addNote(`${POD}notes/second-copy.ttl`, img());
  await addNote(`${POD}notes/archive/archived.ttl`, img(archived));
  await addNote(`${POD}notes/.trash/trashed.ttl`, img(trashed));
  expect(await store.imageCleanup.scan()).toEqual({ images: [], totalBytes: 0, recent: 0 });
  expect(deletes(http)).toEqual([]);
});

it.each([
  "notes/",
  "notes/archive/",
  "notes/.trash/",
])("aborts before any delete if a note in %s cannot be read", async (path) => {
  const { store, http, override, addNote } = await fixture();
  const plan = await store.imageCleanup.scan();
  const url = `${POD}${path}broken.ttl`;
  await addNote(url, img());
  override.mockImplementation(async (target) =>
    target === url ? new Response(null, { status: 403 }) : undefined,
  );
  await expect(store.imageCleanup.scan()).rejects.toThrow();
  await expect(store.imageCleanup.delete(plan)).rejects.toThrow();
  expect(deletes(http)).toEqual([]);
});

it("accepts a typed empty BasicContainer without ldp:contains", async () => {
  const { store, override } = await fixture();
  const container = `${POD}notes/archive/`;
  const dataset = new Store();
  new Container(container, dataset, DataFactory).type.add(
    "http://www.w3.org/ns/ldp#BasicContainer",
  );
  const body = await serializeTurtle(dataset);
  override.mockImplementation(async (url) =>
    url === container
      ? new Response(body, { headers: { "content-type": "text/turtle" } })
      : undefined,
  );
  expect((await store.imageCleanup.scan()).images).toHaveLength(1);
});

it("rejects a listing whose membership belongs to another container", async () => {
  const { store, override } = await fixture();
  const dataset = new Store();
  const container = new Container(`${POD}other/`, dataset, DataFactory);
  container.contains.add(new Resource(`${POD}other/note.ttl`, dataset, DataFactory));
  const body = await serializeTurtle(dataset);
  override.mockImplementation(async (url) =>
    url === `${POD}notes/`
      ? new Response(body, { headers: { "content-type": "text/turtle" } })
      : undefined,
  );
  await expect(store.imageCleanup.scan()).rejects.toThrow("folder could not be checked");
});

it("aborts when a folder cannot be listed", async () => {
  const { store, override, http } = await fixture();
  const plan = await store.imageCleanup.scan();
  override.mockImplementation(async (url) =>
    url === `${POD}notes/.trash/` ? new Response(null, { status: 403 }) : undefined,
  );
  await expect(store.imageCleanup.scan()).rejects.toThrow();
  await expect(store.imageCleanup.delete(plan)).rejects.toThrow();
  expect(deletes(http)).toEqual([]);
});

it("aborts if a listed note disappears or is not a readable note", async () => {
  const { store, http, put } = await fixture();
  await put(`${POD}notes/malformed.ttl`, "", "text/turtle");
  await expect(store.imageCleanup.scan()).rejects.toThrow(/Check or remove notes\/malformed\.ttl/);
  await expect(store.imageCleanup.scan()).rejects.toThrow("could not be read");
  expect(deletes(http)).toEqual([]);
});

it.each([404, 410])("treats a missing collection as empty (%s)", async (status) => {
  const { store, override } = await fixture();
  override.mockImplementation(async (url) =>
    url.endsWith("/") ? new Response(null, { status }) : undefined,
  );
  expect(await store.imageCleanup.scan()).toEqual({ images: [], totalBytes: 0, recent: 0 });
});

it.each([
  "",
  "@prefix ldp: <http://www.w3.org/ns/ldp#>. <https://other.example/> a ldp:BasicContainer.",
])("fails closed for malformed or mismatched container listings", async (body) => {
  const { store, override, http } = await fixture();
  override.mockImplementation(async (url) =>
    url === `${POD}notes/`
      ? new Response(body, { headers: { "content-type": "text/turtle" } })
      : undefined,
  );
  await expect(store.imageCleanup.scan()).rejects.toThrow("folder could not be checked");
  expect(deletes(http)).toEqual([]);
});

it("ignores folders, non-direct children and access documents in listings", async () => {
  const { store, override } = await fixture();
  const url = `${POD}notes/`;
  const dataset = new Store();
  const container = new Container(url, dataset, DataFactory);
  container.type.add("http://www.w3.org/ns/ldp#BasicContainer");
  for (const member of [
    `${url}media/`,
    `${url}nested/note.ttl`,
    `${url}orphan.acl`,
    `${url}orphan.acr`,
  ])
    container.contains.add(new Resource(member, dataset, DataFactory));
  const body = await serializeTurtle(dataset);
  override.mockImplementation(async (target) =>
    target === url ? new Response(body, { headers: { "content-type": "text/turtle" } }) : undefined,
  );
  expect((await store.imageCleanup.scan()).images).toHaveLength(1);
});

it.each([
  null,
  "",
  "-1",
  "six",
  "1.5",
  "9007199254740992",
])("fails the dry-run when a media size cannot be determined (%s)", async (length) => {
  const { store, override } = await fixture();
  override.mockImplementation(async (_url, init) =>
    init?.method === "HEAD"
      ? new Response(null, {
          headers: {
            "last-modified": "Mon, 01 Jan 2024 00:00:00 GMT",
            ...(length === null ? {} : { "content-length": length }),
          },
        })
      : undefined,
  );
  await expect(store.imageCleanup.scan()).rejects.toThrow("size could not be checked");
});

it("fails a dry-run if image metadata cannot be read", async () => {
  const { store, override } = await fixture();
  override.mockImplementation(async (_url, init) =>
    init?.method === "HEAD" ? new Response(null, { status: 403 }) : undefined,
  );
  await expect(store.imageCleanup.scan()).rejects.toThrow("image could not be checked");
  await expect(store.imageCleanup.scan()).rejects.toThrow("You don't have access");
});

it.each([
  null,
  'W/"weak"',
])("refuses deletion without a strong scanned validator (%s)", async (etag) => {
  const { store, http } = await fixture();
  const plan = await store.imageCleanup.scan();
  expect(
    await store.imageCleanup.delete({
      ...plan,
      images: [{ ...(plan.images[0] as (typeof plan.images)[number]), etag }],
    }),
  ).toEqual({ deleted: 0, kept: 0, failed: 1, stopped: "failed" });
  expect(deletes(http)).toEqual([]);
});

it("rejects a forged plan in full before deleting any valid image", async () => {
  const { store, http } = await fixture();
  const plan = await store.imageCleanup.scan();
  for (const url of [`${POD}secret.png`, `${IMAGE}.acl`]) {
    await expect(
      store.imageCleanup.delete({
        ...plan,
        images: [...plan.images, { url, bytes: 1, etag: '"v1"' }],
      }),
    ).rejects.toThrow("inside Notes media");
  }
  expect(deletes(http)).toEqual([]);
  expect(await store.imageCleanup.delete({ images: [], totalBytes: 0 })).toEqual({
    deleted: 0,
    kept: 0,
    failed: 0,
  });
});

it("keeps a newly referenced image after confirmation, even with an image ACL", async () => {
  const { store, http, put, addNote } = await fixture();
  await put(`${IMAGE}.acl`, "", "text/turtle");
  const plan = await store.imageCleanup.scan();
  await addNote(`${POD}notes/archive/shared-copy.ttl`, img());
  expect(await store.imageCleanup.delete(plan)).toEqual({ deleted: 0, kept: 1, failed: 0 });
  expect(deletes(http)).toEqual([]);
});

it.each([
  "new",
  "edited",
  "archive",
  "trash",
  "document",
])("keeps a recording linked during the previous deletion (%s)", async (where) => {
  const { store, put, http, pod, override, addNote } = await fixture();
  const voice = `${MEDIA}voice.webm`;
  await put(voice, "words", "audio/webm");
  const initial = await store.create({ title: "Diary" });
  const plan = await store.imageCleanup.scan();
  expect(urls(plan)).toEqual([IMAGE, voice]);
  override.mockImplementation(async (url, init) => {
    if (url !== IMAGE || init?.method !== "DELETE") return;
    const body = `<a href="${voice}">Listen</a>`;
    if (where === "edited") {
      const other = createNotesStore({ fetch: pod.fetch, podRoot: POD, webId: `${POD}#me` });
      await other.save(initial, { body }, initial.etag);
    } else if (where === "document") {
      const doc = `${POD}docs/listen.ttl`;
      await writeRdf(doc, buildDocument(doc, { title: "Listen", body }), {
        createOnly: true,
        fetchImpl: pod.fetch,
      });
    } else {
      const folder = where === "new" ? "" : where === "trash" ? ".trash/" : "archive/";
      await addNote(`${POD}notes/${folder}listen.ttl`, body);
    }
  });
  expect(await store.imageCleanup.delete(plan)).toEqual({ deleted: 1, kept: 1, failed: 0 });
  expect(deletes(http).map(([url]) => url)).toEqual([IMAGE]);
  expect(await (await pod.fetch(voice)).text()).toBe("words");
});

it("keeps a photo added to a saved note while deleting another photo", async () => {
  const { store, put, http, override, addNote } = await fixture();
  const second = `${MEDIA}second.png`;
  await put(second);
  const plan = await store.imageCleanup.scan();
  override.mockImplementation(async (url, init) => {
    if (url === IMAGE && init?.method === "DELETE")
      await addNote(`${POD}notes/album.ttl`, img(second));
  });
  expect(await store.imageCleanup.delete(plan)).toEqual({ deleted: 1, kept: 1, failed: 0 });
  expect(deletes(http).map(([url]) => url)).toEqual([IMAGE]);
});

it("stops with the right count if the next check of saved notes is refused", async () => {
  const { store, put, http, override } = await fixture();
  await put(`${MEDIA}voice.webm`, "words", "audio/webm");
  const plan = await store.imageCleanup.scan();
  override.mockImplementation(async (url) => {
    if (url === `${POD}notes/` && deletes(http).length) return new Response(null, { status: 403 });
  });
  expect(await store.imageCleanup.delete(plan)).toEqual({
    deleted: 1,
    kept: 0,
    failed: 1,
    stopped: "failed",
    denied: true,
  });
  expect(deletes(http).map(([url]) => url)).toEqual([IMAGE]);
});

it.each([
  "draft",
  "offline",
])("checks for changes while reading the file's age (%s)", async (change) => {
  const { store, http, override } = await fixture();
  const plan = await store.imageCleanup.scan();
  let changed = false;
  override.mockImplementation(async (url, init) => {
    if (url === IMAGE && init?.method === "HEAD") changed = true;
  });
  const result = await store.imageCleanup.delete(
    plan,
    () => !changed || change !== "offline",
    () => (changed ? [img()] : []),
  );
  expect(result).toEqual(
    change === "draft"
      ? { deleted: 0, kept: 1, failed: 0 }
      : { deleted: 0, kept: 0, failed: 0, stopped: "offline" },
  );
  expect(deletes(http)).toEqual([]);
});

it("rescans every note once before the batch and only deletes images from the plan", async () => {
  const { store, http, put, addNote } = await fixture();
  const second = `${MEDIA}second.png`;
  await put(second);
  await addNote(`${POD}notes/archive/archived.ttl`, "Archived");
  await addNote(`${POD}notes/.trash/trashed.ttl`, "Trashed");
  const plan = await store.imageCleanup.scan();
  await put(`${MEDIA}later.png`);
  const noteReads = http.mock.calls.filter(
    ([url, init]) => !init?.method && !String(url).endsWith("/"),
  );
  expect(noteReads).toHaveLength(3);
  http.mockClear();
  expect(await store.imageCleanup.delete(plan)).toEqual({ deleted: 2, kept: 0, failed: 0 });
  expect(deletes(http).map(([url]) => url)).toEqual(plan.images.map((image) => image.url));
  // Keep the exact whole-pod pass before the batch. Require a fresh pass over
  // the five Notes and Docs folders and all three notes before every DELETE.
  const reads = http.mock.calls.slice(
    0,
    http.mock.calls.findIndex(([, init]) => init?.method === "HEAD"),
  );
  expect(reads).toHaveLength(14);
  expect(reads.filter(([url]) => !String(url).endsWith("/"))).toEqual(noteReads);
  const heads = http.mock.calls.filter(([, init]) => init?.method === "HEAD");
  const removals = deletes(http);
  expect(http.mock.calls).toEqual([
    ...reads,
    heads[0],
    ...reads.slice(0, 8),
    removals[0],
    heads[1],
    ...reads.slice(0, 8),
    removals[1],
  ]);
  expect(http.mock.calls.filter(([, init]) => init?.method === "HEAD")).toHaveLength(2);
  for (const [url, init] of deletes(http)) {
    expect(init?.headers).toEqual({
      "if-match": plan.images.find((image) => image.url === url)?.etag,
    });
  }
});

it("keeps a changed image on 412 and continues deleting the rest of the batch", async () => {
  const { store, http, put, pod } = await fixture();
  await put(`${MEDIA}second.png`);
  const plan = await store.imageCleanup.scan();
  await put(IMAGE, "replacement");
  expect(await store.imageCleanup.delete(plan)).toEqual({ deleted: 1, kept: 1, failed: 0 });
  expect(deletes(http)).toHaveLength(2);
  expect((await pod.fetch(IMAGE)).status).toBe(200);
});

it.each([
  'W/"weak"',
  null,
] as const)("keeps and counts an image with a %s ETag, and still offers the rest (C5)", async (etag) => {
  const { store, http, override, put, pod } = await fixture();
  const second = `${MEDIA}second.png`;
  await put(second);
  expect((await store.imageCleanup.scan()).images).toHaveLength(2);
  override.mockImplementation(async (url, init) => {
    if (url !== IMAGE || init?.method !== "HEAD") return undefined;
    return new Response(null, {
      headers: {
        "content-length": "5",
        "last-modified": new Date(0).toUTCString(),
        ...(etag ? { etag } : {}),
      },
    });
  });
  const plan = await store.imageCleanup.scan();
  expect(plan).toEqual({
    images: [{ url: second, bytes: 6, etag: expect.stringMatching(/^"/) }],
    totalBytes: 6,
    recent: 0,
    unversioned: 1,
  });
  expect(deletes(http)).toHaveLength(0);
  expect(await store.imageCleanup.delete(plan)).toEqual({ deleted: 1, kept: 0, failed: 0 });
  expect((await pod.fetch(IMAGE)).status).toBe(200);
});

it.each([404, 410])("continues after an already missing image (%s)", async (status) => {
  const { store, http, put, override } = await fixture();
  await put(`${MEDIA}second.png`);
  const plan = await store.imageCleanup.scan();
  override.mockImplementation(async (url, init) =>
    url === plan.images[0]?.url && init?.method === "DELETE"
      ? new Response(null, { status })
      : undefined,
  );
  expect(await store.imageCleanup.delete(plan)).toEqual({ deleted: 2, kept: 0, failed: 0 });
  expect(deletes(http)).toHaveLength(2);
});

it.each([
  403,
  500,
  "network",
] as const)("stops on a failed delete and reports partial counts (%s)", async (failure) => {
  const { store, http, put, addNote, override } = await fixture();
  for (const name of ["second.png", "third.png", "fourth.png"]) await put(`${MEDIA}${name}`);
  const plan = await store.imageCleanup.scan();
  const [referenced, deleted, failed] = plan.images;
  await addNote(`${POD}notes/copy.ttl`, img(referenced?.url));
  override.mockImplementation(async (url, init) => {
    if (url !== failed?.url || init?.method !== "DELETE") return undefined;
    if (failure === "network") throw new TypeError("Failed to fetch");
    return new Response(null, { status: failure });
  });
  expect(await store.imageCleanup.delete(plan)).toEqual({
    deleted: 1,
    kept: 1,
    failed: 1,
    stopped: "failed",
    ...(failure === 403 ? { denied: true } : {}),
  });
  expect(deletes(http).map(([url]) => url)).toEqual([deleted?.url, failed?.url]);
});

it("does no I/O if offline before confirmation", async () => {
  const { store, http } = await fixture();
  const plan = await store.imageCleanup.scan();
  http.mockClear();
  expect(await store.imageCleanup.delete(plan, () => false)).toEqual({
    deleted: 0,
    kept: 0,
    failed: 0,
    stopped: "offline",
  });
  expect(http).not.toHaveBeenCalled();
});

it.each([
  "listing",
  "note",
  "last listing",
])("stops before deletion when going offline during a rescan %s", async (source) => {
  const { store, http, override } = await fixture();
  const plan = await store.imageCleanup.scan();
  const target =
    source === "note"
      ? (await store.list("active"))[0]?.url
      : `${POD}notes/${source === "last listing" ? ".trash/" : ""}`;
  http.mockClear();
  let online = true;
  override.mockImplementation(async (url) => {
    if (url === target) online = false;
    return undefined;
  });
  expect(await store.imageCleanup.delete(plan, () => online)).toEqual({
    deleted: 0,
    kept: 0,
    failed: 0,
    stopped: "offline",
  });
  expect(deletes(http)).toEqual([]);
  expect(http).toHaveBeenCalledTimes(source === "listing" ? 1 : source === "note" ? 2 : 4);
});

it("reports an in-flight failure caused by going offline and stops the batch", async () => {
  const { store, http, override, put } = await fixture();
  await put(`${MEDIA}second.png`);
  const plan = await store.imageCleanup.scan();
  let online = true;
  override.mockImplementation(async (_url, init) => {
    if (init?.method === "DELETE") {
      online = false;
      throw new TypeError("Offline");
    }
    return undefined;
  });
  expect(await store.imageCleanup.delete(plan, () => online)).toEqual({
    deleted: 0,
    kept: 0,
    failed: 1,
    stopped: "offline",
  });
  expect(deletes(http)).toHaveLength(1);
});

it("stops between deletes when going offline and reports completed work", async () => {
  const { store, http, put, override } = await fixture();
  await put(`${MEDIA}second.png`);
  const plan = await store.imageCleanup.scan();
  const online = vi.spyOn(navigator, "onLine", "get");
  try {
    override.mockImplementation(async (_url, init) => {
      if (init?.method === "DELETE") online.mockReturnValue(false);
      return undefined;
    });
    expect(await store.imageCleanup.delete(plan)).toEqual({
      deleted: 1,
      kept: 0,
      failed: 0,
      stopped: "offline",
    });
    expect(deletes(http)).toHaveLength(1);
  } finally {
    online.mockRestore();
  }
});

it("does not independently delete ACLs, including on servers retaining the auxiliary file", async () => {
  const { store, http, put, pod } = await fixture();
  await put(`${IMAGE}.acl`, "", "text/turtle");
  const plan = await store.imageCleanup.scan();
  await store.imageCleanup.delete(plan);
  expect(deletes(http).map(([url]) => url)).toEqual([IMAGE]);
  expect((await pod.fetch(IMAGE, { method: "HEAD" })).status).toBe(404);
  const remaining = `${IMAGE}.acl`;
  await put(remaining, "", "text/turtle");
  expect((await store.imageCleanup.scan()).images).toEqual([]);
});

it("propagates failed note reads instead of turning them into an empty reference set", async () => {
  const { pod } = await fixture();
  const cleanup = new NoteImageCleanup({
    podRoot: POD,
    fetch: pod.fetch,
    readNote: async () => {
      throw new Error("Offline");
    },
  });
  await expect(cleanup.scan()).rejects.toThrow("Offline");
});

it("keeps images that Docs converted from notes still reference, and fails closed on unreadable Docs", async () => {
  const { store, pod, override } = await fixture();
  const kept = `${MEDIA}in-doc.png`;
  const revised = `${MEDIA}in-doc-revision.png`;
  await pod.fetch(kept, { method: "PUT", headers: { "content-type": "image/png" }, body: "px" });
  await pod.fetch(revised, { method: "PUT", headers: { "content-type": "image/png" }, body: "px" });
  const doc = `${POD}docs/from-note.ttl`;
  await writeRdf(
    doc,
    buildDocument(doc, {
      title: "From a note",
      body: `<p><img src="${kept}"></p>`,
      priorRevisions: [
        {
          id: `${doc}#rev-1`,
          body: `<img src="${revised}">`,
          format: "text/html",
          generatedAt: new Date(0).toISOString(),
        },
      ],
    }),
    { createOnly: true, fetchImpl: pod.fetch },
  );
  await pod.fetch(`${POD}docs/notes.txt`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: "<#a> <#b> <#c> .",
  });
  const plan = await store.imageCleanup.scan();
  expect(plan.images.map((image) => image.url)).toEqual([IMAGE]);
  override.mockImplementation(async (url) =>
    url === doc ? new Response(null, { status: 403 }) : undefined,
  );
  await expect(store.imageCleanup.scan()).rejects.toThrow();
});

const urls = (plan: { images: readonly { url: string }[] }) =>
  plan.images.map((image) => image.url);

it("never offers an image changed in the last 30 days, or one with no usable Last-Modified (C1b)", async () => {
  const { store, put, putAt, override } = await fixture();
  await putAt(60 * 60 * 1000, `${MEDIA}fresh.png`);
  await putAt(30 * DAY - 60_000, `${MEDIA}almost.png`);
  await put(`${MEDIA}old.png`);
  const plan = await store.imageCleanup.scan();
  expect(urls(plan).sort()).toEqual([IMAGE, `${MEDIA}old.png`].sort());
  expect(plan.recent).toBe(2);
  for (const header of [null, "not a date"]) {
    override.mockImplementation(async (_url, init) =>
      init?.method === "HEAD"
        ? new Response(null, {
            headers: {
              "content-length": "6",
              ...(header === null ? {} : { "last-modified": header }),
            },
          })
        : undefined,
    );
    expect(await store.imageCleanup.scan()).toEqual({ images: [], totalBytes: 0, recent: 4 });
  }
});

it("keeps images that an unsaved draft in this or any other tab references (C1a)", async () => {
  const { store, put } = await fixture();
  await put(`${MEDIA}other-tab.png`);
  await put(`${MEDIA}memory.png`);
  localStorage.setItem(
    `suite.notes.pending-drafts.${POD}#me:${POD}notes/x.ttl:another-tab`,
    JSON.stringify({ snapshot: { draft: { body: `<img src="${IMAGE}">` } } }),
  );
  localStorage.setItem("notes-capture-draft:tab", `<img src='${MEDIA}other-tab.png'>`);
  try {
    expect(urls(await store.imageCleanup.scan(() => [`<img src="${MEDIA}memory.png">`]))).toEqual(
      [],
    );
    localStorage.clear();
    expect(
      urls(await store.imageCleanup.scan(() => [`<img src="${MEDIA}memory.png">`])).sort(),
    ).toEqual([IMAGE, `${MEDIA}other-tab.png`].sort());
  } finally {
    localStorage.clear();
  }
});

it("fails closed when unsaved drafts cannot be read", async () => {
  const { store } = await fixture();
  localStorage.setItem("suite.notes.pending-drafts.x", "y");
  const getItem = vi
    .spyOn(Object.getPrototypeOf(localStorage), "getItem")
    .mockImplementation(() => {
      throw new Error("blocked");
    });
  try {
    await expect(store.imageCleanup.scan()).rejects.toThrow("Unsaved drafts couldn't be checked");
  } finally {
    getItem.mockRestore();
    localStorage.clear();
  }
});

it("returns no stored draft texts when localStorage is unavailable", () => {
  const storage = localStorage;
  try {
    vi.stubGlobal("localStorage", undefined);
    expect(storedDraftTexts()).toEqual([]);
  } finally {
    vi.stubGlobal("localStorage", storage);
  }
});

it("reads only draft keys and skips a draft removed since enumeration", () => {
  const removed = "suite.notes.pending-drafts.removed";
  const unrelated = "suite.settings";
  localStorage.setItem(removed, "old draft");
  localStorage.setItem(unrelated, "preferences");
  localStorage.setItem("notes-capture-draft:tab", "capture text");
  const getItem = localStorage.getItem.bind(localStorage);
  const read = vi
    .spyOn(Object.getPrototypeOf(localStorage) as Storage, "getItem")
    .mockImplementation((key: string) => {
      if (key === removed) localStorage.removeItem(key);
      return getItem(key);
    });
  try {
    expect(storedDraftTexts()).toEqual(["capture text"]);
    expect(read).not.toHaveBeenCalledWith(unrelated);
  } finally {
    read.mockRestore();
    localStorage.clear();
  }
});

it("re-checks drafts and age immediately before each delete (C1c)", async () => {
  const { store, put, http, override } = await fixture();
  await put(`${MEDIA}second.png`);
  await put(`${MEDIA}third.png`);
  const plan = await store.imageCleanup.scan();
  expect(plan.images).toHaveLength(3);
  http.mockClear();
  // A draft starts using the second image after the batch's rescan.
  let calls = 0;
  override.mockImplementation(async (url, init) => {
    // The third image was just replaced by a fresh upload at the same URL.
    if (init?.method === "HEAD" && url === `${MEDIA}third.png`)
      return new Response(null, {
        headers: { etag: '"x"', "last-modified": new Date().toUTCString() },
      });
    return undefined;
  });
  const result = await store.imageCleanup.delete(
    plan,
    () => true,
    () => {
      calls++;
      // Calls 1 is the batch rescan; each image then checks once more.
      return calls >= 3 ? [`<img src="${MEDIA}second.png">`] : [];
    },
  );
  expect(result).toEqual({ deleted: 1, kept: 2, failed: 0 });
  expect(deletes(http).map(([url]) => url)).toEqual([IMAGE]);
});

it("treats a missing notes/ folder next to existing media as a fault, not as no notes (C3)", async () => {
  const { store, override } = await fixture();
  override.mockImplementation(async (url) =>
    url === `${POD}notes/` ? new Response(null, { status: 404 }) : undefined,
  );
  await expect(store.imageCleanup.scan()).rejects.toThrow("Notes folder couldn't be found");
  await expect(store.imageCleanup.scan()).rejects.toBeInstanceOf(ImageCleanupBlockedError);
});

it("keeps the image when the pre-delete HEAD fails", async () => {
  const { store, override, http } = await fixture();
  const plan = await store.imageCleanup.scan();
  http.mockClear();
  override.mockImplementation(async (url, init) =>
    url === IMAGE && init?.method === "HEAD" ? new Response(null, { status: 403 }) : undefined,
  );
  expect(await store.imageCleanup.delete(plan)).toEqual({
    deleted: 0,
    kept: 1,
    failed: 0,
    denied: true,
  });
  expect(http).toHaveBeenCalledWith(IMAGE, expect.objectContaining({ method: "HEAD" }));
  expect(deletes(http)).toEqual([]);
});

it("searches a file in the notes folder that isn't a note like any other file (C4)", async () => {
  // One such file used to block every clean-up, with advice to remove what another app wrote.
  const { pod } = await fixture();
  const cleanup = new NoteImageCleanup({
    podRoot: POD,
    fetch: pod.fetch,
    readNote: async () => undefined,
  });
  expect((await cleanup.scan()).images).toHaveLength(1);
  await pod.fetch(`${POD}notes/other-app.ttl`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `<> <https://schema.org/image> <${IMAGE}> .`,
  });
  expect((await cleanup.scan()).images).toEqual([]);
});

async function withDocsHistory(path: string, body: string) {
  const f = await fixture();
  const doc = `${POD}docs/history.ttl`;
  await writeRdf(doc, buildDocument(doc, { title: "History", body: "<p>now</p>" }), {
    createOnly: true,
    fetchImpl: f.pod.fetch,
  });
  await f.pod.fetch(path, {
    method: "PUT",
    headers: { "content-type": "application/octet-stream" },
    body,
  });
  return f;
}

async function listingBody(url: string, members: readonly string[]) {
  const dataset = new Store();
  const container = new Container(url, dataset, DataFactory);
  for (const member of members) container.contains.add(new Resource(member, dataset, DataFactory));
  return serializeTurtle(dataset);
}

it("reads each document only once and keeps images named in its history", async () => {
  const { store, pod, override, put, http } = await fixture();
  const docs = `${POD}docs/`;
  // These two listed identifiers resolve to the same history layout.
  const documents = [`${docs}history.ttl?`, `${docs}history..ttl`];
  for (const url of documents) {
    await writeRdf(url, buildDocument(url, { title: "History", body: "" }), {
      createOnly: true,
      fetchImpl: pod.fetch,
    });
  }
  const versions = `${docs}history./versions/`;
  const snapshot = `${versions}v1.bin`;
  await put(snapshot, "bird.png", "application/octet-stream");
  const listing = await listingBody(docs, [...documents, `${docs}history./`]);
  override.mockImplementation(async (url) =>
    url === docs
      ? new Response(listing, { headers: { "content-type": "text/turtle" } })
      : undefined,
  );
  expect(urls(await store.imageCleanup.scan())).toEqual([]);
  for (const url of [...documents, versions, snapshot])
    expect(http.mock.calls.filter(([input]) => input === url)).toHaveLength(1);
});

it("stops at a 20,001st file without reading its body", async () => {
  const { store, override, http } = await fixture();
  const trash = `${POD}.trash/`;
  const files = Array.from({ length: 20_001 }, (_, index) => `${trash}entry-${index}`);
  const listing = await listingBody(trash, files);
  override.mockImplementation(async (url) => {
    if (url === trash) return new Response(listing, { headers: { "content-type": "text/turtle" } });
    // An empty file still has a (zero-length) body stream; a null body is unreadable (E1).
    if (url.startsWith(trash)) return new Response("");
    return undefined;
  });
  await expect(store.imageCleanup.scan()).rejects.toThrow("too much in your pod");
  // The 20,001st is requested (its media type decides whether it counts), never read.
  expect(http.mock.calls.filter(([url]) => String(url).startsWith(`${trash}entry-`))).toHaveLength(
    20_001,
  );
}, 60_000);

// sst-d60d N5 / sst-fk8u: pictures, video and sound in Drive's trash never trip the caps.
it("skips pictures, video and sound in Drive's trash without counting them, but reads SVG", async () => {
  const { store, override, http } = await fixture();
  const trash = `${POD}.trash/`;
  const media = Array.from({ length: 2100 }, (_, index) => `${trash}photo-${index}`);
  const svg = `${trash}drawing.svg`;
  const listing = await listingBody(trash, [...media, svg]);
  const types = ["image/jpeg", "video/mp4", "AUDIO/mpeg", " image/png"];
  let svgBody = "nothing here";
  override.mockImplementation(async (url) => {
    if (url === trash) return new Response(listing, { headers: { "content-type": "text/turtle" } });
    if (url === svg) return new Response(svgBody, { headers: { "content-type": "image/svg+xml" } });
    if (url.startsWith(trash)) {
      const index = Number(url.slice(`${trash}photo-`.length));
      // A body whose cancellation fails is still skipped.
      if (index === 0)
        return new Response(
          new ReadableStream({
            cancel() {
              throw new Error("cancel failed");
            },
          }),
          { headers: { "content-type": "image/png" } },
        );
      // Declared over the per-file cap: never read, so no cap applies.
      return new Response("x", {
        headers: {
          "content-type": types[index % types.length] as string,
          "content-length": String(9 * 1024 * 1024),
        },
      });
    }
    return undefined;
  });
  expect(urls(await store.imageCleanup.scan())).toEqual([IMAGE]);
  expect(http.mock.calls.filter(([url]) => url === svg)).toHaveLength(1);
  svgBody = '<svg><image href="bird.png"/></svg>';
  expect(urls(await store.imageCleanup.scan())).toEqual([]);
});

it("stops after 100,000 skipped media files in Drive's trash", async () => {
  const { store, override } = await fixture();
  const trash = `${POD}.trash/`;
  const media = Array.from({ length: 100_001 }, (_, index) => `${trash}p${index}`);
  const listing = await listingBody(trash, media);
  override.mockImplementation(async (url) => {
    if (url === trash) return new Response(listing, { headers: { "content-type": "text/turtle" } });
    if (url.startsWith(trash))
      return new Response(null, { headers: { "content-type": "image/png" } });
    return undefined;
  });
  await expect(store.imageCleanup.scan()).rejects.toThrow("too much in your pod");
}, 60_000);

it("blocks cleanup when individually allowed history files exceed 256 MiB together", async () => {
  const { store, override, http } = await fixture();
  const trash = `${POD}.trash/`;
  const files = Array.from({ length: 33 }, (_, index) => `${trash}entry-${index}`);
  const listing = await listingBody(trash, files);
  const chunk = new Blob([new Uint8Array(8 * 1024 * 1024)]);
  override.mockImplementation(async (url) => {
    if (url === trash) return new Response(listing, { headers: { "content-type": "text/turtle" } });
    if (url.startsWith(trash)) return new Response(url === files[0] ? "x" : chunk);
    return undefined;
  });
  await expect(store.imageCleanup.scan()).rejects.toMatchObject({
    name: "ImageCleanupBlockedError",
    message: expect.stringContaining("too much in your pod"),
  });
  expect(http.mock.calls.filter(([url]) => String(url).startsWith(`${trash}entry-`))).toHaveLength(
    33,
  );
});

it.each([
  ["a Docs version snapshot", `${POD}docs/history/versions/v1.bin`],
  ["a Docs update log entry", `${POD}docs/history/updates/u1.bin`],
  ["Drive's trash", `${POD}.trash/abc/old-note.ttl`],
])("keeps an image named in %s (C2)", async (_name, path) => {
  const { store } = await withDocsHistory(path, `\u0001\u0002 ${MEDIA}bird.png \u0003`);
  expect(urls(await store.imageCleanup.scan())).toEqual([]);
});

it("offers the image when Docs history does not mention it, and fails closed when that history cannot be read (C2)", async () => {
  const { store, override } = await withDocsHistory(
    `${POD}docs/history/versions/v1.bin`,
    "other.png",
  );
  expect(urls(await store.imageCleanup.scan())).toEqual([IMAGE]);
  override.mockImplementation(async (url) =>
    url === `${POD}docs/history/versions/v1.bin` ? new Response(null, { status: 403 }) : undefined,
  );
  await expect(store.imageCleanup.scan()).rejects.toThrow("couldn't be read");
  override.mockImplementation(async (url) =>
    url === `${POD}docs/history/versions/` ? new Response(null, { status: 500 }) : undefined,
  );
  await expect(store.imageCleanup.scan()).rejects.toThrow("couldn't be checked for images");
  override.mockImplementation(async (url) =>
    url === `${POD}docs/history/versions/v1.bin`
      ? new Response("x", { headers: { "content-length": String(9 * 1024 * 1024) } })
      : undefined,
  );
  await expect(store.imageCleanup.scan()).rejects.toThrow("is too large to check");
});

it("stops before deleting an image if the final outbox check finishes offline", async () => {
  const { store, http } = await fixture();
  const plan = await store.imageCleanup.scan();
  expect(plan.images.map(({ url }) => url)).toEqual([IMAGE]);
  let online = true;
  let checks = 0;
  const waiting = () => {
    if (++checks === 2) online = false;
    return [];
  };
  expect(await store.imageCleanup.delete(plan, () => online, undefined, waiting)).toEqual({
    deleted: 0,
    kept: 0,
    failed: 0,
    stopped: "offline",
  });
  expect(deletes(http)).toEqual([]);
});

// sst-3nlb: changes waiting in the shell outbox cannot be read, so they protect every image.
it("blocks while the shell outbox holds a write that may name an image, but not for deletes or media", async () => {
  const { store, http } = await fixture();
  const write = { op: "write", url: `${POD}notes/elsewhere.ttl`, contentType: "text/turtle" };
  const harmless = [
    { op: "delete", url: `${POD}notes/gone.ttl` },
    { op: "create", url: `${POD}photos/a.jpg`, contentType: "image/jpeg" },
    { op: "write", url: "https://other.example/notes/a.ttl", contentType: "text/turtle" },
  ];
  await expect(
    store.imageCleanup.scan(undefined, () => [...harmless, write]),
  ).rejects.toMatchObject({
    name: "ImageCleanupBlockedError",
    message: expect.stringContaining("waiting to be sent"),
  });
  const plan = await store.imageCleanup.scan(undefined, () => harmless);
  expect(plan.images.map(({ url }) => url)).toEqual([IMAGE]);
  // Untyped waiting creates count as text too.
  const untyped = { op: "create", url: `${POD}docs/new.ttl` };
  http.mockClear();
  await expect(
    store.imageCleanup.delete(
      plan,
      () => true,
      undefined,
      () => [untyped],
    ),
  ).rejects.toThrow("waiting to be sent");
  expect(deletes(http)).toEqual([]);
  // A change queued during the batch keeps the remaining images.
  let calls = 0;
  const later = () => (++calls > 1 ? [write] : []);
  expect(await store.imageCleanup.delete(plan, () => true, undefined, later)).toEqual({
    deleted: 0,
    kept: 1,
    failed: 0,
  });
  expect(deletes(http)).toEqual([]);
});

// M3 (dec16 review): the outbox's list is empty until it has loaded from device storage.
it("reads the shell outbox only once loaded, and fails closed when it cannot be read", async () => {
  const write = { op: "write", url: `${POD}notes/a.ttl` };
  expect(await outboxWaiting(() => null, true)()).toEqual([]);
  await expect(outboxWaiting(() => undefined, false)()).rejects.toMatchObject({
    name: "ImageCleanupBlockedError",
    message: OUTBOX_UNKNOWN,
  });
  const failed = Promise.reject(new Error("IndexedDB unavailable"));
  failed.catch(() => {});
  const broken = outboxWaiting(() => ({ outbox: { ready: failed, pending: () => [] } }), false);
  await expect(broken()).rejects.toBeInstanceOf(ImageCleanupBlockedError);
  let hydrated = false;
  let load: () => void = () => {};
  const ready = new Promise<void>((resolve) => {
    load = resolve;
  });
  const loading = outboxWaiting(
    () => ({ outbox: { ready, pending: () => (hydrated ? [write] : []) } }),
    false,
  )();
  hydrated = true;
  load();
  expect(await loading).toEqual([write]);

  const { store, http } = await fixture();
  await expect(store.imageCleanup.scan(undefined, broken)).rejects.toMatchObject({
    name: "ImageCleanupBlockedError",
    message: OUTBOX_UNKNOWN,
  });
  const plan = await store.imageCleanup.scan();
  http.mockClear();
  await expect(store.imageCleanup.delete(plan, () => true, undefined, broken)).rejects.toThrow(
    OUTBOX_UNKNOWN,
  );
  expect(deletes(http)).toEqual([]);
});

// sst-a67e: Drive can move a note or document out of the folders Notes and Docs look in.
it.each([
  ["a note", "projects/2024/plan.ttl"],
  ["a document", "projects/plan.ttl"],
  ["a file with another name", "somewhere/else"],
])("keeps an image that %s in another folder shows", async (kind, path) => {
  const { store, pod, http } = await fixture();
  const plan = await store.imageCleanup.scan();
  expect(urls(plan)).toEqual([IMAGE]);
  const url = `${POD}${path}`;
  const build = kind === "a document" ? buildDocument : buildNote;
  await writeRdf(url, build(url, { title: "Moved", body: img() }), {
    createOnly: true,
    fetchImpl: pod.fetch,
  });
  expect(urls(await store.imageCleanup.scan())).toEqual([]);
  // Also when it was moved after the images were listed.
  expect(await store.imageCleanup.delete(plan)).toMatchObject({ deleted: 0, kept: 1 });
  expect(deletes(http)).toEqual([]);
});

it.each([
  ["a file", "projects/private.ttl", "projects/private.ttl couldn't be read"],
  ["a folder", "projects/", "projects/ couldn't be checked"],
  ["the pod itself", "", "Your pod couldn't be checked"],
])("offers nothing when %s can't be read", async (_name, path, message) => {
  const { store, put, override } = await fixture();
  await put(`${POD}projects/private.ttl`, "", "text/turtle");
  override.mockImplementation(async (url) =>
    url === `${POD}${path}` ? new Response(null, { status: 403 }) : undefined,
  );
  await expect(store.imageCleanup.scan()).rejects.toThrow(message);
  await expect(store.imageCleanup.scan()).rejects.toThrow("You don't have access");
  override.mockImplementation(async (url) =>
    url === POD ? new Response(null, { status: 404 }) : undefined,
  );
  await expect(store.imageCleanup.scan()).rejects.toThrow("folders couldn't be listed");
});

it("says how far it is, goes on past a file deleted meanwhile, and stops when offline", async () => {
  const { store, put, override } = await fixture();
  await put(`${POD}a/one.ttl`, "", "text/turtle");
  await put(`${POD}a/gone.ttl`, "", "text/turtle");
  override.mockImplementation(async (url) =>
    url === `${POD}a/gone.ttl` ? new Response(null, { status: 404 }) : undefined,
  );
  const progress = vi.fn();
  const plan = await store.imageCleanup.scan(undefined, undefined, progress);
  expect(urls(plan)).toEqual([IMAGE]);
  expect(progress).toHaveBeenLastCalledWith(1);
  let walking = false;
  override.mockImplementation(async (url) => {
    if (url === POD) walking = true;
    return undefined;
  });
  expect(await store.imageCleanup.delete(plan, () => !walking)).toMatchObject({
    deleted: 0,
    stopped: "offline",
  });
});

it("asks nothing of files that their folder lists as pictures", async () => {
  const { store, override, http } = await fixture();
  const photos = `${POD}photos/`;
  const dataset = new Store();
  const container = new Container(photos, dataset, DataFactory);
  for (const name of ["a.jpg", "b"]) {
    const photo = new Resource(`${photos}${name}`, dataset, DataFactory);
    container.contains.add(photo);
    photo.type.add("http://www.w3.org/ns/iana/media-types/image/jpeg#Resource");
  }
  const listing = await serializeTurtle(dataset);
  const root = await listingBody(POD, [photos, `${POD}notes/`]);
  const turtle = { headers: { "content-type": "text/turtle" } };
  override.mockImplementation(async (url) =>
    url === POD
      ? new Response(root, turtle)
      : url === photos
        ? new Response(listing, turtle)
        : undefined,
  );
  expect(urls(await store.imageCleanup.scan())).toEqual([IMAGE]);
  expect(http.mock.calls.filter(([url]) => String(url).startsWith(`${photos}`))).toHaveLength(1);
});

it("keeps a picture that a note starts using during the walk through the pod", async () => {
  const { store, pod, override, addNote } = await fixture();
  const other = `${POD}other/readme.txt`;
  await pod.fetch(other, { method: "PUT", headers: { "content-type": "text/plain" }, body: "Hi" });
  const plan = await store.imageCleanup.scan();
  let linked = false;
  override.mockImplementation(async (url, init) => {
    if (!linked && url === other && (init?.method ?? "GET") === "GET") {
      linked = true;
      await addNote(`${POD}notes/album.ttl`, img(IMAGE));
    }
    return undefined;
  });
  expect(await store.imageCleanup.delete(plan)).toMatchObject({ deleted: 0, kept: 1 });
  expect(linked).toBe(true);
  expect((await pod.fetch(IMAGE)).status).toBe(200);
});
