// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { ConnectionState } from "../../src/auth/connections.js";
import { ConnectionCard } from "../../src/ui/ConnectionCard.js";
import { PlanReport } from "../../src/ui/Report.js";
import {
  connectionFor,
  fakeAuth,
  fakeConnections,
  samplePlan,
  sessionFor,
  sourceRoot,
  sourceWebId,
} from "./fixtures.js";

afterEach(cleanup);
const connected: ConnectionState = {
  status: "connected",
  root: sourceRoot,
  roots: [sourceRoot],
  webId: sourceWebId,
  implementation: undefined,
  accessSystem: "acp",
  error: null,
};

describe("server identity on connection cards", () => {
  it.each([
    ["css", "Community Solid Server (CSS)"],
    ["ess", "Enterprise Solid Server (ESS)"],
    ["nss", "Node Solid Server (NSS)"],
    [undefined, "the server does not say"],
  ] as const)("shows %s on both connection roles", (implementation, label) => {
    for (const side of ["source", "target"] as const) {
      const view = render(
        <ConnectionCard
          connection={fakeConnections()[0]}
          state={{ ...connected, implementation }}
          side={side}
          disabled={false}
        />,
      );
      // For support only, so it is folded away.
      expect(screen.getByText("Account address (WebID)")).toBeVisible();
      expect(screen.getByText(/This software checks who can open files/)).not.toBeVisible();
      expect(screen.getByText(`Software of the server: ${label}`)).not.toBeVisible();
      view.unmount();
    }
  });

  it.each([
    ["target", "acp", undefined, true],
    ["target", "acp", "nss", true],
    ["target", "acp", "css", false],
    ["target", "acp", "ess", false],
    ["source", "acp", undefined, false],
    ["target", "wac", undefined, false],
  ] as const)("explains an unestablished ACP target (%s, %s, %s)", (side, accessSystem, implementation, blocked) => {
    render(
      <ConnectionCard
        connection={fakeConnections()[0]}
        state={{ ...connected, accessSystem, implementation }}
        side={side}
        disabled={false}
      />,
    );
    const notice = screen.queryByRole("status");
    if (blocked) {
      expect(notice).toBeVisible();
      expect(notice).toHaveTextContent(/can’t move files into this pod/);
      expect(notice).toHaveTextContent(/Choose another pod/);
      expect(within(notice as HTMLElement).getByText(/X-Powered-By/)).not.toBeVisible();
    } else expect(notice).not.toBeInTheDocument();
  });

  it("shows the sign-in form only once this account's step is reached", async () => {
    const connection = connectionFor("target", fakeAuth(null));
    const state = {
      ...connected,
      status: "signed-out",
      root: null,
      roots: [],
      webId: null,
    } as const;
    const card = (later: boolean) => (
      <ConnectionCard
        connection={connection}
        state={{ ...state, roots: [] }}
        side="target"
        disabled={false}
        later={later}
      />
    );
    const view = render(card(true));
    expect(screen.getByText(/sign in to this account in the next step/)).toBeVisible();
    view.rerender(card(false));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Account ID" })).toBeVisible());
    expect(screen.queryByText(/in the next step/)).not.toBeInTheDocument();
  });

  it("says when signing out failed, also before this account's step", async () => {
    const auth = fakeAuth();
    auth.logout.mockRejectedValue(new Error("offline"));
    const connection = connectionFor("target", auth);
    render(
      <ConnectionCard
        connection={connection}
        state={{ ...connected, status: "signed-out", root: null, roots: [], webId: null }}
        side="target"
        disabled={false}
        later
      />,
    );
    await waitFor(() => expect(auth.restore).toHaveBeenCalled());
    await act(async () => connection.logout().catch(() => {}));
    expect(await screen.findByRole("alert")).toBeVisible();
  });

  it("says which pod to choose when the account has several", () => {
    const roots = [sourceRoot, "https://storage.example/second/"];
    render(
      <ConnectionCard
        connection={fakeConnections()[0]}
        state={{ ...connected, status: "choose-storage", root: null, roots }}
        side="source"
        disabled={false}
      />,
    );
    expect(
      screen.getByRole("combobox", { name: /more than one pod\. Choose the one to move/ }),
    ).toBeVisible();
  });

  it("explains an account that names no pod, and lets the person try again", async () => {
    const auth = fakeAuth();
    auth.publicFetch.mockImplementation(
      async () => new Response("", { headers: { "content-type": "text/turtle" } }),
    );
    const identity = await auth.identity();
    auth.identity.mockResolvedValue(identity && { ...identity, storages: [] });
    const connection = connectionFor("source", auth);
    await connection.updateSession(sessionFor(auth));
    render(
      <ConnectionCard
        connection={connection}
        state={connection.snapshot()}
        side="source"
        disabled={false}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(/doesn’t say where your pod is/);
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
  });

  it.each([
    ["source", "Inrupt PodSpaces"],
    ["target", "solidcommunity.net"],
  ] as const)("offers the likely service first (%s), and a way to get a new pod", async (side, first) => {
    const connection = connectionFor(side, fakeAuth(null));
    render(
      <ConnectionCard
        connection={connection}
        state={{ ...connected, status: "signed-out", root: null, roots: [], webId: null }}
        side={side}
        disabled={false}
      />,
    );
    const providers = await screen.findByRole("list", { name: /provider/i });
    expect(within(providers).getAllByRole("button")[0]).toHaveTextContent(first);
    const page = screen.queryByRole("link", { name: "solidcommunity.net" });
    if (side === "target")
      expect(page).toHaveAttribute(
        "href",
        "https://solidcommunity.net/.account/login/password/register/",
      );
    else expect(page).not.toBeInTheDocument();
  });

  it("keeps an unknown-target plan actionable and offers no writable resolution", () => {
    render(
      <PlanReport
        plan={{
          ...samplePlan,
          targetSystem: "unknown",
          report: [
            {
              id: "unknown",
              kind: "acl-system-unknown",
              severity: "needs-decision",
              resourceUrl: sourceRoot,
              title: "Unrecognized target",
              explanation: "The ACP implementation could not be confirmed.",
              options: [{ id: "abort", label: "Stop migration", description: "No writes." }],
              recommended: "abort",
            },
          ],
        }}
        sourceRoot={sourceRoot}
        resolutions={{}}
        onChange={() => {}}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(/Go back and choose another pod/);
    expect(screen.getAllByRole("radio")).toHaveLength(1);
    expect(screen.getByRole("radio", { name: /Stop the move/ })).toBeVisible();
  });
});
