// AUTHORED-BY Claude Fable 5
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
//
// Small shared UI bits: the optimistic-mutation saving indicator (suite UX
// invariant #2 — act immediately, persist async, revert + surface on failure),
// agent labels (profile-resolved names), mode badges, and the public-access flag.

import { useEffect, useId, useRef, useState } from "react";
import { publicFetchFor, useSession } from "../auth/SessionContext.js";
import type { WacMode } from "../lib/acl.js";
import { AUTHENTICATED_AGENT, PUBLIC_AGENT } from "../lib/grants.js";
import type { SolidFetch } from "../lib/http.js";
import { resolveAgentDisplay } from "../lib/profile.js";

/** Horizontal tabs with a single tab stop and automatic activation. */
export function useTabs<T extends string>(
  label: string,
  tabs: readonly (readonly [T, string])[],
  selected: T,
  onSelect: (key: T) => void,
) {
  const id = useId();
  const buttons = useRef(new Map<T, HTMLButtonElement>());
  const tabList = (
    <div role="tablist" aria-label={label}>
      {tabs.map(([key, title], index) => (
        <button
          type="button"
          key={key}
          id={`${id}-${key}`}
          ref={(node) => {
            if (node) buttons.current.set(key, node);
            else buttons.current.delete(key);
          }}
          role="tab"
          aria-selected={selected === key}
          aria-controls={id}
          tabIndex={selected === key ? 0 : -1}
          onClick={() => onSelect(key)}
          onKeyDown={(event) => {
            if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            let next: number;
            switch (event.key) {
              case "ArrowLeft":
                next = (index + tabs.length - 1) % tabs.length;
                break;
              case "ArrowRight":
                next = (index + 1) % tabs.length;
                break;
              case "Home":
                next = 0;
                break;
              case "End":
                next = tabs.length - 1;
                break;
              default:
                return;
            }
            event.preventDefault();
            const target = tabs[next];
            if (target) {
              onSelect(target[0]);
              buttons.current.get(target[0])?.focus();
            }
          }}
        >
          {title}
        </button>
      ))}
    </div>
  );
  return {
    tabList,
    panelProps: { id, role: "tabpanel", "aria-labelledby": `${id}-${selected}`, tabIndex: 0 },
  };
}

export type SavingState = "idle" | "saving" | "saved" | "error";

/** Non-blocking Saving…/Saved/Failed indicator driven by a SavingState. */
export function SavingIndicator({ state, error }: { state: SavingState; error?: string | null }) {
  if (state === "idle") return null;
  return (
    <span
      role="status"
      aria-live="polite"
      className={`saving-indicator saving-${state}`}
      data-testid="saving-indicator"
    >
      {state === "saving" ? "Saving…" : state === "saved" ? "Saved" : (error ?? "Failed to save")}
    </span>
  );
}

/**
 * Run an optimistic mutation: `apply` updates local state immediately,
 * `persist` writes to the pod, `revert` undoes on failure. Exposes the saving
 * state for the indicator.
 */
export function useOptimistic(): {
  state: SavingState;
  error: string | null;
  run: (mutation: {
    apply: () => void;
    persist: () => Promise<void>;
    revert: () => void;
  }) => Promise<boolean>;
} {
  const [state, setState] = useState<SavingState>("idle");
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(0);

  useEffect(() => {
    if (state !== "saved") return;
    const timer = setTimeout(() => setState("idle"), 2000);
    return () => clearTimeout(timer);
  }, [state]);

  const run = async (mutation: {
    apply: () => void;
    persist: () => Promise<void>;
    revert: () => void;
  }): Promise<boolean> => {
    mutation.apply();
    if (pending.current === 0) {
      setState("saving");
      setError(null);
    }
    pending.current++;
    try {
      await mutation.persist();
      // A failure in an overlapping write must remain visible.
      if (pending.current === 1) {
        setState((previous) => (previous === "error" ? previous : "saved"));
      }
      return true;
    } catch (e) {
      mutation.revert();
      setState("error");
      setError(e instanceof Error ? e.message : "The change could not be saved.");
      return false;
    } finally {
      pending.current--;
    }
  };

  return { state, error, run };
}

/** A human label for an agent line (public/authenticated sentinels + WebIDs). */
export function AgentLabel({ agent, showHost = false }: { agent: string; showHost?: boolean }) {
  const session = useSession();
  const fetchFn = publicFetchFor(session);
  const sessionWebId = session.webId;
  const [display, setDisplay] = useState<{
    agent: string;
    fetchFn: SolidFetch;
    sessionWebId: string;
    name: string;
  } | null>(null);
  const name =
    display?.agent === agent && display.fetchFn === fetchFn && display.sessionWebId === sessionWebId
      ? display.name
      : null;
  useEffect(() => {
    if (agent === PUBLIC_AGENT || agent === AUTHENTICATED_AGENT) return;
    const controller = new AbortController();
    resolveAgentDisplay(agent, fetchFn, sessionWebId, controller.signal).then((d) => {
      if (!controller.signal.aborted && d.resolved && d.name !== agent)
        setDisplay({ agent, fetchFn, sessionWebId, name: d.name });
    });
    return () => {
      controller.abort();
    };
  }, [agent, fetchFn, sessionWebId]);

  if (agent === PUBLIC_AGENT) {
    return (
      <span className="agent public-agent" data-testid="public-agent">
        ⚠ Anyone on the web
      </span>
    );
  }
  if (agent === AUTHENTICATED_AGENT) {
    return <span className="agent authenticated-agent">Any logged-in agent</span>;
  }
  // An agent IRI from an ACL or an inbox message need not be one `URL` accepts.
  const host = agentHost(agent);
  return (
    <span className="agent" title={showHost ? host : agent}>
      {name ? <span>{name}</span> : showHost ? host : shortenWebId(agent)}
      {name ? <span className="agent-host"> ({host})</span> : null}
    </span>
  );
}

/** The agent's host, or the IRI itself when it isn't a URL: rendering must never throw. */
export function agentHost(agent: string): string {
  try {
    return new URL(agent).host || agent;
  } catch {
    return agent;
  }
}

export function shortenWebId(webId: string): string {
  try {
    const u = new URL(webId);
    return u.hostname + (u.hash ? u.hash : "");
  } catch {
    return webId;
  }
}

export function ModeBadges({ modes }: { modes: readonly WacMode[] }) {
  return (
    <span className="mode-badges">
      {modes.map((m) => (
        <span key={m} className={`mode-badge mode-${m.toLowerCase()}`}>
          {m}
        </span>
      ))}
    </span>
  );
}

/** Path-ish label for a resource within the storage. */
export function resourceLabel(url: string, storageRoot: string | null): string {
  if (storageRoot && url.startsWith(storageRoot)) {
    const rest = url.slice(storageRoot.length);
    return rest === "" ? "/ (whole pod)" : `/${rest}`;
  }
  return url;
}
