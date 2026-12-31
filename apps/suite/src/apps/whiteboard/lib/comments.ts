// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
/**
 * Comments pinned to a board. They are kept in the board's own file, in a field Excalidraw leaves
 * alone, so everyone who can open the board sees them and everyone who can draw on it can answer.
 */
import {
  elementBounds,
  newId,
  type Point,
  type Scene,
  type SceneElement,
} from "@jeswr/excalidraw-scene";
import { isName, isPerson, isPlace, isRecord, ROUNDS_KEY } from "./checks";
import { mergeById } from "./merge-by-id";

export interface BoardMessage {
  id: string;
  /** The WebID of who wrote it. */
  by: string;
  at: string;
  text: string;
}
export interface BoardThread {
  id: string;
  x: number;
  y: number;
  /** The shape it was left on, and where on it as shares of its size: the pin moves with it. */
  shape?: { id: string; across: number; down: number };
  resolved: boolean;
  messages: BoardMessage[];
}
export const COMMENTS_KEY = "whiteboardComments";
export const MAX_COMMENT = 5000;
/** Limit for a single pending comment, including its position and author. */
export const MAX_REMARK_BYTES = 64 * 1024;
// A signed id is still a 223-character opaque id for earlier readers.
export const COMMENT_PROOF = /^wb1([ped])\.([\w-]{87})\.([\w-]{43})\.([\w-]{86})$/;
export const REMOVAL_TEXT = "Comment deleted";
/** Others write this file too, so what is read from it is bounded. */
const MOST_THREADS = 1000;
const MOST_MESSAGES = 200;

function readMessage(value: unknown): BoardMessage[] {
  if (!isRecord(value)) return [];
  const { id, by, at, text } = value;
  return isName(id) &&
    isPerson(by) &&
    typeof at === "string" &&
    !Number.isNaN(Date.parse(at)) &&
    typeof text === "string" &&
    text.trim()
    ? [{ id, by, at, text: text.slice(0, MAX_COMMENT) }]
    : [];
}
function readThread(value: unknown): BoardThread[] {
  if (!isRecord(value) || !Array.isArray(value.messages)) return [];
  const { id, x, y, shape, resolved } = value;
  const messages = value.messages.slice(0, MOST_MESSAGES).flatMap(readMessage);
  if (!isName(id) || !isPlace(x) || !isPlace(y) || !messages.length) return [];
  const on =
    isRecord(shape) && isName(shape.id) && isPlace(shape.across) && isPlace(shape.down)
      ? { shape: { id: shape.id, across: shape.across, down: shape.down } }
      : {};
  return [{ id, x, y, ...on, resolved: resolved === true, messages }];
}
const read = new WeakMap<object, BoardThread[]>();
const NONE: BoardThread[] = [];
/** The comments on a board, oldest first, leaving out anything that is not one. */
export function threadsOf(scene: Scene): BoardThread[] {
  const kept = scene[COMMENTS_KEY];
  if (!Array.isArray(kept)) return NONE;
  let threads = read.get(kept);
  if (!threads) {
    const seen = new Set<string>();
    threads = kept
      .slice(0, MOST_THREADS)
      .flatMap(readThread)
      .filter(({ id }) => !seen.has(id) && seen.add(id));
    read.set(kept, threads);
  }
  return threads;
}
/** The board with these comments. The field goes when there are none. */
export function withThreads(scene: Scene, threads: readonly BoardThread[]): Scene {
  const { [COMMENTS_KEY]: _, ...rest } = scene;
  return (threads.length ? { ...rest, [COMMENTS_KEY]: threads } : rest) as Scene;
}
/** The names of the comments by viewers that have been taken into the board, the newest last. */
export const HEARD_KEY = "whiteboardHeard";
const MOST_HEARD = 500;
/** Room for comments in a board's file, beyond which viewers' comments wait: drawing needs the rest. */
const ROOM = 1024 * 1024;
const TALK = [COMMENTS_KEY, ROUNDS_KEY, HEARD_KEY];
/** A drawing without what was said about it or voted for, for a copy or a file handed on. */
export function withoutComments(scene: Scene): Scene {
  if (!TALK.some((key) => key in scene)) return scene;
  return Object.fromEntries(
    Object.entries(scene).filter(([key]) => !TALK.includes(key)),
  ) as unknown as Scene;
}
/** Undo and redo go through the drawing, and leave the conversation and votes about it alone. */
export function keepComments(from: Scene, to: Scene): Scene {
  if (TALK.every((key) => from[key] === to[key])) return to;
  const kept = TALK.filter((key) => key in from).map((key) => [key, from[key]]);
  return { ...withoutComments(to), ...Object.fromEntries(kept) } as Scene;
}

const message = (by: string, text: string, now: Date, id = newId()): BoardMessage => ({
  id,
  by,
  at: now.toISOString(),
  text: text.trim().slice(0, MAX_COMMENT),
});
/** Where a comment goes: on the shape there, or on the board itself. */
export function placeAt(scene: Scene, [x, y]: Point, on?: string): Omit<BoardThread, "messages"> {
  const e = on === undefined ? undefined : scene.elements.find(({ id }) => id === on);
  const place = { id: newId(), x, y, resolved: false };
  if (!e) return place;
  const box = elementBounds(e);
  return {
    ...place,
    shape: {
      id: e.id,
      across: box.width ? (x - box.x) / box.width : 0,
      down: box.height ? (y - box.y) / box.height : 0,
    },
  };
}
export const startThread = (
  scene: Scene,
  place: Omit<BoardThread, "messages">,
  by: string,
  text: string,
  now = new Date(),
  messageId?: string,
): Scene => {
  const threads = threadsOf(scene);
  if (threads.length >= MOST_THREADS)
    throw new Error("This board can't hold any more comments. Delete some first.");
  return withThreads(scene, [
    ...threads,
    { ...place, messages: [message(by, text, now, messageId)] },
  ]);
};
const change = (scene: Scene, id: string, make: (thread: BoardThread) => BoardThread): Scene =>
  withThreads(
    scene,
    threadsOf(scene).map((thread) => (thread.id === id ? make(thread) : thread)),
  );
/** An answer opens a thread that had been resolved, as it is being talked about again. */
export const reply = (
  scene: Scene,
  id: string,
  by: string,
  text: string,
  now = new Date(),
  messageId?: string,
) =>
  change(scene, id, (thread) => {
    if (thread.messages.length >= MOST_MESSAGES)
      throw new Error("This conversation is full. Start a new comment to go on.");
    return {
      ...thread,
      resolved: false,
      messages: [...thread.messages, message(by, text, now, messageId)],
    };
  });
export const resolveThread = (scene: Scene, id: string, resolved: boolean) =>
  change(scene, id, (thread) => ({ ...thread, resolved }));
export const editMessage = (scene: Scene, id: string, messageId: string, text: string) =>
  change(scene, id, (thread) => ({
    ...thread,
    messages: thread.messages.map((m) =>
      m.id === messageId ? { ...m, text: text.trim().slice(0, MAX_COMMENT) } : m,
    ),
  }));
/** Deleting a question doesn't delete the answers. The last message takes the pin with it. */
export function removeMessage(scene: Scene, id: string, messageId: string): Scene {
  const thread = threadsOf(scene).find((t) => t.id === id);
  if (thread?.messages.length === 1 && thread.messages[0]?.id === messageId)
    return withThreads(
      scene,
      threadsOf(scene).filter((t) => t.id !== id),
    );
  return change(scene, id, (t) => ({
    ...t,
    messages: t.messages.filter((m) => m.id !== messageId),
  }));
}
/** Restore only what this action removed, in its earlier position. Never roll back a reply. */
export function bringBack(scene: Scene, before: BoardThread, removed?: BoardMessage): Scene {
  const now = threadsOf(scene).find(({ id }) => id === before.id);
  if (!now) {
    if (threadsOf(scene).length >= MOST_THREADS)
      throw new Error("This board can't hold any more comments. Delete some first.");
    return withThreads(scene, [
      ...threadsOf(scene),
      removed ? { ...before, messages: [removed] } : before,
    ]);
  }
  const present = new Map(now.messages.map((item) => [item.id, item]));
  const messages = before.messages.flatMap((item) => {
    const active = present.get(item.id);
    present.delete(item.id);
    return active ?? (!removed || item.id === removed.id ? item : []);
  });
  messages.push(...present.values());
  if (messages.length > MOST_MESSAGES) throw new Error("This conversation is full.");
  return change(scene, before.id, (thread) => ({ ...thread, messages }));
}
const shapes = new WeakMap<Scene["elements"], Map<string, SceneElement>>();
/** The shapes by id, found once for each drawing however many comments ask. */
function shapesOf({ elements }: Scene) {
  let byId = shapes.get(elements);
  if (!byId) {
    byId = new Map(elements.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
    shapes.set(elements, byId);
  }
  return byId;
}
/** Where a thread's pin is now: on its shape, or where it was left once the shape has gone. */
export function pinOf(scene: Scene, { x, y, shape }: Omit<BoardThread, "messages">): Point {
  const e = shape && shapesOf(scene).get(shape.id);
  if (!e) return [x, y];
  const box = elementBounds(e);
  return [box.x + box.width * shape.across, box.y + box.height * shape.down];
}
/** By time, after the one that began the thread: a slow clock must not put an answer before it. */
const inOrder = (messages: BoardMessage[], begun: string | undefined) =>
  messages.sort(
    (one, two) =>
      Number(two.id === begun) - Number(one.id === begun) || one.at.localeCompare(two.at),
  );
/** Both people's comments: every message either wrote, without those either took away. */
export function mergeThreads(base: Scene, mine: Scene, theirs: Scene): BoardThread[] {
  // A whole conversation missing on one side can still have new replies on
  // the other. Merge at message level even for the very last deletion.
  const before = threadsOf(base);
  const includingRemoved = (scene: Scene) => {
    const here = threadsOf(scene);
    const have = new Set(here.map(({ id }) => id));
    return [
      ...here,
      ...before.filter(({ id }) => !have.has(id)).map((t) => ({ ...t, messages: [] })),
    ];
  };
  return mergeById<BoardThread>(
    before,
    includingRemoved(mine),
    includingRemoved(theirs),
    (b, m, t) => ({
      ...t,
      resolved: b && m.resolved === b.resolved ? t.resolved : m.resolved,
      messages: inOrder(
        mergeById(b?.messages ?? [], m.messages, t.messages, (was, here, there) =>
          was && here.text === was.text ? there : here,
        ),
        (b ?? t).messages[0]?.id,
      ),
    }),
  ).filter(({ messages }) => messages.length);
}

/** A comment by someone who may only read the board, before it is part of the board. */
export interface Remark {
  /** What its file is called, once the pod has it. */
  name: string;
  /** The conversation it belongs to, which it begins when the board doesn't have it. */
  place: Omit<BoardThread, "messages">;
  begins: boolean;
  message: BoardMessage;
  /** An amendment is a new file. The old message is never overwritten in the folder. */
  replaces?: string;
}
export function readRemark(name: string, text: string): Remark | null {
  try {
    const data = JSON.parse(text);
    const { place, begins, message, replaces } = data.withdrawal ?? data;
    const [thread] = readThread({ ...place, resolved: false, messages: [message] });
    if (!thread || !isName(name)) return null;
    const { messages, ...where } = thread;
    if (replaces !== undefined) {
      const proof = COMMENT_PROOF.exec(message.id);
      if (
        !isName(replaces) ||
        !proof ||
        proof[1] === "p" ||
        proof[2] !== COMMENT_PROOF.exec(replaces)?.[2]
      )
        return null;
    }
    if (
      data.withdrawal &&
      (!replaces || !message.id.startsWith("wb1d.") || message.text !== REMOVAL_TEXT)
    )
      return null;
    return {
      name,
      place: where,
      begins: !replaces && data.reply !== true && begins === true,
      message: messages[0] as BoardMessage,
      ...(replaces && { replaces }),
    };
  } catch {
    return null;
  }
}
/** What was newly said between two versions of a board. */
export function saidSince(before: Scene, after: Scene): Remark[] {
  const known = new Map(threadsOf(before).map((thread) => [thread.id, thread]));
  return threadsOf(after).flatMap(({ messages, ...place }) => {
    const had = known.get(place.id);
    return messages
      .filter(({ id }) => !had?.messages.some((message) => message.id === id))
      .map((message) => ({ name: message.id, place, begins: !had, message }));
  });
}
function receipts(scene: Scene): string[] {
  const kept = scene[HEARD_KEY];
  return Array.isArray(kept) ? kept.filter(isName).slice(-MOST_HEARD) : [];
}
// File names are single path segments. A slash separates these local receipts
// from every possible name in the folder. They carry no earlier words.
export const heardOf = (scene: Scene) => receipts(scene).filter((name) => !name.startsWith("/"));
export const withdrawn = (scene: Scene) =>
  new Set(
    receipts(scene)
      .filter((name) => name.startsWith("/"))
      .map((name) => name.slice(1)),
  );
export function withHeard(scene: Scene, heard: readonly string[]): Scene {
  const { [HEARD_KEY]: _, ...rest } = scene;
  return (heard.length ? { ...rest, [HEARD_KEY]: heard.slice(-MOST_HEARD) } : rest) as Scene;
}
export const sameMessage = (a: BoardMessage, b: BoardMessage) =>
  a.id === b.id && a.by === b.by && a.at === b.at && a.text === b.text;
export const isRemoval = (remark: Remark) =>
  !!remark.replaces && remark.message.id.startsWith("wb1d.");

/** A signature was checked against a specific version. Check those words again at commit time. */
export function revise(
  scene: Scene,
  thread: string,
  old: BoardMessage,
  next: BoardMessage | null,
): Scene {
  const original = threadsOf(scene).find((item) => item.id === thread);
  const matches = original?.messages.filter(({ id }) => id === old.id);
  if (matches?.length !== 1 || !sameMessage(matches[0] as BoardMessage, old))
    throw new Error("This comment has changed. Your words are still here.");
  if (!next) return removeMessage(scene, thread, old.id);
  return change(scene, thread, (t) => ({
    ...t,
    messages: t.messages.map((m) => (m.id === old.id ? next : m)),
  }));
}

/** Two independently signed corrections can refer to the same exact words.
 * Compare the public key and target fingerprint, excluding the operation and proof. */
export const sameOrigin = (m: BoardMessage, change: BoardMessage) =>
  m.id.startsWith("wb1e.") &&
  m.by === change.by &&
  m.at === change.at &&
  m.id.slice(5, -87) === change.id.slice(5, -87);

/** Keys are the exact incoming posts. Only a matching original authorises
 * replacement. A second correction next to a sibling can only add words. */
export type VerifiedChanges = ReadonlyMap<Remark, { before: BoardMessage | null; remove: boolean }>;
/**
 * The board with these comments in it, or the same board when it has them all. Each is taken in
 * once, so one that is deleted from the board afterwards stays deleted. `scene` must be the board
 * as it is in the pod: a conversation missing from an older copy need not have been deleted.
 * Without the `whole` of what is waiting, an answer's question may still be to come.
 */
export function hear(
  scene: Scene,
  remarks: readonly Remark[],
  whole = true,
  verified?: VerifiedChanges,
): Scene {
  const heard = new Set(receipts(scene));
  const threads = new Map(threadsOf(scene).map((thread) => [thread.id, thread]));
  const fresh = remarks
    .filter(({ name }) => !heard.has(name))
    .sort(
      (a, b) => Number(b.begins) - Number(a.begins) || a.message.at.localeCompare(b.message.at),
    );
  const taken: string[] = [];
  /** Conversations that there is no room to begin. */
  const waiting = new Set<string>();
  let room = fresh.length || verified?.size ? ROOM - JSON.stringify(threadsOf(scene)).length : 0;
  for (const { name, place, begins, message, replaces } of fresh) {
    if (replaces) continue;
    const thread = threads.get(place.id);
    const size = JSON.stringify([place, message]).length;
    const duplicate = thread?.messages.find(({ id }) => id === message.id);
    if (duplicate) {
      if (sameMessage(duplicate, message)) taken.push(name);
      continue;
    }
    if (!thread && !begins) {
      if (!whole || waiting.has(place.id)) continue;
      // New posts retain their own pin if the question goes away while an
      // answer is being written. Earlier files follow the earlier deletion rule.
      if (!message.id.startsWith("wb1p.")) {
        taken.push(name);
        continue;
      }
    }
    if (
      size <= room &&
      (thread ? thread.messages.length < MOST_MESSAGES : threads.size < MOST_THREADS)
    ) {
      const { messages, ...where } = thread ?? { ...place, messages: [] };
      threads.set(place.id, {
        ...where,
        resolved: false,
        messages: inOrder([...messages, message], messages[0]?.id),
      });
      room -= size;
      taken.push(name);
    } else if (!thread) waiting.add(place.id);
  }
  // A correction can arrive before its original file, and a further correction
  // can arrive before either. Each pass must use at least one verified file.
  const changes = [...(verified ?? [])]
    .filter(([item]) => !item.name || fresh.includes(item))
    .sort(([, a], [, b]) => Number(a.remove) - Number(b.remove));
  const settled = new Set<Remark>();
  for (let progress = changes.length > 0; progress; ) {
    progress = false;
    for (const [amendment, { before: old, remove }] of changes) {
      const { name, place, message } = amendment;
      if (settled.has(amendment)) continue;
      const thread = threads.get(place.id);
      if (!thread) continue;
      const matches = thread.messages.filter((m) => m.id === old?.id);
      const target = matches[0];
      if (matches.length > 1 || (target && !sameMessage(target, old as BoardMessage))) continue;
      if (!target && !thread.messages.some((m) => sameOrigin(m, message))) continue;
      const already = thread.messages.find((m) => m.id === message.id);
      if (already && !sameMessage(already, message)) continue;
      const size = remove || already ? 0 : JSON.stringify(message).length;
      const difference = size - (target ? JSON.stringify(target).length : 0);
      if (difference > 0 && difference > room) continue;
      let messages = thread.messages;
      if (target) {
        // A newer edit may have already consumed this embedded one.
        const replace = !remove && (name || already);
        messages = messages.flatMap((m) =>
          m === target ? (replace ? message : []) : m === already ? [] : m,
        );
        taken.push(`/${target.id}`);
      } else if (!remove && !already) {
        if (messages.length >= MOST_MESSAGES) continue;
        messages = [...messages, message];
      }
      if (messages.length) threads.set(place.id, { ...thread, messages });
      else threads.delete(place.id);
      room -= difference;
      if (name) taken.push(name);
      settled.add(amendment);
      progress = true;
    }
  }
  if (!taken.length && !settled.size) return scene;
  return withHeard(withThreads(scene, [...threads.values()]), [...new Set([...heard, ...taken])]);
}
export const mergeHeard = (mine: Scene, theirs: Scene) => [
  ...new Set([...receipts(theirs), ...receipts(mine)]),
];
