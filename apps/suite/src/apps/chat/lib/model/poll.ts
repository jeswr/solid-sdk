// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// A poll is an ordinary message whose text carries the question and the answers, so any other chat
// app shows something sensible. Beside that it is an `as:Question`, with one node without a type for
// each answer under `as:oneOf` or `as:anyOf`. Votes are kept by the voters (see votes.ts).
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, type Store } from "n3";
import {
  ChatNode,
  hasReferences,
  NS,
  propertyCount,
  RDF_TYPE,
  readRefs,
  readText,
  singleDate,
  singleRef,
} from "./rdf";
import { ChatModelError, isoDate, text } from "./validation";

export const MIN_POLL_ANSWERS = 2;
export const MAX_POLL_ANSWERS = 10;
export const MAX_POLL_QUESTION = 300;
export const MAX_POLL_ANSWER = 100;
export const QUESTION_TYPE = `${NS.AS}Question`;

export interface PollInput {
  question: string;
  answers: readonly string[];
  /** Whether several answers may be chosen. */
  multiple: boolean;
}
export interface PollAnswer {
  /** Its address, which votes name. */
  id: string;
  text: string;
}
export interface Poll {
  question: string;
  answers: PollAnswer[];
  multiple: boolean;
  /** When its author closed it. */
  closed?: string;
  /** At close, the accepted Like ids and their exact choices. No voter identities are taken
   * from here. The Likes must still be present in their authors' own day documents. */
  result?: Readonly<Record<string, readonly string[]>>;
}
const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();
function answerNumber(id: string, answer: string): number | undefined {
  const prefix = `${id}-answer-`;
  const order = answer.startsWith(prefix) ? answer.slice(prefix.length) : "";
  return /^(?:[1-9]|10)$/.test(order) ? Number(order) : undefined;
}
/** The poll as it will be kept, or a refusal: 2 to 10 different answers, each of one line. */
export function checkedPoll({ question, answers, multiple }: PollInput): PollInput {
  const asked = text(oneLine(question));
  const given = answers.map((answer) => text(oneLine(answer)));
  if (
    asked.length > MAX_POLL_QUESTION ||
    given.length < MIN_POLL_ANSWERS ||
    given.length > MAX_POLL_ANSWERS ||
    given.some((answer) => answer.length > MAX_POLL_ANSWER) ||
    new Set(given).size < given.length
  )
    throw new ChatModelError("invalid-input");
  return { question: asked, answers: given, multiple };
}
function wordsOf({ question, answers }: PollInput): string {
  return [`📊 ${question}`, ...answers.map((answer) => `- ${answer}`)].join("\n");
}
/** What the message says where polls are not known, and in previews, search and copies. */
export function pollText(input: PollInput): string {
  return wordsOf(checkedPoll(input));
}
/** Makes the message `id` a poll. */
export function addPoll(dataset: Store, id: string, input: PollInput): void {
  const { question, answers, multiple } = checkedPoll(input);
  const node = new ChatNode(id, dataset, DataFactory);
  node.types.add(QUESTION_TYPE);
  node.setText(`${NS.AS}name`, question);
  const list = node.refs(`${NS.AS}${multiple ? "anyOf" : "oneOf"}`);
  answers.forEach((answer, index) => {
    const own = `${id}-answer-${index + 1}`;
    if (dataset.match(DataFactory.namedNode(own), null, null).size)
      throw new ChatModelError("duplicate", own);
    list.add(own);
    new ChatNode(own, dataset, DataFactory).setText(`${NS.AS}name`, answer);
  });
}
/**
 * The poll a message is, or undefined when it is none or not one that can be used: the message then
 * shows as its text. The order of the answers is in their addresses, as a set of triples has none.
 */
export function readPoll(dataset: DatasetCore, id: string, content?: string): Poll | undefined {
  if (!readRefs(dataset, id, RDF_TYPE).includes(QUESTION_TYPE)) return undefined;
  const one = readRefs(dataset, id, `${NS.AS}oneOf`);
  const any = readRefs(dataset, id, `${NS.AS}anyOf`);
  const listed = one.length ? one : any;
  if (
    (one.length && any.length) ||
    listed.length > MAX_POLL_ANSWERS ||
    propertyCount(dataset, id, `${NS.AS}oneOf`) !== one.length ||
    propertyCount(dataset, id, `${NS.AS}anyOf`) !== any.length ||
    propertyCount(dataset, id, `${NS.AS}name`) !== 1
  )
    return undefined;
  const answers = listed.flatMap((answer) => {
    const order = answerNumber(id, answer);
    const words = readText(dataset, answer, `${NS.AS}name`);
    return order && words !== undefined && propertyCount(dataset, answer, `${NS.AS}name`) === 1
      ? [{ id: answer, text: words, order }]
      : [];
  });
  answers.sort((a, b) => a.order - b.order);
  const question = readText(dataset, id, `${NS.AS}name`);
  if (question === undefined || answers.length !== listed.length) return undefined;
  const multiple = any.length > 0;
  try {
    const checked = checkedPoll({ question, answers: answers.map((each) => each.text), multiple });
    // Another editor may have changed the message without knowing about the question.
    if (content !== undefined && content !== wordsOf(checked)) return undefined;
    const closed = singleDate(dataset, id, `${NS.AS}closed`);
    if (!closed && propertyCount(dataset, id, `${NS.AS}closed`)) return undefined;
    let result: Poll["result"];
    if (closed && listed.some((answer) => propertyCount(dataset, answer, `${NS.AS}likes`))) {
      const choices = new Map<string, string[]>();
      for (const answer of listed) {
        const likes = singleRef(dataset, answer, `${NS.AS}likes`);
        if (
          likes !== `${answer}/likes` ||
          !readRefs(dataset, likes, RDF_TYPE).includes(`${NS.AS}Collection`)
        )
          return undefined;
        for (const vote of readRefs(dataset, likes, `${NS.AS}items`)) {
          const given = choices.get(vote) ?? [];
          given.push(answer);
          choices.set(vote, given);
        }
      }
      result = Object.fromEntries(choices);
    }
    return {
      question: checked.question,
      answers: answers.map((each, index) => ({
        id: each.id,
        text: checked.answers[index] as string,
      })),
      multiple,
      ...(closed === undefined ? {} : { closed }),
      ...(result && { result }),
    };
  } catch {
    return undefined;
  }
}
export function markPollClosed(
  dataset: Store,
  id: string,
  at: Date,
  poll: Poll,
  votes: readonly { id: string; answers: readonly string[] }[],
): void {
  isoDate(at);
  new ChatNode(id, dataset, DataFactory).setDate(`${NS.AS}closed`, at);
  // Empty collections matter too. A vote written after an empty close must not count.
  for (const answer of poll.answers) {
    const url = `${answer.id}/likes`;
    if (
      propertyCount(dataset, answer.id, `${NS.AS}likes`) ||
      dataset.match(DataFactory.namedNode(url), null, null).size
    )
      throw new ChatModelError("duplicate");
    new ChatNode(answer.id, dataset, DataFactory).setIri(`${NS.AS}likes`, url);
    const likes = new ChatNode(url, dataset, DataFactory);
    likes.types.add(`${NS.AS}Collection`);
    const items = likes.refs(`${NS.AS}items`);
    for (const vote of votes) if (vote.answers.includes(answer.id)) items.add(vote.id);
  }
}
/** Takes the question and its answers out of a message that is deleted. */
export function removePoll(dataset: Store, id: string): void {
  if (!readRefs(dataset, id, RDF_TYPE).includes(QUESTION_TYPE)) return;
  // Only a closed question with one complete, correctly addressed set of results owns
  // collections. An imported note or an open question may link to somebody else's likes.
  const results = readPoll(dataset, id)?.result;
  new ChatNode(id, dataset, DataFactory).types.delete(QUESTION_TYPE);
  for (const kind of ["oneOf", "anyOf"])
    for (const answer of readRefs(dataset, id, `${NS.AS}${kind}`)) {
      // A malformed answer list must not make a sibling message or collection deletable.
      if (!answerNumber(id, answer) || propertyCount(dataset, answer, RDF_TYPE)) continue;
      const likes = `${answer}/likes`;
      const node = new ChatNode(answer, dataset, DataFactory);
      node.setText(`${NS.AS}name`, undefined);
      if (results && singleRef(dataset, likes, RDF_TYPE) === `${NS.AS}Collection`) {
        node.refs(`${NS.AS}likes`).delete(likes);
        // Another message can use this collection too, even at the expected address.
        if (hasReferences(dataset, likes)) continue;
        const collection = new ChatNode(likes, dataset, DataFactory);
        collection.types.delete(`${NS.AS}Collection`);
        collection.refs(`${NS.AS}items`).clear();
      }
    }
  for (const predicate of ["name", "oneOf", "anyOf", "closed"])
    dataset.deleteMatches(DataFactory.namedNode(id), DataFactory.namedNode(`${NS.AS}${predicate}`));
}
