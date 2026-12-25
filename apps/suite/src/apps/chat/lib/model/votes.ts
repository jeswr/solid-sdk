// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// Votes in a poll. Each is an event the voter appends to their own day document, as a reaction is:
// an `as:Like` of every answer they choose, all in one. The newest one of a person counts, and an
// `as:Undo` of it takes their vote back. Versions of Chat without polls pass over all of these.
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { documentMember } from "./layout";
import { ownMessage, readMessages } from "./messages";
import { messageResource } from "./paths";
import { MAX_POLL_ANSWERS, markPollClosed, type Poll, readPoll } from "./poll";
import {
  ChatNode,
  consistentAuthor,
  NS,
  propertyCount,
  RDF_TYPE,
  readRefs,
  singleDate,
  singleRef,
} from "./rdf";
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
  if (!dataset.size || !polls.size) return [];
  const pollOf = new Map(
    [...polls].flatMap(([message, poll]) => poll.answers.map(({ id }) => [id, message] as const)),
  );
  const owner = containers && documentMember(containers, document)?.owner;
  if (containers && owner === undefined) return [];
  const votes = new Map<string, VoteRecord>();
  const typed = (type: string) =>
    [
      ...dataset.match(
        null,
        DataFactory.namedNode(RDF_TYPE),
        DataFactory.namedNode(`${NS.AS}${type}`),
        DataFactory.defaultGraph(),
      ),
    ]
      .filter(
        ({ subject }) =>
          subject.termType === "NamedNode" && subject.value.startsWith(`${document}#`),
      )
      .map(({ subject }) => subject.value);
  const by = (id: string) => {
    const actor = singleRef(dataset, id, `${NS.AS}attributedTo`);
    if (
      !actor ||
      (owner !== undefined && actor !== owner) ||
      !consistentAuthor(dataset, id, actor) ||
      propertyCount(dataset, id, RDF_TYPE) !== 1 ||
      propertyCount(dataset, id, `${NS.AS}content`) !== 0
    )
      return undefined;
    return actor;
  };
  for (const id of typed("Like")) {
    const voter = by(id);
    const published = singleDate(dataset, id, `${NS.AS}published`);
    const answers = readRefs(dataset, id, `${NS.AS}object`);
    const message = pollOf.get(answers[0] ?? "");
    if (voter === undefined || published === undefined || message === undefined) continue;
    const { multiple } = polls.get(message) as Poll;
    if (
      propertyCount(dataset, id, `${NS.AS}object`) !== answers.length ||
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
    const published = singleDate(dataset, id, `${NS.AS}published`);
    const known = votes.get(singleRef(dataset, id, `${NS.AS}object`) ?? "");
    if (!known || known.voter !== actor || !published || Date.parse(published) < known.at) continue;
    const closed = (polls.get(known.poll) as Poll).closed;
    if (!closed || Date.parse(published) <= Date.parse(closed)) known.undone = true;
  }
  return [...votes.values()];
}
const newer = (a: VoteRecord, b: VoteRecord | undefined) =>
  !b || a.at > b.at || (a.at === b.at && a.id > b.id);
/** The newest vote of each person while open. A closed poll pins each accepted Like to its
 * choices. A reference alone never creates a vote, and a later Undo can't withdraw one. */
function acceptedVotes(
  records: readonly VoteRecord[],
  polls: ReadonlyMap<string, Poll>,
): Map<string, VoteRecord[]> {
  const newest = new Map<string, Map<string, VoteRecord>>();
  for (const record of records) {
    const poll = polls.get(record.poll);
    if (!poll) continue;
    if (poll.result) {
      const expected = poll.result[record.id];
      if (
        !expected ||
        expected.length !== record.answers.length ||
        expected.some((id) => !record.answers.includes(id))
      )
        continue;
    } else if (poll.closed && record.at > Date.parse(poll.closed)) continue;
    const people = newest.get(record.poll) ?? new Map<string, VoteRecord>();
    newest.set(record.poll, people);
    if (newer(record, people.get(record.voter))) people.set(record.voter, record);
  }
  return new Map(
    [...newest].map(([poll, people]) => [
      poll,
      [...people.values()]
        .filter(({ undone }) => !undone || polls.get(poll)?.result !== undefined)
        .sort((a, b) => a.at - b.at || a.voter.localeCompare(b.voter)),
    ]),
  );
}
export function countVotes(
  records: readonly VoteRecord[],
  polls: ReadonlyMap<string, Poll>,
): Map<string, PollVote[]> {
  return new Map(
    [...acceptedVotes(records, polls)].map(([id, votes]) => [
      id,
      votes.map(({ voter, answers }) => ({ voter, answers })),
    ]),
  );
}
/** Ends voting once. For a room with member folders the caller supplies the verified day reads. */
export function closePoll(
  dataset: DatasetCore,
  subject: string,
  actor: string,
  at: Date,
  records?: readonly VoteRecord[],
): Store {
  const result = ownMessage(dataset, subject, actor, at);
  const poll = readPoll(result, subject);
  if (!poll) throw new ChatModelError("missing-message");
  if (!poll.closed) {
    const polls = new Map([[subject, poll]]);
    const votes = records ?? readVotes(result, documentOf(subject), polls);
    markPollClosed(result, subject, at, poll, acceptedVotes(votes, polls).get(subject) ?? []);
  }
  return result;
}
/** The event that makes `answers` this person's vote; null when that is what it is already. */
export function appendVote(
  dataset: DatasetCore,
  room: string,
  input: VoteInput,
  context?: ReactionContext,
): Store | null {
  return prepareVote(dataset, room, input, context)?.delta ?? null;
}
/** Retain the identity of the Like a withdrawal targets across conditional writes. */
export function prepareVote(
  dataset: DatasetCore,
  room: string,
  input: VoteInput,
  context?: ReactionContext,
): { delta: Store; withdraws?: string } | null {
  const target = messageResource(room, input.message);
  const document = context?.document ?? target;
  httpIri(input.actor);
  isoDate(input.at);
  if (context && documentMember(context.containers, document)?.owner !== input.actor)
    throw new ChatModelError("not-author");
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
  if (!answers.length) {
    const withdraws = (last as VoteRecord).id;
    objects.add(withdraws);
    return { delta, withdraws };
  }
  for (const answer of answers) objects.add(answer);
  return { delta };
}
