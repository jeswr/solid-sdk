// AUTHORED-BY Codex GPT-6.2-Astra
// AUTHORED-BY Claude Opus 5.5
"use client";
import { ResourceGrantError } from "@jeswr/pod-auth";
import { Button } from "@jeswr/suite-ui";
import { useState } from "react";

const refusals: Partial<Record<ResourceGrantError["reason"], string>> = {
  "signed-out": "Sign in again, then open it with your account.",
  "no-user-activation": "Click the button again to open it with your account.",
  "own-storage": "This address is in your own storage. Open it from your files instead.",
};

/** A short, readable form of the address the consent covers. */
function place(url: string) {
  const { host, pathname } = new URL(url);
  return `${host}${pathname}`;
}

/** Consent for the session to send credentials to the displayed addresses. */
export function OpenWithAccount({
  url,
  kind,
  lasts = "session",
  askAgain = [],
  open,
}: {
  url: string | readonly string[];
  /** What is being opened, in words: "spreadsheet", "note". */
  kind: string;
  /** How long it stands: until sign-out on this device, or only while this page stays open. */
  lasts?: "session" | "device" | "page";
  /** With "device": the addresses that are not remembered. */
  askAgain?: readonly string[];
  open: () => Promise<void>;
}) {
  const addresses = typeof url === "string" ? [url] : url;
  const container = addresses.some((address) => address.endsWith("/"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const onClick = () => {
    setBusy(true);
    setError(undefined);
    open().then(
      () => setBusy(false),
      (failure: unknown) => {
        setBusy(false);
        setError(
          (failure instanceof ResourceGrantError && refusals[failure.reason]) ||
            `Couldn't open this ${kind} with your account.`,
        );
      },
    );
  };
  return (
    <section className="open-with-account" aria-label="Open with your account">
      <p>
        {lasts === "device"
          ? "The suite will send your sign-in to the"
          : `Until you ${lasts === "page" ? "close or reload this page" : "sign out of this session"}, the suite will send your sign-in to the`}{" "}
        {addresses.length === 1 ? "address" : "addresses"} below to read or change this {kind}
        {container && " and everything inside it"}.
        {lasts === "device" &&
          " This device remembers that until you sign out. You can take it back in Settings, under Account."}
        {askAgain.length > 0 && ` You are asked again for ${askAgain.map(place).join(" and ")}.`}
        {lasts === "page" && " After that you are asked again."}
      </p>
      <ul>
        {addresses.map((address) => (
          <li key={address}>
            <strong>{place(address)}</strong>
          </li>
        ))}
      </ul>
      <Button onClick={onClick} disabled={busy}>
        {busy ? "Opening…" : "Open with your account"}
      </Button>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
