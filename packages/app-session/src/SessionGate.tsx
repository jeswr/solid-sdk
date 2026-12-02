// AUTHORED-BY GPT-6.1 Sol
// AUTHORED-BY Claude Fable 5.2 (loading status announced; neutral startup label)
import type { ReactNode } from "react";
import { useSession } from "./SessionProvider.js";
import type { DerivedSession } from "./session-derivation.js";

/** The narrowed identity handed to render-function children. */
export interface SignedInSession {
  webId: string;
  session: DerivedSession;
}

export interface SessionGateProps {
  /** Heading on the loading card. */
  appName: string;
  /** Configured sign-in screen, shown once startup settles without a session. */
  login: ReactNode;
  /**
   * Application content, mounted only when both identity and profile are present. A function
   * receives the non-null WebID and session, so callers need no second null check.
   */
  children: ReactNode | ((signedIn: SignedInSession) => ReactNode);
  /** Replace the default live status text, for example with a loading spinner. */
  renderLoading?: (label: string) => ReactNode;
}

/** Present session startup, sign-in and signed-in content without changing authentication. */
export function SessionGate({ appName, login, children, renderLoading }: SessionGateProps) {
  const { webId, session, restoringSession, ready, error } = useSession();
  if (!webId || !session) {
    if (restoringSession || (!ready && !error) || (webId && !session)) {
      // No account exists yet while startup (or a retry of it) is still running.
      const label = restoringSession
        ? "Restoring your session…"
        : webId
          ? "Loading your account…"
          : "Starting sign-in…";
      // No `aria-busy` here: assistive technology may hold back a live status inside a busy region.
      return (
        <main className="login-screen" data-loading="true">
          <section className="login-card">
            <h1>{appName}</h1>
            <p className="login-sub">
              {renderLoading ? renderLoading(label) : <span role="status">{label}</span>}
            </p>
          </section>
        </main>
      );
    }
    return login;
  }
  return typeof children === "function" ? children({ webId, session }) : children;
}
