// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
import { refuseRedirects } from "@jeswr/guarded-fetch";
import { parseDocument } from "@jeswr/solid-docs/document";
import { isStrongEtag } from "@/lib/strong-etag";
import type { SharingSession } from "../../../drive/lib/sharing/adapter";
import { SharingError } from "../../../drive/lib/sharing/rdf";
import { DOCUMENT_BUDGET, readRdf } from "../model/rdf-io";

export interface DocumentChoice {
  readonly instanceId?: string | undefined;
  readonly etag?: string | null | undefined;
  readonly creator?: string | undefined;
}

export interface SharingIdentity extends DocumentChoice {
  readonly resource: string;
  readonly owner: string;
  readonly storageUrl: string;
}

export class UnconfirmedDocument extends SharingError {
  constructor() {
    super("We couldn’t confirm this is the same document. Open it again to check sharing.");
  }
}

/** A list can identify an older file only by the exact version the person saw. */
export function sameChoice(expected: DocumentChoice, found: DocumentChoice) {
  return (
    (!("creator" in expected) || expected.creator === found.creator) &&
    (expected.instanceId
      ? expected.instanceId === found.instanceId
      : !found.instanceId && isStrongEtag(expected.etag) && expected.etag === found.etag)
  );
}

export async function readForSharing(session: SharingSession, resource: string) {
  const { dataset, etag } = await readRdf(
    resource,
    refuseRedirects((input, init) => session.fetch(input, { ...init, cache: "no-store" })),
    DOCUMENT_BUDGET,
  );
  const data = parseDocument(resource, dataset);
  if (!data) return;
  const identity: SharingIdentity = {
    resource,
    owner: session.webId,
    storageUrl: session.storageUrl,
    instanceId: data.instanceId,
    creator: data.creator,
    etag,
  };
  return { data, identity };
}

/** Bind all access writes, including group and companion changes, to the selection.
 * The document and its access controls have independent validators. Check the
 * document again after the SDK's policy reads, just before sending each change. */
export function forDocument(session: SharingSession, expected: SharingIdentity): SharingSession {
  return {
    ...session,
    async fetch(input, init) {
      const method = init?.method ?? (input instanceof Request ? input.method : "GET");
      if (!/^(GET|HEAD|OPTIONS)$/i.test(method)) {
        if (
          session.active?.() === false ||
          expected.owner !== session.webId ||
          expected.storageUrl !== session.storageUrl
        )
          throw new UnconfirmedDocument();
        const signal = init?.signal ?? (input instanceof Request ? input.signal : null);
        signal?.throwIfAborted();
        const fresh = await readForSharing(
          { ...session, fetch: (url, options) => session.fetch(url, { ...options, signal }) },
          expected.resource,
        ).catch(() => undefined);
        signal?.throwIfAborted();
        if (!fresh || !sameChoice(expected, fresh.identity) || session.active?.() === false)
          throw new UnconfirmedDocument();
      }
      return session.fetch(input, init);
    },
  };
}
