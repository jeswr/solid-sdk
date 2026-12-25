// AUTHORED-BY Claude Opus 5.6
import { Contact } from "@jeswr/solid-task-model/contacts";
import { NS } from "@jeswr/suite-vocab";
import {
  LiteralFrom,
  NamedNodeAs,
  NamedNodeFrom,
  OptionalAs,
  SetFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory, Store, Writer } from "n3";
import { PEOPLE } from "./facts";

const FOAF = "http://xmlns.com/foaf/0.1/";

/** Public profile documents of the story's people, by address. They exist only in the demo. */
export async function peopleProfile(url: string): Promise<string | undefined> {
  const person = Object.values(PEOPLE).find(({ webId }) => webId.split("#")[0] === url);
  if (!person) return undefined;
  const dataset = new Store();
  const agent = new TermWrapper(person.webId, dataset, DataFactory);
  SetFrom.subjectPredicate(agent, `${NS.RDF}type`, NamedNodeAs.string, NamedNodeFrom.string).add(
    `${FOAF}Person`,
  );
  OptionalAs.object(agent, `${FOAF}name`, person.name, LiteralFrom.string);
  if (person === PEOPLE.bob) {
    // More than most contacts hold about Bob, so there is something to add from his profile.
    const card = new Contact(person.webId, dataset, DataFactory);
    card.organization = "Meadow Works";
    card.jobTitle = "Illustrator";
    card.setEmails(["mailto:bob@meadow.example"], { "mailto:bob@meadow.example": ["work"] });
    card.setPhones(["tel:+12025550188"], { "tel:+12025550188": ["work"] });
    card.setWebsites(["https://meadow.example/"]);
    card.birthdayMonthDay = "--05-21";
  }
  const writer = new Writer({ format: "text/turtle", prefixes: { foaf: FOAF } });
  writer.addQuads([...dataset]);
  return new Promise((resolve, reject) =>
    writer.end((error, result) => (error ? reject(error) : resolve(result))),
  );
}
