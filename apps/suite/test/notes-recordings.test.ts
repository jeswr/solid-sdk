// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { Editor } from "@tiptap/react";
import { afterEach, expect, it, vi } from "vitest";
import { notesExtensions } from "../src/apps/notes/editor/extensions";
import { copyNoteImages, noteMediaImages } from "../src/apps/notes/lib/copy-to-docs";
import { planUnusedNoteImages } from "../src/apps/notes/lib/image-cleanup";
import {
  firstNoteImage,
  noteImages,
  noteRecordings,
  withoutPictures,
  withoutRecordings,
} from "../src/apps/notes/lib/images";
import { createNotesStore } from "../src/apps/notes/lib/model/store";
import { queuedCaptureNote } from "../src/apps/notes/lib/offline/capture-queue";
import { splitImages } from "../src/apps/notes/lib/offline/pictures";
import {
  clock,
  isRecording,
  MAX_RECORDING_BYTES,
  readLabel,
  readRecording,
  recordingExtension,
  recordingLabel,
  spokenLength,
  uploadRecording,
} from "../src/apps/notes/lib/recordings";
import { matchesNoteSearch } from "../src/apps/notes/lib/search-filters";
import { droppedPictures, NoteSharingAdapter } from "../src/apps/notes/lib/sharing";
import { downloadBlob } from "../src/apps/notes/lib/ui/download";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import "./drive-ui-dom";

const POD = "https://alice.example/";
const VOICE = `${POD}notes/media/0a1b.webm`;
const PICTURE = `${POD}notes/media/0a1b.png`;
const voice = (src = VOICE, alt = "Voice note (0:12)") => `<img src="${src}" alt="${alt}">`;
const sound = (type = "audio/webm") => new Blob(["sound"], { type });
afterEach(() => vi.restoreAllMocks());

it("says and reads the name and length of a recording", () => {
  expect(recordingLabel(" My \n idea ", 65)).toBe("My idea (1:05)");
  expect(recordingLabel("", 3725)).toBe("Voice note (1:02:05)");
  expect(recordingLabel("Idea")).toBe("Idea");
  expect(readLabel("My idea (1:05)")).toEqual({ name: "My idea", seconds: 65 });
  expect(readLabel("Tape (2) (1:02:05)")).toEqual({ name: "Tape (2)", seconds: 3725 });
  expect(readLabel(`Bad (${"9".repeat(120)}:01)`).seconds).toBeUndefined();
  expect(spokenLength(3600)).toBe("1 hour");
  expect(readLabel("Rewritten")).toEqual({ name: "Rewritten" });
  expect(readLabel("")).toEqual({ name: "Voice note" });
  expect(readLabel("two\nlines (0:02)")).toEqual({ name: "two\nlines", seconds: 2 });
  expect([clock(5), spokenLength(65), spokenLength(0)]).toEqual([
    "0:05",
    "1 minute 5 seconds",
    "0 seconds",
  ]);
});

it("takes only sounds of one's own notes/media/ for recordings", () => {
  expect(isRecording(VOICE)).toBe(true);
  expect(isRecording(PICTURE)).toBe(false);
  expect(isRecording(`${POD}docs/a/assets/0a1b.webm`)).toBe(false);
  const body = [
    voice(),
    voice("https://mallory.example/notes/media/0a1b.webm"),
    voice(`${POD}private/diary.webm`),
    voice(`${POD}notes/media/deeper/0a1b.webm`),
    `<img src="${PICTURE}" alt="Cat">`,
  ].join("");
  expect(noteRecordings(body, POD)).toEqual([{ src: VOICE, name: "Voice note", seconds: 12 }]);
  // A card's cover is a picture.
  expect(firstNoteImage(body, POD)).toEqual({ src: PICTURE, alt: "Cat" });
  expect(firstNoteImage(voice(), POD)).toBeUndefined();
});

it("is a new private file beside the pictures, never written over another", async () => {
  const pod = createDemoPod({ root: POD });
  const http = vi.fn(pod.fetch);
  const store = createNotesStore({ fetch: http, podRoot: POD, webId: `${POD}#me` });
  const src = await store.uploadImage(sound("audio/mp4;codecs=mp4a.40.2"));
  expect(src).toMatch(/^https:\/\/alice\.example\/notes\/media\/[0-9a-f-]{36}\.m4a$/);
  expect(isRecording(src)).toBe(true);
  expect(http).toHaveBeenLastCalledWith(
    src,
    expect.objectContaining({
      method: "PUT",
      // The guard intercepts every request and inspects the response itself.
      redirect: "manual",
      headers: { "content-type": "audio/mp4", "if-none-match": "*" },
    }),
  );
  const raw = vi.fn(pod.fetch);
  const direct = await uploadRecording(sound("audio/mp4"), `${POD}notes/media/`, raw);
  expect(raw).toHaveBeenLastCalledWith(
    direct,
    expect.objectContaining({
      method: "PUT",
      redirect: "error",
      headers: { "content-type": "audio/mp4", "if-none-match": "*" },
    }),
  );
  const read = await readRecording(src, pod.fetch, new AbortController().signal);
  expect([(read as Blob).type, await (read as Blob).text()]).toEqual(["audio/mp4", "sound"]);
  const media = `${POD}notes/media/`;
  await expect(uploadRecording(new Blob([], { type: "audio/ogg" }), media, http)).rejects.toThrow(
    "Not a",
  );
  const forbidden = async () => new Response(null, { status: 403 });
  await expect(uploadRecording(sound(), media, forbidden)).rejects.toMatchObject({ status: 403 });
  await expect(readRecording(src, forbidden, new AbortController().signal)).rejects.toMatchObject({
    status: 403,
  });
  await expect(uploadRecording(sound("audio/flac"), media, http)).rejects.toThrow("Not a");
  await expect(uploadRecording(new Blob(["x"]), media, http)).rejects.toThrow("Not a");
  const large = { type: "audio/webm", size: MAX_RECORDING_BYTES + 1 } as Blob;
  await expect(uploadRecording(large, media, http)).rejects.toThrow("Not a");
  const full = async () => new Response(null, { status: 507 });
  await expect(uploadRecording(sound(), media, full)).rejects.toThrow("Upload failed");
});

it("reuses a recording address only for the exact bytes of the original upload", async () => {
  const media = `${POD}notes/media/`;
  const id = crypto.randomUUID();
  const pod = createDemoPod({ root: POD });
  const http = vi.fn(pod.fetch);
  const src = await uploadRecording(sound(), media, http, id);
  expect(src).toBe(`${media}${id}.webm`);
  expect(await uploadRecording(sound(), media, http, id)).toBe(src);
  expect(http).toHaveBeenLastCalledWith(src, expect.objectContaining({ redirect: "error" }));
  for (const changed of ["other", "longer", "less"]) {
    await expect(
      uploadRecording(new Blob([changed], { type: "audio/webm" }), media, http, id),
    ).rejects.toThrow();
    expect(await (await pod.fetch(src)).text()).toBe("sound");
  }
  const incapable =
    (answer: Response): typeof fetch =>
    async (_url, init) =>
      init?.method === "PUT" ? new Response(null, { status: 412 }) : answer;
  await expect(
    uploadRecording(sound(), media, incapable(new Response(null, { status: 403 })), id),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    uploadRecording(
      sound(),
      media,
      incapable(new Response("sound", { headers: { "content-type": "image/png" } })),
      id,
    ),
  ).rejects.toThrow();
  await expect(
    uploadRecording(sound(), media, incapable(new Response(null, { status: 404 })), id),
  ).rejects.toThrow();
  const never = vi.fn();
  await expect(uploadRecording(sound(), media, never, "../another")).rejects.toThrow();
  expect(never).not.toHaveBeenCalled();
});

it("recognises the supported file endings even when a server uses an alias", () => {
  expect(recordingExtension("VIDEO/WEBM; codecs=opus")).toBe("webm");
  expect(recordingExtension("audio/x-m4a")).toBe("m4a");
  expect(recordingExtension("application/ogg")).toBe("ogg");
  expect(recordingExtension("image/png")).toBeUndefined();
});

it("plays nothing that the pod doesn't call a sound", async () => {
  const { signal } = new AbortController();
  const answer = (status: number, type?: string) =>
    readRecording(
      VOICE,
      async () =>
        new Response("x", { status, ...(type ? { headers: { "content-type": type } } : {}) }),
      signal,
    );
  expect(await answer(404)).toBe("gone");
  expect(await answer(410)).toBe("gone");
  expect(await answer(200, "text/html")).toBe("not-sound");
  await expect(answer(403)).rejects.toThrow("unavailable");
  await expect(answer(500, "audio/webm")).rejects.toThrow("unavailable");
  await expect(
    readRecording(
      VOICE,
      async () =>
        new Response("x", {
          headers: {
            "content-type": "audio/ogg",
            "content-length": String(MAX_RECORDING_BYTES + 1),
          },
        }),
      signal,
    ),
  ).rejects.toMatchObject({ name: "ByteLimitError" });
  expect(await answer(200, "video/webm")).toMatchObject({ type: "video/webm" });
  const untyped = await readRecording(
    VOICE,
    async () => ({ ok: true, status: 200, headers: new Headers(), body: null }) as Response,
    signal,
  );
  expect(untyped).toBe("not-sound");
});

// The release that is live when recordings arrive has this same schema and no player. It must
// show the words, and still have the recording after somebody edits the note in it.
it("stays in a note that a version without recordings opens, edits and saves", () => {
  const body = `<p>Before</p>${voice()}<p>After</p>`;
  const editor = new Editor({ extensions: notesExtensions(async () => new Response(), POD) });
  editor.commands.setContent(body);
  editor.commands.insertContentAt(1, "Edited. ");
  expect(editor.getHTML()).toContain("<p>Edited. Before</p>");
  expect(noteRecordings(editor.getHTML(), POD)).toEqual([
    { src: VOICE, name: "Voice note", seconds: 12 },
  ]);
  // Why it is not a link or an <audio>: that version shares, and spares, only what `img` names.
  editor.commands.setContent(`<p>Before</p><audio src="${VOICE}"></audio>`);
  expect(editor.getHTML()).not.toContain(VOICE);
  editor.destroy();
});

it.each([
  "audio/webm",
  "audio/mp4",
  "audio/ogg",
])("preserves the %s bytes and the name after the older editor saves to storage", async (type) => {
  const pod = createDemoPod({ root: POD });
  const open = () => createNotesStore({ fetch: pod.fetch, podRoot: POD, webId: `${POD}#me` });
  const owner = open();
  const data = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x00, 0xab]);
  const src = await owner.uploadImage(new Blob([data], { type }));
  const created = await owner.create({
    title: "Field notes",
    body: `<p>Before</p>${voice(src, "Night sounds (1:24)")}<p>After</p>`,
  });
  // This is the unmodified pre-recording editor schema, without the new player.
  const legacy = open();
  const baseline = await legacy.read(created.url);
  if (!baseline) throw new Error("Missing original note");
  const editor = new Editor({
    extensions: notesExtensions(pod.fetch, POD),
    content: baseline.body,
  });
  try {
    expect(editor.getHTML()).toContain('alt="Night sounds (1:24)"');
    editor.commands.insertContentAt(1, "Edited. ");
    await legacy.save(baseline, { title: "Next day", body: editor.getHTML() }, baseline.etag);
  } finally {
    editor.destroy();
  }
  const restored = await open().read(created.url);
  expect(restored?.title).toBe("Next day");
  expect(restored?.body).toContain("Edited. Before");
  expect(noteRecordings(restored?.body ?? "", POD)).toEqual([
    { src, name: "Night sounds", seconds: 84 },
  ]);
  const file = await readRecording(src, pod.fetch, new AbortController().signal);
  if (typeof file === "string") throw new Error(file);
  expect(file.type).toBe(type);
  expect(new Uint8Array(await file.arrayBuffer())).toEqual(data);
});

it("is shared, closed and spared by the clean-up like a picture", () => {
  const url = `${POD}notes/a.ttl`;
  const note = { url, body: voice(), revisions: [] };
  const session = {
    fetch: vi.fn(),
    storageUrl: POD,
    webId: `${POD}#me`,
    mode: "solid",
  } as unknown as ConstructorParameters<typeof NoteSharingAdapter>[1];
  expect(new NoteSharingAdapter(note, session).images).toEqual([VOICE]);
  expect(droppedPictures(note, { ...note, body: "" }, POD)).toEqual([VOICE]);
  // A kept version still plays it.
  expect(droppedPictures(note, { ...note, body: "", revisions: [note] }, POD)).toEqual([]);
  const files = [VOICE, PICTURE];
  expect(planUnusedNoteImages(POD, files, [note])).toEqual([PICTURE]);
  expect(planUnusedNoteImages(POD, files, [{ url, body: "", revisions: [note] }])).toEqual([
    PICTURE,
  ]);
  expect(planUnusedNoteImages(POD, [VOICE], [], [voice()])).toEqual([]);
  expect(planUnusedNoteImages(POD, [VOICE], [])).toEqual([VOICE]);
});

it("is left out of a note of one's own, and of a template", () => {
  const picture = `<img src="${PICTURE}">`;
  expect(withoutPictures(`<p>Words</p>${voice()}${picture}`)).toEqual({
    html: "<p>Words</p>",
    pictures: 1,
    recordings: 1,
  });
  expect(withoutPictures("<p>Words</p><img>")).toEqual({ html: "<p>Words</p>", pictures: 1 });
  expect(withoutRecordings(`<p>Words</p>${voice()}${picture}`)).toBe(`<p>Words</p>${picture}`);
  expect(withoutRecordings("<p>Words")).toBe("<p>Words");
});

it("is named, not copied, in a document", async () => {
  const copy = vi.fn(async () => `${POD}docs/a/assets/1.png`);
  const body = `${voice(VOICE, "Fish &amp; chips (0:12)")}<img src="${PICTURE}">`;
  expect(await copyNoteImages(body, POD, copy)).toBe(
    `<p>Fish &amp; chips (0:12), a recording kept in Notes</p><img src="${POD}docs/a/assets/1.png">`,
  );
  expect(copy).toHaveBeenCalledExactlyOnceWith(PICTURE);
  expect(await copyNoteImages(`<img src="${VOICE}">`, POD, copy)).toBe(
    "<p>Voice note, a recording kept in Notes</p>",
  );
  expect(noteMediaImages(body, POD)).toEqual([PICTURE]);
  expect(noteImages(body, POD)).toHaveLength(2);
});

it("waits on this device under its own name", () => {
  const kept = [
    { src: "", alt: "Idea <1> (0:12)", picture: "one", voice: true as const },
    { src: "", alt: "", picture: "two" },
    { src: PICTURE, alt: "" },
  ];
  expect(splitImages(kept)).toEqual({
    sent: [kept[2]],
    kept: [
      { id: "one", alt: "Idea <1> (0:12)", voice: true },
      { id: "two", alt: "" },
    ],
  });
  const note = queuedCaptureNote(
    {
      version: 1,
      id: "aaaaaaaa",
      webId: `${POD}#me`,
      input: { title: "", body: "", labels: [] },
      pinned: false,
      colour: "default",
      queuedAt: "2026-12-25T08:00:00.000Z",
      pictures: splitImages(kept).kept,
    },
    `${POD}notes/`,
  );
  expect(note.body).toBe("<p>1 picture</p><p>Idea &lt;1&gt; (0:12)</p>");
});

it("is found by its kind", async () => {
  const pod = createDemoPod({ root: POD });
  const store = createNotesStore({ fetch: pod.fetch, podRoot: POD, webId: `${POD}#me` });
  const context = {
    prefs: { pinned: [], colours: {}, view: "grid", order: [], showTicked: false },
    podRoot: POD,
    sharedNotes: {},
    collaborators: {},
  } as unknown as Parameters<typeof matchesNoteSearch>[2];
  const spoken = await store.create({ title: "Spoken", body: voice() });
  const drawn = await store.create({ title: "Drawn", body: `<img src="${PICTURE}">` });
  const found = (type: "recordings" | "images") =>
    [spoken, drawn].filter((note) => matchesNoteSearch(note, { q: "", type }, context));
  expect(found("recordings")).toEqual([spoken]);
  expect(found("images")).toEqual([drawn]);
  const named = await store.create({
    title: "At the allotment",
    body: `<p>Spring</p>${voice(VOICE, "Dawn chorus (1:17)")}`,
  });
  const reads = vi.spyOn(pod, "fetch");
  expect(matchesNoteSearch(named, { q: "DAWN chorus" }, context)).toBe(true);
  expect(matchesNoteSearch(named, { q: "spring dawn", type: "recordings" }, context)).toBe(true);
  expect(matchesNoteSearch({ ...named, location: "archived" }, { q: "chorus" }, context)).toBe(
    true,
  );
  expect(matchesNoteSearch({ ...named, location: "trashed" }, { q: "chorus" }, context)).toBe(
    false,
  );
  expect(
    matchesNoteSearch(named, { q: "chorus" }, { ...context, podRoot: "https://other.example/" }),
  ).toBe(false);
  expect(matchesNoteSearch(named, { q: "0a1b" }, context)).toBe(false);
  expect(matchesNoteSearch(named, { q: "17" }, context)).toBe(false);
  expect(matchesNoteSearch(drawn, { q: "dawn" }, context)).toBe(false);
  expect(reads).not.toHaveBeenCalled();
});

it("is saved as a file of its own type", () => {
  const made = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const click = vi.spyOn(window.HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  downloadBlob("Idea.webm", sound(), undefined);
  expect(made.mock.calls[0]?.[0]).toMatchObject({ type: "audio/webm" });
  expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe("Idea.webm");
});

it("never carries recording bytes across a redirect", async () => {
  const pod = createDemoPod({ root: POD });
  const http = vi.fn<typeof fetch>(async (input, init) => {
    if (init?.method === "PUT" && String(input).endsWith(".webm"))
      return Response.redirect("https://other.example/elsewhere", 307);
    return pod.fetch(input, init);
  });
  const store = createNotesStore({ fetch: http, podRoot: POD, webId: `${POD}#me` });
  await expect(store.uploadImage(sound())).rejects.toThrow();
  expect(http.mock.calls.filter(([, init]) => init?.body instanceof Blob)).toHaveLength(1);
  expect(http.mock.calls.every(([input]) => String(input).startsWith(POD))).toBe(true);
});

it("keeps the original refusal even if the unread stream can no longer be cancelled", async () => {
  const refused = new Response("denied", { status: 403 });
  await refused.text();
  await expect(
    uploadRecording(sound(), `${POD}notes/media/`, async () => refused),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    uploadRecording(sound(), `${POD}notes/media/`, async (_url, init) =>
      init?.method === "PUT" ? new Response(null, { status: 412 }) : refused,
    ),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    readRecording(VOICE, async () => refused, new AbortController().signal),
  ).rejects.toMatchObject({ status: 403 });
});
