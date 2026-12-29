// AUTHORED-BY Claude Opus 5.5
/**
 * Owner-only verification through `@jeswr/pod-access`, used before the app writes into its
 * private Type Index (sst-a33d): an "unlisted" index is not access-controlled by being
 * unlisted, so a shared or public one would publish where the photos live.
 */
import { checkOwnerOnlyAuto } from '@jeswr/pod-access';
import { createPodClient, type StorageClient } from '@jeswr/storage-client';

/** Resolves true only when `url` is shown to be the owner's alone; false or a throw refuses. */
export type VerifyOwnerOnly = (url: string) => Promise<boolean>;

/**
 * The default verifier: pod-access's `checkOwnerOnlyAuto` (model and ACP dialect read from the
 * pod itself, fail closed) over a storage client opened once for `podRoot`. Anything undecided,
 * unreadable or outside the storage refuses; a failed open is retried on the next call.
 */
export function ownerOnlyVerifier(opts: {
  podRoot: string;
  webId: string;
  fetchImpl?: typeof fetch;
}): VerifyOwnerOnly {
  const transport: typeof fetch = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  let storage: Promise<StorageClient> | undefined;
  return async (url) => {
    storage ??= createPodClient({ fetch: transport, storage: opts.podRoot }).then(
      (client) => client.storage,
    );
    try {
      return (await checkOwnerOnlyAuto({ storage: await storage, url, ownerWebId: opts.webId }))
        .private;
    } catch {
      storage = undefined;
      return false;
    }
  };
}
