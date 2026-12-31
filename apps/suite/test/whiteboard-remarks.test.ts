// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// Comments by people who may read a board but not draw on it: files beside the board that are
// taken into it by someone who may, and the access that lets them be left there.

import { emptyScene, type Scene } from "@jeswr/excalidraw-scene";
import { parseRdf } from "@jeswr/fetch-rdf";
import { ownerPolicy, readWac, writeWac } from "@jeswr/pod-access";
import { StorageError } from "@jeswr/storage-client";
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";
import {
  HEARD_KEY,
  hear,
  heardOf,
  keepComments,
  placeAt,
  type Remark,
  readRemark,
  removeMessage,
  reply,
  resolveThread,
  saidSince,
  startThread,
  threadsOf,
  withHeard,
  withoutComments,
  withThreads,
} from "../src/apps/whiteboard/lib/comments";
import { QUIET_LOOK_MS } from "../src/apps/whiteboard/lib/look";
import { mergeScenes } from "../src/apps/whiteboard/lib/merge";
import { BoardRemarks, remarksOf, type Waiting } from "../src/apps/whiteboard/lib/remarks";
import { BoardSharingAdapter } from "../src/apps/whiteboard/lib/sharing";
import { setVersionAccess } from "../src/apps/whiteboard/lib/version-access";
import { versionsOf } from "../src/apps/whiteboard/lib/versions";
import { RemarkPost } from "../src/apps/whiteboard/state/outbox";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { wacView } from "../src/lib/wac-view";
import { DependentSharingAdapter } from "../src/shell/share/dependent-adapter";
import { overAcp } from "./forms-pod";

const POD = "https://pod.example/alice/";
const OWNER = `${POD}profile/card#me`;
const BOB = "https://bob.example/profile/card#me";
const BOARD = `${POD}whiteboards/b1.ttl`;
const CANVAS = `${POD}whiteboards/b1.excalidraw`;
const FOLDER = `${POD}whiteboards/b1.comments/`;
const at = (minute: number) => new Date(Date.UTC(2026, 11, 24, 12, minute));
const words = (scene: Scene) =>
  threadsOf(scene).map(({ messages }) => messages.map(({ text }) => text));

const empty = emptyScene();
const asked = startThread(empty, placeAt(empty, [10, 20]), BOB, "Why is this blue?", at(1));
const [question] = saidSince(empty, asked) as [Remark];
const thread = question.place.id;
const answered = reply(asked, thread, BOB, "And this one?", at(2));
const [answer] = saidSince(asked, answered) as [Remark];

it("finds what was newly said, and whether it begins a conversation", () => {
  expect(question).toMatchObject({ begins: true, message: { by: BOB, text: "Why is this blue?" } });
  expect(answer).toMatchObject({ begins: false, message: { text: "And this one?" } });
  expect(saidSince(answered, answered)).toEqual([]);
});
it("takes comments into a board once, in the order they were said", () => {
  const board = hear(empty, [answer, question]);
  expect(words(board)).toEqual([["Why is this blue?", "And this one?"]]);
  expect(hear(board, [question, answer])).toBe(board);
  // Deleted from the board, it is not brought back while its file is still there.
  const without = removeMessage(board, thread, question.message.id);
  expect(hear(without, [question, answer])).toBe(without);
});
it("opens a resolved conversation again when a viewer answers in it", () => {
  const board = resolveThread(asked, thread, true);
  expect(threadsOf(hear(board, [answer]))[0]).toMatchObject({ resolved: false });
});
it("knows its own comment under the name the pod gave the file", () => {
  const board = hear(asked, [{ ...question, name: "renamed.json" }]);
  expect(words(board)).toEqual([["Why is this blue?"]]);
  expect(heardOf(board)).toEqual(["renamed.json"]);
});
it("puts two waiting questions in the order they were asked", () => {
  const second = startThread(empty, placeAt(empty, [0, 0]), BOB, "Second", at(5));
  const [later] = saidSince(empty, second) as [Remark];
  expect(words(hear(empty, [later, question]))).toEqual([["Why is this blue?"], ["Second"]]);
});
it("lets an answer go when its conversation has been deleted", () => {
  const board = hear(empty, [answer]);
  expect(threadsOf(board)).toEqual([]);
  expect(heardOf(board)).toEqual([answer.name]);
});
it("leaves a comment waiting while a conversation or the board is full", () => {
  const [full] = threadsOf(asked);
  const message = question.message;
  const messages = Array.from({ length: 200 }, (_, i) => ({ ...message, id: `m${i}` }));
  const talked = withThreads(empty, [{ ...(full as typeof full & object), messages }]);
  expect(hear(talked, [answer])).toBe(talked);
  const many = Array.from({ length: 1000 }, (_, i) => ({ ...(full as object), id: `t${i}` }));
  const crowded = withThreads(empty, many as never);
  expect(hear(crowded, [question])).toBe(crowded);
});
it("leaves room for drawing however much viewers write", () => {
  const long = { ...question.message, text: "x".repeat(5000) };
  const many = Array.from({ length: 300 }, (_, i) => ({
    ...question,
    name: `${i}.json`,
    place: { ...question.place, id: `t${i}` },
    message: { ...long, id: `m${i}` },
  }));
  const board = hear(empty, many);
  expect(threadsOf(board).length).toBeGreaterThan(150);
  expect(JSON.stringify(threadsOf(board)).length).toBeLessThan(1.1 * 1024 * 1024);
  // The others wait, and a short one still fits.
  expect(heardOf(board)).toHaveLength(threadsOf(board).length);
  // An answer to one that waits is not to a deleted comment, so it waits too.
  const last = many.at(-1) as Remark;
  const next = { ...last, name: "answer.json", begins: false, message: { ...long, id: "a" } };
  expect(heardOf(hear(empty, [...many, next]))).not.toContain("answer.json");
});
it("keeps both people's record of what has been taken in", () => {
  const mine = hear(empty, [question]);
  const theirs = withHeard(empty, ["other.json"]);
  const both = mergeScenes(empty, mine, theirs);
  expect(heardOf(both)).toEqual(["other.json", question.name]);
  expect(words(both)).toEqual([["Why is this blue?"]]);
  expect(HEARD_KEY in withoutComments(both)).toBe(false);
  expect(heardOf(keepComments(both, empty))).toEqual(heardOf(both));
  expect(
    heardOf(
      withHeard(
        empty,
        Array.from({ length: 600 }, (_, i) => `${i}`),
      ),
    ),
  ).toHaveLength(500);
  expect(HEARD_KEY in withHeard(both, [])).toBe(false);
});
it.each([
  "nonsense",
  "null",
  "{}",
  JSON.stringify({ place: question.place, message: { ...question.message, by: "javascript:1" } }),
  JSON.stringify({ place: { ...question.place, x: "far" }, message: question.message }),
])("reads nothing from a file that is no comment: %s", (text) => {
  expect(readRemark("a.json", text)).toBeNull();
});
it("reads nothing from a file whose name is too long to keep", () => {
  expect(readRemark("a".repeat(300), JSON.stringify(question))).toBeNull();
});

const all = (...remarks: Remark[]): Waiting => ({ remarks, whole: true });
const pod = () => createDemoPod({ root: POD, seed: [] });
type Fetch = typeof globalThis.fetch;
const putFolder = (fetch: Fetch) =>
  fetch(FOLDER, {
    method: "PUT",
    headers: {
      "content-type": "text/turtle",
      link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
    },
  });

it("leaves comments in the folder beside the board, and clears them away", async () => {
  expect(remarksOf(BOARD)).toBe(FOLDER);
  const { fetch } = pod();
  const calls = vi.fn(fetch as Fetch);
  const remarks = new BoardRemarks(FOLDER, calls);
  expect(await remarks.list()).toBeNull();
  await putFolder(fetch as Fetch);
  expect(await remarks.list()).toEqual(all());
  await remarks.post(question);
  await remarks.post(answer);
  const { remarks: found, whole } = (await remarks.list()) as Waiting;
  expect(whole).toBe(true);
  expect(words(hear(empty, found))).toEqual([["Why is this blue?", "And this one?"]]);
  // A comment never changes, so each is read once.
  calls.mockClear();
  await remarks.list();
  expect(calls).toHaveBeenCalledTimes(1);
  await remarks.clear([...found.map(({ name }) => name), "gone.json"]);
  expect(await remarks.list()).toEqual(all());
});
it("clears only the comment versions that were read into the board", async () => {
  const { fetch } = pod();
  await putFolder(fetch as Fetch);
  const personal = `${FOLDER}personal.json`;
  const body = JSON.stringify({ notes: "Keep these words" });
  const put = (url: string) =>
    fetch(url, { method: "PUT", body, headers: { "content-type": "application/json" } });
  await put(personal);
  const remarks = new BoardRemarks(FOLDER, fetch as Fetch);
  await remarks.post(question);
  const {
    remarks: [found],
  } = (await remarks.list()) as Waiting;
  if (!found) throw new Error("Expected a comment");
  const replaced = `${FOLDER}${found.name}`;
  await put(replaced);
  await remarks.clear([found.name, ...remarks.useless()]);
  for (const file of [personal, replaced]) expect(await (await fetch(file)).text()).toBe(body);
});

it("ignores what is no comment, and waits for one that is out of reach", async () => {
  const { fetch } = pod();
  await putFolder(fetch as Fetch);
  const http = fetch as Fetch;
  await http(`${FOLDER}big.json`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...question, padding: "x".repeat(70_000) }),
  });
  let down = true;
  const remarks = new BoardRemarks(FOLDER, async (input, init) =>
    down && String(input).includes(question.message.id) && init?.method !== "POST"
      ? new Response("busy", { status: 503 })
      : http(input, init),
  );
  await remarks.post(question);
  await remarks.post(answer);
  // The answer is not shown to be in a deleted conversation while its question can't be read.
  const part = (await remarks.list()) as Waiting;
  expect(part.whole).toBe(false);
  expect(hear(empty, part.remarks, part.whole)).toBe(empty);
  down = false;
  const { remarks: found, whole } = (await remarks.list()) as Waiting;
  expect(found).toHaveLength(2);
  expect(whole).toBe(true);
});
it("is not stopped by hundreds of files that are no comment, and names them for clearing", async () => {
  const { fetch } = pod();
  await putFolder(fetch as Fetch);
  for (let i = 0; i < 301; i++)
    await fetch(`${FOLDER}0-${i}.txt`, {
      method: "PUT",
      headers: { "content-type": "text/plain" },
      body: "junk",
    });
  const remarks = new BoardRemarks(FOLDER, fetch as Fetch);
  await remarks.post(question);
  // Text that can't be read is no more than junk, and once hid every answer.
  await fetch(`${FOLDER}0-bytes.json`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: new Uint8Array([0xff, 0xfe, 0x80]),
  });
  expect(await remarks.list()).toEqual({ remarks: [], whole: false });
  await remarks.list();
  expect(await remarks.list()).toMatchObject({ remarks: [{ begins: true }], whole: true });
  expect(remarks.useless()).toHaveLength(302);
});
it("comes to every comment in turn when there are too many for one look", async () => {
  const { fetch } = pod();
  await putFolder(fetch as Fetch);
  const remarks = new BoardRemarks(FOLDER, fetch as Fetch);
  for (let i = 0; i < 310; i++)
    await remarks.post({ ...question, message: { ...question.message, id: `m${1000 + i}` } });
  const looks = [];
  for (let i = 0; i < 3; i++) looks.push((await remarks.list()) as Waiting);
  expect(looks.map((look) => look.remarks.length)).toEqual([300, 10, 300]);
  expect(looks.every(({ whole }) => !whole)).toBe(true);
});
it("asks again when the first answer about access is lost", async () => {
  let asked = 0;
  const remarks = new BoardRemarks(FOLDER, async () => {
    if (!asked++) throw new TypeError("offline");
    return new Response(null, { headers: { "wac-allow": 'user="read append"' } });
  });
  expect(await remarks.open()).toBe(true);
});
it.each([
  ['"1"', '"1"'],
  // A weak version can't be asked for.
  ['W/"1"', null],
  [null, null],
])("closes the folder to everyone but the board's owner: %s", async (etag, asked) => {
  const calls: [string, string, string | null][] = [];
  const remarks = new BoardRemarks(FOLDER, async (input, init) => {
    const condition = new Headers(init?.headers).get("if-match");
    calls.push([init?.method ?? "GET", String(input), condition]);
    return new Response(null, { headers: etag ? { etag } : {} });
  });
  await remarks.close();
  expect(calls).toEqual([
    ["GET", `${FOLDER}.acl`, null],
    ["DELETE", `${FOLDER}.acl`, asked],
  ]);
});
it("leaves a folder without rules of its own as it is", async () => {
  const fetch = vi.fn(async () => new Response(null, { status: 404 }));
  await new BoardRemarks(FOLDER, fetch).close();
  expect(fetch).toHaveBeenCalledTimes(1);
});
it.each([
  [412, true],
  [403, false],
])("tries without adding anything when the pod says nothing of access: %s", async (status, may) => {
  const asked: RequestInit[] = [];
  const remarks = new BoardRemarks(FOLDER, async (_, init = {}) => {
    asked.push(init);
    return new Response(null, { status: init.method === "POST" ? status : 200 });
  });
  expect(await remarks.open()).toBe(may);
  // No file has this version, so nothing can be added.
  expect(new Headers(asked[1]?.headers).get("if-match")).toMatch(/^"none-/);
});
it.each([
  ['user="read append"', true],
  ['user="read write"', true],
  ['user="read"', false],
  [null, false],
])("asks the pod whether this person may comment: %s", async (allow, may) => {
  const remarks = new BoardRemarks(
    FOLDER,
    async () => new Response(null, { headers: allow ? { "wac-allow": allow } : {} }),
  );
  expect(await remarks.open()).toBe(may);
});
it("can't comment where the folder is closed, and says what went wrong", async () => {
  // Letting go of an answer that isn't wanted can fail too.
  const stuck = () =>
    new ReadableStream({
      cancel() {
        throw new Error("stuck");
      },
    });
  const closed = new BoardRemarks(FOLDER, async () => new Response(stuck(), { status: 403 }));
  expect(await closed.open()).toBe(false);
  await expect(closed.list()).rejects.toMatchObject({ code: "forbidden" });
  const broken = new BoardRemarks(FOLDER, async () => new Response("no", { status: 500 }));
  await expect(broken.post(question)).rejects.toMatchObject({ code: "invalid-response" });
});

const told = { found: vi.fn(), late: vi.fn(), refused: vi.fn() };
const box = {
  list: vi.fn(async (): Promise<Waiting | null> => all()),
  post: vi.fn(async (_remark: Remark) => {}),
  clear: vi.fn(async (_names: readonly string[]) => {}),
  useless: vi.fn((): string[] => []),
};
const board = {
  now: vi.fn((): Scene => empty),
  current: vi.fn(async () => true),
  stored: undefined as (() => Scene | null) | undefined,
};
beforeEach(() => {
  vi.clearAllMocks();
  box.list.mockResolvedValue(all());
  box.post.mockResolvedValue();
});
const fail = (code: ConstructorParameters<typeof StorageError>[0]) =>
  new StorageError(code, { url: FOLDER, method: "POST" });

it("sends a comment again until the pod has it, and says so only once", async () => {
  const post = new RemarkPost(box, told, board);
  box.post.mockRejectedValue(new TypeError("offline"));
  await post.send(question);
  await post.look();
  expect(told.late).toHaveBeenCalledTimes(1);
  expect(post.unsent).toBe(true);
  box.post.mockResolvedValue();
  await post.look();
  expect(post.unsent).toBe(false);
  expect(box.post).toHaveBeenCalledTimes(3);
});
it("doesn't send a comment twice when it arrived but the answer was lost, or is still on its way", async () => {
  const post = new RemarkPost(box, told, board);
  let arrive = () => {};
  box.post.mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)));
  void post.send(question);
  const looking = post.look();
  // Leaving the board waits for it, and has nothing to ask.
  const settled = post.settle();
  await Promise.resolve();
  arrive();
  await looking;
  expect(await settled).toBe(true);
  expect(box.post).toHaveBeenCalledTimes(1);
  box.post.mockRejectedValueOnce(new TypeError("cut off"));
  await post.send(answer);
  box.list.mockResolvedValue(all(answer));
  await post.look();
  expect(box.post).toHaveBeenCalledTimes(2);
  expect(post.unsent).toBe(false);
  expect(told.found).toHaveBeenCalledWith(all(answer));
});
it.each(["forbidden", "not-found"] as const)("gives a comment back when it is %s", async (code) => {
  const post = new RemarkPost(box, told, board);
  box.post.mockRejectedValue(fail(code));
  await post.send(question);
  expect(told.refused).toHaveBeenCalledWith(question);
  expect(post.unsent).toBe(false);
});
it("clears away only what the pod's copy of the board has", async () => {
  let stored: Scene | null = null;
  const post = new RemarkPost(box, told, { ...board, stored: () => stored });
  box.list.mockResolvedValue(all(question, answer));
  await post.look();
  stored = empty;
  await post.look();
  expect(box.clear).not.toHaveBeenCalled();
  stored = hear(empty, [question]);
  await post.look();
  expect(box.clear).toHaveBeenCalledWith([question.name]);
  // What is no comment goes as well.
  box.useless.mockReturnValueOnce(["junk.txt"]);
  await post.look();
  expect(box.clear).toHaveBeenLastCalledWith([question.name, "junk.txt"]);
});
it("takes nothing into a board that may be older than the pod's", async () => {
  // The owner had the board from before the conversation began: an answer in it isn't to a
  // deleted comment, and was once thrown away as if it were.
  const post = new RemarkPost(box, told, board);
  box.list.mockResolvedValue(all(answer));
  board.current.mockResolvedValueOnce(false);
  await post.look();
  expect(told.found).not.toHaveBeenCalled();
  await post.look();
  expect(told.found).toHaveBeenCalledWith(all(answer));
  // Nothing is asked about a board that has them all.
  board.current.mockClear();
  board.now.mockReturnValueOnce(hear(asked, [answer]));
  await post.look();
  expect(board.current).not.toHaveBeenCalled();
});
it("sends an answer only after what it answers", async () => {
  const post = new RemarkPost(box, told, board);
  box.post.mockRejectedValueOnce(new TypeError("offline"));
  await post.send(question);
  await post.send(answer);
  expect(box.post.mock.calls).toEqual([[question]]);
  box.post.mockRejectedValueOnce(new TypeError("offline"));
  expect(await post.settle()).toBe(false);
  expect(box.post.mock.calls).toEqual([[question], [question]]);
  expect(await post.settle()).toBe(true);
  expect(box.post.mock.calls.slice(2)).toEqual([[question], [answer]]);
  // Another conversation doesn't wait for it.
  box.post.mockRejectedValueOnce(new TypeError("offline"));
  await post.send(question);
  const other = { ...answer, place: { ...answer.place, id: "other" } };
  await post.send(other);
  expect(box.post).toHaveBeenLastCalledWith(other);
});
it("returns the whole waiting conversation when its first post is refused", async () => {
  const post = new RemarkPost(box, told, board);
  box.post.mockRejectedValueOnce(new TypeError("offline"));
  await post.send(question);
  await post.send(answer);
  const unrelated = {
    ...answer,
    message: { ...answer.message, id: "other" },
    place: { ...answer.place, id: "elsewhere" },
  };
  box.post.mockRejectedValueOnce(new TypeError("offline"));
  await post.send(unrelated);
  box.post.mockRejectedValueOnce(fail("forbidden"));
  expect(await post.settle()).toBe(true);
  expect(told.refused.mock.calls).toEqual([[question], [answer]]);
  expect(box.post.mock.calls).toEqual([[question], [unrelated], [question], [unrelated]]);
});
it("returns a waiting reply when its folder is no longer available", async () => {
  const post = new RemarkPost(box, told, board);
  box.post.mockRejectedValueOnce(new TypeError("offline")).mockRejectedValueOnce(fail("not-found"));
  await post.send(answer);
  box.list.mockResolvedValueOnce(null);
  await post.look();
  expect(told.refused).toHaveBeenCalledWith(answer);
  expect(post.unsent).toBe(false);
});
it("releases the local copy only on delivery or when the same words are found in the same conversation", async () => {
  const post = new RemarkPost(box, told, board);
  const received = vi.fn();
  await post.send(question, received);
  expect(received).toHaveBeenCalledOnce();
  box.post.mockRejectedValue(new TypeError("offline"));
  await post.send(answer, received);
  box.list.mockResolvedValueOnce(
    all(
      { ...answer, place: { ...answer.place, id: "elsewhere" } },
      { ...answer, message: { ...answer.message, by: OWNER } },
      { ...answer, message: { ...answer.message, text: "Different" } },
    ),
  );
  await post.look();
  expect(received).toHaveBeenCalledOnce();
  expect(post.unsent).toBe(true);
  box.list.mockResolvedValue(all(answer));
  await post.look();
  await post.look();
  expect(received).toHaveBeenCalledTimes(2);
  expect(post.unsent).toBe(false);
});
it("looks one at a time, and less often while there is no folder", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(0);
  onTestFinished(() => clock.mockRestore());
  const post = new RemarkPost(box, told, board);
  box.list.mockResolvedValue(null);
  await Promise.all([post.look(), post.look()]);
  expect(box.list).toHaveBeenCalledTimes(1);
  for (let i = 0; i < 20; i++) await post.look();
  expect(box.list).toHaveBeenCalledTimes(1);
  clock.mockReturnValue(QUIET_LOOK_MS);
  await post.look();
  expect(box.list).toHaveBeenCalledTimes(2);
  box.list.mockRejectedValueOnce(new TypeError("offline"));
  for (let i = 0; i < 20; i++) await post.look();
  clock.mockReturnValue(2 * QUIET_LOOK_MS);
  await expect(post.look()).rejects.toThrow("offline");
});

it("collects a first comment on the next quiet check, even after the page was hidden", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(5);
  onTestFinished(() => clock.mockRestore());
  const post = new RemarkPost(box, told, board);
  box.list.mockResolvedValueOnce(null).mockResolvedValueOnce(all(question));
  await post.look();
  clock.mockReturnValue(5 + QUIET_LOOK_MS - 1);
  await post.look();
  expect(box.list).toHaveBeenCalledTimes(1);
  clock.mockReturnValue(5 + QUIET_LOOK_MS);
  await post.look();
  expect(told.found).toHaveBeenCalledWith(all(question));
  await post.look();
  expect(box.list).toHaveBeenCalledTimes(3);
});

it("checks a waiting comment straight away when a new folder becomes available", async () => {
  const post = new RemarkPost(box, told, board);
  box.list.mockResolvedValueOnce(null);
  await post.look();
  box.post.mockRejectedValueOnce(new TypeError("offline"));
  await post.send(question);
  await post.look();
  expect(box.post).toHaveBeenCalledTimes(2);
  expect(post.unsent).toBe(false);
});

/** The demo pod, keeping a board, with a way to make requests fail. */
async function shared(over: (transport: Fetch) => Fetch = (transport) => transport) {
  const { fetch } = pod();
  const http = fetch as Fetch;
  for (const [url, type] of [
    [BOARD, "text/turtle"],
    [CANVAS, "application/json"],
  ] as const)
    await http(url, {
      method: "PUT",
      headers: { "content-type": type },
      body: type === "text/turtle" ? "" : "{}",
    });
  let refuse: (url: string, method: string) => boolean = () => false;
  const session = {
    fetch: over((async (input, init) =>
      refuse(String(input), init?.method ?? "GET")
        ? new Response(null, { status: 500 })
        : http(input, init)) as Fetch),
    storageUrl: POD,
    webId: OWNER,
    mode: "demo",
  };
  const adapter = () => new BoardSharingAdapter({ descriptor: BOARD, blob: CANVAS }, session);
  const signal = new AbortController().signal;
  return {
    adapter,
    session,
    signal,
    when: (test: typeof refuse) => {
      refuse = test;
    },
    policy: async (url: string) => (await http(`${url}.acl`)).text(),
    roleOf: async (webId = BOB) =>
      (await adapter().load(BOARD, signal)).people.find((person) => person.webId === webId)?.role,
  };
}
it("shares a board with a commenter, who may add to its folder and no more", async () => {
  const { adapter, signal, policy, roleOf } = await shared();
  const access = adapter();
  expect(access.supportsCommenter).toBe(false);
  await access.load(BOARD, signal);
  expect(access.supportsCommenter).toBe(true);
  await access.setPerson(BOARD, BOB, "commenter", { signal });
  expect(await roleOf()).toBe("commenter");
  const folder = await policy(FOLDER);
  expect(folder).toContain("Append");
  expect(await policy(CANVAS)).toContain(BOB);
  // Again changes nothing.
  await access.setPerson(BOARD, BOB, "commenter");
  expect(await policy(FOLDER)).toBe(folder);
  await access.setPerson(BOARD, BOB, null, { narrowOnly: true });
  expect(await roleOf()).toBeUndefined();
  for (const url of [BOARD, CANVAS, FOLDER]) expect(await policy(url)).not.toContain(BOB);
});
it("shares with a commenter where access rules are ACP, and takes all of it back", async () => {
  // What a missing name gives a stranger says that no folder above is open to everyone.
  vi.stubGlobal("fetch", async () => new Response(null, { status: 401 }));
  const { adapter, session, signal, policy, roleOf } = await shared(overAcp);
  const access = adapter();
  await access.load(BOARD, signal);
  await access.setPerson(BOARD, BOB, "commenter");
  expect(await roleOf()).toBe("commenter");
  expect(await policy(FOLDER)).toContain("Append");
  const again = adapter();
  await again.load(BOARD, signal);
  expect(again.supportsCommenter).toBe(true);
  await again.setPerson(BOARD, BOB, null, { narrowOnly: true });
  for (const url of [BOARD, CANVAS, FOLDER]) expect(await policy(url)).not.toContain(BOB);
  // Deleting the board closes the folder too.
  await again.setPerson(BOARD, BOB, "commenter");
  await new BoardRemarks(FOLDER, wacView(session.fetch, POD)).close();
  expect(await policy(FOLDER)).not.toContain(BOB);
});
it("takes no one off a board while the rules of its comments can't be read", async () => {
  // The dialog used to show a commenter as a viewer, and say they were removed while they could
  // still read and add comments.
  const { adapter, signal, policy, when } = await shared();
  const access = adapter();
  await access.load(BOARD, signal);
  await access.setPerson(BOARD, BOB, "commenter");
  when((url) => url === `${FOLDER}.acl`);
  await expect(adapter().load(BOARD, signal)).rejects.toMatchObject({
    code: "dependents-unavailable",
  });
  await expect(adapter().setPerson(BOARD, BOB, null)).rejects.toBeTruthy();
  expect(await policy(BOARD)).toContain(BOB);
});
it.each([
  ["WAC", undefined],
  ["ACP", overAcp],
] as const)("lets named editors add versions without viewing or changing earlier drawings on %s", async (_, view) => {
  vi.stubGlobal("fetch", async () => new Response(null, { status: 401 }));
  const { adapter, signal, policy, session } = await shared(view);
  const folder = BOARD.replace(/\.ttl$/, ".versions/");
  const access = adapter();
  await access.load(BOARD, signal);
  await access.setPerson(BOARD, BOB, "editor");
  const source = `${folder}.acl`;
  // The ACP server can hold separate resource and member rules for its owner.
  // Check the effective policy including what it inherits.
  const http = wacView(session.fetch, POD);
  await http(folder, { method: "HEAD" });
  expect(await policy(folder)).toContain(BOB);
  const rules = readWac(
    await parseRdf(await (await http(source, { cache: "no-store" })).text(), "text/turtle", {
      baseIRI: source,
    }),
    folder,
    source,
  );
  expect(rules.grants).toHaveLength(2);
  const forPerson = (who: string) =>
    rules.grants.find((rule) =>
      rule.who.flat().some((subject) => subject.kind === "agent" && subject.webId === who),
    );
  expect(forPerson(OWNER)?.appliesTo).toBe("both");
  expect(forPerson(BOB)).toMatchObject({ modes: new Set(["append"]), appliesTo: "resource" });
  // A fresh tab takes back both editing and adding versions.
  const next = adapter();
  await next.load(BOARD, signal);
  await next.setPerson(BOARD, BOB, "commenter", { narrowOnly: true });
  expect(await policy(folder)).not.toContain(BOB);
});
it.each([
  "opening the folder",
  "applying its policy",
])("checks the invitation when another tab changes the role while %s", async (stage) => {
  const folder = versionsOf(BOARD);
  const down = Promise.withResolvers<void>(),
    resume = Promise.withResolvers<void>();
  let hold = true;
  const { adapter, signal, policy } = await shared((http) => async (input, init) => {
    const pause =
      stage === "opening the folder"
        ? String(input) === folder && init?.method === "HEAD"
        : String(input) === `${folder}.acl` &&
          init?.method === "PUT" &&
          String(init.body).includes(BOB);
    if (hold && pause) {
      hold = false;
      down.resolve();
      await resume.promise;
    }
    return http(input, init);
  });
  const grant = adapter();
  await grant.load(BOARD, signal);
  const granting = grant.setPerson(BOARD, BOB, "editor");
  await down.promise;
  const narrow = adapter();
  await narrow.load(BOARD, signal);
  await narrow.setPerson(BOARD, BOB, "viewer", { narrowOnly: true });
  resume.resolve();
  await granting;
  expect(await policy(folder)).not.toContain(BOB);
});

it("completes version revocation when the sharing dialog closes during removal", async () => {
  const controller = new AbortController();
  let withdrawing = false;
  const folder = versionsOf(BOARD);
  const { adapter, signal, policy } = await shared((http) => async (input, init) => {
    if (withdrawing && String(input) === folder) {
      controller.abort();
      init?.signal?.throwIfAborted();
    }
    return http(input, init);
  });
  const access = adapter();
  await access.load(BOARD, signal);
  await access.setPerson(BOARD, BOB, "editor");
  expect(await policy(folder)).toContain(BOB);
  withdrawing = true;
  await access.setPerson(BOARD, BOB, null, { signal: controller.signal });
  expect(controller.signal.aborted).toBe(true);
  expect(await policy(folder)).not.toContain(BOB);
});
it("shares public links and viewer access without adding anyone to history", async () => {
  const { adapter, signal, policy } = await shared();
  const access = adapter();
  await access.load(BOARD, signal);
  await access.setPerson(BOARD, BOB, "viewer");
  await access.setGeneral(BOARD, { mode: "link", role: "editor" });
  expect(await policy(versionsOf(BOARD))).not.toMatch(/Append|Agent/);
});

it("leaves the board available to edit and warns if a history grant cannot be verified", async () => {
  const { adapter, signal, when, roleOf, policy } = await shared();
  const access = adapter();
  await access.load(BOARD, signal);
  const folder = versionsOf(BOARD);
  when((url, method) => url === folder && method === "PUT");
  await access.setPerson(BOARD, BOB, "editor");
  expect(await roleOf()).toBe("editor");
  expect((await access.load(BOARD, signal)).updateWarning).toMatch(/versions folder/);
  when(() => false);
  await access.setPerson(BOARD, BOB, "editor");
  expect((await access.load(BOARD, signal)).updateWarning).toBeUndefined();
  expect(await policy(folder)).toContain(BOB);
  await access.setPerson(BOARD, BOB, null);
  expect(await policy(folder)).not.toContain(BOB);
});

it("keeps a later version policy when the pod reports a conflict", async () => {
  const { session, signal, policy, when } = await shared();
  const folder = versionsOf(BOARD);
  await setVersionAccess(session, BOARD, BOB, true, signal);
  const granted = await policy(folder);
  when((url, method) => url === `${folder}.acl` && method === "PUT");
  await expect(setVersionAccess(session, BOARD, BOB, false, signal)).rejects.toThrow();
  expect(await policy(folder)).toEqual(granted);
  await setVersionAccess(session, BOARD, BOB, true, signal);
  when(() => false);
  await setVersionAccess(session, BOARD, `${POD}other#me`, true, signal);
  await setVersionAccess(session, BOARD, BOB, false, signal);
  expect(await policy(folder)).toContain(`${POD}other#me`);
  expect(await policy(folder)).not.toContain(BOB);
});

it("makes no history grant for the owner or an invalid address", async () => {
  const { session, signal } = await shared();
  for (const person of [OWNER, "not an address"])
    await expect(setVersionAccess(session, BOARD, person, true, signal)).rejects.toThrow();
});

it("leaves an inherited history folder alone when taking back a board", async () => {
  const { session, signal } = await shared();
  const folder = versionsOf(BOARD);
  await session.fetch(folder, {
    method: "PUT",
    headers: {
      "content-type": "text/turtle",
      link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
    },
  });
  expect((await session.fetch(folder, { method: "HEAD" })).ok).toBe(true);
  await setVersionAccess(session, BOARD, BOB, false, signal);
  expect((await session.fetch(`${folder}.acl`)).status).toBe(404);
});

it.each([
  "a missing link",
  "a weak validator",
  "an unrelated owner",
  "a folder removed before the write",
  "a folder removed after the write",
  "a policy removed after the write",
  "an unreadable policy",
])("requires the same private folder and policy throughout a change with %s", async (condition) => {
  const { session, signal, policy } = await shared();
  const folder = versionsOf(BOARD);
  const acl = `${folder}.acl`;
  const other = `${POD}other#me`;
  await setVersionAccess(session, BOARD, BOB, true, signal);
  const before = await policy(folder);
  let writes = 0,
    heads = 0;
  const send: Fetch = async (input, init) => {
    const url = String(input);
    if (url === folder && init?.method === "HEAD") {
      heads++;
      if (condition === "a missing link")
        return new Response(null, { headers: { link: `<${folder}elsewhere.acl>; rel="acl"` } });
      if (
        (condition === "a folder removed before the write" && heads === 2) ||
        (condition === "a folder removed after the write" && writes)
      )
        return new Response(null, { status: 404 });
    }
    if (url === acl) {
      if (init?.method === "PUT") writes++;
      if (condition === "a policy removed after the write" && writes && !init?.method)
        return new Response(null, { status: 404 });
      if (condition === "an unreadable policy") return new Response(null, { status: 403 });
      if (condition === "an unrelated owner" || condition === "a weak validator") {
        return new Response(await writeWac(ownerPolicy(other, true), folder, acl), {
          headers: {
            "content-type": "text/turtle",
            etag: condition === "a weak validator" ? 'W/"1"' : '"1"',
          },
        });
      }
    }
    return session.fetch(input, init);
  };
  await expect(
    setVersionAccess({ ...session, fetch: send }, BOARD, other, true, signal),
  ).rejects.toThrow();
  if (condition.includes("after the write")) expect(writes).toBe(1);
  else {
    expect(writes).toBe(0);
    expect(await policy(folder)).toEqual(before);
  }
});

it("uses readback for a lost response and leaves any other grants untouched", async () => {
  const { session, signal, policy } = await shared();
  const folder = versionsOf(BOARD);
  await setVersionAccess(session, BOARD, BOB, true, signal);
  let writes = 0;
  const send: Fetch = async (input, init) => {
    const response = await session.fetch(input, init);
    if (init?.method === "PUT") {
      writes++;
      throw new TypeError("Offline");
    }
    return response;
  };
  await setVersionAccess({ ...session, fetch: send }, BOARD, `${POD}other#me`, true, signal);
  expect(writes).toBe(1);
  expect(await policy(folder)).toContain(BOB);
});

it("requires a fresh policy after a private folder is made", async () => {
  const { session, signal, policy } = await shared();
  const folder = versionsOf(BOARD);
  let reads = 0;
  const send: Fetch = async (input, init) => {
    if (String(input) === `${folder}.acl` && (init?.method ?? "GET") === "GET" && ++reads === 4)
      return new Response(null, { status: 404 });
    return session.fetch(input, init);
  };
  await expect(
    setVersionAccess({ ...session, fetch: send }, BOARD, BOB, true, signal),
  ).rejects.toThrow();
  expect(await policy(folder)).not.toContain(BOB);
});

it("gives an editor the folder as well, and takes only drawing away for a commenter", async () => {
  const { adapter, signal, policy, roleOf } = await shared();
  const access = adapter();
  await access.load(BOARD, signal);
  await access.setPerson(BOARD, BOB, "editor");
  expect(await roleOf()).toBe("editor");
  expect(await policy(FOLDER)).toContain(BOB);
  await access.setPerson(BOARD, BOB, "commenter", { narrowOnly: true });
  expect(await roleOf()).toBe("commenter");
  await access.setPerson(BOARD, BOB, "editor");
  expect(await roleOf()).toBe("editor");
  await access.setPerson(BOARD, BOB, "viewer", { narrowOnly: true });
  expect(await roleOf()).toBe("viewer");
  expect(await policy(FOLDER)).not.toContain(BOB);
  await access.setPerson(BOARD, BOB, "commenter");
  expect(await roleOf()).toBe("commenter");
  await access.setPerson(BOARD, BOB, "viewer", { narrowOnly: true });
  // Someone else took it away meanwhile: a change that was to narrow access must not give any.
  await expect(
    access.setPerson(BOARD, BOB, "commenter", { narrowOnly: true }),
  ).rejects.toMatchObject({ code: "would-grant" });
});
it.each([
  null,
  "viewer",
] as const)("puts things back when an editor who was %s can't be let in", async (before) => {
  const { adapter, signal, policy, roleOf, when } = await shared();
  const access = adapter();
  await access.load(BOARD, signal);
  if (before) await access.setPerson(BOARD, BOB, before);
  let writes = 0;
  // A viewer has the board already; anyone else is given it to comment on first.
  when(
    (url, method) => method === "PUT" && url === `${BOARD}.acl` && ++writes === (before ? 1 : 2),
  );
  await expect(access.setPerson(BOARD, BOB, "editor")).rejects.toBeTruthy();
  when(() => false);
  expect(await roleOf()).toBe(before ?? undefined);
  expect(await policy(FOLDER)).not.toContain(BOB);
});
it("leaves an editor as they were when letting them in again fails", async () => {
  const { adapter, signal, roleOf } = await shared();
  const access = adapter();
  await access.load(BOARD, signal);
  await access.setPerson(BOARD, BOB, "editor");
  const again = vi.spyOn(DependentSharingAdapter.prototype, "setPerson");
  again.mockRejectedValueOnce(new Error("offline"));
  await expect(access.setPerson(BOARD, BOB, "editor")).rejects.toThrow("offline");
  again.mockRestore();
  expect(await roleOf()).toBe("editor");
});
it("says that an editor wasn't let in even when nothing can be put back", async () => {
  const { adapter, signal, when } = await shared();
  const access = adapter();
  await access.load(BOARD, signal);
  let writes = 0;
  when((url, method) => method === "PUT" && url === `${BOARD}.acl` && ++writes > 1);
  await expect(access.setPerson(BOARD, BOB, "editor", { signal })).rejects.toBeTruthy();
});
it("still shares a board on a pod that won't make the folder", async () => {
  const { adapter, signal, roleOf, when } = await shared();
  when((url, method) => method === "PUT" && url === FOLDER);
  const access = adapter();
  await access.load(BOARD, signal);
  expect(access.supportsCommenter).toBe(false);
  await access.setPerson(BOARD, BOB, "editor");
  await expect(access.setPerson(BOARD, BOB, "commenter")).rejects.toMatchObject({
    code: "unsupported",
  });
  expect(await roleOf()).toBe("editor");
});
it("still shares a board when the boards folder is shared with someone", async () => {
  const { adapter, signal, roleOf, when } = await shared();
  const access = adapter();
  // The new folder's own access can't be made private then.
  when((url, method) => method === "PUT" && url === `${FOLDER}.acl`);
  await access.load(BOARD, signal);
  expect(access.supportsCommenter).toBe(false);
  await access.setPerson(BOARD, BOB, "viewer");
  expect(await roleOf()).toBe("viewer");
  await access.setPerson(BOARD, BOB, null);
  expect(await roleOf()).toBeUndefined();
});
it("shares with anyone who has the link, who can't comment", async () => {
  const { adapter, signal, policy } = await shared();
  const access = adapter();
  await access.load(BOARD, signal);
  await access.setGeneral(BOARD, { mode: "link", role: "viewer" });
  expect((await adapter().load(BOARD, signal)).general).toMatchObject({ mode: "link" });
  expect(await policy(FOLDER)).not.toContain("foaf/0.1/Agent");
});
