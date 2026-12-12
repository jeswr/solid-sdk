// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { act, cleanup, render } from "@testing-library/react";
import { afterEach } from "vitest";
import { EnvLoginScreen, SessionGate, SessionProvider, useSession } from "../src/react.js";
import { describeSessionHeader } from "../src/testing.js";

afterEach(cleanup);

// Exercise the contract without depending on app-shell or a particular application.
function Host() {
  const { logout } = useSession();
  return (
    <SessionGate
      appName="Test Host"
      login={
        <EnvLoginScreen
          appName="Example"
          env={{
            VITE_HOME_IDP: process.env.VITE_HOME_IDP,
            VITE_HOME_IDP_NAME: process.env.VITE_HOME_IDP_NAME,
          }}
        />
      }
      renderLoading={(label) => (
        <span data-testid="loading" role="status">
          {label}
        </span>
      )}
    >
      <header>
        <span className="app-brand">Test Host</span>
        <button type="button">Feedback</button>
        {document.documentElement.hasAttribute("data-solid-extension") ? (
          <button type="button" onClick={logout}>
            Sign out
          </button>
        ) : (
          <button type="button">Account menu</button>
        )}
      </header>
      <main data-testid="browser" />
    </SessionGate>
  );
}

describeSessionHeader({
  appName: "Test Host",
  loginName: "Example",
  act,
  renderApp: (props) =>
    render(
      <SessionProvider {...props}>
        <Host />
      </SessionProvider>,
    ),
});
