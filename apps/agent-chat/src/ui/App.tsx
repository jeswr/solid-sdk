// AUTHORED-BY Codex GPT-6.1 Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { toMajor } from "@jeswr/agent-consent";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { AGENT_NAME, PERSONAS } from "../engine/engine.js";
import { POD_DISCARD_EXPLANATION, POD_ROLLBACK, POD_UNVERIFIED } from "../engine/pod-counter.js";
import type { Session } from "../engine/session.js";
import type { RealPodIdentity } from "../real-sign-in.js";
import { ApprovalSheet, HoldToConfirm, SetupSheet, useSigning } from "./approval.js";
import { Icon } from "./art.js";
import { Composer, Conversation } from "./chat.js";
import { Accounts, Activity, CanDo, Glance } from "./screens.js";

type View = "chat" | "can-do" | "activity" | "accounts";
const NAV: { id: View; label: string; icon: "chat" | "shield" | "activity" | "key" }[] = [
  { id: "chat", label: "Chat", icon: "chat" },
  { id: "can-do", label: "Can do", icon: "shield" },
  { id: "activity", label: "Activity", icon: "activity" },
  { id: "accounts", label: "Accounts", icon: "key" },
];

export function App({
  session,
  demoHref,
  restoring,
  podIdentity,
}: {
  session: Session;
  demoHref?: string;
  restoring?: boolean;
  podIdentity?: RealPodIdentity;
}) {
  const engine = session.engine;
  const state = useSyncExternalStore(
    (fn) => engine.subscribe(fn),
    () => engine.getState(),
  );
  const accountsPreview =
    !engine.testReal && new URLSearchParams(window.location.search).get("preview") === "accounts";
  const [view, setView] = useState<View>(accountsPreview ? "accounts" : "chat");
  const [record, setRecord] = useState<string>();
  const [hiddenRequest, setHiddenRequest] = useState<string>();
  const resume = useSigning(engine.demoMode, engine.mode);
  const abandon = useSigning(false, engine.mode);
  const [resuming, setResuming] = useState(false);
  const [opened, setOpened] = useState(false);
  const [confirmedFor, setConfirmedFor] = useState<Session>();
  const discardConfirmed = confirmedFor === session;
  useEffect(() => {
    if (!discardConfirmed || !state.podSessionDiscardable) setConfirmedFor(undefined);
  }, [discardConfirmed, state.podSessionDiscardable]);
  const pendingTakeover = useRef<boolean | undefined>(restoring ? true : undefined);
  const sentPresence = useRef(false);
  const navigation = NAV.filter((item) => item.id !== "accounts" || accountsPreview);
  const chat = state.chats.find((c) => c.id === state.activeChat);
  const pending = state.pending;
  const canVerify = !state.handoverPending && !state.readOnly;
  const showSetup = canVerify && state.needsSetup && view === "chat";
  const showSheet =
    canVerify &&
    pending &&
    pending.request.id !== hiddenRequest &&
    pending.chatId === state.activeChat &&
    view === "chat";
  const openRecord = (id?: string) => {
    setRecord(id);
    setView("activity");
  };
  const go = (v: View) => {
    setView(v);
    if (v !== "activity") setRecord(undefined);
  };
  const openApproval = () => {
    if (!pending) return;
    engine.openChat(pending.chatId);
    setHiddenRequest(undefined);
    go("chat");
  };
  const title =
    view === "chat" ? (chat?.title ?? "New chat") : NAV.find((n) => n.id === view)?.label;

  useEffect(() => {
    void engine.ready.then(() => setOpened(true));
  }, [engine]);

  const starting = !opened && !state.startupError;
  const ready = opened && !state.startupError;
  const verificationOpen = Boolean(
    showSheet ||
      showSetup ||
      resume.locked ||
      (import.meta.env.MODE === "real" && abandon.locked) ||
      state.working ||
      state.resetting,
  );

  useLayoutEffect(() => {
    const update = (takeOver?: boolean) => {
      if (ready) engine.updateTab(document.hidden, verificationOpen, takeOver);
      else if (takeOver !== undefined) pendingTakeover.current = takeOver;
    };
    const focus = () => update(true);
    const blur = () => update(false);
    const visibility = () => update(document.hidden ? false : document.hasFocus() || undefined);
    if (ready) {
      const initiallyFocused = !sentPresence.current && !document.hidden && document.hasFocus();
      update(pendingTakeover.current ?? (initiallyFocused || undefined));
      pendingTakeover.current = undefined;
      sentPresence.current = true;
    }
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("focus", focus);
    window.addEventListener("blur", blur);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("focus", focus);
      window.removeEventListener("blur", blur);
    };
  }, [engine, ready, verificationOpen]);

  const podHeader = import.meta.env.MODE === "real" && podIdentity && (
    <div className="pod-identity">
      <span title={podIdentity.webId}>WebID {podIdentity.webId}</span>
      <span title={podIdentity.storage}>Pod {podIdentity.storage}</span>
    </div>
  );
  if (import.meta.env.MODE === "real" && state.counterStatus === "local-behind") {
    return (
      <>
        <header className="topbar">
          <div className="title">{AGENT_NAME}</div>
          {podHeader}
        </header>
        <main className="column">
          <h1 role="alert">{POD_ROLLBACK}</h1>
          <p>Errand has stopped. Open Errand on the device with your latest saved session.</p>
          {state.podSessionDiscardable && (
            <section aria-labelledby="discard-pod-session">
              <h2 id="discard-pod-session">No saved session on this browser</h2>
              <p>{POD_DISCARD_EXPLANATION}</p>
              <p>
                If that session is gone, you can start over here. The old session stays stopped on
                all devices. Its chats and permissions won’t carry over.
              </p>
              <p>
                Errand clears this browser’s test wallet and unfinished payments first. You lose any
                test money in it, even if starting over fails.
              </p>
              <label>
                <input
                  type="checkbox"
                  checked={discardConfirmed}
                  onChange={(event) => setConfirmedFor(event.target.checked ? session : undefined)}
                />{" "}
                I understand the old test-mode session will be discarded.
              </label>
              <button
                type="button"
                className="btn"
                disabled={!discardConfirmed || state.resetting}
                onClick={() => {
                  setConfirmedFor(undefined);
                  void engine.discardPodSession();
                }}
              >
                Start over, discarding the old session
              </button>
            </section>
          )}
          {state.storageNotice && <p role="status">{state.storageNotice}</p>}
        </main>
      </>
    );
  }

  return (
    <div className={`shell ${view === "chat" ? "" : "no-glance"}`}>
      <nav className="rail" aria-label="Main">
        <div className="wordmark">
          <span>
            {AGENT_NAME}
            <small>an Answerable agent</small>
          </span>
        </div>
        <button
          type="button"
          className="btn new"
          disabled={state.readOnly || state.resetting}
          onClick={() => {
            engine.newChat();
            go("chat");
          }}
        >
          <Icon name="plus" size={18} /> New chat
        </button>
        <h6>Chats</h6>
        {state.chats.map((c) => (
          <button
            key={c.id}
            type="button"
            className={`rail-item ${view === "chat" && c.id === state.activeChat ? "active" : ""}`}
            aria-current={view === "chat" && c.id === state.activeChat ? "page" : undefined}
            onClick={() => {
              engine.openChat(c.id);
              go("chat");
            }}
          >
            {c.title}
            {pending?.chatId === c.id && <span className="badge">1</span>}
          </button>
        ))}
        <h6>You</h6>
        {navigation.slice(1).map((n) => (
          <button
            key={n.id}
            type="button"
            className={`rail-item ${view === n.id ? "active" : ""}`}
            aria-current={view === n.id ? "page" : undefined}
            onClick={() => go(n.id)}
          >
            <Icon name={n.icon} size={18} /> {n.label === "Can do" ? "What it can do" : n.label}
          </button>
        ))}
        <div className="spacer" />
        <div className="rail-item" style={{ cursor: "default" }}>
          <Icon name="user" size={18} /> Sam{" "}
          <span className="persona-chip">{PERSONAS[0]?.name}</span>
        </div>
      </nav>

      <header className="topbar">
        <button
          type="button"
          className="icon-btn menu"
          aria-label="New chat"
          disabled={state.readOnly || state.resetting}
          onClick={() => {
            engine.newChat();
            go("chat");
          }}
        >
          <Icon name="plus" />
        </button>
        <div className="title">{title}</div>
        {engine.demoMode && <span className="demo-label">Demo: Face ID simulated</span>}
        {import.meta.env.MODE === "real" && engine.testReal && (
          <>
            <span className="demo-label">Test money only</span>
            {state.wallet && (
              <span className="test-wallet">
                <code title="Base Sepolia wallet address">{state.wallet.address}</code>
                <span>
                  {state.wallet.balance === undefined
                    ? "USDC balance unavailable"
                    : `${state.wallet.balance} USDC`}
                </span>
              </span>
            )}
            {state.testSpend !== undefined && state.testSpend > 0 && (
              <span>
                Spent {toMajor(state.testSpend, "USD").toFixed(2)} USDC
                {!!state.testUnverifiedSpend &&
                  ` (includes ${toMajor(state.testUnverifiedSpend, "USD").toFixed(2)} USDC recorded as spent, unverified)`}
              </span>
            )}
            {podHeader}
          </>
        )}
        {demoHref && !showSetup && (
          <a className="demo-label" href={demoHref}>
            Try with simulated Face ID
          </a>
        )}
        <button
          type="button"
          className={`stop-pill ${state.working ? "working" : ""}`}
          data-dialog-stop
          onClick={() => void engine.stop()}
          disabled={!ready || state.resetting}
          aria-label={`Stop ${AGENT_NAME}`}
        >
          <span className="dot" /> Stop
        </button>
      </header>

      <main className="main">
        {import.meta.env.MODE === "real" && state.canReconcilePayment && (
          <div className="column">
            <button
              type="button"
              onClick={() => void engine.reconcilePayment()}
              disabled={state.working || state.readOnly || state.stopped || abandon.locked}
            >
              Reconcile test payment
            </button>
            {state.abandonablePayments?.map(({ orderId, txHash, unverified }) => (
              <div key={orderId}>
                {unverified ? (
                  <p>
                    The saved order <code>{orderId}</code> is missing and its authorization window
                    has ended. Recording it as spent counts the full amount against your spending
                    limit without verifying the transfer.
                  </p>
                ) : (
                  <p>
                    Transfer <code>{txHash}</code> is confirmed. Abandoning the hold records it as
                    spent without a shop receipt.
                  </p>
                )}
                <button
                  type="button"
                  disabled={state.working || !canVerify || state.stopped || abandon.locked}
                  onClick={() =>
                    void abandon.sign((authorize) => engine.abandonPaymentHold(orderId, authorize))
                  }
                >
                  {unverified ? "Record as spent, unverified" : "Abandon this hold"}
                </button>
              </div>
            ))}
            {abandon.error && <p role="alert">{abandon.error}</p>}
          </div>
        )}
        {import.meta.env.MODE === "real" && ready && state.counterStatus === "unverifiable" && (
          <p className="column muted" role="status">
            {POD_UNVERIFIED}
          </p>
        )}
        {starting && (
          <p className="column muted" role="status">
            {restoring ? "Restoring your session" : "Starting the agent"}
          </p>
        )}
        {state.startupError && (
          <div className="column">
            <p role="alert">Could not start the agent. {state.startupError}</p>
            <button type="button" className="btn" onClick={() => window.location.reload()}>
              Retry
            </button>
          </div>
        )}
        {ready &&
          (state.readOnly ||
            state.storageNotice ||
            state.restoreNotice ||
            state.savedHistoryNotice) && (
            <div className="column muted" role="status">
              {state.readOnly && !state.restoreNotice && !state.resumeBlocked && (
                <div>
                  Errand is open in another tab. This tab is read-only. You can still press Stop
                  here.
                </div>
              )}
              {state.storageNotice && <div>{state.storageNotice}</div>}
              {state.restoreNotice && <div>{state.restoreNotice}</div>}
              {state.savedHistoryNotice && <div>{state.savedHistoryNotice}</div>}
            </div>
          )}
        {state.stopped && !state.resetting && (
          <div className="stopped-banner" role="status">
            <Icon name="pause" size={16} />
            <span>
              {state.resumeBlocked
                ? state.readOnly
                  ? "Stopped. Reload to try again."
                  : engine.testReal
                    ? "Stopped. Reload to try again."
                    : "Stopped. Use Start over to clear the saved session."
                : `Stopped. ${AGENT_NAME} will take no action until you resume.`}
            </span>
            {canVerify &&
              !state.resumeBlocked &&
              (resuming && !resume.locked ? (
                <div style={{ width: 170 }}>
                  <HoldToConfirm
                    label="Hold to resume"
                    onConfirm={() => {
                      void resume
                        .sign((authorize) => engine.resume(authorize))
                        .then(() => setResuming(false));
                    }}
                  />
                </div>
              ) : (
                <button
                  type="button"
                  className="btn"
                  disabled={resume.locked}
                  onClick={() => setResuming(true)}
                >
                  Resume
                </button>
              ))}
            {resume.error && <span role="alert">{resume.error}</span>}
          </div>
        )}
        {view === "chat" && !state.resetting && (
          <>
            <Conversation
              session={session}
              state={state}
              onWhy={openRecord}
              onOpenApproval={openApproval}
            />
            <Composer session={session} state={state} starting={!ready} />
          </>
        )}
        {ready && view === "can-do" && (
          <CanDo session={session} state={state} onStop={() => engine.stop()} />
        )}
        {ready && view === "activity" && (
          <Activity session={session} state={state} open={record} onOpen={setRecord} />
        )}
        {view === "accounts" && accountsPreview && <Accounts />}
      </main>

      {view === "chat" && <Glance state={state} onOpenActivity={openRecord} />}

      <nav className="tabbar" aria-label="Sections">
        {navigation.map((n) => (
          <button
            key={n.id}
            type="button"
            className={`tab ${view === n.id ? "active" : ""}`}
            aria-current={view === n.id ? "page" : undefined}
            onClick={() => go(n.id)}
          >
            <Icon name={n.icon} />
            {n.label}
            {n.id === "chat" && pending && <span className="badge">1</span>}
          </button>
        ))}
      </nav>

      {!state.handoverPending && resume.dialog}
      {import.meta.env.MODE === "real" && !state.handoverPending && abandon.dialog}
      {showSetup && <SetupSheet engine={engine} demoHref={demoHref} />}
      {showSheet && pending && (
        <ApprovalSheet
          key={pending.request.id}
          request={pending.request}
          engine={engine}
          onClose={() => setHiddenRequest(pending.request.id)}
        />
      )}
    </div>
  );
}
