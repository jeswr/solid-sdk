// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2-Astra
// AUTHORED-BY Claude Opus 5.6
import { fetchRdf } from "@jeswr/fetch-rdf";
import { assertWithinPodScope, createPodScopedFetch } from "@jeswr/guarded-fetch";
import type { Term } from "@rdfjs/types";
import { SetFrom, TermAs, TermFrom } from "@rdfjs/wrapper";
import { Agent } from "@solid/object";
import { DataFactory } from "n3";
import { demoPublicFetch } from "../demo-pod/constants";
import type { PodSession } from "../session/types";

const predicates = [
  "http://xmlns.com/foaf/0.1/name",
  "http://www.w3.org/2006/vcard/ns#fn",
  "http://schema.org/name",
  "https://schema.org/name",
];
/** Longest profile name shown, in characters; longer names are cut with an ellipsis. */
export const MAX_NAME_LENGTH = 80;
/** The label for the viewer's own entries; another profile can't claim it. */
export const OWN_LABEL = "You";
// Format characters (bidirectional overrides, isolates and marks, zero-width characters, tags)
// can reorder or hide the visible label; a profile name is plain text.
const INVISIBLE = /\p{Cf}/gu;
/** A profile name as plain, bounded text, or undefined when nothing visible remains. */
export function cleanName(value: string): string | undefined {
  const name = value
    .replace(INVISIBLE, "")
    .replace(/\s+/g, " ")
    .replace(/\p{Cc}/gu, "")
    .trim();
  if (!name) return undefined;
  const characters = [...name];
  return characters.length > MAX_NAME_LENGTH
    ? `${characters.slice(0, MAX_NAME_LENGTH - 1).join("")}…`
    : name;
}
export class Profile extends Agent {
  get displayName(): string | undefined {
    for (const predicate of predicates)
      for (const term of SetFrom.subjectPredicate(this, predicate, TermAs.term, TermFrom.itself)) {
        const name = term.termType === "Literal" ? cleanName(term.value) : undefined;
        if (name) return name;
      }
    return undefined;
  }
  /** Whether the document says anything about this WebID, not only about another one. */
  get described(): boolean {
    return this.dataset.match(this as unknown as Term).size > 0;
  }
}

export function shortWebId(webId: string | undefined): string {
  try {
    return new URL(webId as string).host || "Unknown author";
  } catch {
    return "Unknown author";
  }
}

/**
 * Read a WebID's profile, uncached: authenticated only inside the pod scope, otherwise
 * through the credential-free page transport, never following redirects, with a body cap
 * and a timeout. Rejects when the profile cannot be read.
 */
export async function readProfile(session: PodSession, webId: string): Promise<Profile> {
  const url = new URL(webId);
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password)
    throw new Error("Invalid profile URL");
  url.hash = "";
  let http: typeof fetch;
  try {
    assertWithinPodScope(session.storageUrl, url.href);
    http = createPodScopedFetch(session.storageUrl, { fetch: session.fetch });
  } catch {
    // Foreign profiles use the existing credential-free page transport,
    // never the authenticated session or extension bridge.
    http = session.mode === "demo" ? demoPublicFetch(session) : session.publicFetch;
  }
  const { dataset } = await fetchRdf(url.href, {
    fetch: (input, init) => http(input, { ...init, credentials: "omit", redirect: "error" }),
    signal: AbortSignal.timeout(5000),
    maxBytes: 256 * 1024,
  });
  return new Profile(webId, dataset, DataFactory);
}

/** What a WebID's public profile says about it. */
export interface AccountLookup {
  /** False when the profile could not be read, or does not describe this WebID. */
  found: boolean;
  name?: string;
}

/**
 * Look a WebID up in its profile (see `readProfile`); never rejects. Another person's profile
 * cannot claim the viewer's own label: "You" there gains its host.
 */
export async function lookUpAccount(session: PodSession, webId: string): Promise<AccountLookup> {
  try {
    const profile = await readProfile(session, webId);
    const name = profile.displayName;
    if (!name) return { found: profile.described };
    return {
      found: true,
      name:
        webId !== session.webId && name.toLowerCase() === OWN_LABEL.toLowerCase()
          ? `${name} (${shortWebId(webId)})`
          : name,
    };
  } catch {
    return { found: false };
  }
}

/** Read a WebID's profile name. Falls back to the WebID's host. */
export async function loadDisplayName(session: PodSession, webId: string): Promise<string> {
  return (await lookUpAccount(session, webId)).name ?? shortWebId(webId);
}

interface Entry {
  result: Promise<string>;
  expires: number;
}
// A new account session gets a fresh cache; old sessions can be garbage collected.
const sessions = new WeakMap<PodSession, Map<string, Entry>>();
export function resolveDisplayName(session: PodSession, webId: string): Promise<string> {
  if (webId === session.webId) return Promise.resolve(OWN_LABEL);
  let cache = sessions.get(session);
  if (!cache) {
    cache = new Map();
    sessions.set(session, cache);
  }
  const existing = cache.get(webId);
  if (existing && existing.expires > Date.now()) return existing.result;
  const entry: Entry = { result: Promise.resolve(""), expires: Number.POSITIVE_INFINITY };
  entry.result = loadDisplayName(session, webId).then((name) => {
    // A resolved name is kept longer than the host fallback, which may be a failed read.
    entry.expires = Date.now() + (name === shortWebId(webId) ? 30_000 : 300_000);
    return name;
  });
  cache.set(webId, entry);
  return entry.result;
}
