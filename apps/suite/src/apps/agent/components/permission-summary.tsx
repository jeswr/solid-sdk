// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Mandate } from "@jeswr/agent-mandate";
import type { Account } from "@jeswr/agent-model";
import { Ban, CircleCheck, MessageCircleQuestion } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useDateFormat } from "../../../lib/use-date-format";
import { mandateBoundaries } from "../lib/mandate-rules";
import {
  exactRules,
  type PermissionMode,
  type PermissionSummary,
  permissionSummary,
} from "../lib/permission-summary";
import { useAgentClock } from "./use-agent-clock";
import "./permission-summary.css";

const GROUPS = [
  { mode: "auto", title: "Does by itself", Icon: CircleCheck, none: "Nothing. It asks you first." },
  { mode: "ask", title: "Asks you first", Icon: MessageCircleQuestion, none: "" },
  { mode: "never", title: "Never does", Icon: Ban, none: "Nothing is ruled out completely." },
] as const;
const EXACT: Record<PermissionMode, string> = {
  auto: "By itself",
  ask: "Asks first",
  never: "Never",
};

/** What a set of permissions allows, re-read from the evaluator whenever one of its times passes. */
export function MandateDescription({
  mandate,
  accounts,
}: {
  mandate: Mandate;
  accounts: Account[];
}) {
  const boundaries = useMemo(() => mandateBoundaries(mandate), [mandate]);
  const now = useAgentClock(boundaries);
  // The answer can only change when a time in the permissions passes, or on a new day's wording.
  const passed = `${boundaries.filter((at) => at <= now).length} ${new Date(now).toDateString()}`;
  const { locale } = useDateFormat();
  const [result, setResult] = useState<{
    mandate: Mandate;
    accounts: Account[];
    passed: string;
    summary: PermissionSummary;
  }>();
  // The summary has dates in it, so it is written again when the language or clock changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useEffect(() => {
    let active = true;
    void permissionSummary(mandate, accounts).then((summary) => {
      if (active) setResult({ mandate, accounts, passed, summary });
    });
    return () => {
      active = false;
    };
  }, [mandate, accounts, passed, locale]);
  if (result?.mandate !== mandate || result.accounts !== accounts || result.passed !== passed)
    return <p>Checking permissions…</p>;
  const { summary } = result;
  return (
    <div className="agent-permission-summary">
      {summary.problem ? (
        <p role="status">{summary.problem}</p>
      ) : (
        <div className="agent-permission-groups">
          {GROUPS.map(({ mode, title, Icon, none }) => (
            <section key={mode} data-mode={mode} aria-label={title}>
              <h3>
                <Icon size={18} aria-hidden="true" />
                {title}
              </h3>
              <ul>
                {summary[mode].map((line) => (
                  <li key={line.text}>{line.text}</li>
                ))}
                {mode === "ask" ? (
                  <li className="agent-permission-rest">Anything not listed here</li>
                ) : (
                  !summary[mode].length && <li className="agent-permission-rest">{none}</li>
                )}
              </ul>
            </section>
          ))}
        </div>
      )}
      <section className="agent-permission-limits" aria-label="Limits">
        <h3>Limits</h3>
        <ul>
          {summary.limits.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </section>
      <details className="agent-permission-exact">
        <summary>See the exact rules</summary>
        <p className="agent-permission-rest">
          This is what you signed. A “never” rule always wins, and anything no rule covers asks you
          first.
        </p>
        <ol>
          {exactRules(mandate, accounts, now).map((rule, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: signed rules keep their order and may repeat
            <li key={index}>
              <strong>{EXACT[rule.mode]}:</strong> {rule.action}
              {rule.conditions.length > 0 && (
                <ul>
                  {rule.conditions.map((condition) => (
                    <li key={condition}>{condition}</li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      </details>
    </div>
  );
}
