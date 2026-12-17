// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";
import { Button, Toaster } from "@jeswr/suite-ui";
import { type ComponentType, Fragment, type ReactNode, Suspense } from "react";
import { NativeOfflineNotice, nativeTarget } from "@/components/native-offline-notice";
import { type PodSession, PodSessionProvider } from "@/lib/session/pod-session";
import { AppSessionGuard, PodSessionGate, useAppShell } from "./app-frame";

interface AppSessionProps {
  name: string;
  className: string;
  signedOut?: ReactNode;
  retry?: boolean;
  suspense?: boolean;
  boundary?: ComponentType<{ children: ReactNode }>;
  children: (session: PodSession) => ReactNode;
}

/** The one session switch is PodSessionGate (#620 F1); this adds the shared app copy. */
function SessionGate({ name, className, signedOut, retry, children }: AppSessionProps) {
  const shell = useAppShell();
  return (
    <PodSessionGate
      loading={
        <div className={className} role="status">
          Opening your {name}…
        </div>
      }
      signedOut={
        <div className={className} role="status">
          <h1>Sign in to open your {name}</h1>
          {/* Under the shell a signed-out page is not a preview: offer the way back in (#620 F13).
              The native app signs in on its own /signin, so its entry is no dead end (sst-94cf). */}
          {shell || nativeTarget() ? (
            <>
              <NativeOfflineNotice live={false} />
              <p>
                <a href="/signin">Sign in</a>
              </p>
            </>
          ) : (
            signedOut
          )}
        </div>
      }
      error={(_cause, mode) => (
        <div className={className} role="alert">
          <h1>Can't open your {name}</h1>
          <p>
            {mode === "extension"
              ? "This browser couldn't open your pod through the Solid extension."
              : "This browser couldn't open the demo pod's storage."}
          </p>
          {retry && <Button onClick={() => location.reload()}>Retry</Button>}
        </div>
      )}
    >
      {(session) => (
        <Fragment key={JSON.stringify([session.mode, session.webId, session.storageUrl])}>
          {children(session)}
        </Fragment>
      )}
    </PodSessionGate>
  );
}

/** Guard before opening a pod; preserve each app's preview states and provider lifetime. */
export function AppSession({ boundary: Boundary = Fragment, suspense, ...props }: AppSessionProps) {
  const gate = <SessionGate {...props} />;
  return (
    <AppSessionGuard>
      <PodSessionProvider>
        <Boundary>
          {suspense ? (
            <Suspense
              fallback={
                <div className={props.className} role="status">
                  Opening your {props.name}…
                </div>
              }
            >
              {gate}
            </Suspense>
          ) : (
            gate
          )}
          {/* The session's default region: an app that mounts its own Toaster outranks it. */}
          <Toaster fallback position="bottom-center" />
        </Boundary>
      </PodSessionProvider>
    </AppSessionGuard>
  );
}
