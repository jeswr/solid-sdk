// AUTHORED-BY Claude Opus 5.6
import {
  DatasetWrapper,
  type ITermWrapperConstructor,
  LiteralAs,
  OptionalFrom,
  RequiredFrom,
  SetFrom,
  TermAs,
  TermFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory, type Store } from "n3";
import { ANS, DCTERMS, NS, RDFS, SKOS } from "../names.ts";

/** Typed reading of the `ans:` properties that the threat graphs use. */
class Node extends TermWrapper {
  protected text(property: string, namespace = ANS) {
    return RequiredFrom.subjectPredicate(this, namespace + property, LiteralAs.string);
  }
  protected maybe(property: string, namespace = ANS) {
    return OptionalFrom.subjectPredicate(this, namespace + property, LiteralAs.string);
  }
  protected node<T extends TermWrapper>(
    property: string,
    type: ITermWrapperConstructor<T>,
    namespace = ANS,
  ) {
    return RequiredFrom.subjectPredicate(this, namespace + property, TermAs.instance(type));
  }
  protected nodes<T extends TermWrapper>(property: string, type: ITermWrapperConstructor<T>) {
    return [
      ...SetFrom.subjectPredicate(this, ANS + property, TermAs.instance(type), TermFrom.instance),
    ];
  }
  protected maybeList<T extends TermWrapper>(
    property: string,
    type: ITermWrapperConstructor<T>,
  ): T[] | undefined {
    const found = OptionalFrom.subjectPredicate(
      this,
      ANS + property,
      TermAs.list(this, ANS + property, TermAs.instance(type), TermFrom.instance),
    );
    return found && [...found];
  }
  protected list<T extends TermWrapper>(property: string, type: ITermWrapperConstructor<T>): T[] {
    const found = this.maybeList(property, type);
    if (!found) throw new Error(`${this.value} has no ${property}`);
    return found;
  }
  /** The IRIs that a property gives. */
  protected iris(property: string) {
    return this.nodes(property, TermWrapper).map(({ value }) => value);
  }
}

/** Something with a label and, where the text prints them, an identifier or a place in a table. */
export class Entry extends Node {
  get id() {
    return this.maybe("id") ?? "";
  }
  get label() {
    return this.text("label", RDFS);
  }
  get position() {
    return RequiredFrom.subjectPredicate(this, `${ANS}position`, LiteralAs.number);
  }
  /** The threat model of the configuration that the entry belongs to. */
  get model() {
    return this.node("inThreatModel", TermWrapper).value;
  }
}

class Asset extends Entry {
  get loss() {
    return this.text("loss");
  }
}
class Boundary extends Entry {
  get crossing() {
    return this.text("crossing");
  }
}
class Adversary extends Entry {
  get ability() {
    return this.text("ability");
  }
  get inBaseModel() {
    return this.text("inBaseModel");
  }
}
class Answer extends Entry {
  get meaning() {
    return this.text("definition", SKOS);
  }
}
class Assumption extends Entry {
  get statement() {
    return this.text("statement");
  }
  get failureNote() {
    return this.maybe("failureNote") ?? "";
  }
  get waysToHold() {
    return this.text("waysToHold");
  }
}
/** Clauses, and for one threat profiles, with the order of the table where it is its own. */
class Carried extends Entry {
  get clauses() {
    return this.iris("reliesOnClause").map((iri) => iri.slice(`${NS}clause/`.length));
  }
  get printedOrder() {
    return this.maybeList("printedOrder", TermWrapper)?.map(({ value }) =>
      value.slice(`${NS}clause/`.length),
    );
  }
  get profiles() {
    return this.nodes("reliesOnProfile", Profile);
  }
}
class GuaranteePart extends Entry {
  get restsOn() {
    return this.nodes("restsOn", Entry);
  }
  get note() {
    return this.maybe("supportNote");
  }
}
class Guarantee extends Carried {
  get statement() {
    return this.text("statement");
  }
  get restsOn() {
    return this.nodes("restsOn", Entry);
  }
  get parts() {
    return this.nodes("guaranteePart", GuaranteePart).sort((a, b) => a.position - b.position);
  }
  get testedBy() {
    return this.text("testedBy");
  }
}
class Choice extends Entry {}
class LayerChoice extends Choice {
  get layer() {
    return this.node("ofLayer", TermWrapper).value;
  }
  get decides() {
    return this.text("choiceDecides");
  }
  get differ() {
    return this.text("profilesDiffer");
  }
}
class Deployment extends Entry {
  get changes() {
    return this.text("changes");
  }
  get lookFirst() {
    return this.text("lookFirst");
  }
  get lookFirstAt() {
    return this.iris("lookFirstAt");
  }
}
/** One part of an answer, such as "Assumed (ASM-11) against ADV-7". */
export class AnswerCase extends Node {
  get answer() {
    return this.node("answer", Answer);
  }
  get qualification() {
    return this.maybe("qualification") ?? "";
  }
  /** Whether the case is for what the case before it leaves out. */
  get otherwise() {
    return OptionalFrom.subjectPredicate(this, `${ANS}otherwise`, LiteralAs.boolean) ?? false;
  }
  /** The assumptions that exclude the threat. The text prints them. */
  get restsOn() {
    return this.nodes("restsOn", Entry);
  }
  /** The assumptions while which the threat is prevented. The text does not print them. */
  get holdsWhile() {
    return this.nodes("holdsWhile", Entry);
  }
}
class Answered extends Carried {
  get cases() {
    return this.list("answerCases", AnswerCase);
  }
  get remains() {
    return this.text("remains");
  }
  get remainsSee() {
    return this.iris("remainsSee");
  }
}
export class Threat extends Answered {
  get adversaries() {
    return this.nodes("byAdversary", Adversary);
  }
  get boundary() {
    return this.node("crosses", Boundary);
  }
  get variesWith() {
    return this.nodes("variesWith", Choice).map(({ value }) => value);
  }
  get listedAs() {
    return this.iris("listedAs");
  }
}
export class Profile extends Node {
  /** The name that the documents print, such as `pod-mirror`. */
  get label() {
    return this.text("identifier", DCTERMS);
  }
  get layer() {
    return this.node("layer", TermWrapper).value;
  }
}
class ProfileVersion extends Node {
  get profile() {
    return this.node("isVersionOf", Profile, DCTERMS);
  }
}
class RecordedRun extends Node {
  get trace() {
    return this.text("traceName");
  }
  get differsBy() {
    return this.nodes("differsBy", Profile);
  }
}
export class ConfiguredAnswer extends Answered {
  get threat() {
    return this.node("toThreat", Threat);
  }
  get mechanism() {
    return this.text("mechanism");
  }
  get runs() {
    return this.maybeList("recordedRuns", RecordedRun) ?? [];
  }
  get runText() {
    return this.maybe("runText");
  }
}
class ProfileTrust extends Entry {
  get version() {
    return this.node("ofProfile", ProfileVersion);
  }
  get trusted() {
    return this.text("trusted");
  }
  get notNeeded() {
    return this.text("notNeeded");
  }
}
class Weakness extends Entry {
  get threats() {
    return this.nodes("concerns", Threat);
  }
  get change() {
    return this.text("change");
  }
  get changesTo() {
    return this.nodes("changesTo", Profile);
  }
  get cost() {
    return this.text("cost");
  }
}
class Configuration extends Node {
  get selects() {
    return this.iris("selects");
  }
}
class Model extends Node {
  get configuration() {
    return this.node("ofConfiguration", TermWrapper).value;
  }
  /** The Markdown file, by its name. */
  get file() {
    const source = this.node("source", TermWrapper, DCTERMS).value;
    return source.slice(source.lastIndexOf("/") + 1);
  }
}

const number = ({ id }: Entry) => Number(/\d+$/.exec(id)?.[0] ?? Number.NaN);
export const byId = (a: Entry, b: Entry) => number(a) - number(b);
const byPosition = (a: Entry, b: Entry) => a.position - b.position;

/** Every resource of the threat graphs, in the order in which the documents print them. */
export class ThreatGraph extends DatasetWrapper {
  constructor(data: Store) {
    super(data, DataFactory);
  }
  private all<T extends TermWrapper>(name: string, type: ITermWrapperConstructor<T>) {
    return [...this.instancesOf(ANS + name, type)];
  }
  get assets() {
    return this.all("Asset", Asset).sort(byPosition);
  }
  get boundaries() {
    return this.all("Boundary", Boundary).sort(byId);
  }
  get adversaries() {
    return this.all("Adversary", Adversary).sort(byId);
  }
  get assumptions() {
    return this.all("Assumption", Assumption).sort(byId);
  }
  get guarantees() {
    return this.all("Guarantee", Guarantee).sort(byId);
  }
  get answers() {
    return this.all("Answer", Answer).sort(byPosition);
  }
  get layerChoices() {
    return this.all("LayerChoice", LayerChoice).sort(byPosition);
  }
  /** The layers in their order, then the mandate, the domain profile and the deployment. */
  get choices(): Entry[] {
    return [...this.layerChoices, ...this.all("OtherChoice", Choice).sort(byPosition)];
  }
  get deployments() {
    return this.all("DeploymentVariant", Deployment).sort(byPosition);
  }
  get listEntries() {
    return this.all("ThreatListEntry", Entry).sort(byPosition);
  }
  get threats() {
    return this.all("Threat", Threat).sort(byId);
  }
  get profiles() {
    return this.all("LayerProfile", Profile);
  }
  /** The profile versions that a configuration selects. */
  selected(configuration: string) {
    return new Configuration(configuration, this, DataFactory).selects;
  }
  /** The threat models of configurations, each with what belongs to it. */
  get configurations() {
    const answers = this.all("ConfiguredAnswer", ConfiguredAnswer);
    const trust = this.all("ProfileTrust", ProfileTrust);
    const weaknesses = this.all("Weakness", Weakness);
    return this.all("ThreatModel", Model).map((model) => ({
      iri: model.value,
      configuration: model.configuration,
      file: model.file,
      answers: answers
        .filter((answer) => answer.model === model.value)
        .sort((a, b) => byId(a.threat, b.threat)),
      trust: trust.filter((entry) => entry.model === model.value),
      weaknesses: weaknesses.filter((entry) => entry.model === model.value).sort(byPosition),
    }));
  }
}
