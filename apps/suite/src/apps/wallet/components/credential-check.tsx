// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import {
  type CredentialCheck,
  checkCredential,
  parseCredential,
  summariseCredential,
  type WalletRecord,
} from "@jeswr/solid-wallet";
import { Button, LoadingSkeleton } from "@jeswr/suite-ui";
import { ShieldCheck, ShieldQuestionMark, ShieldX } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { readFailure } from "@/shell/lib/read-failure";
import { claimLabel, statusLabel } from "../lib/claims";
import { walletVerification } from "../lib/data/client";
import { longDate } from "../lib/dates";
import { trustLimit, verdict } from "../lib/verdict";
import { useWallet } from "../state/wallet-context";
import { usePodAccess } from "./use-pod-access";

const ICONS = { good: ShieldCheck, bad: ShieldX, unknown: ShieldQuestionMark };
type Checked = CredentialCheck & { fileDenied?: true };
/** A date claim reads as a date; anything else stays exactly as it was signed. */
function claimValue(value: string): string {
  // The day as the issuer wrote it, whatever offset came with it.
  const day = /^(\d{4}-\d{2}-\d{2})(T[\d:.]+(Z|[+-]\d{2}:\d{2}))?$/.exec(value)?.[1];
  const date = day && new Date(`${day}T00:00:00Z`);
  return date && Number.isFinite(date.getTime()) ? longDate(date) : value;
}
/** Checks a stored credential each time its card is opened, and says plainly what came back. */
export function CredentialSection({
  item,
  onChecked,
}: {
  item: WalletRecord & { credential: string };
  onChecked: (state: CredentialCheck["state"]) => void;
}) {
  const { state, session } = useWallet();
  const { online } = usePodAccess();
  const [check, setCheck] = useState<Checked>();
  const [summary, setSummary] = useState<ReturnType<typeof summariseCredential>>();
  const [attempt, setAttempt] = useState(0);
  const report = useRef(onChecked);
  report.current = onChecked;
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt repeats the check
  useEffect(() => {
    // An answer that has come in stays when the connection goes.
    if (!online) return;
    let live = true;
    setCheck(undefined);
    setSummary(undefined);
    const finish = (result: Checked) => {
      if (!live) return;
      setCheck(result);
      report.current(result.state);
    };
    void (async () => {
      // Refusing the file says nothing about its signature or its issuer.
      let source: string;
      try {
        source = await state.repository.credential(item.credential);
      } catch (error) {
        if (readFailure(error) !== "forbidden") throw error;
        return finish({
          state: "unknown",
          title: "Could not check",
          reason: "The pod refused access before Wallet could check the signature.",
          fileDenied: true,
        });
      }
      const parsed = await parseCredential(source);
      if (live) setSummary(summariseCredential(parsed));
      finish(await checkCredential(source, walletVerification(session)));
    })().catch((reason) =>
      finish({
        state: "unknown",
        title: "Could not check",
        reason: reason instanceof Error ? reason.message : "The credential could not be loaded.",
      }),
    );
    return () => {
      live = false;
    };
  }, [item.credential, state, session, attempt, online]);
  const result = check && verdict(check.state);
  const Icon = result && ICONS[result.tone];
  const said = summary?.fields.filter(({ name }) => name !== "id" && name !== "type") ?? [];
  return (
    <section aria-label="Credential check" className="wallet-check" data-tone={result?.tone}>
      <div role="status" className="wallet-check-result">
        {result && Icon ? (
          <>
            <Icon size={26} strokeWidth={1.75} aria-hidden="true" />
            <div>
              <h3>{result.title}</h3>
              <p>
                {check?.fileDenied
                  ? "You don't have access to the credential file. Check your account, then try again."
                  : result.body}
                {result.tone === "good" && summary && ` ${trustLimit(summary.issuer)}`}
              </p>
            </div>
            {result.tone === "unknown" && (
              <Button
                variant="outline"
                disabled={!online}
                onClick={() => online && setAttempt((value) => value + 1)}
              >
                Check again
              </Button>
            )}
          </>
        ) : !online ? (
          <p>Not checked. Checking this credential needs a connection.</p>
        ) : (
          <LoadingSkeleton preset="list" label="Checking the signature" />
        )}
      </div>
      {said.length > 0 && (
        <dl className="wallet-fields">
          {said.map((field) => (
            <div key={`${field.subject}:${field.name}`}>
              <dt title={field.name}>{claimLabel(field.name)}</dt>
              <dd>{claimValue(field.value)}</dd>
            </div>
          ))}
        </dl>
      )}
      {check && (
        <details>
          <summary>How this was checked</summary>
          <p>{check.reason}</p>
          {summary && (
            <dl className="wallet-fields">
              <div>
                <dt>Issuer's address</dt>
                <dd>{summary.issuer}</dd>
              </div>
              {summary.fields
                .filter(({ name }) => name === "id")
                .map((field) => (
                  <div key={field.subject}>
                    <dt>About</dt>
                    <dd>{field.value}</dd>
                  </div>
                ))}
            </dl>
          )}
          {summary && <p>{statusLabel(summary.status)}</p>}
        </details>
      )}
    </section>
  );
}
