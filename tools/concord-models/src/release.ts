// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
/** The release a package is pinned to: copies of Concord's files, with their hashes. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { NamedNode, Quad_Object } from "@rdfjs/types";
import { DataFactory, Parser, Store, Writer } from "n3";
import { type Bindings, type OlderTypes, toCodegenShapes } from "./shapes.ts";

const OWL = "http://www.w3.org/2002/07/owl#";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const TARGET_CLASS = "http://www.w3.org/ns/shacl#targetClass";
const FILES = ["ontology.ttl", "ontology.shacl.ttl"] as const;
/** Reads one file of a release, given its ending: `.ttl` or `.shacl.ttl`. */
export type Source = (ending: string) => Promise<string>;
type ReleaseFiles = readonly [ontology: string, shapes: string];

interface Pin {
  ontology: string;
  version: string;
  sha256: Record<string, string>;
}
interface Concord {
  release: Pin;
  /** Class IRI, then its older addresses. */
  olderTypes?: OlderTypes;
  fields: Bindings;
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const paths = (dir: string) => ({
  config: join(dir, "codegen/concord.json"),
  release: join(dir, "codegen/concord"),
  shapes: join(dir, "codegen/shapes.ttl"),
  ontology: join(dir, "codegen/ontology.ttl"),
});
function readConfig(dir: string): Partial<Concord> {
  const config = JSON.parse(readFileSync(paths(dir).config, "utf8")) as Partial<Concord>;
  const unknown = Object.keys(config).filter(
    (key) => !["release", "olderTypes", "fields"].includes(key),
  );
  if (unknown.length) throw new Error(`concord.json has an unknown entry: ${unknown.join(", ")}`);
  return config;
}

function identify(turtle: string): Pick<Pin, "ontology" | "version"> {
  const store = new Store(new Parser().parse(turtle));
  const [ontology, other] = store.getSubjects(
    DataFactory.namedNode(RDF_TYPE),
    DataFactory.namedNode(`${OWL}Ontology`),
    null,
  );
  if (!ontology || other) throw new Error("The release should declare exactly one ontology");
  const version = store.getObjects(ontology, DataFactory.namedNode(`${OWL}versionInfo`), null)[0];
  if (!version) throw new Error(`${ontology.value} doesn't say which version it is`);
  return { ontology: ontology.value, version: version.value };
}

function classesOf(turtle: string): Set<string> {
  const store = new Store(new Parser().parse(turtle));
  const type = DataFactory.namedNode(RDF_TYPE);
  const classes = store.getSubjects(type, DataFactory.namedNode(`${OWL}Class`), null);
  return new Set(classes.filter((c) => c.termType === "NamedNode").map((c) => c.value));
}

const SUBCLASS_OF = DataFactory.namedNode("http://www.w3.org/2000/01/rdf-schema#subClassOf");

/**
 * The ontology without its rule classes, or undefined if it has none. Concord keeps a profile's rules
 * about borrowed classes, and all advice, on classes made for the purpose. Its shapes show those rules
 * on the class they are about and leave these out, but the generator would want a shape for each.
 */
function withoutRuleClasses(ontology: string, shapes: string): string | undefined {
  const store = new Store(new Parser({ blankNodePrefix: "" }).parse(ontology));
  const target = DataFactory.namedNode(TARGET_CLASS);
  const shaped = new Store(new Parser().parse(shapes));
  const source = DataFactory.namedNode(`${OWL}annotatedSource`);
  // As Concord tells them apart: by their name, by holding a rule, and by nothing referring to them. Any
  // other class with a sh:targetClass is the ontology's own, so the generator still sees it.
  const held = store.getSubjects(target, null, null).filter(
    (s) =>
      s.termType === "NamedNode" &&
      /-(rules|should|may)(-\d+)?$/.test(s.value) &&
      store
        .getObjects(s, SUBCLASS_OF, null)
        .some((superclass) => superclass.termType === "BlankNode") &&
      // A message or a comparison is a note on the class's own rule, not a use of the class.
      store.countQuads(null, null, s, null) === store.countQuads(null, source, s, null) &&
      !shaped.countQuads(null, target, s, null),
  );
  if (!held.length) return undefined;
  const lists = store.extractLists();
  const writer = new Writer({
    prefixes: { owl: OWL, rdfs: "http://www.w3.org/2000/01/rdf-schema#" },
  });
  // Blank nodes are written where they are used, as their labels differ from one reading to the next.
  const inline = (object: Quad_Object): Quad_Object => {
    if (object.termType !== "BlankNode") return object;
    const items = lists[object.value];
    if (items)
      return writer.list(
        items.map((item) => inline(item as Quad_Object)),
      ) as unknown as Quad_Object;
    return writer.blank(
      store
        .getQuads(object, null, null, null)
        .map((quad) => ({ predicate: quad.predicate as NamedNode, object: inline(quad.object) })),
    );
  };
  let loose = 0;
  const gone = new Set(held.map((s) => s.value));
  for (const subject of store.getSubjects(null, null, null)) {
    const used = subject.termType === "BlankNode" && store.countQuads(null, null, subject, null);
    if (used || gone.has(subject.value)) continue;
    if (store.getObjects(subject, source, null).some((of) => gone.has(of.value))) continue;
    // Such as "these classes share no members", which nothing points to.
    const as = subject.termType === "BlankNode" ? DataFactory.blankNode(`b${loose++}`) : subject;
    for (const quad of store.getQuads(subject, null, null, null))
      writer.addQuad(as, quad.predicate, inline(quad.object));
  }
  let out = "";
  writer.end((error, result) => {
    if (error) throw error;
    out = result;
  });
  return out;
}

/** Concord's shapes name the version they are derived from, so files of two releases can't be mixed. */
function assertTogether(ontology: string, shapes: string): void {
  const versionIri = new Store(new Parser().parse(ontology)).getObjects(
    null,
    DataFactory.namedNode(`${OWL}versionIRI`),
    null,
  )[0]?.value;
  const source = new Store(new Parser().parse(shapes)).getObjects(
    null,
    DataFactory.namedNode("http://purl.org/dc/terms/source"),
    null,
  )[0]?.value;
  if (!versionIri || source !== versionIri)
    throw new Error(`The shapes are derived from ${source}, not from ${versionIri}`);
}

/**
 * What the generator should read: the shapes, and the ontology if the release's own won't do. Fails
 * if a copied file is not the one pinned.
 */
export function inputsFor(dir: string, upstream?: ReleaseFiles) {
  const { release, fields = {}, olderTypes } = readConfig(dir);
  if (!release) throw new Error("No release yet: run `concord-models pull <source>`");
  if (upstream) {
    const current = identify(upstream[0]);
    if (current.ontology !== release.ontology || current.version !== release.version)
      throw new Error(
        `concord.json pins ${release.ontology} ${release.version} but Concord gives ${current.ontology} ${current.version}`,
      );
  }
  const texts = FILES.map((file, index) => {
    const text = readFileSync(join(paths(dir).release, file), "utf8");
    if (sha256(text) !== release.sha256[file])
      throw new Error(
        `codegen/concord/${file} is not the file of ${release.ontology} ${release.version} that concord.json pins. Change the model in Concord and pull the new release.`,
      );
    if (upstream && upstream[index] !== text)
      throw new Error(
        `Concord gives a different ${file} for ${release.ontology} ${release.version}`,
      );
    return text;
  });
  const said = identify(texts[0] ?? "");
  if (said.ontology !== release.ontology || said.version !== release.version)
    throw new Error(
      `concord.json pins ${release.ontology} ${release.version}, but the file is ${said.ontology} ${said.version}`,
    );
  assertTogether(texts[0] ?? "", texts[1] ?? "");
  const made = `# Made by @jeswr/concord-models from ${release.ontology} ${release.version}`;
  const ontology = withoutRuleClasses(texts[0] ?? "", texts[1] ?? "");
  return {
    original: texts[0] ?? "",
    shapes: toCodegenShapes(
      texts[1] ?? "",
      fields,
      `${made} and concord.json. Do not edit.\n`,
      olderTypes,
      classesOf(ontology ?? texts[0] ?? ""),
    ),
    ontology: ontology && `${made}, without its rule classes. Do not edit.\n${ontology}`,
  };
}

export function sync(dir: string): void {
  const { shapes, ontology } = inputsFor(dir);
  writeFileSync(paths(dir).shapes, shapes);
  if (ontology) writeFileSync(paths(dir).ontology, ontology);
  else rmSync(paths(dir).ontology, { force: true });
}

/** Throws unless codegen/shapes.ttl, and codegen/ontology.ttl if needed, are what the pinned release gives. */
export function check(dir: string, upstream?: ReleaseFiles) {
  const made = inputsFor(dir, upstream);
  for (const name of ["shapes", "ontology"] as const) {
    const file = paths(dir)[name];
    if ((existsSync(file) ? readFileSync(file, "utf8") : undefined) !== made[name])
      throw new Error(`codegen/${name}.ttl is out of date: run \`concord-models sync\``);
  }
  return { shapes: made.shapes, ontology: made.ontology ?? made.original };
}

/** JSON as this repository's formatter writes it, so a pull leaves nothing to reformat. */
const formatted = (value: object) =>
  `${JSON.stringify(value, null, 2).replace(/\[\s+("[^"]*")\s+\]/g, "[$1]")}\n`;

/** Take a release, replacing the one pinned now, and make the shapes from it. */
export async function pull(dir: string, source: Source): Promise<Pin> {
  const [ontology, shapes] = await Promise.all([source(".ttl"), source(".shacl.ttl")]);
  const { config, release } = paths(dir);
  const before = existsSync(config) ? readConfig(dir) : {};
  const said = identify(ontology);
  if (before.release && before.release.ontology !== said.ontology)
    throw new Error(`This package uses ${before.release.ontology}, not ${said.ontology}`);
  const pin: Pin = {
    ...said,
    sha256: { [FILES[0]]: sha256(ontology), [FILES[1]]: sha256(shapes) },
  };
  // A published version never changes, so different files under the same number are a mistake.
  if (
    before.release?.version === pin.version &&
    FILES.some((file) => before.release?.sha256[file] !== pin.sha256[file])
  )
    throw new Error(`${pin.ontology} ${pin.version} is already pinned with different files`);
  assertTogether(ontology, shapes);
  // Before anything is written, so a release the bindings don't fit leaves the package as it was.
  const declared = classesOf(withoutRuleClasses(ontology, shapes) ?? ontology);
  toCodegenShapes(shapes, before.fields ?? {}, "", before.olderTypes, declared);
  mkdirSync(release, { recursive: true });
  writeFileSync(join(release, FILES[0]), ontology);
  writeFileSync(join(release, FILES[1]), shapes);
  writeFileSync(config, formatted({ ...before, release: pin, fields: before.fields ?? {} }));
  sync(dir);
  return pin;
}
