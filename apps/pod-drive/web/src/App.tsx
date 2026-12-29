// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2 (per-account FileBrowser key)

import { EnvLoginScreen, SessionGate, useSession } from "@jeswr/app-session/react";
import { AppFrame, ErrorBoundary } from "@jeswr/app-shell";
import { FileBrowser } from "@jeswr/pod-drive/ui";
import { Loading } from "@jeswr/solid-elements/react";

export function App() {
  const { webId } = useSession();
  return (
    <ErrorBoundary resetKey={webId}>
      <AppContent />
    </ErrorBoundary>
  );
}

function AppContent() {
  const { logout, fetch } = useSession();
  return (
    <SessionGate
      appName="Pod Drive"
      login={<EnvLoginScreen appName="Drive" env={import.meta.env} />}
      renderLoading={(label) => <Loading label={label} />}
    >
      {({ session }) => (
        <AppFrame
          appName="Pod Drive"
          feedback={{ repo: "jeswr/pod-drive", appVersion: __APP_VERSION__ }}
          session={session}
          onSignOut={logout}
          storageNote={{ product: "Drive", kind: "files" }}
        >
          <main className="app-main">
            {/* Keyed like the sibling apps: the browser holds per-account state (current
                folder, listing, selection) that must never carry over to another account,
                even if the session were ever replaced without a signed-out step. */}
            <FileBrowser
              key={JSON.stringify([session.webId, session.podRoot])}
              rootUrl={session.podRoot}
              fetch={fetch}
              title="Your files"
            />
          </main>
        </AppFrame>
      )}
    </SessionGate>
  );
}
