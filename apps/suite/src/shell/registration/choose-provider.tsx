// AUTHORED-BY GPT-6.3 Astra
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
import { usePageText } from "@/lib/page-text";
import type { SignUpChoice } from "../lib/registration-provider";
import { DemoButton } from "../public/demo-button";
import { SignInError } from "../session/types";
import { messages } from "./messages";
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
  const suite = useT();
  const t = usePageText(messages);
  const [visited, setVisited] = useState<SignUpChoice | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [failure, setFailure] = useState<{ code: SignInError["code"] | null; host: string } | null>(
    null,
  );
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
      setFailure({ code: cause instanceof SignInError ? cause.code : null, host: choice.host });
    } finally {
      attempt.current = null;
      // Cancel goes away: keep the keyboard's place if it was there.
      if (document.activeElement === cancelButton.current) signInButton.current?.focus();
      setSigningIn(false);
    }
  };
  const selected = visited ?? only;
  return (
    <>
      <h1 className={styles.title}>{t("getPod")}</h1>
      <p className={styles.lead}>
        {t("explanation")} {only ? t("onlyHost", { host: only.host }) : t("manyHosts")}
      </p>
      <ol className={styles.guide}>
        <li>
          <h2>{t(only ? "create" : "chooseHost")}</h2>
          <p>{t("tabHint")}</p>
          <ul className={styles.providers} aria-label={t("providers")}>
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
                    <strong dir="auto">{choice.name}</strong>
                    {choice.description && (
                      <span dir="auto">
                        {choice.description === messages.english.community
                          ? t("community")
                          : choice.description === messages.english.inrupt
                            ? t("inrupt")
                            : choice.description}
                      </span>
                    )}
                    <span className="suite-sr-only"> {t("linkTab")}</span>
                  </span>
                  <ExternalLink aria-hidden="true" size={18} />
                </a>
              </li>
            ))}
          </ul>
        </li>
        <li>
          <h2>{t("return")}</h2>
          {selected ? (
            <div className={styles.actions}>
              <Button
                ref={signInButton}
                // Not `disabled`: that would drop the keyboard's place while the window is open.
                aria-disabled={signingIn}
                variant={visited ? "default" : "outline"}
                onClick={() => void signIn(selected)}
              >
                {signingIn ? t("waiting") : t("signInWith", { name: selected.name })}
              </Button>
              {signingIn && (
                <Button ref={cancelButton} variant="ghost" onClick={() => attempt.current?.abort()}>
                  {suite("signin.cancel")}
                </Button>
              )}
            </div>
          ) : (
            <p>{t("ready")}</p>
          )}
          {failure && (
            <p role="alert" className={styles.error}>
              {failure.code === "no-storage"
                ? t("noPod", { host: failure.host })
                : failure.code
                  ? suite(`signin.errors.${failure.code}`)
                  : suite("signin.failed")}
            </p>
          )}
        </li>
      </ol>
      <div className="shell-public-actions">
        <DemoButton />
        <p className="shell-public-footer">
          {t("havePod")} <a href="/signin">{suite("signin.signIn")}</a>
        </p>
      </div>
    </>
  );
}
