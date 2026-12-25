// AUTHORED-BY Claude Opus 5.6
// A poll is an ordinary message whose text carries the question and the answers, so any other chat
// app shows something sensible. Beside that it is an `as:Question`, with one node without a type for
// each answer under `as:oneOf` or `as:anyOf`. Votes are kept by the voters (see votes.ts).
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, type Store } from "n3";
import { ChatNode, NS, RDF_TYPE, readDate, readRefs, readText } from "./rdf";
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
}
const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();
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
/** What the message says where polls are not known, and in previews, search and copies. */
export function pollText(input: PollInput): string {
  const { question, answers } = checkedPoll(input);
  return [`📊 ${question}`, ...answers.map((answer) => `- ${answer}`)].join("\n");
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
    list.add(own);
    new ChatNode(own, dataset, DataFactory).setText(`${NS.AS}name`, answer);
  });
}
/**
 * The poll a message is, or undefined when it is none or not one that can be used: the message then
 * shows as its text. The order of the answers is in their addresses, as a set of triples has none.
 */
export function readPoll(dataset: DatasetCore, id: string): Poll | undefined {
  if (!readRefs(dataset, id, RDF_TYPE).includes(QUESTION_TYPE)) return undefined;
  const one = readRefs(dataset, id, `${NS.AS}oneOf`);
  const any = readRefs(dataset, id, `${NS.AS}anyOf`);
  const listed = one.length ? one : any;
  if ((one.length && any.length) || listed.length > MAX_POLL_ANSWERS) return undefined;
  const prefix = `${id}-answer-`;
  const answers = listed.flatMap((answer) => {
    const order = answer.startsWith(prefix) ? answer.slice(prefix.length) : "";
    const words = readText(dataset, answer, `${NS.AS}name`);
    return /^(?:[1-9]|10)$/.test(order) && words !== undefined
      ? [{ id: answer, text: words, order: Number(order) }]
      : [];
  });
  answers.sort((a, b) => a.order - b.order);
  const question = readText(dataset, id, `${NS.AS}name`);
  if (question === undefined || answers.length !== listed.length) return undefined;
  const multiple = any.length > 0;
  try {
    const checked = checkedPoll({ question, answers: answers.map((each) => each.text), multiple });
    const closed = readDate(dataset, id, `${NS.AS}closed`);
    return {
      question: checked.question,
      answers: answers.map((each, index) => ({
        id: each.id,
        text: checked.answers[index] as string,
      })),
      multiple,
      ...(closed === undefined ? {} : { closed }),
    };
  } catch {
    return undefined;
  }
}
export function markPollClosed(dataset: Store, id: string, at: Date): void {
  isoDate(at);
  new ChatNode(id, dataset, DataFactory).setDate(`${NS.AS}closed`, at);
}
/** Takes the question and its answers out of a message that is deleted. */
export function removePoll(dataset: Store, id: string): void {
  new ChatNode(id, dataset, DataFactory).types.delete(QUESTION_TYPE);
  for (const kind of ["oneOf", "anyOf"])
    for (const answer of readRefs(dataset, id, `${NS.AS}${kind}`))
      if (answer.startsWith(`${id}-answer-`)) dataset.deleteMatches(DataFactory.namedNode(answer));
  for (const predicate of ["name", "oneOf", "anyOf", "closed"])
    dataset.deleteMatches(DataFactory.namedNode(id), DataFactory.namedNode(`${NS.AS}${predicate}`));
}
