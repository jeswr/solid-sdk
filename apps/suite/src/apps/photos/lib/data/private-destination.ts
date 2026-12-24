// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Opus 5.5

import {
  checkOwnerOnlyAuto,
  checkPresetAccess,
  createOwnerOnlyDestinationChecks,
} from "@jeswr/pod-access";
import { ensurePrivateContainerAccess, verifyPrivateDemoAccess } from "@jeswr/pod-access/roles";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { createPodClient, type StorageClient } from "@jeswr/storage-client";
import type { PodSession } from "@/lib/session/pod-session";
import type { ConfirmPrivateWrite, VerifyDestination, VerifyNewDocument } from "../model";

/** One storage client per session; a failed discovery is forgotten so the next call retries. */
function sessionStorage(session: PodSession): () => Promise<StorageClient> {
  let client: Promise<StorageClient> | undefined;
  return () => {
    client ??= createPodClient({
      fetch: session.fetch,
      storage: session.storageUrl,
      capabilities: createMemoryCache(),
    }).then((opened) => opened.storage);
    return client.catch((error: unknown) => {
      client = undefined;
      throw error;
    });
  };
}

/**
 * The shared owner-only check, bound to one session. An existing container is verified and
 * never rewritten, so a folder the owner shared on purpose keeps its collaborators. Only a
 * container this client has just created (`created`), with nothing written into it yet, is
 * given owner-only access first (Photos N9). The access model and ACP dialect are those that the
 * server's own access documents show, as in Notes and Tasks (sst-mzr7). Any uncertainty
 * (discovery, transport, an unreadable or mixed policy) is a refusal.
 */
export function destinationGuard(session: PodSession): VerifyDestination {
  const open = sessionStorage(session);
  return async (container, options) => {
    try {
      if (session.mode === "demo")
        return await verifyPrivateDemoAccess(session, container, session.webId);
      const storage = await open();
      const found = await checkOwnerOnlyAuto({
        storage,
        url: container,
        ownerWebId: session.webId,
      });
      if (options?.created !== true) return found.private;
      const { detected } = found;
      return (
        await ensurePrivateContainerAccess(session, container, {
          created: true,
          storage,
          ...(detected.model === "acp" ? { acpDialect: detected.dialect } : {}),
        })
      ).private;
    } catch {
      return false;
    }
  };
}

/**
 * The before-write check of a document that does not exist yet, bound to one session: an access
 * document a server already holds for it (a pre-set ACL or ACR, which would govern it the moment
 * it is written) must be absent or owner-only (sst-88cf). It is judged in the model and
 * the ACP dialect that it shows itself. The demo pod has no access documents of its own (its isolated backend is
 * checked by the container guard), so it always passes. Any uncertainty is a refusal.
 */
export function presetGuard(session: PodSession): VerifyNewDocument {
  const open = sessionStorage(session);
  return async (url) => {
    if (session.mode === "demo") return true;
    try {
      return await checkPresetAccess({
        storage: await open(),
        url,
        ownerWebId: session.webId,
        acpDialect: "detect",
      });
    } catch {
      return false;
    }
  };
}

/**
 * The after-write owner-only confirmation, bound to one session: the stored version (bound to
 * the write's strong ETag when there is one) and its container are owner-only. Any
 * uncertainty is a refusal.
 */
export function destinationConfirmer(session: PodSession): ConfirmPrivateWrite {
  const open = sessionStorage(session);
  return async (url, version) => {
    try {
      if (session.mode === "demo")
        return await verifyPrivateDemoAccess(session, url, session.webId);
      return await createOwnerOnlyDestinationChecks({
        podRoot: session.storageUrl,
        ownerWebId: session.webId,
        openStorage: open,
      }).confirmPrivateWrite(url, version);
    } catch {
      return false;
    }
  };
}

/** How long a positive owner-only result is reused across the upload panel's per-file batches. */
export const VERIFIED_DESTINATION_TTL_MS = 30_000;

/**
 * Reuse a positive owner-only result for a short window. The upload panel uploads each file as
 * its own batch, so without this every file repeats the three-container walk (N12). Only a
 * positive result is cached and only briefly, so a policy change is seen within the window;
 * a refusal or a throw is never remembered.
 */
export function rememberVerifiedDestinations(
  verify: VerifyDestination,
  ttl = VERIFIED_DESTINATION_TTL_MS,
  now: () => number = Date.now,
): VerifyDestination {
  const verified = new Map<string, { at: number; result: Promise<boolean> }>();
  return (container, options) => {
    const known = verified.get(container);
    // A container just created is always checked, so its owner-only access is set up.
    if (known && !options?.created && now() - known.at < ttl) return known.result;
    const result = verify(container, options).then(
      // Forgetting a refusal at worst forgets a newer entry too, which only costs a re-check.
      (ok) => {
        if (!ok) verified.delete(container);
        return ok;
      },
      (error: unknown) => {
        verified.delete(container);
        throw error;
      },
    );
    verified.set(container, { at: now(), result });
    return result;
  };
}
