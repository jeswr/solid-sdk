// AUTHORED-BY Claude Opus 5.6
import type { DatasetCore } from "@jeswr/fetch-rdf";
import {
  DatasetWrapper,
  NamedNodeAs,
  NamedNodeFrom,
  OptionalAs,
  OptionalFrom,
  SetFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory } from "n3";

const DCT = "http://purl.org/dc/terms/";
/** Beside the answers themselves: the form they answer and, if they chose to say, who sent them. */
class Envelope extends TermWrapper {
  get form(): string | undefined {
    return OptionalFrom.subjectPredicate(this, `${DCT}conformsTo`, NamedNodeAs.string);
  }
  set form(value: string | undefined) {
    OptionalAs.object(this, `${DCT}conformsTo`, value, NamedNodeFrom.string);
  }
  get senders(): Set<string> {
    return SetFrom.subjectPredicate(
      this,
      `${DCT}creator`,
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
  }
}
class Envelopes extends DatasetWrapper {
  get all(): Iterable<Envelope> {
    return this.subjectsOf(`${DCT}conformsTo`, Envelope);
  }
}

export function addEnvelope(
  dataset: DatasetCore,
  subject: string,
  about: { form: string; sender?: string | undefined },
): void {
  const envelope = new Envelope(subject, dataset, DataFactory);
  envelope.form = about.form;
  if (about.sender) envelope.senders.add(about.sender);
}

/** The one answer to `form` in a document from anyone. Throws unless there is exactly one. */
export function readEnvelope(
  dataset: DatasetCore,
  form: string,
): { subject: string; sender: string | undefined } {
  const found = new Map<string, Envelope>();
  for (const envelope of new Envelopes(dataset, DataFactory).all)
    if (envelope.termType === "NamedNode" && envelope.form === form)
      found.set(envelope.value, envelope);
  const [only] = found.values();
  if (!only || found.size !== 1) throw new Error("Not one answer to this form");
  let sender: string | undefined;
  try {
    const [named, ...others] = only.senders;
    if (named && !others.length && named.length <= 500 && /^https?:\/\/[^\s@]+$/.test(named))
      sender = named;
  } catch {
    // Something that is not a name: an answer from someone unnamed.
  }
  return { subject: only.value, sender };
}
