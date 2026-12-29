// AUTHORED-BY Claude Opus 5.5
/**
 * Seeding for the opt-in live-server suite (`pnpm run test:css`). It talks only to the local,
 * in-memory Community Solid Server that `scripts/test-css.mjs` starts on a loopback port; it
 * refuses any other origin. Each account gets a pod, a client-credentials DPoP session, a
 * profile advertising `pim:storage` and `ldp:inbox`, and a private inbox its peer may append to.
 */
import { createHash, randomUUID } from "node:crypto";
import { fetchRdf, RdfFetchError } from "@jeswr/fetch-rdf";
import type { DatasetCore } from "@rdfjs/types";
import { LiteralFrom, NamedNodeFrom, OptionalAs, TermWrapper } from "@rdfjs/wrapper";
import { Authorization } from "@solid/object";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { DataFactory, Store, Writer } from "n3";

const FOAF = "http://xmlns.com/foaf/0.1/";
const PIM = "http://www.w3.org/ns/pim/space#";
const LDP = "http://www.w3.org/ns/ldp#";
const ACL = "http://www.w3.org/ns/auth/acl#";

/** The CSS base URL from the harness; only a loopback http origin is accepted. */
export function cssBase(): string {
  const raw = process.env.ISSUES_CSS_URL;
  if (!raw) throw new Error("ISSUES_CSS_URL is not set: run this suite through `pnpm run test:css`.");
  const url = new URL(raw);
  if (url.protocol !== "http:" || url.hostname !== "localhost" || url.pathname !== "/") {
    throw new Error("ISSUES_CSS_URL must be an http://localhost:<port>/ origin; never a live server.");
  }
  return url.href;
}

class SeedProfile extends TermWrapper {
  set displayName(value: string) {
    OptionalAs.object(this, `${FOAF}name`, value, LiteralFrom.string);
  }
  set storage(value: string) {
    OptionalAs.object(this, `${PIM}storage`, value, NamedNodeFrom.string);
  }
  set inbox(value: string) {
    OptionalAs.object(this, `${LDP}inbox`, value, NamedNodeFrom.string);
  }
}

export function serialize(dataset: DatasetCore): Promise<string> {
  const writer = new Writer({ format: "text/turtle" });
  for (const quad of dataset) writer.addQuad(quad);
  return new Promise((resolve, reject) =>
    writer.end((error, turtle) => (error ? reject(error) : resolve(turtle))),
  );
}

export interface SeededAccount {
  webId: string;
  podRoot: string;
  inboxUrl: string;
  /** DPoP-authenticated fetch for this account, restricted to the local CSS origin. */
  fetch: typeof fetch;
}

interface Jar {
  cookie?: string;
}

async function jsonPost(url: string, body: unknown, jar: Jar): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (jar.cookie) headers.cookie = jar.cookie;
  const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body ?? {}) });
  const cookie = res.headers.get("set-cookie");
  if (cookie) jar.cookie = cookie.split(";")[0];
  if (!res.ok) throw new Error(`CSS account API POST failed (HTTP ${res.status}).`);
  return (await res.json()) as Record<string, unknown>;
}

/** Create the account, pod and client credentials, and return a DPoP-bound fetch. */
async function createAccount(base: string, pod: string): Promise<SeededAccount> {
  const origin = new URL(base).origin;
  const podRoot = new URL(`${pod}/`, base).href;
  const webId = `${podRoot}profile/card#me`;
  const jar: Jar = {};
  await jsonPost(new URL(".account/account/", base).href, {}, jar);
  const index = await fetch(new URL(".account/", base), {
    headers: jar.cookie ? { cookie: jar.cookie } : {},
  });
  const { controls } = (await index.json()) as {
    controls: { password: { create: string }; account: { pod: string; clientCredentials: string } };
  };
  await jsonPost(
    controls.password.create,
    { email: `${pod}@example.com`, password: `${randomUUID()}-pw` },
    jar,
  );
  await jsonPost(controls.account.pod, { name: pod }, jar);
  const credentials = (await jsonPost(
    controls.account.clientCredentials,
    { name: "live-suite", webId },
    jar,
  )) as { id: string; secret: string };

  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const jwk = { ...(await exportJWK(publicKey)), alg: "ES256" };
  const proof = (method: string, url: string, ath?: string) =>
    new SignJWT({ htu: url, htm: method, jti: randomUUID(), ...(ath ? { ath } : {}) })
      .setProtectedHeader({ alg: "ES256", typ: "dpop+jwt", jwk })
      .setIssuedAt()
      .sign(privateKey);
  const tokenEndpoint = new URL(".oidc/token", base).href;
  const basic = Buffer.from(
    `${encodeURIComponent(credentials.id)}:${encodeURIComponent(credentials.secret)}`,
  ).toString("base64");
  const token = await fetch(tokenEndpoint, {
    method: "POST",
    headers: {
      authorization: `Basic ${basic}`,
      "content-type": "application/x-www-form-urlencoded",
      dpop: await proof("POST", tokenEndpoint),
    },
    body: "grant_type=client_credentials&scope=webid",
  });
  if (!token.ok) throw new Error(`CSS token exchange failed (HTTP ${token.status}).`);
  const { access_token: accessToken } = (await token.json()) as { access_token: string };
  const ath = createHash("sha256").update(accessToken).digest("base64url");

  const authenticated: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.origin !== origin) throw new Error("Live-suite requests must stay on the local CSS.");
    url.hash = "";
    url.search = "";
    const headers = new Headers(request.headers);
    headers.set("authorization", `DPoP ${accessToken}`);
    headers.set("dpop", await proof(request.method, url.href, ath));
    // Keep the caller's redirect mode: the SDK transports send `manual` and refuse hops.
    return fetch(new Request(request, { headers }));
  };
  return { webId, podRoot, inboxUrl: `${podRoot}inbox/`, fetch: authenticated };
}

async function putDataset(
  account: SeededAccount,
  url: string,
  dataset: DatasetCore,
  headers: Record<string, string> = {},
): Promise<void> {
  const res = await account.fetch(url, {
    method: "PUT",
    headers: { "content-type": "text/turtle", ...headers },
    body: await serialize(dataset),
  });
  if (!res.ok) throw new Error(`CSS fixture PUT failed (HTTP ${res.status}).`);
}

/** Advertise storage and inbox, and make the inbox private with Append for one peer. */
async function seedPod(owner: SeededAccount, peerWebId: string): Promise<void> {
  const profileDoc = new URL("profile/card", owner.podRoot).href;
  const { dataset, etag } = await fetchRdf(profileDoc, { fetch: owner.fetch });
  const profile = new SeedProfile(owner.webId, dataset, DataFactory);
  profile.displayName = "Live suite";
  profile.storage = owner.podRoot;
  profile.inbox = owner.inboxUrl;
  await putDataset(owner, profileDoc, dataset, etag ? { "if-match": etag } : {});

  await putDataset(owner, owner.inboxUrl, new Store(), {
    link: `<${LDP}BasicContainer>; rel="type"`,
  });
  const head = await owner.fetch(owner.inboxUrl, { method: "HEAD" });
  const aclLink = /<([^>]+)>;\s*rel="?acl"?/i.exec(head.headers.get("link") ?? "");
  if (!head.ok || !aclLink) throw new Error("Local CSS inbox did not advertise its ACL.");
  const aclUrl = new URL(aclLink[1], owner.inboxUrl).href;
  let aclEtag: string | null = null;
  try {
    aclEtag = (await fetchRdf(aclUrl, { fetch: owner.fetch })).etag;
  } catch (error) {
    if (!(error instanceof RdfFetchError) || error.status !== 404) throw error;
  }
  const acl = new Store();
  const ownerGrant = new Authorization(`${aclUrl}#owner`, acl, DataFactory);
  ownerGrant.type.add(`${ACL}Authorization`);
  ownerGrant.accessTo = owner.inboxUrl;
  ownerGrant.default = owner.inboxUrl;
  ownerGrant.agent.add(owner.webId);
  ownerGrant.canRead = true;
  ownerGrant.canWrite = true;
  ownerGrant.canReadWriteAcl = true;
  const peerGrant = new Authorization(`${aclUrl}#peer`, acl, DataFactory);
  peerGrant.type.add(`${ACL}Authorization`);
  peerGrant.accessTo = owner.inboxUrl;
  peerGrant.agent.add(peerWebId);
  peerGrant.canAppend = true;
  await putDataset(
    owner,
    aclUrl,
    acl,
    aclEtag ? { "if-match": aclEtag } : { "if-none-match": "*" },
  );
}

/** Two fresh accounts whose inboxes accept each other's notifications. */
export async function seedAccounts(): Promise<{ alice: SeededAccount; bob: SeededAccount }> {
  const base = cssBase();
  const stamp = randomUUID().slice(0, 8);
  const alice = await createAccount(base, `alice-${stamp}`);
  const bob = await createAccount(base, `bob-${stamp}`);
  await seedPod(alice, bob.webId);
  await seedPod(bob, alice.webId);
  return { alice, bob };
}

/** Write a Turtle document into an account's pod. */
export async function putTurtle(account: SeededAccount, url: string, dataset: DatasetCore) {
  await putDataset(account, url, dataset);
}
