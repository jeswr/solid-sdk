// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.5
/**
 * Self-registration against a real Solid provider (02-suite-shell §8.2): which
 * provider /signup may create an account at, where its account API lives,
 * how the provider's progress maps onto the shell's three steps, and the
 * plain-language message and recovery for each failure. Pure: the network
 * client is `@jeswr/pod-auth/registration`, driven by ../registration/provider-run.ts.
 */
import { defaultText, english, type RegistrationText } from "../registration/english";
import type { RegistrationProgress, RegistrationStepId } from "./registration-steps";

/** The steps `@jeswr/pod-auth/registration` reports, plus "check" for pre-flight failures. */
export type ProviderStep =
  | "check"
  | "account"
  | "password"
  | "pod"
  | "webid"
  | "profile"
  | "sign-in";
export type ProviderErrorCode =
  | "username-taken"
  | "weak-password"
  | "registration-closed"
  | "invalid-username"
  | "invalid-display-name"
  | "invalid-email"
  | "email-taken"
  | "unsafe-control"
  | "invalid-response"
  | "registration-failed"
  | "identity-mismatch"
  | "registration-in-progress";
/** The public progress the provider client reports (never passwords or tokens). */
export interface ProviderCreated {
  account?: true;
  password?: true;
  podUrl?: string;
  webId?: string;
  profile?: true;
  loginId?: string;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK.has(hostname) || hostname.endsWith(".localhost");
}

/**
 * A provider address /signup may talk to, normalised to a trailing-slash
 * directory URL; null for anything else. HTTPS only; plain HTTP only for a
 * loopback host and only when `allowLoopbackHttp` (development builds). URLs
 * carrying credentials, a query or a fragment are refused.
 */
export function registrationProviderUrl(
  raw: string | null | undefined,
  options: { allowLoopbackHttp: boolean },
): string | null {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.username || url.password || url.search || url.hash) return null;
  if (raw.includes("?") || raw.includes("#")) return null;
  const secure = url.protocol === "https:";
  const loopbackHttp =
    url.protocol === "http:" && options.allowLoopbackHttp && isLoopbackHost(url.hostname);
  if (!secure && !loopbackHttp) return null;
  if (!url.pathname.endsWith("/")) url.pathname = `${url.pathname}/`;
  return url.href;
}

/** CSS mounts its JSON account API one level below its issuer. */
export function accountApiUrl(provider: string): string {
  return new URL(".account/", provider).href;
}

/**
 * The provider /signup uses. A `?provider=` request wins when it is valid and
 * either one of the configured providers or, in development, a loopback
 * server; otherwise the deployment's default provider. Production never
 * creates accounts at an arbitrary address taken from a link.
 */
export function chooseRegistrationProvider(input: {
  requested: string | null;
  configured: string | undefined;
  known: readonly string[];
  allowLoopbackHttp: boolean;
}): string | null {
  const normalise = (value: string | null | undefined) =>
    registrationProviderUrl(value, { allowLoopbackHttp: input.allowLoopbackHttp });
  const configured = normalise(input.configured);
  const requested = normalise(input.requested);
  if (requested) {
    const allowed = [configured, ...input.known.map(normalise)];
    if (allowed.includes(requested)) return requested;
    if (input.allowLoopbackHttp && isLoopbackHost(new URL(requested).hostname)) return requested;
  }
  return configured;
}

/** "https://pods.example/" → "pods.example"; the provider's name as people see it. */
export function providerHost(provider: string): string {
  return new URL(provider).host;
}

/** The provider's own sign-up page, when it has no account API the suite can drive. */
export function handOffUrl(
  provider: string,
  directory: readonly { issuer: string; signUpUrl?: string }[],
): string | null {
  const entry = directory.find(
    (item) => registrationProviderUrl(item.issuer, { allowLoopbackHttp: false }) === provider,
  );
  const url = entry?.signUpUrl;
  return url && registrationProviderUrl(url, { allowLoopbackHttp: false }) ? url : null;
}

/** A provider whose own sign-up page a newcomer can be sent to. */
export interface SignUpChoice {
  issuer: string;
  host: string;
  name: string;
  description?: string;
  signUpUrl: string;
}

/** The deployment's known providers that have a sign-up page, in the deployment's order. */
export function signUpChoices(
  known: readonly string[],
  directory: readonly { issuer: string; name: string; description?: string; signUpUrl?: string }[],
): SignUpChoice[] {
  const choices: SignUpChoice[] = [];
  for (const issuer of new Set(
    known.map((raw) => registrationProviderUrl(raw, { allowLoopbackHttp: false })),
  )) {
    const signUpUrl = issuer && handOffUrl(issuer, directory);
    const entry = signUpUrl && directory.find((item) => item.signUpUrl === signUpUrl);
    if (!issuer || !signUpUrl || !entry) continue;
    choices.push({
      issuer,
      host: providerHost(issuer),
      name: entry.name,
      ...(entry.description && { description: entry.description }),
      signUpUrl,
    });
  }
  return choices;
}

/** Offered to people who have an account there, but not suggested to someone choosing a first one. */
const SIGN_IN_ONLY: ReadonlySet<string> = new Set(["https://login.inrupt.com"]);

export const isSignInOnly = (issuer: string): boolean => SIGN_IN_ONLY.has(new URL(issuer).origin);

/** The providers to suggest where a deployment names none as its own. */
export const firstAccountChoices: typeof signUpChoices = (known, directory) =>
  signUpChoices(known, directory).filter(({ issuer }) => !isSignInOnly(issuer));

/** Account creation (account, password, pod) is the pod step; the WebID check is the account ID. */
export function shellStepFor(step: ProviderStep): RegistrationStepId {
  switch (step) {
    case "check":
    case "account":
    case "password":
    case "pod":
      return "pod";
    case "webid":
      return "account-id";
    case "profile":
    case "sign-in":
      return "sign-in";
  }
}

export type ProviderPhase = "running" | "awaiting-sign-in" | "failed" | "done";

/** The shell's three-step panel for the provider's current step. */
export function providerProgress(
  phase: ProviderPhase,
  step: ProviderStep,
  error: string | null = null,
): RegistrationProgress {
  const ids: RegistrationStepId[] = ["pod", "account-id", "sign-in"];
  const current = ids.indexOf(shellStepFor(step));
  const state = (index: number) =>
    phase === "done" || index < current
      ? ("done" as const)
      : index > current
        ? ("pending" as const)
        : phase === "failed"
          ? ("failed" as const)
          : ("active" as const);
  const steps = { pod: state(0), "account-id": state(1), "sign-in": state(2) };
  if (phase === "done") return { phase: "done", steps, error: null };
  if (phase === "failed")
    return {
      phase: "failed",
      steps,
      error: { step: shellStepFor(step), message: error ?? "" },
    };
  return { phase: "running", steps, error: null };
}

/**
 * What the person can do after a failure:
 * - `retry`: start account creation again; nothing that blocks a new attempt exists yet;
 * - `sign-in`: the pod and account ID exist, so only signing in is repeated;
 * - `change-details`: go back to the form (a different username or password);
 * - `provider`: finish at the provider's own site.
 */
export type ProviderRecovery = "retry" | "sign-in" | "change-details" | "provider";

export interface ProviderFailure {
  step: RegistrationStepId;
  message: string;
  recovery: ProviderRecovery[];
}

/** Sign-in failures the shell's session layer reports by code. */
export const SIGN_IN_FAILURES = {
  "popup-blocked": english["popup-blocked"],
  cancelled: english.cancelled,
  "session-elsewhere": english["session-elsewhere"],
  "account-active": english["account-active"],
} as const;

/**
 * Plain-language message and recovery for a provider failure. `signInCode`
 * is the session layer's reason when the provider sign-in itself failed.
 */
export function providerFailure(
  input: {
    code: ProviderErrorCode;
    step: ProviderStep;
    created: ProviderCreated;
    username: string;
    host: string;
    signInCode?: string | undefined;
  },
  t: RegistrationText = defaultText,
): ProviderFailure {
  const { code, created, username, host } = input;
  const step = shellStepFor(input.step);
  const podExists = created.webId !== undefined;
  const fail = (message: string, ...recovery: ProviderRecovery[]): ProviderFailure => ({
    step,
    message,
    recovery,
  });
  switch (code) {
    case "username-taken":
      return fail(
        [t("hostTaken", { username, host }), created.password ? t("keepDetails") : ""]
          .join(" ")
          .trim(),
        "change-details",
      );
    case "email-taken":
      return fail(t("emailTaken", { host }), "change-details");
    case "invalid-email":
      return fail(t("hostEmail", { host }), "change-details");
    case "weak-password":
      return fail(t("weakPassword"), "change-details");
    case "invalid-username":
    case "invalid-display-name":
      return fail(t("invalidDetails"), "change-details");
    case "registration-closed":
      return fail(t("closed", { host }), "provider");
    case "registration-in-progress":
      return fail(t("busy"), "retry");
    case "identity-mismatch":
      return fail(t("mismatch", { login: created.loginId ?? t("newAccount") }), "sign-in");
    case "unsafe-control":
    case "invalid-response":
    case "registration-failed":
      break;
  }
  if (podExists) {
    const reason = input.signInCode;
    return fail(
      reason && Object.hasOwn(SIGN_IN_FAILURES, reason)
        ? t(reason as keyof typeof SIGN_IN_FAILURES)
        : t("hostSignIn"),
      "sign-in",
    );
  }
  if (created.password) return fail(t("hostCheckPod", { host }), "retry", "change-details");
  if (code === "registration-failed") return fail(t("unreachable", { host }), "retry");
  return fail(t("unexpected", { host }), "retry");
}

/** What the person is told while the provider's sign-in window is about to open. */
export function signInPrompt(
  input: { host: string; loginId: string | undefined },
  t: RegistrationText = defaultText,
): string {
  return input.loginId
    ? t("loginPrompt", { host: input.host, login: input.loginId })
    : t("prompt", { host: input.host });
}
