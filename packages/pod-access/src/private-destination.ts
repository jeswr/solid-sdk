// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { assertWithinPodScope, normalizePodBase } from "@jeswr/guarded-fetch";
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import type { SignedInAbove } from "./above.js";
import { type OwnerOnlySweep, shared, untilAborted } from "./access-detect.js";
import { createLooks, type Looks, separateLooks } from "./looks.js";
import {
  checkOwnerOnly,
  checkOwnerOnlyAuto,
  checkPresetAccess,
  createOwnerOnlySweep,
} from "./owner-only.js";

/** Returns a rejection when the session has refused further mutations. */
export type MutationGuard = () => Promise<never> | undefined;

type PrivateDestinationVerifier = ((url: string) => Promise<boolean>) & {
  readonly beforeWrite?: (url: string, guard: MutationGuard) => Promise<boolean>;
};

/** Owner-only checks for a prospective Solid document and the version subsequently stored. */
interface PrivateDestinationChecks {
  verifyPrivateDestination: PrivateDestinationVerifier;
  confirmPrivateWrite(
    url: string,
    version: { readonly etag?: string },
    observeEtag?: (etag: string) => void,
  ): Promise<boolean>;
}

interface DestinationOptions {
  readonly podRoot: string;
  readonly ownerWebId: string;
  /** Use the supplied signal for pre-write reads. Confirmation opens without the run signal. */
  readonly openStorage: (signal?: AbortSignal) => StorageClient | Promise<StorageClient>;
  readonly signal?: AbortSignal;
  /**
   * The pod's ACP dialect, from trusted deployment knowledge, as for `checkOwnerOnly`. Without
   * it only WAC pods can be verified: every check on an ACP pod refuses (`false`). `"detect"`
   * runs every check through `checkOwnerOnlyAuto` instead, which determines the model and the
   * ACP dialect from each access document (fail closed: anything undecided refuses).
   */
  readonly acpDialect?: "css" | "ess" | "detect";
  /**
   * Before writing a document that does not exist yet, also check an access document already set
   * up for it (a pre-provisioned ACL or ACR, which governs the document once written): it must be
   * absent or owner-only, else verification refuses. Off by default, when only the after-write
   * confirmation sees such a document. See `checkPresetAccess` in the README for its limits.
   */
  readonly checkPresetAccess?: boolean;
  /**
   * How long one `confirmPrivateWrite` may take, in milliseconds (default 30 000). Each
   * confirmation's requests carry this deadline, and when it passes the confirmation refuses
   * (`false`) even if a request never settles, so a caller's clean-up can start. Each container
   * create, which the run signal cannot cancel, gets its own deadline of the same length and
   * fails with a `TimeoutError` when it passes. Must be an integer from 1 to 2 147 483 647
   * (the largest timer delay); any other value throws a `RangeError` when the checks are created.
   */
  readonly confirmationTimeoutMs?: number;
  /**
   * Let checks that run side by side read what they have in common once (default `false`: every
   * check reads for itself). A check still rests only on what was read after it was asked for. See
   * "Many documents side by side" in the README before turning this on.
   */
  readonly shareReads?: boolean;
  /** As for `checkOwnerOnly`: asks as the public, on CSS ACP pods only. */
  readonly publicFetch?: typeof globalThis.fetch;
  /** As for `checkOwnerOnly`: finds rules above a CSS ACP pod for every signed-in account. */
  readonly signedInAbove?: SignedInAbove;
}

const CONFIRMATION_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 2 ** 31 - 1;
const STRONG_ETAG = /^"[\x21\x23-\x7e\x80-\xff]*"$/;

/**
 * What one look at the pod has read, so that its checks of the folder and of the document ask for
 * each policy once. With `shareReads`, checks that run side by side share a look, only when all of
 * them began before its first request (see `looks.ts`). It is never handed on: every write is preceded and followed
 * by looks that began for it. A verification starts a new look after each folder it makes, so what
 * it answers rests only on what was read after its last change.
 */
interface Look {
  sweep: OwnerOnlySweep;
  /** End this look and begin one whose every read is still to come. */
  renew(): Promise<void>;
  end(): void;
}
/** How long a check waits for others to finish before it looks on its own. */
const MAX_WAIT_MS = 5_000;

/** Open scoped storage lazily for pre-write verification and independent confirmation. */
export function createOwnerOnlyDestinationChecks(
  options: DestinationOptions,
): PrivateDestinationChecks {
  return destinationChecks(options, true);
}

/**
 * `independent`: open a second client without the run signal for confirmation and for container
 * creation. The plain verifier's `openStorage` takes no signal, so it never needs one.
 */
function destinationChecks(
  options: DestinationOptions,
  independent: boolean,
): PrivateDestinationChecks {
  const { ownerWebId, openStorage, signal, acpDialect, publicFetch, signedInAbove } = options;
  const preset = options.checkPresetAccess === true;
  const root = normalizePodBase(options.podRoot);
  const timeout = options.confirmationTimeoutMs ?? CONFIRMATION_TIMEOUT_MS;
  // Refuse a bad deadline now: AbortSignal.timeout would throw later, inside a confirmation that
  // must answer `false` rather than reject.
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > MAX_TIMEOUT_MS)
    throw new RangeError(
      `confirmationTimeoutMs must be an integer from 1 to ${MAX_TIMEOUT_MS}, got ${timeout}`,
    );
  const looks = (): Looks<OwnerOnlySweep> =>
    options.shareReads === true
      ? createLooks(createOwnerOnlySweep, Math.min(MAX_WAIT_MS, timeout / 4))
      : separateLooks(createOwnerOnlySweep);
  const [looksBefore, looksAfter] = [looks(), looks()];
  async function look(looks: Looks<OwnerOnlySweep>, url: string): Promise<Look> {
    let joined = await looks.join(url);
    const at: Look = {
      sweep: joined.reads,
      async renew() {
        joined.leave();
        joined = await looks.join(url);
        at.sweep = joined.reads;
      },
      end: () => joined.leave(),
    };
    return at;
  }
  let opened: Promise<StorageClient> | undefined;
  let unsignalled: Promise<StorageClient> | undefined;

  /** Open once, but forget a rejected open so a transient failure is not permanent. */
  function open(withSignal: boolean): Promise<StorageClient> {
    const cached = withSignal ? opened : unsignalled;
    if (cached) return cached;
    const pending = Promise.resolve().then(() =>
      withSignal ? openStorage(signal) : openStorage(),
    );
    pending.catch(() => {
      if (opened === pending) opened = undefined;
      if (unsignalled === pending) unsignalled = undefined;
    });
    if (withSignal) opened = pending;
    else unsignalled = pending;
    return pending;
  }

  /** The run client, or (`unsignalled`) the client whose requests a run cancellation cannot stop. */
  async function openFor(url: string, unsignalledClient = false) {
    assertWithinPodScope(root, url, { allowRoot: false });
    if (!unsignalledClient) signal?.throwIfAborted();
    const storage = await open(!(unsignalledClient && signal && independent));
    if (storage.protocol === "solid" && storage.root === root) return storage;
  }

  async function exactHead(
    storage: StorageClient,
    url: string,
    kind: "container" | "resource",
    signal?: AbortSignal,
    at?: Look,
  ) {
    signal?.throwIfAborted();
    const ask = () => storage.head(url, { revalidate: true, ...(signal && { signal }) });
    const head = await (at ? shared(at.sweep.heads, url, ask) : ask());
    if (head.status !== 200 || head.url !== url || head.kind !== kind)
      throw new Error("Unexpected destination metadata.");
    return head;
  }

  async function exists(
    storage: StorageClient,
    url: string,
    kind: "container" | "resource",
    at: Look,
  ) {
    try {
      await exactHead(storage, url, kind, signal, at);
      return true;
    } catch (error) {
      if (error instanceof StorageError && error.status === 404) return false;
      throw error;
    }
  }

  async function privateAccess(
    storage: StorageClient,
    url: string,
    { sweep }: Look,
    signal?: AbortSignal,
    forNewMember = false,
  ) {
    signal?.throwIfAborted();
    const check = {
      ...{ storage, url, ownerWebId, forNewMember, publicFetch, signedInAbove, sweep },
      ...(signal && { signal }),
    };
    if (acpDialect === "detect") return (await checkOwnerOnlyAuto(check)).private;
    return (await checkOwnerOnly({ ...check, ...(acpDialect && { acpDialect }) })).private;
  }

  /**
   * Take away, deepest first, the empty containers this verification created before it refused.
   * Best effort: each delete is bound to an empty listing's validator (a container that gained
   * a member, or changed at all, stays), goes through the client a run cancellation cannot stop
   * with its own deadline, and asks the guard first; the first container that cannot be removed
   * ends the clean-up, since its parents are then not empty. Not atomic with other writers:
   * another verifier may meanwhile have met this container (a 412 on its create) and be about to
   * write into it; deleting it then lets that write recreate it implicitly. Its parent was proven
   * owner-only and its confirmation re-checks, so that costs the write, not privacy.
   */
  async function removeCreated(created: string[], guard?: MutationGuard) {
    for (const url of created.reverse()) {
      const refused = guard?.();
      if (refused) {
        refused.catch(() => {});
        return;
      }
      const deadline = AbortSignal.timeout(timeout);
      try {
        // The client that created these containers, still cached: never a different one.
        const remover = (await openFor(url, true)) as StorageClient;
        await untilAborted(
          (async () => {
            const listing = await remover.list(url, { signal: deadline });
            if (listing.items.length || listing.etag === null)
              throw new Error("Not an empty container");
            await remover.delete(url, { ifMatch: listing.etag, signal: deadline });
          })(),
          deadline,
        );
      } catch {
        return;
      }
    }
  }

  const creating = new Map<string, Promise<boolean>>();
  /** Whether this made the container; false when somebody else had just made it. */
  async function createContainer(creator: StorageClient, parent: string, url: string) {
    const deadline = AbortSignal.timeout(timeout);
    try {
      await untilAborted(
        creator.create(parent, null, { exactUrl: url, kind: "container", signal: deadline }),
        deadline,
      );
      return true;
    } catch (error) {
      // Community Solid Server answers 409, not 412, for a folder that exists by now.
      if (error instanceof StorageError && (error.status === 412 || error.status === 409))
        return false;
      throw error;
    }
  }

  /**
   * Whether the container `url` exists, or was created below containers proven owner-only. It says
   * nothing yet about who can reach `url` itself. A pod root that only has to take a new container
   * needs private member defaults, not a private listing: servers commonly publish the root itself
   * (Community Solid Server does by default), and the container created in it is verified in full
   * before anything is written there.
   */
  async function ensureContainer(
    storage: StorageClient,
    url: string,
    created: string[],
    at: Look,
    guard?: MutationGuard,
  ): Promise<boolean> {
    if (!(await exists(storage, url, "container", at))) {
      if (url === root) return false;
      const parent = new URL("../", url).href;
      if (!(await ensureContainer(storage, parent, created, at, guard))) return false;
      if (!(await privateAccess(storage, parent, at, signal, parent === root))) return false;
      signal?.throwIfAborted();
      const refused = guard?.();
      if (refused) return refused;
      // Once dispatched, the create finishes: a cancelled run must not leave it unknown whether
      // the empty container exists, so it goes through the client without the run signal. It
      // has its own deadline instead, so a server that never answers still fails it in time.
      const creator = await openFor(url, true);
      if (!creator) return false;
      // Checks side by side often need the same folder: one makes it, the others wait for that.
      let making = creating.get(url);
      if (!making) {
        making = createContainer(creator, parent, url).finally(() => creating.delete(url));
        creating.set(url, making);
        if (await making) created.push(url);
      } else await making;
      await at.renew();
    }
    return true;
  }

  async function verifyPrivateDestination(url: string, guard?: MutationGuard): Promise<boolean> {
    const storage = await openFor(url);
    if (!storage) return false;
    // Containers this call creates. A refusal removes them again, so a refused write leaves no
    // empty folder behind; one somebody else created (a 412 on create) is never listed.
    const created: string[] = [];
    const at = await look(looksBefore, url);
    let verified: boolean;
    try {
      signal?.throwIfAborted();
      // A stored document may have its own policy even in an owner-only container. It is looked at
      // first, so that on WAC the policies which cover them both are read last, just before the write.
      const folder = new URL(".", url).href;
      const reached = await ensureContainer(storage, folder, created, at, guard);
      const stored = reached && (await exists(storage, url, "resource", at));
      verified =
        reached &&
        (!stored || (await privateAccess(storage, url, at, signal))) &&
        (await privateAccess(storage, folder, at, signal)) &&
        (stored ||
          !preset ||
          (await checkPresetAccess({
            storage,
            url,
            ownerWebId,
            acpDialect,
            ...(signal && { signal }),
          })));
    } catch (error) {
      // A rejection after a create (a failed HEAD or create, a conflict, an abort) is a refusal
      // too: take the created containers away, then rethrow. Clean-up uses the unsignalled
      // client with its own deadline, so it still runs after an abort.
      await removeCreated(created, guard);
      throw error;
    } finally {
      at.end();
    }
    if (!verified) await removeCreated(created, guard);
    signal?.throwIfAborted();
    return verified;
  }

  async function confirm(
    url: string,
    etag: string | undefined,
    observeEtag: ((etag: string) => void) | undefined,
    deadline: AbortSignal,
  ): Promise<boolean> {
    const storage = await openFor(url, true);
    if (!storage) return false;
    const head = await exactHead(storage, url, "resource", deadline);
    if (head.etag === null || !STRONG_ETAG.test(head.etag)) return false;
    // A bound confirmation never reports a version other than the write's own: the validator
    // must equal the write ETag, or match a weak write ETag's opaque tag (which cannot bind it,
    // so confirmation still refuses). Unbound, the first observed validator is the only one.
    if (etag === undefined || etag.replace(/^W\//, "") === head.etag) {
      if (!deadline.aborted) observeEtag?.(head.etag);
    }
    if (etag !== undefined && head.etag !== etag) return false;
    const at = await look(looksAfter, url);
    try {
      return await confirmAccess(storage, url, head.etag, at, deadline);
    } finally {
      at.end();
    }
  }

  async function confirmAccess(
    storage: StorageClient,
    url: string,
    etag: string,
    at: Look,
    deadline: AbortSignal,
  ): Promise<boolean> {
    const container = new URL(".", url).href;
    await exactHead(storage, container, "container", deadline, at);
    // Bind the policy discovery HEAD to the written version as well as the final HEAD.
    let sameVersion = true;
    const versionedStorage: StorageClient = {
      ...storage,
      protocol: storage.protocol,
      root: storage.root,
      features: storage.features,
      read: storage.read.bind(storage),
      isWithinStorage: storage.isWithinStorage.bind(storage),
      async head(target, options) {
        const metadata = await storage.head(target, options);
        if (target === url && (metadata.kind !== "resource" || metadata.etag !== etag))
          sameVersion = false;
        return metadata;
      },
    };
    if (
      !(await privateAccess(versionedStorage, url, at, deadline)) ||
      !(await privateAccess(versionedStorage, container, at, deadline))
    )
      return false;
    const last = await exactHead(storage, url, "resource", deadline);
    return sameVersion && last.etag === etag;
  }

  return {
    verifyPrivateDestination: Object.assign((url: string) => verifyPrivateDestination(url), {
      beforeWrite: verifyPrivateDestination,
    }),
    async confirmPrivateWrite(url, { etag }, observeEtag) {
      const deadline = AbortSignal.timeout(timeout);
      try {
        return await untilAborted(confirm(url, etag, observeEtag, deadline), deadline);
      } catch (error) {
        // Expiry is a refusal, never a hang: the caller's clean-up can start.
        if (deadline.aborted) return false;
        throw error;
      }
    },
  };
}

/**
 * Verify the containing policy and any existing resource policy before writing. Only the
 * `beforeWrite(url, guard)` form honours a session's refusal of further mutations; the plain
 * form may still create missing empty containers (only ever under a parent proven owner-only).
 * Its single client observes the run signal, so a cancellation can interrupt a dispatched
 * container create; use `createOwnerOnlyDestinationChecks` where that matters.
 */
export function createOwnerOnlyDestinationVerifier(options: {
  readonly podRoot: string;
  readonly ownerWebId: string;
  /** Use a client whose transport observes the run signal, including during policy reads. */
  readonly openStorage: () => StorageClient | Promise<StorageClient>;
  readonly signal?: AbortSignal;
  /** As for `createOwnerOnlyDestinationChecks`: without it ACP pods always refuse. */
  readonly acpDialect?: "css" | "ess" | "detect";
  /** As for `createOwnerOnlyDestinationChecks`: also check a missing document's preset access. */
  readonly checkPresetAccess?: boolean;
  /** As for `checkOwnerOnly`: asks as the public, on CSS ACP pods only. */
  readonly publicFetch?: typeof globalThis.fetch;
  /** As for `checkOwnerOnly`: finds rules above a CSS ACP pod for every signed-in account. */
  readonly signedInAbove?: SignedInAbove;
}): PrivateDestinationVerifier {
  return destinationChecks(
    {
      ...options,
      openStorage: () => options.openStorage(),
    },
    false,
  ).verifyPrivateDestination;
}
