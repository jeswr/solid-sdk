// AUTHORED-BY Claude Opus 5.6
"use client";
/**
 * Getting a pod from a provider's own sign-up page: choose one, make the account there in a new
 * tab, then come back and sign in. The suite never asks for a password that belongs to another
 * site. With no provider of its own this is how a deployment gives a newcomer an account at all.
 */
import { useT } from "@jeswr/suite-i18n/react";
import { Button } from "@jeswr/suite-ui";
import { ExternalLink } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { SignUpChoice } from "../lib/registration-provider";
import { DemoButton } from "../public/demo-button";
import { SignInError } from "../session/types";
import styles from "./registration.module.css";
import type { Registration } from "./use-registration";

export function ChooseProvider({
  choices,
  signInAt,
  onSignedIn,
}: {
  choices: readonly SignUpChoice[];
  signInAt: Registration["signInAt"];
  onSignedIn: () => void;
}) {
  const t = useT();
  const [visited, setVisited] = useState<SignUpChoice | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const attempt = useRef<AbortController | null>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const signInButton = useRef<HTMLButtonElement>(null);
  useEffect(() => () => attempt.current?.abort(), []);
  const only = choices.length === 1 ? choices[0] : undefined;
  const signIn = async (choice: SignUpChoice) => {
    if (attempt.current) return;
    const controller = new AbortController();
    attempt.current = controller;
    setSigningIn(true);
    setFailure(null);
    try {
      await signInAt(choice.issuer, controller.signal);
      onSignedIn();
    } catch (cause) {
      setFailure(
        cause instanceof SignInError
          ? cause.code === "no-storage"
            ? `Your account at ${choice.host} has no pod yet. Create one there, then sign in again.`
            : t(`signin.errors.${cause.code}`)
          : t("signin.failed"),
      );
    } finally {
      attempt.current = null;
      // Cancel goes away: keep the keyboard's place if it was there.
      if (document.activeElement === cancelButton.current) signInButton.current?.focus();
      setSigningIn(false);
    }
  };
  return (
    <>
      <h1 className={styles.title}>Get your pod</h1>
      <p className={styles.lead}>
        A pod is your own space online. What you make here is kept in it, and you decide who sees
        it.{" "}
        {only
          ? `${only.host} looks after it for you.`
          : "A provider looks after it for you, much as one does for your email."}
      </p>
      <ol className={styles.guide}>
        <li>
          <h2>{only ? "Create an account" : "Choose a provider and create an account"}</h2>
          <p>The sign-up page opens in a new tab. If it asks, create a pod there too.</p>
          <ul className={styles.providers} aria-label="Providers">
            {choices.map((choice) => (
              <li key={choice.issuer}>
                <a
                  href={choice.signUpUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.provider}
                  onClick={() => {
                    setVisited(choice);
                    setFailure(null);
                  }}
                >
                  <span>
                    <strong>{choice.name}</strong>
                    {choice.description && <span>{choice.description}</span>}
                    <span className="suite-sr-only"> (opens in a new tab)</span>
                  </span>
                  <ExternalLink aria-hidden="true" size={18} />
                </a>
              </li>
            ))}
          </ul>
        </li>
        <li>
          <h2>Come back and sign in</h2>
          {visited || only ? (
            <div className={styles.actions}>
              <Button
                ref={signInButton}
                // Not `disabled`: that would drop the keyboard's place while the window is open.
                aria-disabled={signingIn}
                variant={visited ? "default" : "outline"}
                onClick={() => void signIn((visited ?? only) as SignUpChoice)}
              >
                {signingIn
                  ? "Waiting for the sign-in window…"
                  : `Sign in with ${(visited ?? only)?.name}`}
              </Button>
              {signingIn && (
                <Button ref={cancelButton} variant="ghost" onClick={() => attempt.current?.abort()}>
                  Cancel
                </Button>
              )}
            </div>
          ) : (
            <p>We'll keep this page ready for you.</p>
          )}
          {failure && (
            <p role="alert" className={styles.error}>
              {failure}
            </p>
          )}
        </li>
      </ol>
      <div className="shell-public-actions">
        <DemoButton />
        <p className="shell-public-footer">
          Already have a pod? <a href="/signin">Sign in</a>
        </p>
      </div>
    </>
  );
}
