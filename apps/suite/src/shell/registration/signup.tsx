// AUTHORED-BY Claude Opus 5.5
"use client";
/**
 * /signup (02-suite-shell §8.2): one progressive form, then the three-step
 * progress panel, then /onboarding. Rendered only when registration is
 * available; otherwise the visitor is sent to /signin with a note.
 */
import {
  Button,
  Checkbox,
  Input,
  Label,
  LoadingSkeleton,
  RadioGroup,
  RadioGroupItem,
} from "@jeswr/suite-ui";
import { useRouter } from "next/navigation";
import {
  type FormEvent,
  useEffect,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";
import { providerProgress, signInPrompt } from "../lib/registration-provider";
import {
  displayNameProblem,
  emailProblem,
  isValidUsername,
  PASSWORD_MIN,
  passwordProblem,
  passwordStrength,
  suggestUsername,
  USERNAME_ATTEMPTS,
  USERNAME_MAX,
  USERNAME_MIN,
  type UsernameCheck,
  usernameProblem,
  usernameStatus,
} from "../lib/registration-rules";
import {
  activeStep,
  completedProgress,
  initialProgress,
  progressReducer,
  stepFailureMessage,
} from "../lib/registration-steps";
import { useSyncSnapshot } from "../sync/online";
import { ChooseProvider } from "./choose-provider";
import { type PanelRecovery, ProgressPanel } from "./progress-panel";
import { activeProviderRun, type ProviderRegistration } from "./provider-run";
import styles from "./registration.module.css";
import { RegistrationError, type RegistrationMethod, type RegistrationRequest } from "./types";
import {
  clearRegistrationFinished,
  type Registration,
  registrationJustFinished,
  SIGNUP_UNAVAILABLE_PARAM,
  useRegistration,
} from "./use-registration";

export const PRIVACY_PATH = "/privacy";
const CHECK_DEBOUNCE_MS = 400;

const ONBOARDING_PATH = "/onboarding";

export function SignupFlow() {
  const registration = useRegistration();
  const router = useRouter();
  const [finished] = useState(registrationJustFinished);
  // Signing in remounts this page for the new account; a provider run carries on across that.
  const [resumed, setResumed] = useState(activeProviderRun);
  useEffect(() => {
    if (resumed) return;
    if (finished) {
      clearRegistrationFinished();
      router.replace(ONBOARDING_PATH);
    } else if (registration.ready && !registration.available)
      router.replace(`/signin?${SIGNUP_UNAVAILABLE_PARAM}=unavailable`);
  }, [resumed, finished, registration.ready, registration.available, router]);
  if (resumed)
    return (
      <>
        <h1 className={styles.title}>Create your account</h1>
        <ProviderProgress run={resumed} onChangeDetails={() => setResumed(undefined)} />
      </>
    );
  if (finished)
    return (
      <>
        <h1 className={styles.title}>Create your account</h1>
        <ProgressPanel progress={completedProgress} onRetry={() => {}} onChangeDetails={() => {}} />
      </>
    );
  if (!registration.ready || !registration.available)
    return <LoadingSkeleton preset="detail" count={3} label="Loading account creation" />;
  if (registration.mode === "hand-off" || registration.mode === "choose")
    return (
      <ChooseProvider
        choices={registration.choices}
        signInAt={registration.signInAt}
        onSignedIn={() => {
          clearRegistrationFinished();
          router.replace(ONBOARDING_PATH);
        }}
      />
    );
  return <Signup registration={registration} />;
}

/** Progress of an account being created at a real provider, with its recovery choices. */
function ProviderProgress({
  run,
  onChangeDetails,
  onRestart,
}: {
  run: ProviderRegistration;
  onChangeDetails: () => void;
  /** Start again with the same details; without it (after a remount) Retry means changing them. */
  onRestart?: (() => void) | undefined;
}) {
  const router = useRouter();
  const state = useSyncExternalStore(run.subscribe, run.getSnapshot, run.getSnapshot);
  useEffect(() => {
    if (state.phase !== "done") return;
    run.reset();
    router.replace(ONBOARDING_PATH);
  }, [state.phase, run, router]);
  const phase = state.phase === "idle" ? "done" : state.phase;
  const progress = providerProgress(phase, state.step, state.failure?.message ?? null);
  const failure = state.failure;
  const recovery: PanelRecovery | undefined = failure
    ? {
        retry: failure.recovery.includes("sign-in")
          ? { label: "Sign in" }
          : failure.recovery.includes("retry") && onRestart
            ? { label: "Retry" }
            : undefined,
        changeDetails:
          failure.recovery.includes("change-details") ||
          (failure.recovery.includes("retry") && !onRestart),
        provider: failure.recovery.includes("provider")
          ? { href: run.provider, label: `Go to ${run.host}` }
          : undefined,
      }
    : undefined;
  return (
    <ProgressPanel
      progress={progress}
      recovery={recovery}
      signIn={
        state.phase === "awaiting-sign-in"
          ? {
              message: signInPrompt({ host: run.host, loginId: state.loginId }),
              onSignIn: () => run.continueSignIn(),
            }
          : undefined
      }
      onRetry={() => {
        if (failure?.recovery.includes("sign-in")) void run.retrySignIn();
        else onRestart?.();
      }}
      onChangeDetails={() => {
        run.reset();
        onChangeDetails();
      }}
    />
  );
}

type Field = "displayName" | "username" | "email" | "password" | "consent";
type Errors = Partial<Record<Field, string>>;
const FIELD_ORDER: readonly Field[] = ["displayName", "username", "email", "password", "consent"];
const FIELD_ID: Record<Field, string> = {
  username: "signup-username",
  displayName: "signup-display-name",
  email: "signup-email",
  password: "signup-password",
  consent: "signup-consent",
};

const describedBy = (...ids: (string | false | null | undefined)[]) =>
  ids.filter((id): id is string => Boolean(id)).join(" ") || undefined;

function Signup({ registration }: { registration: Registration }) {
  const router = useRouter();
  const { online } = useSyncSnapshot();
  const [displayName, setDisplayName] = useState("");
  // Until the person types a username, one is made from their name; a taken one gets a number.
  const [usernameDraft, setUsernameDraft] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(1);
  const suggesting = usernameDraft === null;
  const username = usernameDraft ?? suggestUsername(displayName, attempt);
  // A real provider signs people in by email address; the demo has nowhere to send one.
  const needsEmail = registration.mode === "provider";
  const [email, setEmail] = useState("");
  const passkey = registration.methods.includes("passkey");
  const [method, setMethod] = useState<RegistrationMethod>(passkey ? "passkey" : "password");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [consent, setConsent] = useState(false);
  const [check, setCheck] = useState<UsernameCheck>("idle");
  const [errors, setErrors] = useState<Errors>({});
  const [submitting, setSubmitting] = useState(false);
  const [request, setRequest] = useState<RegistrationRequest | null>(null);
  const [progress, dispatch] = useReducer(progressReducer, initialProgress);
  const [providerStarted, setProviderStarted] = useState(false);
  const step = activeStep(progress);
  const latest = useRef(registration);
  useEffect(() => {
    latest.current = registration;
  });

  // Live availability, 400ms after typing stops; a newer keystroke cancels the old check.
  useEffect(() => {
    setCheck("idle");
    if (!isValidUsername(username)) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      // Said once typing pauses, not at every letter.
      setCheck("checking");
      latest.current.checkUsername(username, controller.signal).then(
        (result) => {
          // A late answer for an older username must not label the current one.
          if (controller.signal.aborted) return;
          if (result === "taken" && suggesting && attempt < USERNAME_ATTEMPTS)
            setAttempt(attempt + 1);
          else setCheck(result);
        },
        () => {
          if (!controller.signal.aborted) setCheck("error");
        },
      );
    }, CHECK_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [username, suggesting, attempt]);

  // Each active step runs once; Retry re-activates only the step that failed.
  useEffect(() => {
    if (!step || !request) return;
    const controller = new AbortController();
    latest.current.runStep(step, request, controller.signal).then(
      () => dispatch({ type: "succeeded", step }),
      (cause: unknown) => {
        if (controller.signal.aborted) return;
        dispatch({
          type: "failed",
          step,
          message: cause instanceof RegistrationError ? cause.message : stepFailureMessage(step),
        });
      },
    );
    return () => controller.abort();
  }, [step, request]);

  useEffect(() => {
    if (progress.phase !== "done") return;
    clearRegistrationFinished();
    router.replace(ONBOARDING_PATH);
  }, [progress.phase, router]);

  const focusField = (field: Field) => document.getElementById(FIELD_ID[field])?.focus();
  const clearError = (field: Field) =>
    setErrors((current) => {
      if (!current[field]) return current;
      const { [field]: _removed, ...rest } = current;
      return rest;
    });

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting || !online) return;
    // Never submit a revealed password from a text field (form history and autofill).
    setShowPassword(false);
    const found: Errors = {};
    const nameProblem = displayNameProblem(displayName);
    if (nameProblem) found.displayName = nameProblem;
    const problem = usernameProblem(username);
    if (problem) found.username = problem;
    const addressProblem = needsEmail ? emailProblem(email) : null;
    if (addressProblem) found.email = addressProblem;
    const secretProblem = method === "password" ? passwordProblem(password) : null;
    if (secretProblem) found.password = secretProblem;
    if (!consent) found.consent = "Confirm you've read how your data is stored.";
    let availability = check;
    if (!problem && (check === "idle" || check === "checking")) {
      setSubmitting(true);
      try {
        availability = await registration.checkUsername(username, new AbortController().signal);
      } catch {
        availability = "error";
      }
      setSubmitting(false);
      setCheck(availability);
    }
    if (!problem && availability === "taken")
      found.username = `${username} is taken. Try another username.`;
    // Render the errors (aria-invalid, aria-describedby, the error text) before focusing,
    // so a screen reader reads the field with its error.
    flushSync(() => setErrors(found));
    const first = FIELD_ORDER.find((field) => found[field]);
    if (first) {
      focusField(first);
      return;
    }
    const next: RegistrationRequest = {
      username,
      displayName: displayName.trim(),
      method,
      ...(needsEmail ? { email: email.trim() } : {}),
      ...(method === "password" ? { password } : {}),
    };
    if (registration.run) {
      setRequest(next);
      setProviderStarted(true);
      registration.run.start(next);
      return;
    }
    setRequest(next);
    dispatch({ type: "start" });
  };

  const status = usernameStatus(username, check);
  const preview = isValidUsername(username) ? registration.previewUrls(username) : null;
  const strength = passwordStrength(password, [username, displayName, email]);
  const showForm = progress.phase === "idle" && !providerStarted;
  const notice =
    registration.notice ??
    (registration.providerHost
      ? `Your account and pod are created at ${registration.providerHost}.`
      : undefined);

  return (
    <>
      <h1 className={styles.title}>Create your account</h1>
      {notice && <p className="shell-public-note">{notice}</p>}
      <form noValidate className={styles.form} onSubmit={submit} hidden={!showForm}>
        {/* Locked while the submit-time availability check runs, so the request is built
            from exactly what the person sees. */}
        <fieldset className={styles.lock} disabled={submitting}>
          <div className={styles.field}>
            <Label htmlFor={FIELD_ID.displayName}>Your name</Label>
            <Input
              id={FIELD_ID.displayName}
              name="displayName"
              autoComplete="name"
              value={displayName}
              aria-invalid={errors.displayName ? true : undefined}
              aria-describedby={describedBy(
                "signup-display-name-hint",
                errors.displayName && "signup-display-name-error",
              )}
              onChange={(event) => {
                setDisplayName(event.target.value);
                setAttempt(1);
                clearError("displayName");
                if (suggesting) clearError("username");
              }}
            />
            <p id="signup-display-name-hint" className={styles.hint}>
              How people see you when you share things. You can change it later.
            </p>
            {errors.displayName && (
              <p id="signup-display-name-error" className={styles.error}>
                {errors.displayName}
              </p>
            )}
          </div>

          <div className={styles.field}>
            <Label htmlFor={FIELD_ID.username}>Username</Label>
            <Input
              id={FIELD_ID.username}
              name="username"
              // With an email field, that is the one a password manager should keep.
              autoComplete={needsEmail ? "off" : "username"}
              autoCapitalize="none"
              spellCheck={false}
              value={username}
              aria-invalid={errors.username ? true : undefined}
              aria-describedby={describedBy(
                "signup-username-hint",
                errors.username ? "signup-username-error" : "signup-username-status",
                preview && "signup-username-preview",
              )}
              onChange={(event) => {
                setUsernameDraft(event.target.value);
                clearError("username");
              }}
            />
            <p id="signup-username-hint" className={styles.hint}>
              Part of your pod's web address, so it can't change later. Use {USERNAME_MIN} to{" "}
              {USERNAME_MAX} lowercase letters, numbers or hyphens.
            </p>
            {errors.username ? (
              <p id="signup-username-error" className={styles.error}>
                {errors.username}
              </p>
            ) : (
              <p
                id="signup-username-status"
                role="status"
                className={styles.status}
                data-state={usernameProblem(username) && username ? "invalid" : check}
              >
                {status}
              </p>
            )}
            {preview && (
              <p id="signup-username-preview" className={styles.preview}>
                Your pod will be at <span className={styles.url}>{preview.pod}</span>
              </p>
            )}
          </div>

          {needsEmail && (
            <div className={styles.field}>
              <Label htmlFor={FIELD_ID.email}>Email</Label>
              <Input
                id={FIELD_ID.email}
                name="email"
                type="email"
                inputMode="email"
                autoComplete="username email"
                autoCapitalize="none"
                spellCheck={false}
                value={email}
                aria-invalid={errors.email ? true : undefined}
                aria-describedby={describedBy(
                  "signup-email-hint",
                  errors.email && "signup-email-error",
                )}
                onChange={(event) => {
                  setEmail(event.target.value);
                  clearError("email");
                }}
              />
              <p id="signup-email-hint" className={styles.hint}>
                You sign in with it at {registration.providerHost}. It's sent only there, and isn't
                put in your pod.
              </p>
              {errors.email && (
                <p id="signup-email-error" className={styles.error}>
                  {errors.email}
                </p>
              )}
            </div>
          )}

          <fieldset className={styles.fieldset}>
            <legend>Security</legend>
            {passkey && (
              <RadioGroup
                aria-label="How you'll sign in"
                value={method}
                onValueChange={(value) => setMethod(value as RegistrationMethod)}
                className={styles.methods}
              >
                <div className={styles.method}>
                  <RadioGroupItem id="signup-method-passkey" value="passkey" />
                  <Label htmlFor="signup-method-passkey">Passkey (recommended)</Label>
                </div>
                <div className={styles.method}>
                  <RadioGroupItem id="signup-method-password" value="password" />
                  <Label htmlFor="signup-method-password">Password</Label>
                </div>
              </RadioGroup>
            )}
            {method === "passkey" ? (
              <p className={styles.hint}>
                Your provider will ask your device to create a passkey. You'll use your fingerprint,
                face or screen lock to sign in.
              </p>
            ) : (
              <div className={styles.field}>
                <Label htmlFor={FIELD_ID.password}>Password</Label>
                <div className={styles.passwordRow}>
                  <Input
                    id={FIELD_ID.password}
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    value={password}
                    aria-invalid={errors.password ? true : undefined}
                    aria-describedby={describedBy(
                      "signup-password-hint",
                      password && "signup-password-strength",
                      errors.password && "signup-password-error",
                    )}
                    onChange={(event) => {
                      setPassword(event.target.value);
                      clearError("password");
                    }}
                  />
                  <Button
                    variant="outline"
                    aria-pressed={showPassword}
                    onClick={() => setShowPassword((value) => !value)}
                  >
                    Show password
                  </Button>
                </div>
                <p id="signup-password-hint" className={styles.hint}>
                  At least {PASSWORD_MIN} characters. A few unrelated words make a strong password.
                </p>
                {password && (
                  <div className={styles.strength}>
                    <span className={styles.meter} data-score={strength.score} aria-hidden="true">
                      <span />
                      <span />
                      <span />
                      <span />
                    </span>
                    <span id="signup-password-strength">Password strength: {strength.label}</span>
                  </div>
                )}
                {errors.password && (
                  <p id="signup-password-error" className={styles.error}>
                    {errors.password}
                  </p>
                )}
              </div>
            )}
          </fieldset>

          <div className={styles.field}>
            <div className={styles.consent}>
              <Checkbox
                id={FIELD_ID.consent}
                checked={consent}
                aria-invalid={errors.consent ? true : undefined}
                aria-describedby={describedBy(errors.consent && "signup-consent-error")}
                onCheckedChange={(value) => {
                  setConsent(value === true);
                  clearError("consent");
                }}
              />
              <Label htmlFor={FIELD_ID.consent} className={styles.consentLabel}>
                <span>
                  I've read{" "}
                  <a
                    href={PRIVACY_PATH}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-describedby="signup-new-tab"
                  >
                    how my data is stored
                  </a>
                </span>
              </Label>
              <span id="signup-new-tab" hidden>
                Opens in a new tab
              </span>
            </div>
            {errors.consent && (
              <p id="signup-consent-error" className={styles.error}>
                {errors.consent}
              </p>
            )}
          </div>

          {!online && (
            <p role="status" className={styles.status}>
              You're offline. Reconnect to create your account.
            </p>
          )}
          <Button type="submit" disabled={!online || submitting}>
            Create my account
          </Button>
        </fieldset>
        <p className="shell-public-footer">
          Already have an account? <a href="/signin">Sign in</a>
        </p>
      </form>
      {providerStarted && registration.run && (
        <ProviderProgress
          run={registration.run}
          onRestart={() => {
            if (request) registration.run?.start(request);
          }}
          onChangeDetails={() => {
            setRequest(null);
            setProviderStarted(false);
            requestAnimationFrame(() => focusField("username"));
          }}
        />
      )}
      {!showForm && !providerStarted && (
        <ProgressPanel
          progress={progress}
          onRetry={() => dispatch({ type: "retry" })}
          onChangeDetails={() => {
            dispatch({ type: "reset" });
            setRequest(null);
            requestAnimationFrame(() => focusField("username"));
          }}
        />
      )}
    </>
  );
}
