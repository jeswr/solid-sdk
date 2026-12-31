// AUTHORED-BY GPT-6.3 Astra
import type { DatasetCore } from "@jeswr/fetch-rdf";
import {
  LiteralAs,
  LiteralFrom,
  NamedNodeAs,
  NamedNodeFrom,
  OptionalAs,
  OptionalFrom,
  SetFrom,
  TermAs,
  TermFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { MAX_MARKS } from "../questions";
import type { Award } from "../quiz";

const SCHEMA = "https://schema.org/";
const TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
/** By submission fingerprint, then by the question's permanent address. */
export type Ratings = Map<string, Map<string, Award>>;

class Rating extends TermWrapper {
  get submission() {
    return OptionalFrom.subjectPredicate(this, `${SCHEMA}identifier`, LiteralAs.string);
  }
  get question() {
    return OptionalFrom.subjectPredicate(this, `${SCHEMA}itemReviewed`, NamedNodeAs.string);
  }
  get got() {
    return OptionalFrom.subjectPredicate(this, `${SCHEMA}ratingValue`, LiteralAs.number);
  }
  get of() {
    return OptionalFrom.subjectPredicate(this, `${SCHEMA}bestRating`, LiteralAs.number);
  }
  record(submission: string, question: string, { got, of }: Award) {
    OptionalAs.object(this, TYPE, `${SCHEMA}Rating`, NamedNodeFrom.string);
    OptionalAs.object(this, `${SCHEMA}identifier`, submission, LiteralFrom.string);
    OptionalAs.object(this, `${SCHEMA}itemReviewed`, question, NamedNodeFrom.string);
    OptionalAs.object(this, `${SCHEMA}ratingValue`, got, LiteralFrom.integer);
    OptionalAs.object(this, `${SCHEMA}bestRating`, of, LiteralFrom.integer);
  }
}

class Reviews extends TermWrapper {
  forForm(shape: string) {
    OptionalAs.object(this, TYPE, `${SCHEMA}ItemList`, NamedNodeFrom.string);
    OptionalAs.object(this, `${SCHEMA}about`, shape, NamedNodeFrom.string);
  }
  get items() {
    return SetFrom.subjectPredicate(
      this,
      `${SCHEMA}itemListElement`,
      TermAs.instance(Rating),
      TermFrom.instance,
    );
  }
}

export function ratingsGraph(url: string, shape: string, ratings: Ratings) {
  const graph = new Store();
  const list = new Reviews(url, graph, DataFactory);
  list.forForm(shape);
  const items = list.items;
  for (const [id, awards] of ratings) {
    for (const [path, award] of awards) {
      const entry = new Rating(`${url}#${id}-${encodeURIComponent(path)}`, graph, DataFactory);
      entry.record(id, path, award);
      items.add(entry);
    }
  }
  return graph;
}

/** This document is never a source of links. Admit only what we can write
 * back exactly, including the binding to this form. A newer format waits. */
export function readRatings(url: string, shape: string, dataset: DatasetCore): Ratings {
  const all: Ratings = new Map();
  for (const { submission, question, got, of } of new Reviews(url, dataset, DataFactory).items) {
    if (
      !submission ||
      !/^[a-f0-9]{64}$/.test(submission) ||
      !question ||
      of === undefined ||
      !Number.isInteger(of) ||
      of < 1 ||
      of > MAX_MARKS ||
      got === undefined ||
      !Number.isInteger(got) ||
      got < 0 ||
      got > of
    )
      throw new Error("These marks are incomplete.");
    const answers = all.get(submission) ?? new Map<string, Award>();
    answers.set(question, { got, of });
    all.set(submission, answers);
  }
  const check = ratingsGraph(url, shape, all);
  if (check.size !== dataset.size || ![...check].every((quad) => dataset.has(quad)))
    throw new Error("These marks are in a different format.");
  return all;
}
