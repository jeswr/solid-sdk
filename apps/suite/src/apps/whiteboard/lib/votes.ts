// AUTHORED-BY Claude Opus 5.6
/**
 * Votes on what is on a board. Like comments, they are kept in the board's own file, in a field
 * Excalidraw leaves alone. Whoever can draw on the board can vote, once a vote has been started.
 */
import {
  type Bounds,
  elementBounds,
  isRenderable,
  newId,
  type Point,
  type Scene,
  shiftElements,
} from "@jeswr/excalidraw-scene";
import { kindOf } from "../state/style";
import { isName, isPerson, isRecord, ROUNDS_KEY } from "./checks";
import { mergeById } from "./merge-by-id";
import { carryStickers } from "./stickers";

export interface BoardVote {
  id: string;
  /** The WebID of who gave it. */
  by: string;
  shape: string;
}
export interface BoardRound {
  id: string;
  topic: string;
  /** The WebID of who started it. */
  by: string;
  at: string;
  /** How many votes each person has. */
  each: number;
  /** What can be voted for. Without it, every sticky note. */
  on?: string[];
  closed: boolean;
  votes: BoardVote[];
}
export { ROUNDS_KEY };
export const MOST_EACH = 20;
export const MAX_TOPIC = 200;
const MOST_ROUNDS = 50;
const MOST_VOTES = 5000;

const isEach = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MOST_EACH;
/** Nobody has more votes than they were given, whatever the file says. */
function withinLimit(votes: BoardVote[], each: number): BoardVote[] {
  const given = new Map<string, number>();
  return votes.filter(({ by }) => {
    const count = (given.get(by) ?? 0) + 1;
    given.set(by, count);
    return count <= each;
  });
}
function readRound(value: unknown): BoardRound[] {
  if (!isRecord(value) || !Array.isArray(value.votes)) return [];
  const { id, topic, by, at, each, on, closed } = value;
  if (
    !isName(id) ||
    typeof topic !== "string" ||
    !isPerson(by) ||
    typeof at !== "string" ||
    Number.isNaN(Date.parse(at)) ||
    !isEach(each)
  )
    return [];
  const seen = new Set<string>();
  const votes = value.votes.slice(0, MOST_VOTES).flatMap((vote): BoardVote[] => {
    if (!isRecord(vote) || !isName(vote.id) || !isPerson(vote.by) || !isName(vote.shape)) return [];
    if (seen.has(vote.id)) return [];
    seen.add(vote.id);
    return [{ id: vote.id, by: vote.by, shape: vote.shape }];
  });
  return [
    {
      id,
      topic: topic.slice(0, MAX_TOPIC),
      by,
      at,
      each,
      ...(Array.isArray(on) ? { on: on.filter(isName) } : {}),
      closed: closed === true,
      votes: withinLimit(votes, each),
    },
  ];
}
const read = new WeakMap<object, BoardRound[]>();
const NONE: BoardRound[] = [];
/** The votes held on a board, oldest first, leaving out anything that is not one. */
export function roundsOf(scene: Scene): BoardRound[] {
  const kept = scene[ROUNDS_KEY];
  if (!Array.isArray(kept)) return NONE;
  let rounds = read.get(kept);
  if (!rounds) {
    const seen = new Set<string>();
    rounds = kept
      .slice(-MOST_ROUNDS)
      .flatMap(readRound)
      .filter(({ id }) => !seen.has(id) && seen.add(id));
    read.set(kept, rounds);
  }
  return rounds;
}
/** The board with these votes. The field goes when there are none. */
export function withRounds(scene: Scene, rounds: readonly BoardRound[]): Scene {
  const { [ROUNDS_KEY]: _, ...rest } = scene;
  return (rounds.length ? { ...rest, [ROUNDS_KEY]: rounds } : rest) as Scene;
}
/** What can be voted for now, in the order it is drawn. */
export function choicesOf(scene: Scene, on?: readonly string[]): string[] {
  const chosen = on && new Set(on);
  return scene.elements
    .filter((e) => isRenderable(e) && (chosen ? chosen.has(e.id) : kindOf(e) === "note"))
    .map((e) => e.id);
}
export function startRound(
  scene: Scene,
  { topic, each, on }: { topic: string; each: number; on?: string[] },
  by: string,
  now = new Date(),
): Scene {
  const rounds = roundsOf(scene);
  if (rounds.some(({ closed }) => !closed))
    throw new Error("A vote is already going on. End it before you start another.");
  const round: BoardRound = {
    id: newId(),
    topic: topic.trim().slice(0, MAX_TOPIC),
    by,
    at: now.toISOString(),
    each: Math.min(MOST_EACH, Math.max(1, Math.round(each) || 1)),
    ...(on ? { on } : {}),
    closed: false,
    votes: [],
  };
  // The oldest make room.
  return withRounds(scene, [...rounds, round].slice(-MOST_ROUNDS));
}
const change = (scene: Scene, id: string, make: (round: BoardRound) => BoardRound) =>
  withRounds(
    scene,
    roundsOf(scene).map((round) => (round.id === id ? make(round) : round)),
  );
export const votesBy = ({ votes }: BoardRound, by: string) => votes.filter((v) => v.by === by);
/** Gives a shape one of a person's votes, when they have one left. */
export const giveVote = (scene: Scene, id: string, shape: string, by: string) =>
  change(scene, id, (round) =>
    round.closed || votesBy(round, by).length >= round.each
      ? round
      : { ...round, votes: [...round.votes, { id: newId(), by, shape }] },
  );
/** Takes back a person's last vote for a shape. */
export const takeVote = (scene: Scene, id: string, shape: string, by: string) =>
  change(scene, id, (round) => {
    const last = round.closed
      ? undefined
      : round.votes.findLast((vote) => vote.by === by && vote.shape === shape);
    return last ? { ...round, votes: round.votes.filter((vote) => vote !== last) } : round;
  });
export const closeRound = (scene: Scene, id: string, closed = true) =>
  change(scene, id, (round) => ({ ...round, closed }));
export const removeRound = (scene: Scene, id: string) =>
  withRounds(
    scene,
    roundsOf(scene).filter((round) => round.id !== id),
  );
/** What was voted for and is still there, most votes first. */
export function resultOf(scene: Scene, { on, votes }: BoardRound) {
  const count = new Map<string, number>();
  for (const { shape } of votes) count.set(shape, (count.get(shape) ?? 0) + 1);
  return choicesOf(scene, on)
    .map((shape) => ({ shape, votes: count.get(shape) ?? 0 }))
    .sort((a, b) => b.votes - a.votes);
}
/** Lays what was voted for out in rows, most votes first, from where its top left corner is. */
export function arrangeByVotes(scene: Scene, round: BoardRound): Scene {
  const byId = new Map(scene.elements.map((e) => [e.id, e]));
  const boxes = resultOf(scene, round).flatMap(({ shape }) => {
    const e = byId.get(shape);
    return e && !e.locked ? [{ id: shape, box: elementBounds(e) }] : [];
  });
  if (boxes.length < 2) return scene;
  const most = (size: (box: Bounds) => number) => Math.max(...boxes.map(({ box }) => size(box)));
  const [width, height] = [most((b) => b.width) + 20, most((b) => b.height) + 20];
  const left = Math.min(...boxes.map(({ box }) => box.x));
  const top = Math.min(...boxes.map(({ box }) => box.y));
  const across = Math.ceil(Math.sqrt(boxes.length));
  const moves = new Map<string, Point>(
    boxes.map(({ id, box }, i) => [
      id,
      [left + (i % across) * width - box.x, top + Math.floor(i / across) * height - box.y],
    ]),
  );
  return carryStickers(scene, [...moves.keys()], (now) =>
    shiftElements(now, moves, { preview: true }),
  );
}
/** Everyone's votes: each one given, without those taken back. A vote that ended stays ended. */
export function mergeRounds(base: Scene, mine: Scene, theirs: Scene): BoardRound[] {
  return mergeById(roundsOf(base), roundsOf(mine), roundsOf(theirs), (b, m, t) => ({
    ...t,
    closed: b && m.closed === b.closed ? t.closed : m.closed,
    votes: withinLimit(
      mergeById(b?.votes ?? [], m.votes, t.votes, (_, here) => here),
      t.each,
    ),
  }));
}
