// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6
import { accessCheck } from "../../../../lib/wac-view";
import { type CheckedInit, isCheckedTag, verifyCheckedWrite } from "./server-gaps";

export const unconfirmedIdentityMessage =
  "This item's version or access discovery could not be confirmed. Refresh and confirm again.";

/** The device slept during this proof. No mutation has been sent. */
export class TransferLeaseExpired extends Error {}

export interface ResourceIdentity {
  readonly url: string;
  readonly etag: string;
  readonly verifyHeaders?: (headers: Headers) => undefined;
}

/** Final content checks must also assert the endpoint captured with that resource. */
export interface ResourceAssertion extends ResourceIdentity {
  readonly verifyHeaders: (headers: Headers) => undefined;
}

/** A supplemental proof cannot authorize disposal without its captured discovery. */
export function requireResourceAssertion<T extends ResourceIdentity>(
  identity: T,
  error: (status: number, url: string) => Error,
): T & ResourceAssertion {
  if (!identity.verifyHeaders) throw error(428, identity.url);
  return identity as T & ResourceAssertion;
}

/** Transport an existing capture without discovering or substituting a new one. */
export function discoveryOptions(captured: {
  readonly verifyHeaders?: ResourceIdentity["verifyHeaders"];
}): { readonly verifyHeaders?: ResourceAssertion["verifyHeaders"] } {
  return captured.verifyHeaders ? { verifyHeaders: captured.verifyHeaders } : {};
}

/** Carry the user's captured discovery together with their conditional validator. */
export function confirmationOptions(captured: {
  readonly etag?: string;
  readonly verifyHeaders?: ResourceAssertion["verifyHeaders"];
}):
  | { readonly ifMatch: string; readonly verifyHeaders?: ResourceAssertion["verifyHeaders"] }
  | undefined {
  return captured.etag === undefined
    ? undefined
    : {
        ifMatch: captured.etag,
        ...discoveryOptions(captured),
      };
}

/** The access link advertised by an ancestor. Its membership can change independently. */
export type AccessLink = Pick<ResourceAssertion, "url" | "verifyHeaders">;

export interface PolicyIdentity {
  readonly url: string;
  /** null pins the absence of an own ACL. */
  readonly etag: string | null;
  /** Folders that must still name the captured access documents. */
  readonly inheritedFrom?: readonly AccessLink[];
  /** Discovery captured with this policy document, when present. */
  readonly verifyHeaders?: (headers: Headers) => undefined;
}

/** A later read verifies a captured identity; it never supplies its replacement. */
export function assertVersion(
  identity: ResourceIdentity,
  observed: string | null | undefined,
  error: (status: number, url: string) => Error,
): void {
  if (observed !== identity.etag) throw error(412, identity.url);
}

interface HttpIdentity extends PolicyIdentity {
  readonly allowMissing?: boolean;
  readonly http: typeof fetch;
  readonly error: (status: number, url: string) => Error;
  /** Synchronous assertion only; no hydration or I/O after the final HEAD. */
  readonly verifyHeaders?: (headers: Headers) => undefined;
}

export interface CommitChecks {
  /** Synchronous endpoint assertions on the final target HEAD, using captured data only. */
  readonly verifyHeaders?: HttpIdentity["verifyHeaders"];
  /** Hydrated policy receipts; checked after all persistence and callbacks. */
  readonly policyGuards?: readonly PolicyIdentity[];
  /** Resource discoveries that are part of the proof but are not the write target. */
  readonly accessLinks?: readonly AccessLink[];
  /** Also compare the document on the conditional read of a governing policy. */
  readonly policyBodies?: ReadonlyMap<string, (response: Response) => Promise<void>>;
  /** The current transfer intent is hydrated by rechecks. Verify its
   * receipt after the copy and its policies, just before the source. */
  readonly deletionIntent?: () =>
    | (ResourceAssertion & {
        readonly verifyBody?: (response: Response) => Promise<void>;
        readonly renewed?: (cause: unknown) => boolean;
      })
    | undefined;
  readonly rechecks?: readonly (() => Promise<void>)[];
  /** Content proofs and hydration, before the helper's raw final HEAD checks. */
  readonly identityChecks?: readonly (() => Promise<void>)[];
}

/** An undo is live only while the version it protects remains recoverable. */
export class Compensation {
  private armed = false;

  constructor(private readonly undo: () => Promise<void>) {}

  arm(): void {
    this.armed = true;
  }

  disarm(): void {
    this.armed = false;
  }

  async rollback(): Promise<void> {
    if (!this.armed) return;
    this.disarm();
    await this.undo();
  }
}

export interface CommitEffects {
  readonly arm?: readonly Compensation[];
  readonly disarm?: readonly Compensation[];
  /** Synchronous bookkeeping, before any subsequent I/O can fail. */
  readonly onCommit?: () => void;
}

const CHECKED_AT_ONCE = 8;
/** Do this for several at once. All begun have ended before the first that failed is thrown. */
export async function settleTogether<T, R>(
  items: readonly T[],
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const done: R[] = [];
  for (let at = 0; at < items.length; at += CHECKED_AT_ONCE) {
    // A transport can throw before it returns its promise. Still drain the entire batch.
    const some = items.slice(at, at + CHECKED_AT_ONCE).map(async (item) => work(item));
    for (const result of await Promise.allSettled(some)) {
      if (result.status === "rejected") throw result.reason;
      done.push(result.value);
    }
  }
  return done;
}

interface HttpChecks extends CommitChecks {
  /** Data only: the helper owns the final HTTP checks, with no hydration callbacks. */
  readonly finalIdentities?: readonly HttpIdentity[];
  readonly links?: readonly (AccessLink & Pick<HttpIdentity, "http" | "error">)[];
  /** The target itself, asked after all the others have answered. */
  readonly target?: HttpIdentity | undefined;
  /** What must be asked after the target. */
  readonly afterTarget?: readonly HttpIdentity[];
}

async function verifyCommit(
  options: HttpChecks,
  retry: HttpChecks | null = options,
): Promise<void> {
  // The same address can occur in different groups, for example as both
  // a missing parent and a link on another item's inherited path. A sequence
  // of individually valid answers cannot certify incompatible snapshots.
  const others = options.finalIdentities ?? [];
  const expected = new Map<string, string | null>();
  for (const identity of [
    ...others,
    ...(options.target ? [options.target] : []),
    ...(options.afterTarget ?? []),
  ]) {
    if (expected.has(identity.url) && expected.get(identity.url) !== identity.etag)
      throw identity.error(412, identity.url);
    expected.set(identity.url, identity.etag);
  }
  for (const link of options.links ?? [])
    if (expected.get(link.url) === null) throw link.error(412, link.url);
  for (const recheck of options.rechecks ?? []) await recheck();
  for (const check of options.identityChecks ?? []) await check();
  // The checks of one group don't depend on each other. Asked together, each is also nearer to the
  // write it is for than when they were asked in turn.
  // Absence is checked last among the guards. A nearer ACL installed while the governing
  // policy or a survivor was being checked must be found. The target's conditional HEAD
  // (and for an ACL write, the protected resource) still immediately precedes the mutation.
  const group = {};
  const confirm = (identity: HttpIdentity) =>
    checkIdentity(
      identity.http,
      identity.url,
      identity.etag,
      identity.error,
      identity.allowMissing,
      identity.verifyHeaders,
      group,
      options.policyBodies?.get(identity.url),
    );
  const links = new Map(options.links?.map((link) => [link.url, link]));
  const linked = new Map<
    string,
    { identity: HttpIdentity; checks: AccessLink["verifyHeaders"][] }
  >();
  for (const identity of others) {
    const link = links.get(identity.url);
    if (!link) continue;
    if (!identity.verifyHeaders) throw identity.error(428, identity.url);
    const value = linked.get(identity.url) ?? { identity, checks: [] };
    value.checks.push(identity.verifyHeaders);
    linked.set(identity.url, value);
  }
  await settleTogether(
    others.filter(({ url, etag }) => etag !== null && !linked.has(url)),
    confirm,
  );
  // An absent ACL is meaningful only at the address the parent still advertises.
  // Our own child writes may have advanced the parent's membership in the meantime.
  await settleTogether(options.links ?? [], async (link) => {
    const item = linked.get(link.url);
    if (item)
      return confirm({
        ...item.identity,
        verifyHeaders: (headers) => {
          for (const check of item.checks) check(headers);
          return link.verifyHeaders(headers);
        },
      });
    const response = await link.http(link.url, {
      method: "HEAD",
      cache: "no-store",
    });
    if (!response.ok) throw link.error(response.status, link.url);
    link.verifyHeaders(response.headers);
  });
  await settleTogether(
    others.filter(({ etag }) => etag === null),
    confirm,
  );
  if (options.target) {
    const intent = options.deletionIntent?.();
    if (intent) {
      try {
        await checkIdentity(
          options.target.http,
          intent.url,
          intent.etag,
          options.target.error,
          false,
          intent.verifyHeaders,
          group,
          intent.verifyBody,
        );
      } catch (error) {
        // A heartbeat may have replaced this index version while the
        // device was asleep. It cannot authorize a deletion on its own.
        if (!retry || !intent.renewed?.(error)) throw error;
        return verifyCommit(retry, null);
      }
    }
    try {
      await confirm(options.target);
    } catch (error) {
      // A slow check may have outlived the lease. Ask for a renewed intent
      // once, repeating *all* checks. Never retry a mutation or a takeover.
      if (!(error instanceof TransferLeaseExpired) || !retry) throw error;
      return verifyCommit(retry, null);
    }
  }
  await settleTogether(options.afterTarget ?? [], confirm);
}

/** No access discovery, cleanup or persistence may intervene after the identity checks.
 * The step resolves only once its mutation is confirmed; ambiguous deletes keep their undo.
 */
export async function commitIrreversible<T>(
  options: HttpChecks & CommitEffects & { readonly step: () => Promise<T> },
): Promise<T> {
  await verifyCommit(options);
  const result = await options.step();
  for (const compensation of options.disarm ?? []) compensation.disarm();
  for (const compensation of options.arm ?? []) compensation.arm();
  options.onCommit?.();
  return result;
}

/** The request is fully hydrated before this helper owns the final HTTP checks.
 * Callers can process the response, but cannot insert work before sending it.
 * Its If-Match also supplies the final target check, so the two cannot diverge.
 */
export async function commitHttp<T>(
  options: CommitChecks &
    CommitEffects & {
      readonly http: typeof fetch;
      readonly url: string;
      readonly init: RequestInit;
      /** Every existing target carries discovery captured before the final check. */
      readonly verifyHeaders: NonNullable<CommitChecks["verifyHeaders"]>;
      readonly error: (status: number, url: string) => Error;
      readonly allowMissing?: boolean;
      readonly finalIdentities?: readonly (HttpIdentity & ResourceAssertion)[];
      /** ACL writes also bind their protected representation after checking the ACL. */
      readonly resourceGuards?: readonly ResourceAssertion[];
      readonly response: (response: Response) => Promise<T>;
    },
): Promise<T> {
  const headers = new Headers(options.init.headers);
  const etag = headers.get("if-match");
  if (!etag && headers.get("if-none-match") !== "*") throw options.error(428, options.url);
  const init: CheckedInit = { ...options.init, headers };
  const checks = {
    ...options,
    ...finalPolicyChecks(options),
    target: etag
      ? {
          http: options.http,
          url: options.url,
          etag,
          error: options.error,
          verifyHeaders: options.verifyHeaders,
          ...(options.allowMissing ? { allowMissing: true } : {}),
        }
      : undefined,
    afterTarget: (options.resourceGuards ?? []).map((identity) => ({
      ...identity,
      http: options.http,
      error: options.error,
    })),
  };
  if (checks.target && isCheckedTag(etag)) {
    // The bridge makes a last check for a weak tag. It must cover discovery
    // and the lease, too. After a 412 even the bytes and policies can be stale.
    const target = { ...checks.target, allowMissing: false };
    const afterTarget = checks.afterTarget;
    const full = { ...checks, target };
    init[verifyCheckedWrite] = (retry) =>
      verifyCommit(retry ? full : { target, afterTarget }, full);
  }
  return commitIrreversible({
    ...checks,
    step: async () => options.response(await options.http(options.url, init)),
  });
}

/** Conditional HTTP writes and N3 description inserts need the same access proofs,
 * including the links along each inherited path and any missing nearer policies. */
export function finalPolicyChecks(
  options: Pick<HttpIdentity, "http" | "error"> &
    Pick<CommitChecks, "policyGuards" | "accessLinks"> & {
      readonly finalIdentities?: readonly (HttpIdentity & ResourceAssertion)[];
    },
): {
  links: (AccessLink & Pick<HttpIdentity, "http" | "error">)[];
  finalIdentities: HttpIdentity[];
} {
  type Assertions = Set<AccessLink["verifyHeaders"]>;
  const policies = new Map<string, { etag: string | null; checks: Assertions }>();
  const links = new Map<string, Assertions>();
  const addLink = (link: AccessLink) => {
    const checks = links.get(link.url) ?? new Set();
    checks.add(link.verifyHeaders);
    links.set(link.url, checks);
  };
  for (const link of options.accessLinks ?? []) addLink(link);
  const verify =
    (checks: Assertions) =>
    (headers: Headers): undefined => {
      for (const check of checks) check(headers);
    };
  for (const identity of options.policyGuards ?? []) {
    for (const link of identity.inheritedFrom ?? []) addLink(link);
    const previous = policies.get(identity.url);
    // A single policy cannot have two validators, or be both present and absent.
    // Checking both in turn could accept a replacement between the responses.
    if (previous && previous.etag !== identity.etag) throw options.error(412, identity.url);
    // A large folder can inherit one policy thousands of times. Keep every
    // discovery assertion without nesting one function call per child.
    const checks = previous?.checks ?? new Set();
    if (identity.verifyHeaders) checks.add(identity.verifyHeaders);
    policies.set(identity.url, { etag: identity.etag, checks });
  }
  return {
    links: [...links].map(([url, checks]) => ({
      url,
      http: options.http,
      error: options.error,
      verifyHeaders: verify(checks),
    })),
    finalIdentities: [
      ...[...policies].map(([url, { etag, checks }]) => ({
        url,
        etag,
        ...(checks.size ? { verifyHeaders: verify(checks) } : {}),
        http: options.http,
        error: options.error,
      })),
      ...(options.finalIdentities ?? []),
    ],
  };
}

/**
 * A read that names a version with `If-Match`. A Community Solid Server puts the media type in its
 * ETags and reads it back only up to the first hyphen, so it answers 304 to a read naming the very
 * version it holds of every Office file and every `application/octet-stream`, as it does when the
 * file really has changed. So ask again without the condition. The answer may then be of another
 * version: the caller MUST compare the ETag that comes back before it acts on it.
 */
export async function askVersion(
  read: (headers: HeadersInit) => Promise<Response>,
  headers: HeadersInit,
): Promise<Response> {
  const response = await read(headers);
  const unconditional = new Headers(headers);
  if (
    response.status !== 304 ||
    !unconditional.has("if-match") ||
    unconditional.has("if-none-match")
  )
    return response;
  unconditional.delete("if-match");
  return read(unconditional);
}

/** Check both the precondition and the response, including servers ignoring If-Match. */
export async function checkIdentity(
  http: typeof fetch,
  url: string,
  etag: string | null,
  error: (status: number, url: string) => Error,
  allowMissing = false,
  verifyHeaders?: HttpIdentity["verifyHeaders"],
  group?: object,
  verifyBody?: (response: Response) => Promise<void>,
): Promise<void> {
  const response = await askVersion(
    (headers) => {
      const request = {
        method: verifyBody ? "GET" : "HEAD",
        cache: "no-store",
        headers,
        [accessCheck]: group,
      } as const;
      return http(url, request);
    },
    etag === null
      ? { "if-none-match": "*" }
      : { "if-match": etag, ...(verifyBody ? { accept: "text/turtle" } : {}) },
  );
  if (etag === null) {
    if (response.status === 404 || response.status === 410) {
      verifyHeaders?.(response.headers);
      return;
    }
    throw error(response.ok || response.status === 304 ? 412 : response.status, url);
  }
  if (allowMissing && (response.status === 404 || response.status === 410)) return;
  if (!response.ok) throw error(response.status, url);
  assertVersion({ url, etag }, response.headers.get("etag"), error);
  if (!verifyHeaders) throw error(428, url);
  verifyHeaders(response.headers);
  if (verifyBody) await verifyBody(response);
}
