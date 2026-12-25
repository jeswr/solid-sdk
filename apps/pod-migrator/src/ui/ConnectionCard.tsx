// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY GPT-6.1 Sol
// AUTHORED-BY Codex GPT-6

import { LoginScreen, SessionProvider, useSession } from "@jeswr/app-session/react";
import { AccountMenu } from "@jeswr/app-shell";
import { KNOWN_PROVIDERS } from "@jeswr/pod-auth/directory";
import { useEffect } from "react";
import type { ConnectionState, PodConnection } from "../auth/connections.js";
import { legacyCredentials } from "../auth/pod-auth.js";

/** Most people come from PodSpaces, and solidcommunity.net is a service they can move to. */
const firstProvider = {
  source: { issuer: "https://login.inrupt.com/", name: "Inrupt PodSpaces" },
  target: { issuer: "https://solidcommunity.net/", name: "solidcommunity.net" },
};
/** Where someone who has no new pod yet can get one. */
const newPodPages = KNOWN_PROVIDERS.filter(
  ({ id, signUpUrl }) => signUpUrl !== undefined && id !== "inrupt",
);

export function ConnectionCard({
  connection,
  state,
  side,
  disabled,
  later = false,
  hidden = false,
}: {
  connection: PodConnection;
  state: ConnectionState;
  side: "source" | "target";
  disabled: boolean;
  /** This account is for the next step, so its sign-in form is not shown yet. */
  later?: boolean;
  /** Hides the card but keeps its sign-in window, which a long run may need again. */
  hidden?: boolean;
}) {
  return (
    // One grid cell: the session provider also renders its sign-in window element.
    <div className="connection-slot">
      <SessionProvider
        getPodAuth={connection.getPodAuth}
        appName="Pod Migrator"
        dev={import.meta.env.DEV}
        legacyCredentials={legacyCredentials[connection.id]}
      >
        <ConnectionContent
          connection={connection}
          state={state}
          side={side}
          disabled={disabled}
          later={later}
          hidden={hidden}
        />
      </SessionProvider>
    </div>
  );
}

function ConnectionContent({
  connection,
  state,
  side,
  disabled,
  later = false,
  hidden = false,
}: {
  connection: PodConnection;
  state: ConnectionState;
  side: "source" | "target";
  disabled: boolean;
  /** This account is for the next step, so its sign-in form is not shown yet. */
  later?: boolean;
  /** Hides the card but keeps its sign-in window, which a long run may need again. */
  hidden?: boolean;
}) {
  const session = useSession();
  useEffect(() => {
    void connection.updateSession(session);
  }, [connection, session]);
  const title = side === "source" ? "Move from" : "Move to";
  const home = import.meta.env.VITE_HOME_IDP;
  const pending = state.status === "restoring" || state.status === "loading";
  return (
    <section
      className={`connection-card ${state.root ? "is-connected" : ""}`}
      aria-label={side === "source" ? "Your old pod" : "Your new pod"}
      hidden={hidden}
    >
      <div className="card-top">
        <span className="eyebrow">{title}</span>
        <span className={`badge ${state.root ? "connected" : ""}`}>
          {state.root ? "Connected" : pending ? "Connecting…" : "Not connected"}
        </span>
      </div>
      <h3>{side === "source" ? "Your old pod" : "Your new pod"}</h3>
      {state.webId && (
        <>
          <div className="account-line">
            <span className="muted">Account address (WebID)</span>
            <div className="account-menu-wrap" inert={disabled}>
              <AccountMenu
                webId={state.webId}
                displayName={side === "source" ? "Old account" : "New account"}
                onSignOut={() => {
                  void connection.logout();
                }}
              />
            </div>
          </div>
          <p className="identity">{state.webId}</p>
        </>
      )}
      {state.roots.length > 1 && (
        <label className="field">
          {side === "source"
            ? "This account has more than one pod. Choose the one to move."
            : "This account has more than one pod. Choose where your files go."}
          <select
            value={state.root ?? ""}
            disabled={disabled || pending}
            onChange={(event) => {
              void connection.selectStorage(event.target.value);
            }}
          >
            <option value="" disabled>
              Choose a pod
            </option>
            {state.roots.map((root) => (
              <option value={root} key={root}>
                {root}
              </option>
            ))}
          </select>
        </label>
      )}
      {state.root && (
        <div className="storage-location">
          <span className="muted">Pod address</span>
          <p>{state.root}</p>
          <details>
            <summary>Details</summary>
            <p>This software checks who can open files in your pod.</p>
            <p className="muted">
              Software of the server:{" "}
              {state.implementation === "ess"
                ? "Enterprise Solid Server (ESS)"
                : state.implementation === "css"
                  ? "Community Solid Server (CSS)"
                  : state.implementation === "nss"
                    ? "Node Solid Server (NSS)"
                    : "the server does not say"}
            </p>
          </details>
        </div>
      )}
      {state.root &&
        side === "target" &&
        state.accessSystem === "acp" &&
        state.implementation !== "css" &&
        state.implementation !== "ess" && (
          <div className="notice" role="status">
            <p>
              <strong>This app can’t move files into this pod.</strong> It could not find out which
              software runs it, so it can’t be sure that your files would stay private. Choose
              another pod.
            </p>
            <details>
              <summary>Details</summary>
              <p>
                The pod uses Access Control Policies (ACP), which servers apply in different ways.
                The provider can help by exposing the X-Powered-By response header through CORS.
              </p>
            </details>
          </div>
        )}
      {state.error && (
        <p className="notice error" role="alert">
          {state.error}
        </p>
      )}
      {pending && (
        <p role="status">
          {state.status === "restoring" ? "Restoring your sign-in…" : "Connecting to your account…"}
        </p>
      )}
      {!state.webId && later && !pending && (
        <p className="muted">You’ll sign in to this account in the next step.</p>
      )}
      {!state.webId && later && session.error && (
        <p className="notice error" role="alert">
          {session.error}
        </p>
      )}
      {!state.webId && !later && (session.ready || session.startupFailed) && (
        <fieldset className="connection-sign-in" disabled={disabled}>
          {side === "target" && newPodPages.length > 0 && (
            <p className="notice">
              <strong>No new pod yet?</strong> Create an account at{" "}
              {newPodPages.map(({ id, name, signUpUrl }, index) => (
                <span key={id}>
                  {index > 0 && " or "}
                  <a href={signUpUrl} target="_blank" rel="noopener noreferrer">
                    {name}
                  </a>
                </span>
              ))}{" "}
              or any other Solid service. Then come back to this page and sign in with it.
            </p>
          )}
          <legend className="sr-only">{side === "source" ? "Old pod" : "New pod"} sign-in</legend>
          <LoginScreen
            appName={
              side === "source"
                ? "Pod Migrator with your old pod"
                : "Pod Migrator with your new pod"
            }
            knownProviders={import.meta.env.VITE_KNOWN_PROVIDERS}
            homeIdp={home || firstProvider[side].issuer}
            homeIdpName={home ? import.meta.env.VITE_HOME_IDP_NAME : firstProvider[side].name}
            dev={import.meta.env.DEV}
          />
        </fieldset>
      )}
      {state.webId && !pending && !state.root && state.status === "error" && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            void connection.readProfile();
          }}
        >
          Try again
        </button>
      )}
      <p className="connection-footnote">
        {side === "source"
          ? "Nothing is deleted or changed in your old pod."
          : "You see the whole plan before anything is copied."}
      </p>
    </section>
  );
}
