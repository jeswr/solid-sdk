// AUTHORED-BY Claude Opus 5.6
"use client";
import { type FormEvent, type Ref, useId, useRef, useState } from "react";

/** GitHub's page for a new key, filled in: it can only read, and it ends after 30 days. */
export const NEW_TOKEN_URL =
  "https://github.com/settings/personal-access-tokens/new?name=Pod+import&description=Reads+my+profile+and+projects&expires_in=30&metadata=read";

/** The formats GitHub issues. Checked here so that nothing else is ever sent anywhere. */
export function githubToken(value: string): string | undefined {
  const token = value.trim();
  return /^(?:github_pat_[A-Za-z0-9_]{20,244}|gh[pousr]_[A-Za-z0-9_]{20,244}|[a-f0-9]{40})$/.test(
    token,
  )
    ? token
    : undefined;
}

/**
 * Read GitHub with a key that the person makes. The field is not controlled by React, has no
 * name and is emptied as soon as the import starts, so the key is not left in the page, in a
 * form submission or in saved state.
 */
export function GithubTokenPanel({
  headingRef,
  disabled,
  onToken,
}: {
  headingRef: Ref<HTMLHeadingElement>;
  disabled: boolean;
  onToken: (token: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState(false);
  const id = useId();
  function submit(event: FormEvent) {
    event.preventDefault();
    const field = input.current;
    if (!field || disabled) return;
    const token = githubToken(field.value);
    if (!token) {
      setProblem(true);
      field.focus();
      return;
    }
    field.value = "";
    setProblem(false);
    onToken(token);
  }
  return (
    <>
      <h2 ref={headingRef} tabIndex={-1}>
        Use a GitHub access key
      </h2>
      <ol className="hm-connect-steps">
        <li>
          Open GitHub and sign in. The page is filled in for you: the key can only read, and it ends
          after 30 days.
        </li>
        <li>
          Under Repository access, choose “All repositories” to include private projects, or leave
          it on public ones.
        </li>
        <li>Choose “Generate token”, copy it, and paste it below.</li>
      </ol>
      <a
        className="hm-connect-button hm-connect-secondary"
        href={NEW_TOKEN_URL}
        target="_blank"
        rel="noopener noreferrer"
      >
        Open GitHub
        <span className="hm-connect-sr-only"> in a new tab</span>
      </a>
      <form className="hm-connect-field" onSubmit={submit} autoComplete="off">
        <label htmlFor={id}>Access key</label>
        <input
          id={id}
          ref={input}
          type="password"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-invalid={problem || undefined}
          aria-describedby={`${id}-help`}
          onChange={() => setProblem(false)}
        />
        <p id={`${id}-help`}>
          Your key is used once, for this import, and sent only to GitHub. It is never saved.
        </p>
        <p className="hm-connect-problem" role="alert">
          {problem ? "That isn't a GitHub access key. It starts with “github_pat_” or “ghp_”." : ""}
        </p>
        <button type="submit" className="hm-connect-button" disabled={disabled}>
          Add my GitHub data
        </button>
      </form>
    </>
  );
}
