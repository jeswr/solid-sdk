// AUTHORED-BY Claude Opus 5.5
import { type DatasetCore, fetchRdf, type Term } from "@jeswr/fetch-rdf";
import { SetFrom, TermAs, TermFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";

/** What the façade reads from a WebID profile (A-19). */
export interface ProfileData {
  displayName?: string;
  avatarUrl?: string;
  /** `ldp:inbox`: Solid inbox (LDN) access requests can be received (SDK-APP-06). */
  inbox?: string;
}

const NAME_CHAIN = [
  "http://www.w3.org/2006/vcard/ns#fn",
  "http://xmlns.com/foaf/0.1/name",
  "http://schema.org/name",
  "https://schema.org/name",
];
const AVATAR_CHAIN = [
  "http://www.w3.org/2006/vcard/ns#hasPhoto",
  "http://xmlns.com/foaf/0.1/img",
  "http://schema.org/image",
  "https://schema.org/image",
];
const INBOX = "http://www.w3.org/ns/ldp#inbox";
/** Longest name returned, in code points. */
const NAME_LIMIT = 80;
// Bidi controls and zero-width characters can disguise a label; a name is plain text.
const HIDDEN = /[؜​-‏‪-‮⁠-⁩﻿]/g;

function plainName(raw: string): string | undefined {
  const text = raw.replace(HIDDEN, "").replace(/\s+/g, " ").trim();
  const points = [...text];
  if (points.length === 0) return undefined;
  return points.length > NAME_LIMIT ? `${points.slice(0, NAME_LIMIT - 1).join("")}…` : text;
}

function httpUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** The WebID subject with the suite's fallback chains (first non-empty value wins). */
export class ProfileAgent extends TermWrapper {
  #terms(predicate: string): Term[] {
    return [...SetFrom.subjectPredicate(this, predicate, TermAs.term, TermFrom.itself)];
  }

  get displayName(): string | undefined {
    for (const predicate of NAME_CHAIN)
      for (const term of this.#terms(predicate)) {
        const name = term.termType === "Literal" ? plainName(term.value) : undefined;
        if (name !== undefined) return name;
      }
    return undefined;
  }

  get avatarUrl(): string | undefined {
    for (const predicate of AVATAR_CHAIN)
      for (const term of this.#terms(predicate)) {
        const url = term.termType === "NamedNode" ? httpUrl(term.value) : undefined;
        if (url !== undefined) return url;
      }
    return undefined;
  }

  get inbox(): string | undefined {
    for (const term of this.#terms(INBOX)) {
      const url = term.termType === "NamedNode" ? httpUrl(term.value) : undefined;
      if (url !== undefined) return url;
    }
    return undefined;
  }
}

/** Read the three profile fields from a parsed WebID document. */
export function profileFromDataset(webId: string, dataset: DatasetCore): ProfileData {
  const agent = new ProfileAgent(webId, dataset, DataFactory);
  const data: ProfileData = {};
  const { displayName, avatarUrl, inbox } = agent;
  if (displayName !== undefined) data.displayName = displayName;
  if (avatarUrl !== undefined) data.avatarUrl = avatarUrl;
  if (inbox !== undefined) data.inbox = inbox;
  return data;
}

/**
 * Fetch and read a WebID profile through `fetch` (the session's, so only the pod-auth boundary
 * decides whether credentials are sent). No redirects; 256 KiB cap; 10 s timeout.
 */
export async function readProfile(
  webId: string,
  options: { fetch: typeof fetch; signal?: AbortSignal },
): Promise<ProfileData> {
  const document = new URL(webId);
  document.hash = "";
  const timeout = AbortSignal.timeout(10_000);
  const { dataset } = await fetchRdf(document.href, {
    fetch: (input, init) => options.fetch(input, { ...init, redirect: "error" }),
    signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    maxBytes: 256 * 1024,
  });
  return profileFromDataset(webId, dataset);
}
