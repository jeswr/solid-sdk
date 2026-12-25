// AUTHORED-BY Claude Opus 5.6
// Votes in a poll. Each is an event the voter appends to their own day document, as a reaction is:
// an `as:Like` of every answer they choose, all in one. The newest one of a person counts, and an
// `as:Undo` of it takes their vote back. Versions of Chat without polls pass over all of these.
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { documentMember } from "./layout";
import { readMessages } from "./messages";
import { messageResource } from "./paths";
import { MAX_POLL_ANSWERS, type Poll } from "./poll";
import { ChatNode, NS, RDF_TYPE, readDate, readRefs } from "./rdf";
import type { ReactionContext } from "./reactions";
import type { MemberContainer } from "./rooms";
import { ChatModelError, httpIri, isoDate, segment } from "./validation";

/** What one person chose. */
export interface PollVote {
  voter: string;
  /** The addresses of the answers. */
  answers: readonly string[];
}
export interface VoteRecord extends PollVote {
  id: string;
  /** The message that asks. */
  poll: string;
  at: number;
  undone: boolean;
}
export interface VoteInput {
  id: string;
  message: string;
  actor: string;
  /** None takes the vote back. */
  answers: readonly string[];
  at: Date;
}
const documentOf = (id: string) => id.split("#")[0] as string;

/**
 * The votes in one document for these polls. As with reactions, a person's votes count only from
 * their own folder of the room, on the day of the poll; in a room without such folders, only from
 * the document of the poll itself.
 */
export function readVotes(
  dataset: DatasetCore,
  document: string,
  polls: ReadonlyMap<string, Poll>,
  containers?: readonly MemberContainer[],
): VoteRecord[] {
  const pollOf = new Map(
    [...polls].flatMap(([message, poll]) => poll.answers.map(({ id }) => [id, message] as const)),
  );
  if (!pollOf.size) return [];
  const owner = containers && documentMember(containers, document)?.owner;
  if (containers && owner === undefined) return [];
  const votes = new Map<string, VoteRecord>();
  const undos: { vote: string; actor: string }[] = [];
  const typed = (type: string) =>
    [
      ...dataset.match(
        null,
        DataFactory.namedNode(RDF_TYPE),
        DataFactory.namedNode(`${NS.AS}${type}`),
        DataFactory.defaultGraph(),
      ),
    ]
      .map(({ subject }) => subject.value)
      .filter((id) => id.startsWith(`${document}#`));
  const by = (id: string) => {
    const [actor, ...others] = readRefs(dataset, id, `${NS.AS}attributedTo`);
    return others.length || (owner !== undefined && actor !== owner) ? undefined : actor;
  };
  for (const id of typed("Like")) {
    const voter = by(id);
    const published = readDate(dataset, id, `${NS.AS}published`);
    const answers = readRefs(dataset, id, `${NS.AS}object`);
    const message = pollOf.get(answers[0] ?? "");
    if (voter === undefined || published === undefined || message === undefined) continue;
    const { multiple } = polls.get(message) as Poll;
    if (
      answers.length > (multiple ? MAX_POLL_ANSWERS : 1) ||
      answers.some((answer) => pollOf.get(answer) !== message) ||
      // The day at the end of both addresses is the same.
      documentOf(message).slice(-14) !== document.slice(-14) ||
      (containers === undefined && documentOf(message) !== document)
    )
      continue;
    votes.set(id, { id, poll: message, voter, answers, at: Date.parse(published), undone: false });
  }
  for (const id of typed("Undo")) {
    const actor = by(id);
    if (actor !== undefined)
      for (const vote of readRefs(dataset, id, `${NS.AS}object`)) undos.push({ vote, actor });
  }
  for (const { vote, actor } of undos) {
    const known = votes.get(vote);
    if (known?.voter === actor) known.undone = true;
  }
  return [...votes.values()];
}
const newer = (a: VoteRecord, b: VoteRecord | undefined) =>
  !b || a.at > b.at || (a.at === b.at && a.id > b.id);
/** What counts in each poll, by its message: the newest vote of each person while it was open. */
export function countVotes(
  records: readonly VoteRecord[],
  polls: ReadonlyMap<string, Poll>,
): Map<string, PollVote[]> {
  const newest = new Map<string, Map<string, VoteRecord>>();
  for (const record of records) {
    const closed = polls.get(record.poll)?.closed;
    if (closed !== undefined && record.at > Date.parse(closed)) continue;
    const people = newest.get(record.poll) ?? new Map<string, VoteRecord>();
    newest.set(record.poll, people);
    if (newer(record, people.get(record.voter))) people.set(record.voter, record);
  }
  return new Map(
    [...newest].map(([poll, people]) => [
      poll,
      [...people.values()]
        .filter(({ undone }) => !undone)
        .sort((a, b) => a.at - b.at || a.voter.localeCompare(b.voter))
        .map(({ voter, answers }) => ({ voter, answers })),
    ]),
  );
}
/** The event that makes `answers` this person's vote; null when that is what it is already. */
export function appendVote(
  dataset: DatasetCore,
  room: string,
  input: VoteInput,
  context?: ReactionContext,
): Store | null {
  const target = messageResource(room, input.message);
  const document = context?.document ?? target;
  httpIri(input.actor);
  isoDate(input.at);
  const message = (context?.messages ?? readMessages(dataset)).find(
    ({ id }) => id === input.message,
  );
  const poll = message?.poll;
  if (!poll) throw new ChatModelError("missing-message");
  if (poll.closed !== undefined) throw new ChatModelError("closed");
  const answers = [...new Set(input.answers)].sort();
  if (
    answers.some((answer) => !poll.answers.some(({ id }) => id === answer)) ||
    (!poll.multiple && answers.length > 1)
  )
    throw new ChatModelError("invalid-input");
  const last = readVotes(dataset, document, new Map([[input.message, poll]]), context?.containers)
    .filter(({ voter }) => voter === input.actor)
    .reduce<VoteRecord | undefined>(
      (found, each) => (newer(each, found) ? each : found),
      undefined,
    );
  const now = last && !last.undone ? last.answers : [];
  if (now.length === answers.length && now.every((answer) => answers.includes(answer))) return null;
  const id = `${document}#${answers.length ? "vote" : "undo"}-${segment(input.id)}`;
  if (dataset.match(DataFactory.namedNode(id), null, null).size)
    throw new ChatModelError("duplicate");
  const delta = new Store();
  const node = new ChatNode(id, delta, DataFactory);
  node.types.add(`${NS.AS}${answers.length ? "Like" : "Undo"}`);
  node.setIri(`${NS.AS}attributedTo`, input.actor);
  // The newest counts, also where this device's clock runs behind the one that voted before.
  node.setDate(
    `${NS.AS}published`,
    new Date(Math.max(input.at.getTime(), (last?.at ?? Number.NEGATIVE_INFINITY) + 1)),
  );
  const objects = node.refs(`${NS.AS}object`);
  for (const object of answers.length ? answers : [(last as VoteRecord).id]) objects.add(object);
  return delta;
}
