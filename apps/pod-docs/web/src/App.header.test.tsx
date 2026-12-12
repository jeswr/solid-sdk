// AUTHORED-BY GPT-6.1 Sol
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { SessionProvider } from "@jeswr/app-session/react";
import { describeSessionHeader } from "@jeswr/app-session/testing";
import { ThemeProvider } from "@jeswr/app-shell";
import { act, render } from "@testing-library/react";
import { vi } from "vitest";
import { App } from "./App";

vi.mock("./CollectionBrowser", () => ({ CollectionBrowser: () => <div data-testid="browser" /> }));
// Keep the gate's host-renderer contract observable without Lit's node export limitations.
vi.mock("@jeswr/solid-elements/react", () => ({
  Loading: ({ label }: { label: string }) => (
    <span role="status" data-testid="loading">
      {label}
    </span>
  ),
}));

describeSessionHeader({
  appName: "Pod Docs",
  loginName: "Pod Docs",
  act,
  renderApp: (props) =>
    render(
      <SessionProvider {...props}>
        <ThemeProvider>
          <App />
        </ThemeProvider>
      </SessionProvider>,
    ),
});
