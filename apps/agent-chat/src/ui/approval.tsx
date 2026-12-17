// AUTHORED-BY Codex GPT-6.1 Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol
import { formatMoney, minorUnitDigits, toMajor, toMinor } from "@jeswr/agent-consent";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  type ApprovalResponse,
  type ApprovalView,
  type Authorize,
  type Engine,
  fieldLabel,
  type MandateRuleView,
  PRINCIPAL,
  type SpendingLimit,
} from "../engine/engine.js";
import type { AppMode } from "../engine/mode.js";
import { Icon } from "./art.js";
import { FactRow } from "./chat.js";
import { captureFocus, restoreFocus, useDialog } from "./dialog.js";
import { browserEnv, forgetPasskey, verifySigningChallenge } from "./passkey.js";

export function HoldToConfirm({
  label,
  onConfirm,
  primary = true,
}: {
  label: string;
  onConfirm: () => void;
  primary?: boolean;
}) {
  const [holding, setHolding] = useState(false);
  type Input = "pointer" | "keyboard";
  const hold = useRef<{ input: Input; timer: ReturnType<typeof setTimeout> }>(undefined);
  const start = (input: Input) => {
    if (hold.current) return;
    setHolding(true);
    const timer = setTimeout(() => {
      hold.current = undefined;
      setHolding(false);
      onConfirm();
    }, 1200);
    hold.current = { input, timer };
  };
  const cancel = (input: Input) => {
    if (hold.current?.input !== input) return;
    clearTimeout(hold.current.timer);
    hold.current = undefined;
    setHolding(false);
  };
  // A terms change remounts the button. Clear the old timer during that commit.
  useLayoutEffect(() => () => clearTimeout(hold.current?.timer), []);
  return (
    <button
      type="button"
      className={`btn block hold ${primary ? "primary" : ""} ${holding ? "holding" : ""}`}
      onPointerDown={() => start("pointer")}
      onPointerUp={() => cancel("pointer")}
      onPointerLeave={() => cancel("pointer")}
      onPointerCancel={() => cancel("pointer")}
      onKeyDown={(e) => {
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          if (!e.repeat) start("keyboard");
        }
      }}
      onKeyUp={(e) => {
        if (e.key === " " || e.key === "Enter") cancel("keyboard");
      }}
      onBlur={() => cancel("keyboard")}
      aria-label={`${label} (press and hold)`}
    >
      <span className="ring" />
      <span>{holding ? "Keep holding…" : label}</span>
    </button>
  );
}

function VerifyPrompt({
  simulated,
  onConfirm,
  onCancel,
  returnFocus,
}: {
  simulated: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  returnFocus: () => HTMLElement | null;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  const dialog = useDialog<HTMLDivElement>({
    onEscape: onCancel,
    initialFocus: cancel,
    returnFocus,
    fallbackFocus: () => document.getElementById("composer"),
  });
  return (
    <div
      ref={dialog}
      tabIndex={-1}
      className="device"
      role="dialog"
      aria-modal="true"
      aria-label="Confirm it is you"
    >
      <div className="panel">
        <div className="print signing">
          <Icon name="face" size={40} />
        </div>
        <strong>{simulated ? "Demo: Face ID simulated" : "Confirm with Face ID"}</strong>
        <p className="muted">
          {simulated
            ? "This demo signs fictional approvals with a simulated check."
            : "Your device checks it is you with a passkey before this approval is signed."}
        </p>
        {simulated && (
          <button type="button" className="btn primary block" onClick={onConfirm}>
            Confirm simulated Face ID
          </button>
        )}
        <button type="button" className="btn text" ref={cancel} onClick={onCancel}>
          Cancel verification
        </button>
      </div>
    </div>
  );
}

function SigningPrompt({ returnFocus }: { returnFocus: () => HTMLElement | null }) {
  const dialog = useDialog<HTMLDivElement>({
    returnFocus,
    fallbackFocus: () => document.getElementById("composer"),
  });
  return (
    <div
      ref={dialog}
      tabIndex={-1}
      className="device"
      role="dialog"
      aria-modal="true"
      aria-label="Signing…"
    >
      <div className="panel">
        <strong role="status">Signing…</strong>
        <p>Your verification is complete. Use Stop Errand to stop further work.</p>
      </div>
    </div>
  );
}

export function useSigning(simulated: boolean, mode?: AppMode) {
  const [prompt, setPrompt] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState<string>();
  const current = useRef<AbortController | undefined>(undefined);
  const verifying = useRef(false);
  const simulation = useRef<((verified: boolean) => void) | undefined>(undefined);
  const returnFocus = useRef<() => HTMLElement | null>(() => null);
  const finished = useRef(false);
  useLayoutEffect(() => {
    if (!locked && finished.current) {
      finished.current = false;
      restoreFocus(returnFocus.current(), document.getElementById("composer"));
    }
  });
  useEffect(
    () => () => {
      current.current?.abort();
      simulation.current?.(false);
    },
    [],
  );

  async function sign(operation: (authorize: Authorize) => Promise<void>) {
    if (current.current) return;
    returnFocus.current = captureFocus();
    const controller = new AbortController();
    current.current = controller;
    setLocked(true);
    setError(undefined);
    let authorized = false;
    try {
      await operation(async (_bytes, _kind, challenge) => {
        if (controller.signal.aborted) return { status: "cancelled" };
        verifying.current = true;
        setExecuting(false);
        setPrompt(true);
        try {
          let result: Awaited<ReturnType<Authorize>>;
          if (simulated) {
            const verified = await new Promise<boolean>((resolve) => {
              simulation.current = resolve;
            });
            result =
              verified && !controller.signal.aborted
                ? { status: "verified", challenge }
                : { status: "cancelled" };
          } else {
            result = await verifySigningChallenge(
              challenge,
              PRINCIPAL.name,
              () => browserEnv(mode),
              controller.signal,
            );
          }
          if (result.status === "verified") {
            authorized = true;
            setExecuting(true);
          }
          return result;
        } finally {
          // Verification controls must be gone before the authorized operation continues.
          verifying.current = false;
          simulation.current = undefined;
          setPrompt(false);
        }
      });
    } catch (failure) {
      setError(
        controller.signal.aborted && !authorized
          ? "Verification was cancelled. Nothing was approved."
          : failure instanceof Error
            ? failure.message
            : String(failure),
      );
    } finally {
      current.current = undefined;
      // A cancelled ceremony can close before the host returns its refusal. Restore
      // again after this commit re-enables (or remounts) the signing trigger.
      finished.current = true;
      setPrompt(false);
      setExecuting(false);
      setLocked(false);
    }
  }

  const dialog = prompt ? (
    <VerifyPrompt
      simulated={simulated}
      returnFocus={() => returnFocus.current()}
      onConfirm={() => simulation.current?.(true)}
      onCancel={() => {
        if (!verifying.current) return;
        current.current?.abort();
        simulation.current?.(false);
      }}
    />
  ) : executing ? (
    <SigningPrompt returnFocus={() => returnFocus.current()} />
  ) : null;

  return { sign, locked, error, dialog };
}

function SigningError({ error, mode }: { error?: string; mode?: AppMode }) {
  return (
    error && (
      <div role="alert">
        <p>{error}</p>
        {error.includes("reset it") && (
          <button
            type="button"
            className="btn text"
            onClick={() => forgetPasskey(browserEnv(mode))}
          >
            Reset saved passkey
          </button>
        )}
      </div>
    )
  );
}

export function MandateRules({ rules }: { rules: readonly MandateRuleView[] }) {
  return (
    <ul>
      {rules.map((rule) => (
        <li key={rule.id}>
          {rule.action} {rule.target}
          {rule.asks ? " (ask first)" : ""}
          {rule.constraints?.map((constraint) => (
            <div key={JSON.stringify(constraint)} className="muted">
              {constraint.leftOperand} {constraint.operator} {String(constraint.rightOperand)}
            </div>
          ))}
        </li>
      ))}
    </ul>
  );
}

export function SetupSheet({ engine, demoHref }: { engine: Engine; demoHref?: string }) {
  const [draft, setDraft] = useState<Awaited<ReturnType<Engine["draftSetup"]>>>();
  const [draftError, setDraftError] = useState<string>();
  useEffect(() => {
    let mounted = true;
    void engine.draftSetup().then(
      (draft) => {
        if (mounted) setDraft(draft);
      },
      (error: unknown) => {
        if (mounted) setDraftError(error instanceof Error ? error.message : String(error));
      },
    );
    return () => {
      mounted = false;
    };
  }, [engine]);
  const signing = useSigning(engine.demoMode, engine.mode);
  const dialog = useDialog<HTMLElement>({
    fallbackFocus: () => document.getElementById("composer"),
  });
  return (
    <div className="sheet-wrap">
      <div className="scrim" />
      <section
        ref={dialog}
        tabIndex={-1}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Set up Errand"
      >
        <div className="sheet-body">
          <h2>Set up Errand</h2>
          <p>Review the rules and the operations Errand can represent you for.</p>
          {draft ? (
            <>
              <MandateRules rules={engine.setupRules(draft)} />
              <p>Valid until {draft.mandate.validUntil.slice(0, 10)}</p>
              <details>
                <summary>Mandate and representation to sign</summary>
                <pre>{JSON.stringify(draft, null, 2)}</pre>
              </details>
              <button
                type="button"
                className="btn primary block"
                disabled={signing.locked}
                onClick={() => void signing.sign((authorize) => engine.setup(draft, authorize))}
              >
                Confirm setup
              </button>
            </>
          ) : (
            <p role="status">{draftError ?? "Preparing the mandate…"}</p>
          )}
          <SigningError error={signing.error} mode={engine.mode} />
          {demoHref && <a href={demoHref}>Try with simulated Face ID</a>}
        </div>
        {signing.dialog}
      </section>
    </div>
  );
}

/** The largest limit the editor accepts, in major units ($10,000). */
const MAX_LIMIT_MAJOR = 10_000;

/** Typed major units to minor units, or undefined when the text is not an amount. */
function minorOf(text: string, currency: string): number | undefined {
  const digits = minorUnitDigits(currency);
  const pattern = digits === 0 ? /^\d+$/ : new RegExp(`^\\d+(\\.\\d{1,${digits}})?$`);
  if (!pattern.test(text)) return undefined;
  try {
    return toMinor(Number(text), currency);
  } catch {
    return undefined;
  }
}

export function LimitEditor({
  request,
  submit,
  onCancel,
  locked,
}: {
  request: ApprovalView & { limit: NonNullable<ApprovalView["limit"]> };
  submit: (limit: SpendingLimit) => void;
  onCancel: () => void;
  locked: boolean;
}) {
  const { limit } = request;
  // Limits are in US dollars only; amounts convert through agent-consent's ISO 4217 table.
  const currency = "USD";
  const [amount, setAmount] = useState(String(Math.max(toMajor(limit.amount, currency), 100)));
  const [kind, setKind] = useState<SpendingLimit["kind"]>("monthly");
  const [cap, setCap] = useState("");
  const minor = minorOf(amount, currency) ?? 0;
  const capMinor = cap === "" || kind === "per-purchase" ? undefined : minorOf(cap, currency);
  const validCap =
    cap === "" ||
    kind === "per-purchase" ||
    (capMinor !== undefined && capMinor > 0 && capMinor <= minor);
  const valid = minor > 0 && minor <= toMinor(MAX_LIMIT_MAJOR, currency) && validCap;
  return (
    <fieldset disabled={locked}>
      <legend>{limit.raising ? "Raise limit" : "Set a spending limit"}</legend>
      <button
        type="button"
        className="btn"
        aria-pressed={kind === "per-purchase"}
        onClick={() => setKind("per-purchase")}
      >
        Each purchase
      </button>
      <button
        type="button"
        className="btn"
        aria-pressed={kind === "monthly"}
        onClick={() => setKind("monthly")}
      >
        Monthly
      </button>
      <label htmlFor="amount">
        {kind === "monthly" ? "Up to, per month" : "Up to, each purchase"}
      </label>
      <input
        id="amount"
        inputMode="decimal"
        value={amount}
        onChange={(event) => setAmount(event.target.value)}
      />
      {kind === "monthly" && (
        <>
          <label htmlFor="each-cap">Each purchase cap (optional)</label>
          <input
            id="each-cap"
            inputMode="decimal"
            value={cap}
            onChange={(event) => setCap(event.target.value)}
          />
        </>
      )}
      <p>
        {valid &&
          `${formatMoney({ minor, currency })} ${kind === "monthly" ? "per month" : "per purchase"} at ${request.facts[0]?.value}`}
      </p>
      <p>
        This signs an updated mandate and representation, and declines the original one-time
        request. The gate then checks the purchase again.
      </p>
      {valid && !locked && (
        <HoldToConfirm
          key={`${kind}:${minor}:${capMinor}`}
          label={limit.raising ? "Hold to raise limit" : "Hold to set limit"}
          onConfirm={() =>
            submit(
              kind === "monthly"
                ? {
                    kind,
                    store: limit.store,
                    limit: { minor, currency },
                    ...(capMinor !== undefined
                      ? { perPurchaseMax: { minor: capMinor, currency } }
                      : {}),
                  }
                : { kind, store: limit.store, limit: { minor, currency } },
            )
          }
        />
      )}
      <button type="button" className="btn text" onClick={onCancel}>
        Back
      </button>
    </fieldset>
  );
}

export function ApprovalSheet({
  request,
  engine,
  onClose,
}: {
  request: ApprovalView;
  engine: Pick<Engine, "demoMode" | "respond"> & Partial<Pick<Engine, "mode">>;
  onClose: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [removed, setRemoved] = useState<string[]>([]);
  const signing = useSigning(engine.demoMode, engine.mode);
  const dialog = useDialog<HTMLElement>({
    fallbackFocus: () => document.getElementById("composer"),
    onEscape: () => {
      if (!signing.locked) onClose();
    },
  });
  const respond = (response: ApprovalResponse) =>
    void signing.sign((authorize) => engine.respond(request.id, response, authorize));
  const disclosure = request.disclosure;
  const label =
    request.kind === "face-check"
      ? "Start face check"
      : disclosure
        ? removed.length
          ? "Propose sharing less"
          : `Share ${disclosure.offered.length}`
        : "Approve once";
  return (
    <div className="sheet-wrap">
      <div className="scrim" />
      <section
        ref={dialog}
        tabIndex={-1}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ask-title"
      >
        <header>
          <h2 id="ask-title">{request.title}</h2>
          <button
            type="button"
            className="btn text"
            disabled={signing.locked}
            onClick={onClose}
            aria-label="Close approval"
          >
            Close
          </button>
        </header>
        <div className="sheet-body">
          {request.ruleText && <p>{request.ruleText}</p>}
          <dl className="facts">
            {request.facts.map(({ label, value }) => (
              <FactRow key={label} label={label} value={value} />
            ))}
          </dl>
          {request.kind === "face-check" && <p>Simulated face check. No camera is used.</p>}
          {editing && request.limit ? (
            <LimitEditor
              request={{ ...request, limit: request.limit }}
              locked={signing.locked}
              submit={(limit) => respond({ kind: "limit", limit })}
              onCancel={() => setEditing(false)}
            />
          ) : (
            <fieldset disabled={signing.locked}>
              <legend>Response</legend>
              {disclosure?.offered.map(({ claimType, optional }) => (
                <div key={claimType}>
                  {optional ? (
                    <button
                      type="button"
                      role="switch"
                      aria-label={`Share ${fieldLabel(claimType)}`}
                      aria-checked={!removed.includes(claimType)}
                      onClick={() =>
                        setRemoved(
                          removed.includes(claimType)
                            ? removed.filter((field) => field !== claimType)
                            : [...removed, claimType],
                        )
                      }
                    >
                      {fieldLabel(claimType)}
                    </button>
                  ) : (
                    fieldLabel(claimType)
                  )}
                </div>
              ))}
              {disclosure?.withheld.map((claimType) => (
                <div key={claimType}>{fieldLabel(claimType)} · withheld</div>
              ))}
              {disclosure || request.limit?.raising ? (
                !signing.locked && (
                  <HoldToConfirm
                    key={removed.join(",")}
                    label={request.limit?.raising ? "Just this once" : label}
                    onConfirm={() =>
                      respond(
                        removed.length
                          ? { kind: "share-less", remove: removed }
                          : { kind: "approve" },
                      )
                    }
                  />
                )
              ) : (
                <button
                  type="button"
                  className="btn primary block"
                  onClick={() => respond({ kind: "approve" })}
                >
                  {label}
                </button>
              )}
              {request.limit && (
                <button type="button" className="btn" onClick={() => setEditing(true)}>
                  {request.limit.raising ? "Raise limit" : "Set a spending limit"}
                </button>
              )}
              <button type="button" className="btn text" onClick={() => respond({ kind: "deny" })}>
                Not now
              </button>
            </fieldset>
          )}
          <SigningError error={signing.error} mode={engine.mode} />
        </div>
        {signing.dialog}
      </section>
    </div>
  );
}
