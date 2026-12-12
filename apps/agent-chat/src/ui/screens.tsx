// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol
import { formatMoney } from "@jeswr/agent-consent";
import { useEffect, useState } from "react";
import { ACTIVITY_PAGE_SIZE, AGENT_NAME, PERSONAS, SIGN_INS } from "../engine/engine.js";
import type { Session } from "../engine/session.js";
import { type ActivityEntry, type EngineState, SAVED_HISTORY } from "../engine/types.js";
import { HoldToConfirm, MandateRules, useSigning } from "./approval.js";
import { Icon, Seal } from "./art.js";
import { CheckList, Meter, useActivityChecks } from "./chat.js";

const EXPLORER = "https://claude.ai/artifact/CeeevpC9wCwDyzcGDMrpPw";

export function CanDo({
  session,
  state,
  onStop,
}: {
  session: Session;
  state: EngineState;
  onStop: () => void;
}) {
  const [confirming, setConfirming] = useState<string>();
  const [confirmReset, setConfirmReset] = useState(false);
  const { engine } = session;
  const testReal = import.meta.env.MODE === "real" && engine.testReal;
  const signing = useSigning(engine.demoMode, engine.mode);
  return (
    <div className="scroll">
      <div className="column screen">
        <h1>What {AGENT_NAME} can do</h1>
        <p className="lead">
          Everything it may do without asking you is on this page. Each rule was signed on your
          device.
        </p>
        <h2>Spending</h2>
        {state.rules.length === 0 && (
          <div className="card card-pad muted" style={{ fontSize: 15 }}>
            {testReal
              ? "Errand asks before each test shop purchase until you set a spending limit."
              : `No spending limits yet, so ${AGENT_NAME} asks before every purchase. You can set one from any purchase.`}
          </div>
        )}
        {state.rules.map((r) => (
          <div key={r.store} className="card allowance">
            <div className="top">
              <p>{r.summary}</p>
            </div>
            {r.kind !== "per-purchase" && (
              <Meter used={r.used} limit={r.limit} resetsAt={r.resetsAt} />
            )}
            <div className="row">
              <span className="tag go">{r.label}</span>
              <span className="grow" />
              {confirming === r.store && !signing.locked ? (
                <div style={{ width: 180 }}>
                  <HoldToConfirm
                    label="Hold to turn off"
                    primary={false}
                    onConfirm={() => {
                      setConfirming(undefined);
                      void signing.sign((authorize) =>
                        session.engine.revokeRule(r.store, authorize),
                      );
                    }}
                  />
                </div>
              ) : (
                <button
                  type="button"
                  className="btn text"
                  disabled={state.readOnly || state.resetting || signing.locked}
                  onClick={() => setConfirming(r.store)}
                >
                  Turn off
                </button>
              )}
            </div>
          </div>
        ))}
        {signing.error && <p role="alert">{signing.error}</p>}
        {signing.dialog}
        <h2>Rules in your mandate</h2>
        <MandateRules rules={state.mandateRules} />
        <h2>Stop everything</h2>
        <div className="card card-pad">
          <p style={{ margin: "0 0 12px", fontSize: 15 }}>
            Stop {AGENT_NAME} at once. Nothing runs until you resume. Open requests are cancelled.
          </p>
          <button
            type="button"
            className="btn"
            style={{ color: "var(--stop)", borderColor: "var(--stop)" }}
            onClick={onStop}
            disabled={state.resetting}
          >
            Stop {AGENT_NAME}
          </button>
        </div>
        {!testReal && (
          <>
            <h2>Start over</h2>
            <div className="card card-pad">
              <p>
                Clear chats, limits, activity and signing keys for both standard and demo mode from
                this browser.
              </p>
              {confirmReset ? (
                <div style={{ width: 180 }}>
                  <HoldToConfirm
                    label="Hold to start over"
                    primary={false}
                    onConfirm={() => {
                      setConfirmReset(false);
                      setConfirming(undefined);
                      void session.engine.startOver();
                    }}
                  />
                </div>
              ) : (
                <button
                  type="button"
                  className="btn"
                  disabled={state.resetting || state.readOnly}
                  onClick={() => setConfirmReset(true)}
                >
                  {state.resetting ? "Clearing session…" : "Start over"}
                </button>
              )}
            </div>
          </>
        )}
        {!testReal && (
          <p className="about">
            About: this is a demo of an Answerable agent. The stores, banks and people are fictional
            and both sides of every exchange run this code. Approvals and spending rules are signed
            with a key created on this device (
            {state.deviceKid ? `key ${state.deviceKid.slice(0, 12)}…` : "creating"}); the gate
            verifies the signature every time it relies on one.
          </p>
        )}
      </div>
    </div>
  );
}

const FILTERS = [
  { id: "all", label: "All" },
  { id: "purchases", label: "Purchases" },
  { id: "shared", label: "Shared data" },
  { id: "asked", label: "Asked you" },
  { id: "blocked", label: "Blocked" },
] as const;

function time(at: string): string {
  return new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function ActivityDetail({
  entry,
  onBack,
  session,
}: {
  entry: ActivityEntry;
  onBack: () => void;
  session: Session;
}) {
  const checks = useActivityChecks(session, entry);
  return (
    <div className="scroll">
      <div className="column screen">
        <button type="button" className="btn text" onClick={onBack} style={{ marginLeft: -12 }}>
          ← Activity
        </button>
        <h1 style={{ marginTop: 8 }}>{entry.summary}</h1>
        <p className="lead">
          <span className={`tag ${entry.outcome}`}>
            {entry.outcome === "ask" ? "Asked you" : entry.outcome === "go" ? "Done" : "Stopped"}
          </span>{" "}
          {entry.detail && <span className="num">{entry.detail} · </span>}
          {time(entry.at)}
        </p>
        {entry.savedHistory && <p className="muted">{SAVED_HISTORY}</p>}
        {entry.authority && (
          <div
            className="card card-pad"
            style={{ display: "flex", gap: 10, alignItems: "center", fontSize: 15 }}
          >
            {!entry.savedHistory && <Seal />} {entry.authority}
          </div>
        )}
        {!checks && <p role="status">Loading gate checks…</p>}
        {checks?.outbound.length ? (
          <>
            <h2>Why: the outbound gate</h2>
            <div className="card card-pad">
              <CheckList checks={checks.outbound} />
            </div>
          </>
        ) : null}
        {checks?.inbound.length ? (
          <>
            <h2>What came back: the inbound gate</h2>
            <div className="card card-pad">
              <CheckList checks={checks.inbound} />
            </div>
          </>
        ) : null}
        {checks && !checks.outbound.length && !checks.inbound.length && (
          <p>Gate checks are unavailable.</p>
        )}
        <h2>Record</h2>
        <div
          className="card card-pad"
          style={{ display: "flex", flexDirection: "column", gap: 10, fontSize: 14 }}
        >
          <div>
            Record id <span className="num">{entry.id}</span>
          </div>
          {entry.digest && (
            <div>
              Action digest
              <div className="record">{entry.digest}</div>
            </div>
          )}
          {entry.consentJws && (
            <div>
              Your signed consent (compact JWS, ES256, device key)
              <div className="record">{entry.consentJws}</div>
            </div>
          )}
          <div className="row">
            {entry.consentJws && (
              <button
                type="button"
                className="btn"
                onClick={() => void navigator.clipboard?.writeText(entry.consentJws ?? "")}
              >
                Copy proof
              </button>
            )}
            <a className="btn" href={EXPLORER} target="_blank" rel="noreferrer">
              Open the trace explorer <Icon name="external" size={14} />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}

const TRACE_BUDGET = 4_000_000;
const TRACE_KEY = "agent-explorer:local-trace";
const EXPLORER_ROUTE = "../#/explore?local=session";

declare const ERRAND_EXPLORER_ORIGIN: string;

/** Both actions use the same compact JSON, including its exact UTF-8 bytes. */
export function traceTransfer(
  json: string,
  page: URL,
  explorerOrigin: string,
  { dropped = 0, hasEvents = true } = {},
) {
  const download = new Blob([json], { type: "application/json" });
  const here = page.origin === explorerOrigin && page.pathname.endsWith("/app/");
  const tooLarge = here && download.size > TRACE_BUDGET;
  return {
    download,
    dropped,
    tooLarge,
    stage:
      here && hasEvents && !tooLarge
        ? (storage: Pick<Storage, "setItem">) => {
            storage.setItem(TRACE_KEY, json);
            return EXPLORER_ROUTE;
          }
        : undefined,
  };
}

function downloadJson(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function TraceControls({
  live,
  transfer,
  failed,
}: {
  live?: boolean;
  transfer?: ReturnType<typeof traceTransfer>;
  failed?: boolean;
}) {
  const [error, setError] = useState(false);
  if (live)
    return (
      <p className="muted">
        Trace export is unavailable because the trace format has no value for a live model yet.
      </p>
    );
  if (failed) return <p role="alert">This session trace could not be prepared.</p>;
  if (!transfer)
    return (
      <p className="muted" role="status">
        Preparing the session trace…
      </p>
    );
  const { download, dropped, stage, tooLarge } = transfer;
  return (
    <div>
      <div className="row" style={{ flexWrap: "wrap" }}>
        <button
          type="button"
          className="btn"
          onClick={() => downloadJson(download, "errand-session.json")}
        >
          Download this session as a trace
        </button>
        {stage && (
          <a
            className="btn"
            href={EXPLORER_ROUTE}
            target="_top"
            onClick={(event) => {
              if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
                event.preventDefault();
                return;
              }
              try {
                stage(window.sessionStorage);
              } catch {
                event.preventDefault();
                setError(true);
              }
            }}
          >
            Open in the explorer
          </a>
        )}
      </div>
      {dropped > 0 && (
        <p className="muted">
          {dropped} earlier {dropped === 1 ? "event was" : "events were"} omitted.
        </p>
      )}
      {tooLarge && (
        <p className="muted">This trace is too large to open directly in the explorer.</p>
      )}
      {error && (
        <p role="alert">
          Browser storage could not hold the trace. Download it to open it in the explorer.
        </p>
      )}
    </div>
  );
}

function SessionTraceControls({ session, state }: { session: Session; state: EngineState }) {
  const { working, resetting, core, usedLive, readOnly, traceRevision } = state;
  const [snapshot, setSnapshot] = useState<{
    revision: number;
    transfer?: ReturnType<typeof traceTransfer>;
  }>();
  const live = core === "live" || usedLive || session.engine.testReal;
  useEffect(() => {
    if (live || readOnly || resetting || working) return;
    let current = true;
    void session.engine.sessionTrace().then(
      (trace) => {
        if (current && trace)
          setSnapshot({
            revision: traceRevision,
            transfer: traceTransfer(
              JSON.stringify(trace),
              new URL(window.location.href),
              ERRAND_EXPLORER_ORIGIN,
              { dropped: trace.droppedEvents, hasEvents: trace.events.length > 0 },
            ),
          });
      },
      () => {
        if (current) setSnapshot({ revision: traceRevision });
      },
    );
    return () => {
      current = false;
    };
  }, [session, live, readOnly, resetting, working, traceRevision]);
  if (import.meta.env.MODE === "real" && session.engine.testReal)
    return <p className="muted">Trace export is unavailable in test mode.</p>;
  if (readOnly) return <p className="muted">Open the active tab to export this session.</p>;
  const ready = !resetting && !working && snapshot?.revision === traceRevision;
  return (
    <TraceControls
      live={live}
      transfer={ready ? snapshot?.transfer : undefined}
      failed={ready && !snapshot?.transfer}
    />
  );
}

export function Activity({
  session,
  state,
  open,
  onOpen,
}: {
  session: Session;
  state: EngineState;
  open?: string;
  onOpen: (id?: string) => void;
}) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>("all");
  const [shown, setShown] = useState(ACTIVITY_PAGE_SIZE);
  useEffect(() => {
    if (open) void session.engine.reviewActivity([open]).catch(() => undefined);
  }, [open, session]);
  const entry = state.activity.find((a) => a.id === open);
  if (entry)
    return (
      <ActivityDetail
        key={entry.id}
        session={session}
        entry={entry}
        onBack={() => onOpen(undefined)}
      />
    );
  const rows = state.activity.filter((a) => filter === "all" || a.filter === filter);
  return (
    <div className="scroll">
      <div className="column screen">
        <h1>Activity</h1>
        <p className="lead">
          Everything {AGENT_NAME} did, asked or refused, with the reason and the record.
        </p>
        <button
          type="button"
          className="btn"
          disabled={state.resetting}
          onClick={async () => {
            const records = await session.engine.exportRecords();
            if (!records) return;
            downloadJson(
              new Blob([JSON.stringify(records, null, 2)], { type: "application/json" }),
              "errand-records.json",
            );
          }}
        >
          Download my records
        </button>
        <SessionTraceControls session={session} state={state} />
        <fieldset className="filters" aria-label="Filter">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={filter === f.id}
              onClick={() => {
                setShown(ACTIVITY_PAGE_SIZE);
                setFilter(f.id);
              }}
            >
              {f.label}
            </button>
          ))}
        </fieldset>
        <div className="card list">
          {rows.length === 0 && <div className="item muted">Nothing here yet.</div>}
          {rows.slice(0, shown).map((a) => (
            <button key={a.id} type="button" className="item act-row" onClick={() => onOpen(a.id)}>
              <span className={`oglyph ${a.outcome}`}>
                {!a.savedHistory && (
                  <Icon
                    name={a.outcome === "go" ? "check" : a.outcome === "ask" ? "shield" : "x"}
                    size={16}
                  />
                )}
              </span>
              <span className="grow">
                <span style={{ display: "block" }}>{a.summary}</span>
                {a.detail && <span className="sub num">{a.detail}</span>}
                {a.savedHistory && <span className="sub">{SAVED_HISTORY}</span>}
              </span>
              <span className="time">{time(a.at)}</span>
            </button>
          ))}
        </div>
        {shown < rows.length && (
          <button
            type="button"
            className="btn"
            onClick={() => {
              const next = shown + ACTIVITY_PAGE_SIZE;
              setShown(next);
              void session.engine
                .reviewActivity(rows.slice(shown, next).map(({ id }) => id))
                .catch(() => undefined);
            }}
          >
            Show older activity
          </button>
        )}
      </div>
    </div>
  );
}

export function Accounts() {
  const sites = [...new Set(SIGN_INS.map((s) => s.site))];
  return (
    <div className="scroll">
      <div className="column screen">
        <h1>Accounts and sign-ins</h1>
        <p className="lead">
          Who you are on each site, and how {AGENT_NAME} signs in for you. Passwords are never shown
          to the AI model.
        </p>
        <div className="placeholder-note">
          Preview: the sign-in connector (saved sign-ins, passkeys, single sign-on and your password
          manager) is being built separately. These rows are examples.
        </div>
        <h2>Personas</h2>
        <div className="card list">
          {PERSONAS.map((p, i) => (
            <div key={p.id} className="item">
              <Icon name="user" />
              <div className="grow">
                <div>{p.name}</div>
                <div className="sub">{p.detail}</div>
              </div>
              {i === 0 && <span className="tag go">In use</span>}
            </div>
          ))}
        </div>
        <h2>Sign-ins</h2>
        {sites.map((site) => (
          <div key={site} className="card list" style={{ marginBottom: 10 }}>
            {SIGN_INS.filter((s) => s.site === site).map((s, i) => (
              <div key={s.account} className="item">
                <Icon name={i === 0 ? "key" : "user"} />
                <div className="grow">
                  <div>
                    {i === 0 ? site : ""}{" "}
                    {i === 0 ? (
                      <span className="muted">· {s.account}</span>
                    ) : (
                      <span className="muted">{s.account}</span>
                    )}
                  </div>
                  <div className="sub">
                    {s.method} · {s.source} · last used {s.lastUsed}
                  </div>
                </div>
                <span className={`tag ${s.keep ? "go" : ""}`}>
                  {s.keep ? "Kept signed in" : "Ask each time"}
                </span>
              </div>
            ))}
          </div>
        ))}
        <h2>Password manager</h2>
        <div className="card list">
          <div className="item">
            <Icon name="lock" />
            <div className="grow">
              <div>Connect your password manager</div>
              <div className="sub">
                Find saved sign-ins, ask before using one, and save new ones back.
              </div>
            </div>
            <span className="tag">Coming soon</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function Glance({
  state,
  onOpenActivity,
}: {
  state: EngineState;
  onOpenActivity: (id: string) => void;
}) {
  const receipts = state.activity.filter((a) => a.filter === "purchases" && a.orderRef).slice(0, 3);
  return (
    <aside className="glance" aria-label="At a glance">
      <section>
        <h3>Your limits</h3>
        {state.rules.length === 0 && (
          <div className="empty">None yet. {AGENT_NAME} asks before every purchase.</div>
        )}
        {state.rules.map((r) => (
          <div key={r.store} style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 14, fontWeight: 600 }}>{r.label}</div>
            {r.kind !== "per-purchase" && (
              <Meter used={r.used} limit={r.limit} resetsAt={r.resetsAt} />
            )}
          </div>
        ))}
      </section>
      <section>
        <h3>Recent purchases</h3>
        {receipts.length === 0 && <div className="empty">Nothing bought yet.</div>}
        {receipts.map((a) => (
          <button
            key={a.id}
            type="button"
            className="rail-item"
            onClick={() => onOpenActivity(a.id)}
          >
            {!a.savedHistory && <Icon name="check" size={16} />}
            <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
              {a.summary.replace(/^Bought /, "")}
              {a.savedHistory && <span className="sub">{SAVED_HISTORY}</span>}
            </span>
            <span className="num muted" style={{ marginLeft: "auto" }}>
              {a.detail}
            </span>
          </button>
        ))}
      </section>
      <section>
        <h3>How this works</h3>
        <div className="empty" style={{ fontSize: 13, lineHeight: "19px" }}>
          The engine runs in a worker and communicates with the page only through messages. The
          outbound gate checks each purchase or share, including limits, approvals, and what data
          can be shared. The gate treats instructions from websites as untrusted content. The gates
          protect actions only while model output stays data and never runs as code. A browser
          cannot detect when a whole saved session has been rolled back to an older version. That
          requires a counter outside browser storage.
        </div>
      </section>
      <section>
        <h3>Spent with limits</h3>
        <div className="empty num">
          {formatMoney({
            minor: state.rules.reduce((s, r) => s + r.used.minor, 0),
            currency: "USD",
          })}{" "}
          this month
        </div>
      </section>
    </aside>
  );
}
