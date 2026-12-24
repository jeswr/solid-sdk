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
/** Others write this file too, so what is read from it is bounded. */
const MOST_THREADS = 1000;
const MOST_MESSAGES = 200;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isName = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 256;
const isPlace = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 1e7;
/** Someone's web address, which their name is looked up from. */
function isPerson(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2000) return false;
  try {
    return /^https?:$/.test(new URL(value).protocol);
  } catch {
    return false;
  }
}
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
/** A drawing without what was said about it, for a copy or a file handed to someone else. */
export const withoutComments = (scene: Scene): Scene =>
  COMMENTS_KEY in scene ? withThreads(scene, []) : scene;
/** Undo and redo go through the drawing, and leave the conversation about it alone. */
export const keepComments = (from: Scene, to: Scene): Scene =>
  from[COMMENTS_KEY] === to[COMMENTS_KEY] ? to : withThreads(to, threadsOf(from));

const message = (by: string, text: string, now: Date): BoardMessage => ({
  id: newId(),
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
): Scene => {
  const threads = threadsOf(scene);
  if (threads.length >= MOST_THREADS)
    throw new Error("This board can't hold any more comments. Delete some first.");
  return withThreads(scene, [...threads, { ...place, messages: [message(by, text, now)] }]);
};
const change = (scene: Scene, id: string, make: (thread: BoardThread) => BoardThread): Scene =>
  withThreads(
    scene,
    threadsOf(scene).map((thread) => (thread.id === id ? make(thread) : thread)),
  );
/** An answer opens a thread that had been resolved, as it is being talked about again. */
export const reply = (scene: Scene, id: string, by: string, text: string, now = new Date()) =>
  change(scene, id, (thread) => {
    if (thread.messages.length >= MOST_MESSAGES)
      throw new Error("This conversation is full. Start a new comment to go on.");
    return {
      ...thread,
      resolved: false,
      messages: [...thread.messages, message(by, text, now)],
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
/** Takes one message out, and the whole thread with its first. */
export function removeMessage(scene: Scene, id: string, messageId: string): Scene {
  const thread = threadsOf(scene).find((t) => t.id === id);
  if (thread?.messages[0]?.id === messageId)
    return withThreads(
      scene,
      threadsOf(scene).filter((t) => t.id !== id),
    );
  return change(scene, id, (t) => ({
    ...t,
    messages: t.messages.filter((m) => m.id !== messageId),
  }));
}
/** Undoes a deletion, with whatever has been said in the thread since. */
export function bringBack(scene: Scene, before: BoardThread): Scene {
  const now = threadsOf(scene).find(({ id }) => id === before.id);
  if (!now) return withThreads(scene, [...threadsOf(scene), before]);
  const had = new Set(before.messages.map(({ id }) => id));
  const messages = [...before.messages, ...now.messages.filter(({ id }) => !had.has(id))];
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
  return mergeById(threadsOf(base), threadsOf(mine), threadsOf(theirs), (b, m, t) => ({
    ...t,
    resolved: b && m.resolved === b.resolved ? t.resolved : m.resolved,
    messages: inOrder(
      mergeById(b?.messages ?? [], m.messages, t.messages, (was, here, there) =>
        was && here.text === was.text ? there : here,
      ),
      (b ?? t).messages[0]?.id,
    ),
  })).filter(({ messages }) => messages.length);
}
