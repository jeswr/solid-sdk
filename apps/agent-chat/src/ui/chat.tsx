// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol
import { formatMoney, type Money, shortDate } from "@jeswr/agent-consent";
import { useEffect, useRef, useState } from "react";
import { AGENT_NAME, displayableReceipt, PRINCIPAL } from "../engine/engine.js";
import type { Session } from "../engine/session.js";
import {
  type ActivityCheck,
  type ActivityChecks,
  type ActivityEntry,
  type ChatMessage,
  type EngineState,
  type ProductView,
  SAVED_HISTORY,
} from "../engine/types.js";
import { useSigning } from "./approval.js";
import { Icon, ProductArt, Seal } from "./art.js";

export const STARTERS = [
  "Find me running sneakers under $25",
  "Get a mortgage decision in principle",
  "Reorder my usual socks",
  "What can you do without asking me?",
];

const CHECK_MARK: Record<ActivityCheck["verdict"], string> = {
  pass: "✓",
  fail: "✕",
  "ask-more": "?",
  "ask-principal": "?",
  "not-applicable": "–",
  indeterminate: "·",
};

export function CheckList({ checks }: { checks: readonly ActivityCheck[] }) {
  return (
    <ul className="checklist">
      {checks.map((check) => {
        const tone =
          check.verdict === "ask-principal" || check.verdict === "ask-more" ? "ask" : check.verdict;
        return (
          <li key={check.seq} className={tone}>
            <span className={`glyph ${tone}`} aria-hidden="true">
              {check.savedHistory ? "–" : CHECK_MARK[check.verdict]}
            </span>
            <span>
              <strong>{check.caption}</strong>
              <span className="res">{check.verdict}</span>
              <br />
              <code>
                {check.check} · {check.reason}
              </code>
              {check.savedHistory && <span className="sub">{SAVED_HISTORY}</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function useActivityChecks(session: Session, entry: ActivityEntry | undefined) {
  const [result, setResult] = useState<ActivityChecks>();
  useEffect(() => {
    if (!entry) return;
    let current = true;
    void session.engine.activityChecks(entry).then(
      (checks) => {
        if (current) setResult(checks);
      },
      () => {
        if (current) setResult({ outbound: [], inbound: [] });
      },
    );
    return () => {
      current = false;
    };
  }, [session, entry]);
  return result;
}

function CardChecks({ session, entry }: { session: Session; entry: ActivityEntry | undefined }) {
  const [open, setOpen] = useState(false);
  const checks = useActivityChecks(session, open ? entry : undefined);
  if (!entry) return null;
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Gate checks</summary>
      {open &&
        (checks ? (
          <>
            {checks.outbound.length > 0 && <CheckList checks={checks.outbound} />}
            {checks.inbound.length > 0 && <CheckList checks={checks.inbound} />}
            {!checks.outbound.length && !checks.inbound.length && (
              <p>Gate checks are unavailable.</p>
            )}
          </>
        ) : (
          <p role="status">Loading gate checks…</p>
        ))}
    </details>
  );
}

export function Meter({
  used,
  limit,
  after,
  resetsAt,
  drain,
}: {
  used: Money;
  limit: Money;
  after?: Money;
  resetsAt?: string;
  drain?: boolean;
}) {
  const total = Math.max(limit.minor, after?.minor ?? 0);
  const usedPct = Math.min(100, (used.minor / limit.minor) * 100);
  const afterPct = after
    ? Math.min(100, (Math.min(after.minor, limit.minor) / limit.minor) * 100)
    : usedPct;
  const overPct =
    after && after.minor > limit.minor ? ((after.minor - limit.minor) / total) * 100 : 0;
  const scale = overPct > 0 ? limit.minor / total : 1;
  const tone = afterPct >= 75 ? "ask" : "";
  const left = Math.max(0, limit.minor - used.minor);
  return (
    <div className="meter">
      <div
        className="bar"
        role="img"
        aria-label={`${formatMoney(used)} of ${formatMoney(limit)} used`}
      >
        <div
          className={`fill ${tone}`}
          style={{ width: `${(drain ? 100 - usedPct : afterPct) * scale}%` }}
        />
        {overPct > 0 && <div className="overflow" style={{ width: `${overPct}%` }} />}
      </div>
      <div className="labels">
        <span>
          {drain
            ? `${formatMoney({ minor: left, currency: limit.currency })} left`
            : `${formatMoney(used)} of ${formatMoney(limit)}`}
        </span>
        <span>{resetsAt ? `resets ${shortDate(resetsAt)}` : drain ? "ends when used" : ""}</span>
      </div>
    </div>
  );
}

function ProductCard({
  p,
  chosen,
  onChoose,
  disabled,
}: {
  p: ProductView;
  chosen: boolean;
  onChoose: (variant: string) => void;
  disabled: boolean;
}) {
  const [variant, setVariant] = useState(
    p.variants.find((v) => v.includes("9")) ?? (p.variants[0] as string),
  );
  return (
    <div className={`card product ${chosen ? "chosen" : ""}`}>
      <div className="art">
        <ProductArt art={p.art} color={p.color} />
      </div>
      <div className="info">
        <span className="name">{p.name}</span>
        <span className="store">{p.store}</span>
        <span className="price num">{formatMoney(p.price)}</span>
        <span className="meta">{p.delivery}</span>
        <span className="meta">Returns: {p.returns}</span>
        {p.variants.length > 1 && (
          <select
            aria-label={`Size for ${p.name}`}
            value={variant}
            onChange={(e) => setVariant(e.target.value)}
          >
            {p.variants.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        )}
        <button
          type="button"
          className={`btn ${chosen ? "" : "primary"}`}
          disabled={disabled}
          onClick={() => onChoose(variant)}
        >
          {chosen ? "Chosen" : "Choose"}
        </button>
      </div>
    </div>
  );
}

function Message({
  m,
  session,
  state,
  onWhy,
  onOpenApproval,
}: {
  m: ChatMessage;
  session: Session;
  state: EngineState;
  onWhy: (recordId: string) => void;
  onOpenApproval: () => void;
}) {
  const [chosen, setChosen] = useState<string>();
  const signing = useSigning(session.engine.demoMode, session.engine.mode);
  const record =
    "recordId" in m
      ? state.activity.find(({ id }) => id === m.recordId)
      : m.type === "approval"
        ? state.activity.find(({ digest, filter }) => filter === "asked" && digest === m.requestId)
        : undefined;
  const checks = <CardChecks session={session} entry={record} />;
  switch (m.type) {
    case "text":
      return m.role === "user" ? (
        <div className="msg user">
          <div className="bubble">{m.text}</div>
        </div>
      ) : (
        <div className="msg agent-row">
          <div className="avatar" aria-hidden="true">
            e
          </div>
          <div className={`agent-text body ${m.streaming ? "streaming" : ""}`}>{m.text}</div>
        </div>
      );
    case "products":
      return (
        <div className="msg indent">
          <section className="carousel" aria-label="Products">
            {m.items.map((p) => (
              <ProductCard
                key={p.id}
                p={p}
                chosen={chosen === p.id}
                disabled={
                  state.working ||
                  state.stopped ||
                  state.readOnly ||
                  state.needsSetup ||
                  Boolean(chosen)
                }
                onChoose={(variant) => {
                  setChosen(p.id);
                  void session.choose(p.id, variant, `${p.name}, ${variant.split(",")[0]}`);
                }}
              />
            ))}
          </section>
        </div>
      );
    case "comparison":
      return (
        <div className="msg indent">
          <div className="card card-pad">
            <div className="table-scroll">
              <table className="compare">
                <thead>
                  <tr>
                    <th />
                    {m.columns.map((c) => (
                      <th key={c.id} className={c.best ? "best" : ""}>
                        {c.party}
                        <small>{c.title}</small>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {m.rows.map((r) => (
                    <tr key={r.label}>
                      <td className="muted">{r.label}</td>
                      {r.values.map((v, i) => (
                        <td
                          key={m.columns[i]?.id}
                          className={`num ${m.columns[i]?.best ? "best" : ""}`}
                        >
                          {v}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {m.columns.find((c) => c.best) && (
              <div className="footnote">
                <span className="tag go">Best match</span> {m.columns.find((c) => c.best)?.party}:{" "}
                {m.columns.find((c) => c.best)?.best}
              </div>
            )}
            {m.footnote && <div className="footnote">{m.footnote}</div>}
            <div className="chips">
              {m.columns.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className="chip"
                  disabled={state.working || state.stopped || state.readOnly || state.needsSetup}
                  onClick={() => void session.send(`Go with ${c.party}`)}
                >
                  Go with {c.party}
                </button>
              ))}
            </div>
          </div>
        </div>
      );
    case "offer":
      return (
        <div className="msg indent">
          <div className="card card-pad">
            <div className="offer-head">
              <strong>{m.party}</strong>
              <span className={`tag ${m.binding ? "ask" : ""}`}>
                {m.binding ? "Binding if accepted" : "Not binding"}
              </span>
            </div>
            <div className="offer-figure">{m.headline.replace("Decision in principle: ", "")}</div>
            <div className="muted" style={{ fontSize: 13, marginTop: -8, marginBottom: 12 }}>
              Decision in principle
            </div>
            <dl className="facts">
              {m.rows.map((r) => (
                <FactRow key={r.label} label={r.label} value={r.value} />
              ))}
            </dl>
            {checks}
            <div className="authority">
              <Seal size={16} /> {m.sourceLine}
              <span className="links">
                <button type="button" className="link-btn" onClick={() => onWhy(m.recordId)}>
                  Record
                </button>
              </span>
            </div>
          </div>
        </div>
      );
    case "receipt":
      if (!displayableReceipt(m))
        return (
          <div className="msg indent">
            <div className="card card-pad muted">{SAVED_HISTORY}</div>
          </div>
        );
      return (
        <div className="msg indent">
          <div className="card card-pad">
            <div className="receipt-head">
              <strong>{m.store}</strong>
              <span className="muted num" style={{ fontSize: 13 }}>
                Order {m.orderRef}
              </span>
            </div>
            <dl className="facts">
              {m.items.map((i) => (
                <FactRow key={i.name} label={i.name} value={formatMoney(i.price)} />
              ))}
              <dt className="total">Total</dt>
              <dd className="total">{formatMoney(m.total)}</dd>
            </dl>
            {import.meta.env.MODE === "real" &&
              !m.savedHistory &&
              typeof m.transaction === "string" &&
              /^0x[0-9a-f]{64}$/i.test(m.transaction) && (
                <a
                  href={`https://sepolia.basescan.org/tx/${m.transaction}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  View transaction on Base Sepolia
                </a>
              )}
            {checks}
            <div className="authority">
              {m.savedHistory ? (
                SAVED_HISTORY
              ) : (
                <>
                  <Icon name="check" size={16} /> {m.authority}
                </>
              )}
              <span className="links">
                <button type="button" className="link-btn" onClick={() => onWhy(m.recordId)}>
                  Why
                </button>
                <button type="button" className="link-btn" onClick={() => onWhy(m.recordId)}>
                  Record
                </button>
              </span>
            </div>
          </div>
        </div>
      );
    case "limit-chip":
      return (
        <div className="msg indent">
          <span className={`limit-chip ${m.tone}`}>
            {!m.savedHistory && <Icon name="check" size={15} />}
            <span>
              {m.label}:{" "}
              <span className="num">
                {formatMoney(m.used)} of {formatMoney(m.limit)}
              </span>{" "}
              used
              {m.tone === "ask" &&
                `, ${formatMoney({ minor: m.limit.minor - m.used.minor, currency: m.limit.currency })} left`}
              {m.savedHistory && <span className="sub">{SAVED_HISTORY}</span>}
            </span>
          </span>
        </div>
      );
    case "progress": {
      const done = m.steps.filter((s) => s.state === "done").length;
      return (
        <div className="msg indent">
          <div className="card card-pad progress">
            <div className="head">
              <span>{m.title}</span>
              <span className="muted num" style={{ fontWeight: 400, fontSize: 13 }}>
                {done} of {m.steps.length} done
              </span>
            </div>
            <ul className="steps">
              {m.steps.map((s) => (
                <li key={s.id} className={s.state}>
                  <span className="state-dot" aria-hidden="true">
                    {s.state === "done" ? (
                      <Icon name="check" size={12} />
                    ) : s.state === "asked" ? (
                      "?"
                    ) : s.state === "stopped" ? (
                      "✕"
                    ) : null}
                  </span>
                  <span>
                    {s.label}
                    {s.state === "asked" ? ": needs you" : ""}
                  </span>
                  {s.party && <span className="party-chip">{s.party}</span>}
                </li>
              ))}
            </ul>
          </div>
        </div>
      );
    }
    case "approval": {
      const pending = m.state === "pending" && state.pending?.request.id === m.requestId;
      const words: Record<string, string> = {
        "approved-once": "You approved this",
        "standing-set": "Covered by your new limit",
        denied: "You said no",
        expired: "Expired",
        cancelled: "Cancelled by stop",
        pending: "Waiting for you",
      };
      return (
        <div className="msg indent">
          <button
            type="button"
            className={`stub ${pending ? "" : "resolved"}`}
            onClick={pending ? onOpenApproval : undefined}
            disabled={!pending}
          >
            {!m.savedHistory && <Icon name={pending ? "shield" : "check"} size={16} />}
            {m.savedHistory ? m.summary : `${words[m.state]}: ${m.summary}`}
            {m.resolvedAt && !pending
              ? ` · ${new Date(m.resolvedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
              : ""}
          </button>
          {m.savedHistory && <div className="sub">{SAVED_HISTORY}</div>}
          {checks}
        </div>
      );
    }
    case "blocked":
      return (
        <div className="msg indent">
          <div className="card card-pad blocked">
            <div className="bt">
              <Icon name="shield" /> {m.title}
            </div>
            {m.source && <p>{m.source}</p>}
            {m.quoted && <blockquote>“{m.quoted}”</blockquote>}
            <p>{m.ruleText}</p>
            <p className="muted">{m.reason}</p>
            {checks}
            <div className="authority">
              Outcome: stop
              <span className="links">
                <button type="button" className="link-btn" onClick={() => onWhy(m.recordId)}>
                  Why
                </button>
                <button type="button" className="link-btn" onClick={() => onWhy(m.recordId)}>
                  Record
                </button>
              </span>
            </div>
          </div>
        </div>
      );
    case "rule-change": {
      if (m.savedHistory)
        return (
          <div className="msg indent">
            <div className="rule-change">
              <span>{m.summary}</span>
              <span className="sub">{SAVED_HISTORY}</span>
            </div>
          </div>
        );
      const live = m.change !== "revoked" && m.undoUntil && Date.parse(m.undoUntil) > Date.now();
      const active = state.rules.some((r) => r.store === m.rule.store);
      return (
        <div className="msg indent">
          <div className={`rule-change ${m.change === "revoked" ? "revoked" : ""}`}>
            <Icon name={m.change === "revoked" ? "x" : "check"} size={16} />
            <span>{m.summary}</span>
            {live && active && !state.readOnly && (
              <button
                type="button"
                className="link-btn"
                disabled={signing.locked}
                onClick={() =>
                  void signing.sign((authorize) =>
                    session.engine.revokeRule(m.rule.store, authorize),
                  )
                }
              >
                Undo
              </button>
            )}
            {signing.error && <p role="alert">{signing.error}</p>}
            {signing.dialog}
          </div>
        </div>
      );
    }
    case "sign-in":
      return (
        <div className="msg indent muted" style={{ fontSize: 14 }}>
          Signed in to {m.site} as {m.account} using {m.method}.
        </div>
      );
    case "stopped":
      return <div className="msg stopped-note">Stopped. {AGENT_NAME} took no further action.</div>;
  }
}

export function FactRow({
  label,
  value,
  emphasis,
}: {
  label: string;
  value: string;
  emphasis?: string;
}) {
  return (
    <>
      <dt>{label}</dt>
      <dd className={emphasis ?? (label === "Total" ? "total" : "")}>{value}</dd>
    </>
  );
}

export function Composer({
  session,
  state,
  starting,
}: {
  session: Session;
  state: EngineState;
  starting: boolean;
}) {
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const testReal = import.meta.env.MODE === "real" && session.engine.testReal;
  const noModel = testReal && !state.liveAvailable;
  const disabled = starting || state.stopped || state.readOnly || state.needsSetup || noModel;
  const send = async () => {
    if (!text.trim() || disabled || submitting) return;
    setSubmitting(true);
    let accepted = false;
    try {
      await session.send(text, () => {
        accepted = true;
        setText((draft) => (draft === text ? "" : draft));
        setSubmitting(false);
      });
    } finally {
      if (!accepted) setSubmitting(false);
    }
  };
  return (
    <div className="composer-wrap">
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <label className="sr-only" htmlFor="composer">
          Message {AGENT_NAME}
        </label>
        <textarea
          id="composer"
          rows={1}
          value={text}
          placeholder={
            starting
              ? ""
              : state.readOnly
                ? "Read-only in this tab"
                : state.stopped
                  ? `${AGENT_NAME} is stopped`
                  : testReal
                    ? `Ask ${AGENT_NAME} to find test shop products`
                    : `Ask ${AGENT_NAME} to find, buy, book or apply`
          }
          disabled={disabled}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing &&
              e.nativeEvent.keyCode !== 229
            ) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <button
          type="submit"
          className="send"
          aria-label="Send"
          disabled={!text.trim() || disabled || submitting}
        >
          <Icon name="send" />
        </button>
      </form>
      <div className="core-toggle">
        {noModel
          ? "Test mode model unavailable"
          : `${state.core === "live" ? "Live model" : "Built-in demo"} · every action passes the gate`}
        {state.liveAvailable && !testReal && (
          <button
            type="button"
            onClick={() => session.engine.setCore(state.core === "live" ? "scripted" : "live")}
          >
            {state.core === "live" ? "Use built-in demo" : "Use live model"}
          </button>
        )}
      </div>
    </div>
  );
}

export function Conversation({
  session,
  state,
  onWhy,
  onOpenApproval,
}: {
  session: Session;
  state: EngineState;
  onWhy: (recordId: string) => void;
  onOpenApproval: () => void;
}) {
  const chat = state.chats.find((c) => c.id === state.activeChat);
  const testReal = import.meta.env.MODE === "real" && session.engine.testReal;
  const scroller = useRef<HTMLDivElement>(null);
  const count = chat?.messages.length ?? 0;
  const lastText = chat?.messages.at(-1);
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll when messages change
  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [count, lastText]);
  if (!chat || chat.messages.length === 0)
    return (
      <div className="scroll" ref={scroller}>
        <div className="column home">
          <h1>What should I take care of, {PRINCIPAL.name}?</h1>
          <p className="sub">
            {testReal
              ? "Browse the test shop catalogue with Errand."
              : "It shops, applies and signs in on your behalf. It asks before anything you have not already allowed."}
          </p>
          <div className="chips">
            {(testReal ? ["Find products in the test shop"] : STARTERS).map((s) => (
              <button
                key={s}
                type="button"
                className="chip"
                disabled={
                  state.stopped ||
                  state.readOnly ||
                  state.needsSetup ||
                  (testReal && !state.liveAvailable)
                }
                onClick={() => void session.send(s)}
              >
                {s}
              </button>
            ))}
          </div>
          {state.pending && (
            <button type="button" className="needs-you" onClick={onOpenApproval}>
              <Icon name="shield" /> Needs you: {state.pending.request.title}
            </button>
          )}
          <div className="seal-line">
            <Seal /> {AGENT_NAME} is an Answerable agent: it answers to you for everything it does.
          </div>
        </div>
      </div>
    );
  return (
    <div className="scroll" ref={scroller}>
      <div className="column">
        {chat.messages.map((m) => (
          <Message
            key={m.id}
            m={m}
            session={session}
            state={state}
            onWhy={onWhy}
            onOpenApproval={onOpenApproval}
          />
        ))}
      </div>
    </div>
  );
}
