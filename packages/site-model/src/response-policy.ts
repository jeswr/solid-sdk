// AUTHORED-BY Claude Opus 5.6
/**
 * How the answer to a write is read, and how a session is shown to be still signed in: the part
 * of the contract that an operation carries as `writeResponse` (sab:responsePolicy in RDF).
 * An executor applies its own checks of addresses and patterns before it uses a policy.
 */
import type { Extraction, Operation } from "./types.js";

/** A value for a parameter of a read that follows a write. */
export type ResponseBinding = { identity: true } | { input: string } | { value: string };

/** A learned GET that returns exactly the created item. */
export interface ReadBack {
  /** Id of a read operation of the same model. */
  operation: string;
  /** `identity` is the created item's identity, `input` a submitted input of the write. */
  bind: Record<string, ResponseBinding>;
  /** The item's address, with `{id}` where the new identity goes. */
  identityPattern: string;
  /** Other addresses of the same item. Their order has no meaning. */
  identityAliases?: string[];
}

/** Status, media type and opaque structure (a SHA-256 in hex) of a learned answer. */
export interface ResponseSignature {
  status: number;
  contentType: string;
  structure: string;
}

/** How a site refuses a read without its session credentials. */
export type RefusalKind =
  | "login-redirect"
  | "authentication-status"
  | "login-page"
  | "login-envelope";

/** A login route learned from a redirect whose target was fetched. */
export interface VerifiedRoute {
  route: string;
  url: string;
  /** The read that was refused. */
  requested?: string;
  /** The hop that led to the route. */
  via?: string;
}

/** A learned read that only answers with data in a signed-in session. */
export interface SessionCheck {
  /** Id of a read operation of the same model. */
  operation: string;
  /** Constants only: nothing comes from the write. */
  bind: Record<string, { value: string }>;
  signature: ResponseSignature;
  /** Learned proof that the read depends on the credentials: how it was refused without them. */
  anonymous: {
    refusal: RefusalKind;
    /** The learned login routes. Their order has no meaning. */
    loginRoutes: string[];
    /** For a redirect or login envelope: the login route it led to. */
    route?: string;
    verifiedRoutes?: VerifiedRoute[];
  };
}

/** A read of the existing item, run before and after the write, that shows its effect. */
export interface EffectCheck {
  /** Id of a read operation of the same model. */
  operation: string;
  bind: Record<string, { input: string } | { value: string }>;
  /** The write's input that names the item. */
  identityInput: string;
  identityPattern: string;
  /** Other addresses of the same item. Their order has no meaning. */
  identityAliases?: string[];
  changes: {
    input: string;
    /** Property IRI of the extracted item. */
    property: string;
    mode?: "delta";
    format?: { prefix: string; suffix: string; scale: number };
  }[];
  displaySlug?: boolean;
  /** The answer for an item that no longer exists, after a deletion. */
  notFound?: ResponseSignature & { status: 404 | 410 };
  liveness?: SessionCheck;
  scopeConstants?: { location: "query" | "header"; name: string; value: string }[];
  constantChanges?: { name: string; value: string; property: string }[];
}

/** What shows that a write was accepted, and which item it created. */
export interface ResponsePolicy {
  /** On-origin path with whole-segment `{variables}`, for example `/orders/{id}`. */
  createdLocationPattern: string;
  /** Paths a refused write leads to. Their order has no meaning. */
  errorLocationPatterns?: string[];
  completionOnly?: boolean;
  /** A submitted input and the property of the created item that must repeat it. */
  inputEvidence?: { input: string; property: string };
  redirectCount?: number;
  finalStatus?: number;
  extraction?: Extraction;
  readBack?: ReadBack;
  verification?: EffectCheck;
  success?:
    | { format: "json"; path: string; value: string }
    | { format: "html"; selector: string; attribute?: string; value?: string };
}

type Problem = (path: string, message: string) => void;

const STRUCTURE = /^[a-f0-9]{64}$/;
const ROUTED: readonly RefusalKind[] = ["login-redirect", "login-envelope"];

/** Structural problems of an operation's response policy (part of validateSiteModel). */
export function checkResponsePolicy(
  op: Operation,
  path: string,
  operations: ReadonlyMap<string, Operation>,
  problem: Problem,
): void {
  const policy = op.writeResponse;
  if (policy === undefined) return;
  if (op.effect === "read") problem(path, "a read has no response policy");
  const inputs = new Set(op.inputs.map((p) => p.name));
  const input = (name: string, at: string) => {
    if (!inputs.has(name)) problem(at, `"${name}" is not a parameter of <${op.id}>`);
  };
  const read = (id: string, bind: Record<string, ResponseBinding>, at: string) => {
    const target = operations.get(id);
    if (target === undefined)
      problem(`${at}.operation`, `<${id}> is not an operation of this model`);
    else if (target.effect !== "read") problem(`${at}.operation`, `<${id}> is not a read`);
    const names = new Set(target?.inputs.map((p) => p.name));
    for (const [name, value] of Object.entries(bind)) {
      if (target !== undefined && !names.has(name))
        problem(`${at}.bind.${name}`, `"${name}" is not a parameter of <${id}>`);
      if ("input" in value) input(value.input, `${at}.bind.${name}`);
    }
  };
  const identity = (patterns: string[], at: string) => {
    if (patterns.some((pattern) => pattern.split("{id}").length !== 2))
      problem(`${at}.identityPattern`, "an identity pattern holds {id} exactly once");
  };
  const structure = (signature: ResponseSignature, at: string) => {
    if (!STRUCTURE.test(signature.structure))
      problem(`${at}.structure`, "a structure is a SHA-256 in lowercase hex");
  };

  if (policy.inputEvidence) input(policy.inputEvidence.input, `${path}.inputEvidence.input`);
  if (policy.readBack) {
    const at = `${path}.readBack`;
    read(policy.readBack.operation, policy.readBack.bind, at);
    identity([policy.readBack.identityPattern, ...(policy.readBack.identityAliases ?? [])], at);
  }
  const check = policy.verification;
  if (check === undefined) return;
  const at = `${path}.verification`;
  read(check.operation, check.bind, at);
  input(check.identityInput, `${at}.identityInput`);
  identity([check.identityPattern, ...(check.identityAliases ?? [])], at);
  check.changes.forEach((change, i) => {
    input(change.input, `${at}.changes[${i}].input`);
  });
  if (check.notFound) {
    structure(check.notFound, `${at}.notFound`);
    if (check.notFound.status !== 404 && check.notFound.status !== 410)
      problem(`${at}.notFound.status`, "a missing item answers 404 or 410");
  }
  const live = check.liveness;
  if (live === undefined) return;
  read(live.operation, live.bind, `${at}.liveness`);
  structure(live.signature, `${at}.liveness.signature`);
  if (live.signature.status < 200 || live.signature.status >= 300)
    problem(`${at}.liveness.signature.status`, "a signed-in read answers with a 2xx status");
  const { refusal, loginRoutes, route, verifiedRoutes } = live.anonymous;
  const routed = ROUTED.includes(refusal);
  if (routed && loginRoutes.length === 0)
    problem(`${at}.liveness.anonymous.loginRoutes`, `${refusal} needs a learned login route`);
  if (route !== undefined && (!routed || !loginRoutes.includes(route)))
    problem(`${at}.liveness.anonymous.route`, "the route is a login route of a routed refusal");
  verifiedRoutes?.forEach((verified, i) => {
    if (!loginRoutes.includes(verified.route))
      problem(
        `${at}.liveness.anonymous.verifiedRoutes[${i}].route`,
        "a verified route is one of the learned login routes",
      );
  });
}

const sorted = (values: string[]) =>
  [...new Set(values)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

/** Drops an empty optional list, and sorts it when its order has no meaning. */
function list<K extends string, T>(
  key: K,
  values: T[] | undefined,
  order: (values: T[]) => T[] = (v) => v,
): { [P in K]?: T[] } {
  return (values?.length ? { [key]: order(values) } : {}) as { [P in K]?: T[] };
}

/** The form readSiteModel returns for a policy (see canonicalSiteModel). */
export function canonicalResponsePolicy(policy: ResponsePolicy): ResponsePolicy {
  const { errorLocationPatterns, readBack, verification, ...rest } = policy;
  const read = ({ identityAliases, ...r }: ReadBack): ReadBack => ({
    ...r,
    ...list("identityAliases", identityAliases, sorted),
  });
  const effect = (check: EffectCheck): EffectCheck => {
    const { identityAliases, scopeConstants, constantChanges, liveness, ...r } = check;
    const session = ({ anonymous, ...s }: SessionCheck): SessionCheck => {
      const { loginRoutes, verifiedRoutes, ...a } = anonymous;
      return {
        ...s,
        anonymous: {
          ...a,
          loginRoutes: sorted(loginRoutes),
          ...list("verifiedRoutes", verifiedRoutes),
        },
      };
    };
    return {
      ...r,
      ...list("identityAliases", identityAliases, sorted),
      ...list("scopeConstants", scopeConstants),
      ...list("constantChanges", constantChanges),
      ...(liveness === undefined ? {} : { liveness: session(liveness) }),
    };
  };
  return {
    ...rest,
    ...list("errorLocationPatterns", errorLocationPatterns, sorted),
    ...(readBack === undefined ? {} : { readBack: read(readBack) }),
    ...(verification === undefined ? {} : { verification: effect(verification) }),
  };
}
