// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// A stand-in for Inrupt PodSpaces under its own hostnames, as far as Inrupt's documentation and
// its client describe it: WebID documents that are not in the pod, one storage origin for
// everyone's pods, and an access control resource (ACR) at `?ext=acr` for every resource, read
// with Inrupt's meaning of its rules. Requests are checked as the real service has to: the access
// token against its issuer's keys, the DPoP proof against the token and the request.
// Rules come from podspaces-acr/, which Inrupt's own client wrote.
// Sign-in is a Community Solid Server under the name login.inrupt.com, so its pages differ.
import { createHash, createPublicKey, type JsonWebKey, randomUUID, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { Readable } from "node:stream";
import { text } from "node:stream/consumers";
import { parseRdf } from "@jeswr/fetch-rdf";
import { DatasetWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { FixtureNode } from "../support/fixture-node.js";

export const ID_ORIGIN = "https://id.inrupt.com";
export const LOGIN_ORIGIN = "https://login.inrupt.com";
export const STORAGE_ORIGIN = "https://storage.inrupt.com";

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const LDP = "http://www.w3.org/ns/ldp#";
const ACL = "http://www.w3.org/ns/auth/acl#";
const ACP = "http://www.w3.org/ns/solid/acp#";
const SOLID = "http://www.w3.org/ns/solid/terms#";
const PIM = "http://www.w3.org/ns/pim/space#";
const FOAF = "http://xmlns.com/foaf/0.1/";
const RDFS = "http://www.w3.org/2000/01/rdf-schema#";

const rdfTypes = ["text/turtle", "application/ld+json", "application/n-triples"];
const cors = {
  "access-control-allow-credentials": "true",
  "access-control-allow-methods": "GET, HEAD, OPTIONS, POST, PUT, PATCH, DELETE",
  // What the real service lists. Nothing here tells a page which server this is, and it can't read
  // Allow.
  "access-control-expose-headers":
    "Content-Type, Link, Location, Accept-Patch, Accept-Post, Accept-Ranges, Vary, WWW-Authenticate, WAC-Allow, ETag",
};

class Node extends FixtureNode {
  all(predicate: string): Node[] {
    return [...this.dataset.match(this as never, DataFactory.namedNode(predicate))].map(
      ({ object }) => new Node(object as never, this.dataset, DataFactory),
    );
  }
  values(predicate: string): string[] {
    return this.all(predicate).map((node) => node.value);
  }
}
class Rules extends DatasetWrapper {
  node(iri: string): Node {
    return new Node(iri, this, DataFactory);
  }
}

/** Another serialisation of the same graph, made by the libraries Community Solid Server uses. */
const cssRequire = createRequire(
  createRequire(import.meta.url).resolve("@solid/community-server/package.json"),
);
async function convert(graph: Store, contentType: string): Promise<string> {
  const { default: rdfSerializer } = cssRequire("rdf-serialize");
  return text(rdfSerializer.serialize(Readable.from([...graph]), { contentType }));
}

interface Resource {
  body: Buffer;
  type: string;
  acr: Store;
  modified: Date;
}
interface Caller {
  webId: string;
  client: string;
  issuer: string;
}
class Refused extends Error {
  constructor(readonly status: number) {
    super(`Refused with ${status}`);
  }
}

export class PodSpaces {
  /** Set once the journey's servers run: how this one reads WebIDs and its issuer's keys. */
  fetch: typeof fetch = () => Promise.reject(new Error("Not started"));
  /** Every request that could have changed something, in any pod. */
  readonly writes: string[] = [];
  private readonly people = new Map<string, Store>();
  private readonly resources = new Map<string, Resource>();
  private readonly proofs = new Set<string>();

  /** A WebID document, which the person can't move: it isn't in their pod. */
  person(name: string): string {
    const webId = `${ID_ORIGIN}/${name}`;
    const document = new Store();
    const person = new Node(webId, document, DataFactory);
    person.iri(`${RDF}type`, `${FOAF}Agent`);
    // Inrupt's has no final slash, in its documents and its tokens. The stand-in's tokens have
    // one, and a strict server wants the two to be the same.
    person.iri(`${SOLID}oidcIssuer`, `${LOGIN_ORIGIN}/`);
    this.people.set(webId, document);
    return webId;
  }

  /** The issuer asks for a statement in the WebID document; the finished document has none. */
  async prove(webId: string, statement: string, link: () => Promise<void>): Promise<void> {
    const document = this.document(webId);
    const added = [...(await parseRdf(statement, "text/turtle", { baseIRI: webId }))];
    document.addQuads(added as never);
    await link();
    document.removeQuads(added as never);
  }

  private document(webId: string): Store {
    const document = this.people.get(webId);
    if (!document) throw new Error(`No such person: ${webId}`);
    return document;
  }

  /** A new pod, holding only its owner's rules, and named in the owner's WebID document. */
  async createPod(webId: string): Promise<string> {
    const root = `${STORAGE_ORIGIN}/${randomUUID()}/`;
    await this.seed(root, "", "text/turtle", { rules: "pod", owner: webId });
    const owner = new Node(webId, this.document(webId), DataFactory);
    owner.iri(`${PIM}storage`, root);
    return root;
  }

  /** The extended profile: a document in the pod, private until its owner shares it. */
  extendedProfile(webId: string, url: string): void {
    const person = new Node(webId, this.document(webId), DataFactory);
    person.iri(`${RDFS}seeAlso`, url);
    person.iri(`${FOAF}isPrimaryTopicOf`, url);
  }

  /** Stores a resource, and the folders above it, as its owner's apps did long ago. */
  async seed(
    url: string,
    body: string | Uint8Array,
    type: string,
    access: { rules?: string; owner?: string; friend?: string; members?: boolean } = {},
  ): Promise<void> {
    const acr = await this.newRules(url);
    if (access.rules) {
      const file = new URL(`./podspaces-acr/${access.rules}.ttl`, import.meta.url);
      const people: Record<string, string | undefined> = {
        [`${ID_ORIGIN}/owner`]: access.owner,
        [`${ID_ORIGIN}/friend`]: access.friend,
      };
      const written = await parseRdf(readFileSync(file, "utf8"), "text/turtle", {
        baseIRI: `${url}?ext=acr`,
      });
      for (const { subject, predicate, object } of written) {
        if (subject.termType !== "NamedNode" || object.termType !== "NamedNode")
          throw new Error(`${access.rules} must use named nodes`);
        const value = object.value in people ? people[object.value] : object.value;
        if (!value) throw new Error(`${access.rules} names somebody this journey left out`);
        new Node(subject.value, acr, DataFactory).iri(predicate.value, value);
      }
      if (access.members) {
        const root = new Node(`${url}?ext=acr`, acr, DataFactory);
        for (const control of root.values(`${ACP}accessControl`))
          root.iri(`${ACP}memberAccessControl`, control);
      }
    }
    await this.foldersAbove(url);
    const old = this.resources.get(url);
    this.resources.set(url, {
      body: Buffer.from(body),
      type,
      acr: access.rules || !old ? acr : old.acr,
      modified: new Date(),
    });
  }

  private async foldersAbove(url: string): Promise<void> {
    for (const folder of ancestors(url))
      if (!this.resources.has(folder))
        this.resources.set(folder, {
          body: Buffer.alloc(0),
          type: "text/turtle",
          acr: await this.newRules(folder),
          modified: new Date(),
        });
  }

  /** Everything in one pod, to compare before and after a move. */
  snapshot(root: string): Record<string, string> {
    return Object.fromEntries(
      [...this.resources]
        .filter(([url]) => url.startsWith(root))
        .map(([url, { body, type, acr }]) => [
          url,
          createHash("sha256")
            .update(type)
            .update(body)
            .update(
              [...acr]
                .map((q) => `${q.subject.value} ${q.predicate.value} ${q.object.value}`)
                .sort()
                .join("\n"),
            )
            .digest("hex"),
        ]),
    );
  }

  /** A resource's ACR as the server makes it, before anybody shares the resource. */
  private async newRules(url: string): Promise<Store> {
    const acr = new Store();
    const node = new Node(`${url}?ext=acr`, acr, DataFactory);
    node.iri(`${RDF}type`, `${ACP}AccessControlResource`);
    node.iri(`${ACP}resource`, url);
    return acr;
  }

  /**
   * What a caller may do with a resource, or with its ACR. A resource has its own access controls
   * and the member access controls of every folder above it. Modes are the ones of Web Access
   * Control, as Inrupt's client writes them; Control has no meaning here.
   */
  private modes(url: string, caller: Caller | undefined, what: "apply" | "access"): Set<string> {
    const allowed = new Set<string>();
    const denied = new Set<string>();
    const controls = [url, ...ancestors(url)].flatMap((at) => {
      const resource = this.resources.get(at);
      if (!resource) return [];
      const acr = new Rules(resource.acr as never, DataFactory).node(`${at}?ext=acr`);
      return acr.all(`${ACP}${at === url ? "accessControl" : "memberAccessControl"}`);
    });
    for (const policy of controls.flatMap((control) => control.all(`${ACP}${what}`))) {
      const met = (kind: string) =>
        policy.all(`${ACP}${kind}`).map((matcher) => matches(matcher, caller));
      const [all, any, none] = [met("allOf"), met("anyOf"), met("noneOf")];
      if (all.length + any.length === 0) continue;
      if (all.includes(false) || (any.length > 0 && !any.includes(true)) || none.includes(true))
        continue;
      for (const mode of policy.values(`${ACP}allow`)) allowed.add(mode);
      for (const mode of policy.values(`${ACP}deny`)) denied.add(mode);
    }
    return new Set(
      ["Read", "Append", "Write"].filter(
        (mode) => allowed.has(ACL + mode) && !denied.has(ACL + mode),
      ),
    );
  }

  /** Solid-OIDC: who sent this request, or nobody when it carries no token. */
  private async caller(request: IncomingMessage, url: string): Promise<Caller | undefined> {
    const { authorization, dpop } = request.headers;
    if (!authorization) return undefined;
    const token = /^DPoP (\S+)$/i.exec(authorization)?.[1];
    if (!token || typeof dpop !== "string") throw new Refused(401);
    const claims = read(token);
    const proof = read(dpop);
    const now = Date.now() / 1000;
    const { iss: issuer, webid: webId, client_id: client, cnf, exp } = claims.body;
    if (typeof webId !== "string" || typeof issuer !== "string" || !(exp > now - 5))
      throw new Refused(401);
    // The person's own document says which issuer speaks for them.
    const issuers = new Node(webId, await this.webIdGraph(webId), DataFactory);
    if (!issuers.values(`${SOLID}oidcIssuer`).includes(issuer)) throw new Refused(401);
    const keys = await (await this.fetch(new URL("/.oidc/jwks", issuer).href)).json();
    const key = keys.keys.find((jwk: { kid?: string }) => jwk.kid === claims.head.kid);
    const target = new URL(url);
    target.search = "";
    const { jwk } = proof.head;
    if (
      !signed(claims, key) ||
      proof.head.typ !== "dpop+jwt" ||
      !signed(proof, jwk) ||
      jwk.d !== undefined ||
      thumbprint(jwk) !== cnf?.jkt ||
      proof.body.htm !== request.method ||
      proof.body.htu !== target.href ||
      Math.abs(proof.body.iat - now) > 120 ||
      proof.body.ath !== createHash("sha256").update(token, "ascii").digest("base64url") ||
      this.proofs.has(proof.body.jti)
    )
      throw new Refused(401);
    this.proofs.add(proof.body.jti);
    return { webId, client, issuer };
  }

  private async webIdGraph(webId: string): Promise<Store> {
    const own = this.people.get(webId);
    if (own) return own;
    const response = await this.fetch(webId, { headers: { accept: "text/turtle" } });
    if (!response.ok) throw new Refused(401);
    return (await parseRdf(await response.text(), "text/turtle", { baseIRI: webId })) as never;
  }

  /** id.inrupt.com: WebID documents, open to every reader. */
  readonly idHost = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const document = this.people.get(`${ID_ORIGIN}${request.url}`);
    if (request.method === "OPTIONS") return preflight(request, response);
    const type = wanted(request, "text/turtle");
    response.writeHead(document && type ? 200 : document ? 406 : 404, {
      ...cors,
      "access-control-allow-origin": request.headers.origin ?? "*",
      ...(document && type ? { "content-type": type } : {}),
    });
    response.end(
      document && type && request.method !== "HEAD" ? await convert(document, type) : undefined,
    );
  };

  /** storage.inrupt.com: everybody's pods. */
  readonly storageHost = async (
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> => {
    if (request.method === "OPTIONS") return preflight(request, response);
    response.setHeader("access-control-allow-origin", request.headers.origin ?? "*");
    for (const [name, value] of Object.entries(cors)) response.setHeader(name, value);
    response.setHeader("vary", ["Accept", "Origin", "Authorization"]);
    try {
      await this.answer(request, response);
    } catch (error) {
      const status = error instanceof Refused ? error.status : 500;
      if (status === 500) console.error(error);
      if (status === 401)
        response.setHeader(
          "www-authenticate",
          `UMA as_uri="https://uma.inrupt.com", ticket="${randomUUID()}", Bearer, DPoP algs="ES256 RS256"`,
        );
      request.resume();
      response.writeHead(status, { "content-type": "application/problem+json" });
      response.end(JSON.stringify({ status, title: `Refused with ${status}` }));
    }
  };

  private async answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const address = new URL(request.url ?? "/", STORAGE_ORIGIN);
    const url = STORAGE_ORIGIN + address.pathname;
    const { method = "GET" } = request;
    const caller = await this.caller(request, address.href);
    const aboutRules = address.search === "?ext=acr";
    const modes = this.modes(url, caller, aboutRules ? "access" : "apply");
    const refuse = (): never => {
      throw new Refused(caller ? 403 : 401);
    };
    const reading = method === "GET" || method === "HEAD";
    if (!reading) this.writes.push(`${method} ${address.href}`);
    if (reading ? !modes.has("Read") : !modes.has("Write")) refuse();
    const found = this.resources.get(url);
    if (
      (address.search && !aboutRules) ||
      (!found && (reading || aboutRules || method === "DELETE"))
    )
      throw new Refused(404);

    const link = (target: string, rel: string) =>
      response.appendHeader("link", `<${target}>; rel="${rel}"`);
    if (reading && found) {
      const rdf = aboutRules || url.endsWith("/") || rdfTypes.includes(found.type);
      const stored = rdf && !rdfTypes.includes(found.type) ? "text/turtle" : found.type;
      const type = aboutRules
        ? wanted(request, "text/turtle")
        : rdf
          ? wanted(request, stored)
          : stored;
      if (!type) throw new Refused(406);
      let body: Buffer | string = found.body;
      if (aboutRules) body = await convert(found.acr, type);
      else if (url.endsWith("/")) body = await convert(this.listing(url), type);
      else if (type !== found.type)
        body = await convert(
          (await parseRdf(found.body.toString(), found.type, { baseIRI: url })) as never,
          type,
        );
      if (aboutRules) link(`${ACP}AccessControlResource`, "type");
      else {
        link(`${url}?ext=acr`, "acl");
        link(`${url}?ext=description`, "describedby");
        link(`${LDP}Resource`, "type");
        if (url.endsWith("/")) {
          link(`${LDP}Container`, "type");
          link(`${LDP}BasicContainer`, "type");
        }
        link(`${STORAGE_ORIGIN}/${address.pathname.split("/")[1]}/`, `${PIM}storage`);
      }
      const known = createHash("sha256").update(body).digest("base64url").slice(0, 27);
      // No Content-Length: the body is sent in chunks.
      response.writeHead(200, {
        "content-type": type,
        etag: `"${known}"`,
        "last-modified": found.modified.toUTCString(),
        allow: "GET, HEAD, OPTIONS, PUT, PATCH, DELETE, POST",
        "transfer-encoding": "chunked",
      });
      if (method === "GET") response.write(body);
      response.end();
      return;
    }
    if (method === "PUT") {
      if (request.headers["if-none-match"] === "*" && found) throw new Refused(412);
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const body = Buffer.concat(chunks);
      const type = request.headers["content-type"]?.split(";")[0] ?? "";
      if (!type) throw new Refused(400);
      if (aboutRules && found) {
        const graph = await parseRdf(body.toString(), type, { baseIRI: address.href });
        found.acr = await this.newRules(url);
        found.acr.addQuads([...graph] as never);
      } else await this.seed(url, body, type);
      response.writeHead(found ? 204 : 201, found ? {} : { location: url }).end();
      return;
    }
    if (method === "DELETE") {
      this.resources.delete(url);
      response.writeHead(204).end();
      return;
    }
    throw new Refused(405);
  }

  private listing(folder: string): Store {
    const graph = new Store();
    const node = new Node(folder, graph, DataFactory);
    for (const type of ["Resource", "Container", "BasicContainer"])
      node.iri(`${RDF}type`, LDP + type);
    for (const url of this.resources.keys())
      if (url !== folder && ancestors(url)[0] === folder) {
        node.iri(`${LDP}contains`, url);
        const child = new Node(url, graph, DataFactory);
        child.iri(`${RDF}type`, `${LDP}Resource`);
        if (url.endsWith("/")) child.iri(`${RDF}type`, `${LDP}BasicContainer`);
      }
    return graph;
  }
}

/** The folders a resource is in, nearest first, up to its pod's root. */
function ancestors(url: string): string[] {
  const [pod = "", ...names] = new URL(url).pathname.replace(/\/$/, "").split("/").slice(1);
  return names.map((_, i) =>
    [STORAGE_ORIGIN, pod, ...names.slice(0, names.length - 1 - i), ""].join("/"),
  );
}

/** A matcher that names nothing matches nobody. One with a `vc` needs an access grant, which no caller here has. */
function matches(matcher: Node, caller: Caller | undefined): boolean {
  const named = (attribute: string, holds: (value: string) => boolean) => {
    const values = matcher.values(ACP + attribute);
    return values.length === 0 ? undefined : values.some(holds);
  };
  const conditions = [
    named(
      "agent",
      (agent) =>
        agent === `${ACP}PublicAgent` ||
        (!!caller && (agent === `${ACP}AuthenticatedAgent` || agent === caller.webId)),
    ),
    named("client", (client) => client === `${ACP}PublicClient` || client === caller?.client),
    named("issuer", (issuer) => issuer === caller?.issuer),
    named("vc", () => false),
  ].filter((condition) => condition !== undefined);
  return conditions.length > 0 && !conditions.includes(false);
}

function preflight(request: IncomingMessage, response: ServerResponse): void {
  response.writeHead(204, {
    ...cors,
    "access-control-allow-origin": request.headers.origin ?? "*",
    "access-control-allow-headers": request.headers["access-control-request-headers"] ?? "",
    vary: "Origin, Access-Control-Request-Headers",
  });
  response.end();
}

/** The stored type if it is accepted, else another serialisation of the same data. */
function wanted(request: IncomingMessage, stored: string): string | undefined {
  const accepted = (request.headers.accept ?? "*/*")
    .split(",")
    .map((range) => {
      const [type = "", ...parameters] = range.split(";").map((part) => part.trim());
      const q = parameters.find((part) => part.startsWith("q="));
      return { type, q: q ? Number(q.slice(2)) : 1 };
    })
    .sort((a, b) => b.q - a.q);
  for (const { type } of accepted) {
    if (type === "*/*" || type === stored) return stored;
    if (rdfTypes.includes(type)) return type;
  }
  return undefined;
}

interface Jws {
  // The claims are a stranger's input: every use above compares them with something trusted.
  // biome-ignore lint/suspicious/noExplicitAny: parsed JSON
  head: any;
  // biome-ignore lint/suspicious/noExplicitAny: parsed JSON
  body: any;
  signed: Buffer;
  signature: Buffer;
}
function read(jws: string): Jws {
  const parts = jws.split(".");
  const [head, body, signature] = parts.map((part) => Buffer.from(part, "base64url"));
  try {
    if (parts.length !== 3) throw new Error("Not a signed token");
    return {
      head: JSON.parse(String(head)),
      body: JSON.parse(String(body)),
      signed: Buffer.from(jws.slice(0, jws.lastIndexOf("."))),
      signature: signature as Buffer,
    };
  } catch {
    throw new Refused(401);
  }
}
function signed({ head, signed: input, signature }: Jws, jwk: JsonWebKey | undefined): boolean {
  if (!jwk || head.alg !== "ES256" || jwk.crv !== "P-256") return false;
  const key = createPublicKey({ key: jwk, format: "jwk" });
  return verify("sha256", input, { key, dsaEncoding: "ieee-p1363" }, signature);
}
const thumbprint = ({ crv, kty, x, y }: JsonWebKey) =>
  createHash("sha256").update(JSON.stringify({ crv, kty, x, y })).digest("base64url");
