// AUTHORED-BY GPT-6.3 Astra
import { createRequire } from "node:module";
import { emptyScene, parseScene, type Scene, serializeScene } from "@jeswr/excalidraw-scene";
import { StorageError } from "@jeswr/storage-client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  type CommentAuthor,
  checkChanges,
  commentAuthor,
} from "../src/apps/whiteboard/lib/comment-edits";
import {
  type BoardMessage,
  type BoardThread,
  bringBack,
  hear,
  heardOf,
  isRemoval,
  placeAt,
  type Remark,
  readRemark,
  reply,
  resolveThread,
  revise,
  threadsOf,
  withoutComments,
  withThreads,
} from "../src/apps/whiteboard/lib/comments";
import { mergeScenes } from "../src/apps/whiteboard/lib/merge";
import { BoardRemarks } from "../src/apps/whiteboard/lib/remarks";
import { LocalRevisions, RemarkPost } from "../src/apps/whiteboard/state/outbox";

const { IDBFactory, IDBObjectStore: Store } = createRequire(
  new URL("../../../packages/solid-offline/package.json", import.meta.url),
)("fake-indexeddb") as { IDBFactory: new () => IDBFactory; IDBObjectStore: typeof IDBObjectStore };
const folder = "https://example.test/pod/whiteboards/board.comments/";
const by = "https://writer.example/card#me";
const other = "https://reader.example/card#me";
const empty = emptyScene();
const place = placeAt(empty, [20, 30]);
const words = (scene: Scene) => threadsOf(scene).flatMap((t) => t.messages.map((m) => m.text));
const read = async (scene: Scene, items: Remark[], whole = true) =>
  hear(scene, items, whole, await checkChanges(folder, scene, items));
const item = (message: BoardMessage, previous?: BoardMessage): Remark => ({
  name: `${message.id}.json`,
  begins: !previous,
  place,
  message,
  ...(previous && { replaces: previous.id }),
});
let writer: CommentAuthor;
let original: Remark;
let edit: Remark;
let deletion: Remark;
beforeEach(async () => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  writer = (await commentAuthor(folder, by)) as CommentAuthor;
  original = item(await writer.write(place.id, "At noon"));
  edit = item(await writer.write(place.id, "After lunch", original.message), original.message);
  deletion = item(await writer.write(place.id, null, edit.message), edit.message);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("keeps non-extractable keys separate for each account and board and shares one key across tabs", async () => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  const stored = vi.spyOn(Store.prototype, "add");
  const [one, two] = await Promise.all([commentAuthor(folder, by), commentAuthor(folder, by)]);
  if (!one || !two) throw new Error("Expected signing keys");
  expect(one.persistent).toBe(true);
  expect(stored).toHaveBeenCalledOnce();
  const [pair, key] = stored.mock.calls[0] as [CryptoKeyPair, string];
  expect(pair.privateKey.extractable).toBe(false);
  expect(key).not.toContain(by);
  expect(key).not.toContain(folder);
  const posted = await one.write(place.id, "  Signed here  ");
  expect(posted.text).toBe("Signed here");
  expect(posted.id.length).toBeLessThan(251);
  expect(await two.owns(place.id, posted)).toBe(true);
  expect(await (await commentAuthor(folder, by))?.owns(place.id, posted)).toBe(true);
  expect(await (await commentAuthor(folder, other))?.owns(place.id, posted)).toBe(false);
  expect(await (await commentAuthor(`${folder}other/`, by))?.owns(place.id, posted)).toBe(false);
  expect(await writer.owns(place.id, posted)).toBe(false);
  await expect(writer.write(place.id, "Changed", posted)).rejects.toThrow("can’t be changed");
});

it("permits edits only for a verified message in this conversation", async () => {
  const m = original.message;
  expect(await writer.owns(place.id, edit.message)).toBe(true);
  expect(await writer.owns(place.id, deletion.message)).toBe(false);
  expect(await writer.owns(place.id, { ...m, text: "Other text" })).toBe(false);
  expect(await writer.owns(place.id, { ...m, id: "earlier" })).toBe(false);
  expect(await writer.owns("other", m)).toBe(false);
  vi.spyOn(crypto.subtle, "verify").mockRejectedValueOnce(new Error("Unavailable"));
  expect(await writer.owns(place.id, m)).toBe(false);
});

it("keeps each new message on readers that store every post as a reply", async () => {
  const sent: string[] = [];
  const remarks = new BoardRemarks(folder, async (url, init) => {
    expect(url).toBe(folder);
    expect(init?.method).toBe("POST");
    sent.push(String(init?.body));
    return new Response(null, { status: 201 });
  });
  await remarks.prepareAuthor(by);
  expect(await remarks.author?.owns(place.id, original.message)).toBe(true);
  for (const pending of [original, edit, deletion]) {
    await remarks.post(pending);
    const raw = sent.at(-1) as string;
    expect(readRemark(pending.name, raw)).toEqual(pending);
    const wire = JSON.parse(raw);
    expect(isRemoval(pending) ? wire.withdrawal : wire).toMatchObject({
      place,
      message: pending.message,
    });
  }
  expect(sent[2]).not.toContain("After lunch");
  const invalid = { place, message: edit.message, replaces: "" };
  expect(readRemark("test.json", JSON.stringify(invalid))).toBeNull();
  const past = sent.map((raw, i) => {
    const wire = JSON.parse(raw);
    const { place, begins, message } = wire.withdrawal ?? wire;
    return { name: `${i}.json`, place, begins, message } as Remark;
  });
  const old = hear(empty, past.slice(0, 2));
  expect(words(old)).toEqual(["At noon", "After lunch"]);
  const opened = await read(parseScene(serializeScene(old)), []);
  expect(words(opened)).toEqual(["After lunch"]);
  expect(heardOf(opened)).toEqual(heardOf(old));
  const answered = reply(hear(empty, past), place.id, other, "How about two?");
  const caughtUp = await read(answered, []);
  expect(words(caughtUp)).toEqual(["How about two?"]);
  expect(await read(caughtUp, [])).toBe(caughtUp);
});

it("leaves removal requests for a reader that understands them", async () => {
  const sent: string[] = [];
  const remarks = new BoardRemarks(folder, async (_, init) => {
    sent.push(String(init?.body));
    return new Response(null, { status: 201 });
  });
  await remarks.post(deletion);
  const body = JSON.parse(sent[0] as string);
  expect(body).not.toHaveProperty("message");
  expect(body.withdrawal).toEqual({ place, message: deletion.message, replaces: edit.message.id });
  expect(
    readRemark(
      "change.json",
      JSON.stringify({ withdrawal: { ...body.withdrawal, message: original.message } }),
    ),
  ).toBeNull();
  expect(
    readRemark("change.json", JSON.stringify({ withdrawal: { place, message: deletion.message } })),
  ).toBeNull();
  for (const message of [
    { ...deletion.message, id: "wb1d.other" },
    { ...deletion.message, text: "A different file" },
  ])
    expect(
      readRemark("change.json", JSON.stringify({ withdrawal: { ...body.withdrawal, message } })),
    ).toBeNull();
  expect(
    readRemark(
      "change.json",
      JSON.stringify({ withdrawal: { ...body.withdrawal, replaces: "unrelated" } }),
    ),
  ).toBeNull();
});

it("keeps both corrections when two tabs edit the same message", async () => {
  const otherEdit = item(
    await writer.write(place.id, "At three", original.message),
    original.message,
  );
  const another = item(await writer.write(place.id, null, original.message), original.message);
  const first = await read(empty, [original]);
  for (const both of [
    await read(first, [edit, otherEdit]),
    await read(await read(first, [edit]), [otherEdit]),
    await read(first, [another, edit, otherEdit]),
  ]) {
    expect(words(both).sort()).toEqual(["After lunch", "At three"]);
    expect(heardOf(both)).toEqual(expect.arrayContaining([edit.name, otherEdit.name]));
    expect(words(await read(both, [deletion]))).toEqual(["At three"]);
  }
  const corrected = await read(first, [edit]);
  expect(
    await read(corrected, [
      { ...otherEdit, message: { ...otherEdit.message, text: "Other words" } },
    ]),
  ).toBe(corrected);
  const again = await read(corrected, [{ ...edit, name: "duplicate.json" }]);
  expect(words(again)).toEqual(["After lunch"]);
  expect(heardOf(again)).toContain("duplicate.json");
});

it("takes in a chain of corrections once in any arrival order and leaves all replies", async () => {
  const first = await read(empty, [original]);
  const answered = reply(first, place.id, other, "That works");
  const resolved = resolveThread(answered, place.id, true);
  expect(hear(resolved, [edit])).toBe(resolved);
  const corrected = await read(resolved, [edit]);
  expect(words(corrected)).toEqual(["After lunch", "That works"]);
  expect(threadsOf(corrected)[0]?.resolved).toBe(true);
  const opened = parseScene(serializeScene(corrected));
  expect(await writer.owns(place.id, threadsOf(opened)[0]?.messages[0] as BoardMessage)).toBe(true);
  const removed = await read(opened, [deletion]);
  expect(words(removed)).toEqual(["That works"]);
  expect(await read(removed, [original, edit, deletion])).toBe(removed);
  expect(words(withoutComments(corrected))).toEqual([]);
  expect(serializeScene(withoutComments(corrected))).not.toContain("After lunch");
  const quiet = await read(empty, [deletion, edit, original]);
  expect(words(quiet)).toEqual([]);
  expect(heardOf(quiet)).toEqual([original.name, edit.name, deletion.name]);
  expect(await read(empty, [edit, deletion], false)).toBe(empty);
  expect(isRemoval(edit)).toBe(false);
  expect(isRemoval(deletion)).toBe(true);
});

it("binds a change to exactly the post, writer, content, board and thread that were signed", async () => {
  const first = await read(empty, [original]);
  const originalMessage = original.message;
  const message = edit.message;
  const second = (await commentAuthor(folder, other)) as CommentAuthor;
  const separate = await second.write(place.id, "Later");
  const corrected = await second.write(place.id, "Different", separate);
  const changes: Remark[] = [
    { ...edit, message: { ...message, by: other } },
    { ...edit, message: { ...message, at: "2024-01-01" } },
    { ...edit, message: { ...message, text: "Instead" } },
    { ...edit, message: { ...message, id: message.id.replace("wb1e", "wb1d") } },
    { ...edit, message: { ...message, id: "older-id" } },
    { ...edit, message: { ...corrected, by, at: originalMessage.at } },
    { ...edit, message: originalMessage },
    { ...edit, place: { ...place, id: "another" } },
    { ...edit, replaces: "unrelated" },
  ];
  expect(await read(first, changes)).toBe(first);
  expect((await checkChanges(`${folder}other/`, first, [edit])).size).toBe(0);
  const changed = revise(first, place.id, originalMessage, { ...originalMessage, text: "Changed" });
  expect(await read(changed, [edit])).toBe(changed);
  const verified = await checkChanges(folder, first, [edit]);
  expect(hear(changed, [edit], true, verified)).toBe(changed);
  expect(() => revise(changed, place.id, originalMessage, message)).toThrow("has changed");
  expect(words(revise(first, place.id, originalMessage, null))).toEqual([]);
  vi.spyOn(crypto.subtle, "importKey").mockRejectedValueOnce(new Error("Unsupported"));
  expect(await read(first, [edit])).toBe(first);
});

it("keeps editing available in this tab if local storage is blocked or full", async () => {
  vi.spyOn(Store.prototype, "add").mockImplementationOnce(() => {
    throw new Error("Full");
  });
  const temporary = await commentAuthor(`${folder}new/`, by);
  expect(temporary?.persistent).toBe(false);
  vi.stubGlobal("indexedDB", undefined);
  const author = (await commentAuthor(folder, by)) as CommentAuthor;
  const posted = await author.write(place.id, "Available");
  expect(author.persistent).toBe(false);
  expect(await author.owns(place.id, posted)).toBe(true);
  vi.stubGlobal("crypto", {});
  expect(await commentAuthor(folder, by)).toBeNull();
});

it("checks the previous words again after waiting for the pod and before clearing a file", async () => {
  let current = await read(empty, [original]);
  let stored = current;
  const clear = vi.fn(async () => {});
  const post = new RemarkPost(
    {
      folder,
      list: async () => ({ remarks: [edit], whole: true }),
      clear,
      useless: () => [],
      post: vi.fn(),
    },
    {
      late: vi.fn(),
      refused: vi.fn(),
      found: ({ remarks, verified }) => {
        current = hear(current, remarks, true, verified);
      },
    },
    { now: () => current, stored: () => stored, current: async () => true },
  );
  await post.look();
  expect(words(current)).toEqual(["After lunch"]);
  expect(clear).not.toHaveBeenCalled();
  stored = current;
  await post.look();
  expect(clear).toHaveBeenCalledWith([edit.name]);
  const duplicates = withThreads(current, [{ ...place, messages: [edit.message, edit.message] }]);
  expect(await read(duplicates, [deletion])).toBe(duplicates);
});

it("keeps a corrected or removed message settled across saves from two earlier boards", async () => {
  const earlier = await read(empty, [original]);
  const corrected = await read(empty, [original, edit]);
  const gone = await read(empty, [original, edit, deletion]);
  for (const [current, expected] of [
    [corrected, ["After lunch"]],
    [gone, []],
  ] as const) {
    for (const [one, two] of [
      [earlier, current],
      [current, earlier],
    ] as const) {
      const together = parseScene(serializeScene(mergeScenes(empty, one, two)));
      expect(words(await read(together, []))).toEqual(expected);
    }
  }
  const changed = withThreads(earlier, [
    { ...place, messages: [{ ...original.message, text: "A different reply" }] },
  ]);
  expect(words(await read(mergeScenes(empty, changed, gone), []))).toContain("A different reply");
  expect(serializeScene(gone)).not.toContain("At noon");
  expect(serializeScene(gone)).not.toContain("After lunch");
  expect(serializeScene(withoutComments(gone))).not.toContain(original.message.id);
});

it("keeps a file for review when another copy with the same id has different words", async () => {
  const old = withThreads(empty, [
    { ...place, messages: [{ ...original.message, text: "The same time" }] },
  ]);
  expect(await read(old, [original])).toBe(old);
});

it("keeps a signed reply when the question goes away while its writer is posting", async () => {
  const answer = { ...original, begins: false };
  expect(await read(empty, [answer], false)).toBe(empty);
  expect(words(await read(empty, [answer]))).toEqual(["At noon"]);
  const sent: string[] = [];
  const transport = new BoardRemarks(folder, async (_, init) => {
    sent.push(String(init?.body));
    return new Response(null, { status: 201 });
  });
  await transport.post(answer);
  expect(readRemark(answer.name, sent[0] as string)).toEqual(answer);
  const { begins, place, message } = JSON.parse(sent[0] as string);
  expect(begins).toBe(true);
  expect(words(hear(empty, [{ name: answer.name, begins, place, message }]))).toEqual(["At noon"]);
});

it("leaves earlier replies together until the browser can check their signatures", async () => {
  const past = withThreads(empty, [{ ...place, messages: [original.message, edit.message] }]);
  vi.spyOn(crypto.subtle, "digest").mockRejectedValueOnce(new Error("Unavailable"));
  expect(await read(past, [])).toBe(past);
  expect(words(await read(past, []))).toEqual(["After lunch"]);
  expect(words(await read(past, [deletion]))).toEqual([]);
});

it("preserves unsent changes while the conversation or the board is full", async () => {
  const long = "m".repeat(5000);
  const fillers = Array.from({ length: 200 }, (_, i) => ({
    ...original.message,
    id: `m${i}`,
    text: long,
  }));
  const packed = withThreads(empty, [
    { ...place, messages: [original.message] },
    { ...place, id: "filled", messages: fillers },
    { ...place, id: "elsewhere", messages: fillers },
  ]);
  const large = item(await writer.write(place.id, long, original.message), original.message);
  expect(await read(packed, [large])).toBe(packed);
  const shorter = item(await writer.write(place.id, "Now", original.message), original.message);
  expect(words(await read(packed, [shorter]))[0]).toBe("Now");
  const both = withThreads(empty, [
    {
      ...place,
      messages: [edit.message, ...fillers.slice(1).map((m) => ({ ...m, text: "Full" }))],
    },
  ]);
  expect(await read(both, [shorter])).toBe(both);
  const collision = withThreads(empty, [
    { ...place, messages: [original.message, { ...edit.message, text: "Other text" }] },
  ]);
  expect(await read(collision, [edit])).toBe(collision);
  const replacement = withThreads(empty, [
    { ...place, messages: [{ ...original.message, id: "other" }] },
  ]);
  const verified = await checkChanges(folder, await read(empty, [original]), [edit]);
  expect(hear(replacement, [edit], true, verified)).toBe(replacement);
});

it("restores one message at a time and checks the limits again before undo", async () => {
  const before = reply(await read(empty, [original]), place.id, other, "May I join?");
  const thread = threadsOf(before)[0] as BoardThread;
  expect(words(bringBack(empty, thread, original.message))).toEqual(["At noon"]);
  const changed = withThreads(empty, [
    { ...place, messages: [{ ...original.message, id: "elsewhere", text: "New" }] },
  ]);
  expect(words(bringBack(changed, thread, original.message))).toEqual(["At noon", "New"]);
  const full = withThreads(empty, [
    {
      ...place,
      messages: Array.from({ length: 200 }, (_, i) => ({ ...original.message, id: `m${i}` })),
    },
  ]);
  expect(() => bringBack(full, thread, original.message)).toThrow("conversation is full");
  const crowded = withThreads(
    empty,
    Array.from({ length: 1000 }, (_, i) => ({ ...thread, id: `t${i}` })),
  );
  expect(() => bringBack(crowded, thread, original.message)).toThrow("can't hold any more");
});

it.each([
  "onblocked",
  "onerror",
] as const)("keeps a temporary key when the database reports %s", async (event) => {
  vi.spyOn(indexedDB, "open").mockImplementationOnce(() => {
    const req = {} as IDBOpenDBRequest;
    queueMicrotask(() => (req[event] as () => void)());
    return req;
  });
  const author = await commentAuthor(folder, by);
  expect(author?.persistent).toBe(false);
});

it("closes storage that becomes available only after the tab changed to a temporary key", async () => {
  const close = vi.fn();
  const request = { result: { close } } as unknown as IDBOpenDBRequest;
  vi.spyOn(indexedDB, "open").mockImplementationOnce(() => {
    queueMicrotask(() => (request.onblocked as () => void)());
    return request;
  });
  const author = await commentAuthor(folder, by);
  expect(author?.persistent).toBe(false);
  (request.onsuccess as () => void)();
  expect(close).toHaveBeenCalledOnce();
});

it("applies a pending edit only to its exact original and restores only a refused change", async () => {
  const changes = new LocalRevisions();
  const first = await read(empty, [original]);
  const thread = threadsOf(first)[0] as BoardThread;
  const current = reply(first, place.id, other, "Yes");
  changes.remember({ original: original.message, thread, remark: edit });
  const next = changes.apply(current);
  expect(words(next)).toEqual(["After lunch", "Yes"]);
  expect(changes.apply(next)).toBe(next);
  expect(changes.apply(empty)).toBe(empty);
  const both = withThreads(empty, [{ ...place, messages: [original.message, edit.message] }]);
  expect(words(changes.apply(both))).toEqual(["After lunch"]);
  const duplicates = withThreads(empty, [
    { ...place, messages: [original.message, original.message] },
  ]);
  expect(changes.apply(duplicates)).toBe(duplicates);
  expect(words(changes.refused(next, edit))).toEqual(["At noon", "Yes"]);
  expect(changes.apply(first)).toBe(first);
  const corrected = threadsOf(next)[0] as BoardThread;
  changes.remember({ original: edit.message, thread: corrected, remark: deletion });
  const deleted = changes.apply(next);
  expect(words(deleted)).toEqual(["Yes"]);
  expect(words(changes.refused(deleted, deletion))).toEqual(["After lunch", "Yes"]);
  expect(words(changes.refused(current, original))).toEqual(["Yes"]);
  changes.remember({ original: original.message, thread, remark: edit });
  const saved = await read(first, [edit]);
  expect(changes.apply(saved)).toBe(saved);
  expect(changes.apply(first)).toBe(first);
});

it("preserves waiting corrections across a lost response and returns dependent posts together", async () => {
  const late = vi.fn();
  const refused = vi.fn();
  const received = vi.fn();
  const list = vi.fn(async () => ({ whole: true, remarks: [{ ...edit, replaces: "another" }] }));
  const post = vi.fn().mockRejectedValue(new Error("Offline"));
  const sender = new RemarkPost(
    { folder, post, list, clear: vi.fn(), useless: () => [] },
    { found: vi.fn(), late, refused },
    { now: () => empty, current: async () => true },
  );
  await sender.send(edit, received);
  await sender.look();
  expect(late).toHaveBeenCalledOnce();
  expect(received).not.toHaveBeenCalled();
  list.mockResolvedValueOnce({
    whole: true,
    remarks: [{ ...edit, replaces: original.message.id }],
  });
  await sender.look();
  expect(received).toHaveBeenCalledOnce();
  expect(sender.unsent).toBe(false);
  await sender.send(edit);
  await sender.send(deletion);
  post.mockRejectedValueOnce(new StorageError("forbidden", { url: folder, method: "POST" }));
  expect(await sender.settle()).toBe(true);
  expect(refused.mock.calls).toEqual([[edit], [deletion]]);
});
