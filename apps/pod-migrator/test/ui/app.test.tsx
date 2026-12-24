// AUTHORED-BY GPT-6.1 Sol
// AUTHORED-BY Codex GPT-6
// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../src/App.js";
import {
  createPodHttp,
  executeMigration,
  finalizePlan,
  planMigration,
} from "../../src/engine/index.js";
import { fakeConnections, profileTurtle, samplePlan, sourceRoot, targetRoot } from "./fixtures.js";

vi.mock("../../src/engine/index.js", () => ({
  createPodHttp: vi.fn(({ root }) => ({ root })),
  planMigration: vi.fn(),
  finalizePlan: vi.fn((plan, resolutions) => ({ plan, resolutions })),
  executeMigration: vi.fn(),
}));

const result = {
  copied: [`${targetRoot}notes.txt`],
  skipped: [],
  failed: [],
  aclWritten: [`${targetRoot}.acr`],
  verified: true,
  cancelled: false,
  log: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  localStorage.clear();
  vi.mocked(planMigration).mockResolvedValue(structuredClone(samplePlan));
  vi.mocked(executeMigration).mockResolvedValue(structuredClone(result));
  vi.mocked(finalizePlan).mockImplementation((plan, resolutions) => ({ plan, resolutions }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

async function options() {
  const connections = fakeConnections();
  render(<App connections={connections} />);
  const source = screen.getByRole("button", { name: /Continue to target/ });
  await waitFor(() => expect(source).toBeEnabled());
  fireEvent.click(source);
  const target = screen.getByRole("button", { name: /Continue to options/ });
  await waitFor(() => expect(target).toBeEnabled());
  fireEvent.click(target);
  return connections;
}

async function review() {
  const connections = await options();
  fireEvent.click(screen.getByRole("button", { name: /Create migration plan/ }));
  await screen.findByRole("button", { name: "Start migration" });
  return connections;
}

function chooseAll() {
  for (const radio of screen.getAllByRole("radio", { name: /Leave out the group/ }))
    fireEvent.click(radio);
}
function accept() {
  fireEvent.click(screen.getByRole("checkbox", { name: /I have reviewed the destination/ }));
}

describe("review gating", () => {
  it("keeps the brand link inside the configured deployment path", async () => {
    vi.stubEnv("BASE_URL", "/solid-sdk/pod-migrator/");
    await options();
    expect(screen.getByRole("link", { name: "Pod Migrator" })).toHaveAttribute(
      "href",
      "/solid-sdk/pod-migrator/",
    );
  });

  it("passes the detected implementations with both physical sessions, including after swapping", async () => {
    const essRoot = "https://storage.inrupt.com/bob/";
    const connections = fakeConnections();
    vi.spyOn(connections[1], "publicFetch").mockImplementation(
      async () =>
        new Response(profileTurtle.replace(`<${targetRoot}>`, `<${essRoot}>`), {
          headers: { "content-type": "text/turtle" },
        }),
    );
    render(<App connections={connections} />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Continue to target/ })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: /Continue to target/ }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Continue to options/ })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: /Continue to options/ }));
    expect(
      within(screen.getByRole("region", { name: "source connection" })).getByText(
        "Community Solid Server (CSS)",
      ),
    ).toBeVisible();
    expect(
      within(screen.getByRole("region", { name: "target connection" })).getByText(
        "Enterprise Solid Server (ESS)",
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /Create migration plan/ }));
    await screen.findByRole("button", { name: "Start migration" });
    expect(planMigration).toHaveBeenLastCalledWith(
      expect.objectContaining({
        source: expect.objectContaining({ root: sourceRoot, implementation: "css" }),
        target: expect.objectContaining({ root: essRoot, implementation: "ess" }),
      }),
    );
    expect(createPodHttp).toHaveBeenCalledWith({
      root: sourceRoot,
      fetch: connections[0].publicFetch,
    });
    expect(createPodHttp).toHaveBeenCalledWith({ root: sourceRoot, fetch: connections[0].fetch });
    expect(createPodHttp).toHaveBeenCalledWith({ root: essRoot, fetch: connections[1].fetch });
    fireEvent.click(screen.getByRole("button", { name: "Back to options" }));
    fireEvent.click(screen.getByRole("button", { name: /Swap old and new pod/ }));
    fireEvent.click(screen.getByRole("button", { name: /Create migration plan/ }));
    await screen.findByRole("button", { name: "Start migration" });
    expect(planMigration).toHaveBeenLastCalledWith(
      expect.objectContaining({
        source: expect.objectContaining({ root: essRoot, implementation: "ess" }),
        target: expect.objectContaining({ root: sourceRoot, implementation: "css" }),
      }),
    );
    expect(createPodHttp).toHaveBeenCalledWith({
      root: essRoot,
      fetch: connections[1].publicFetch,
    });
  });
  it("requires both connections before proceeding", async () => {
    const connections = fakeConnections();
    vi.spyOn(connections[0], "updateSession").mockResolvedValue();
    vi.spyOn(connections[1], "updateSession").mockResolvedValue();
    render(<App connections={connections} />);
    expect(screen.getByRole("button", { name: /Continue to target/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Swap old and new pod/ })).toBeDisabled();
    expect(planMigration).not.toHaveBeenCalled();
  });

  it("needs every choice, then a confirmation that a changed choice clears", async () => {
    await review();
    const good = within(screen.getByRole("region", { name: "Good to know" }));
    expect(good.getByText("Your old account keeps its access to the copies")).toBeVisible();
    const choice = screen.getByRole("radio", { name: /Leave out the group/ });
    const start = screen.getByRole("button", { name: "Start migration" });
    const confirm = screen.getByRole("checkbox", { name: /I have reviewed/ });
    expect(choice).not.toBeChecked();
    expect(start).toBeDisabled();
    expect(confirm).toBeDisabled();
    fireEvent.click(choice);
    expect(start).toBeDisabled();
    accept();
    expect(start).toBeEnabled();
    fireEvent.click(screen.getByRole("radio", { name: /Stop the migration/ }));
    fireEvent.click(choice);
    expect(confirm).not.toBeChecked();
    expect(start).toBeDisabled();
    expect(executeMigration).not.toHaveBeenCalled();
  });

  it("shows the abort state and never finalizes or writes", async () => {
    await review();
    chooseAll();
    const abort = screen.getAllByRole("radio", { name: /Stop the migration/ })[0];
    if (abort) fireEvent.click(abort);
    expect(screen.getByText("Migration will not run.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Start migration" })).toBeDisabled();
    expect(finalizePlan).not.toHaveBeenCalled();
    expect(executeMigration).not.toHaveBeenCalled();
  });

  it("asks once for items that offer the same choices, and lets one of them differ", async () => {
    await review();
    expect(screen.getAllByRole("radio", { name: /Leave out the group/ })).toHaveLength(1);
    expect(screen.getByText("friends/, colleagues/")).toBeVisible();
    fireEvent.click(screen.getByText("Choose one by one (2)"));
    const one = await screen.findByRole("combobox", { name: "Choice 2: colleagues/" });
    fireEvent.change(one, { target: { value: "skip" } });
    expect(screen.getByRole("radio", { name: /Leave out the group/ })).not.toBeChecked();
    expect(screen.getByText("1 item still needs your choice.")).toBeVisible();
    fireEvent.change(screen.getByRole("combobox", { name: "Choice 1: friends/" }), {
      target: { value: "abort" },
    });
    expect(screen.getByText("Migration will not run.")).toBeVisible();
    expect(screen.getByText(/You made different choices/)).toBeVisible();
    fireEvent.click(screen.getByRole("radio", { name: /Leave out the group/ }));
    accept();
    expect(screen.getByRole("button", { name: "Start migration" })).toBeEnabled();
    expect(screen.getAllByText(/The destination cannot follow this group/)).toHaveLength(2);
    expect(screen.getAllByText(/View original permission rule/)).toHaveLength(2);
  });

  it("swaps credentials and roots together, persists direction, and resets destination options", async () => {
    const connections = await options();
    fireEvent.click(screen.getByRole("checkbox", { name: /Update links/ }));
    fireEvent.click(screen.getByRole("button", { name: /Swap old and new pod/ }));
    expect(screen.getByRole("checkbox", { name: /Update links/ })).not.toBeChecked();
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "Folder in your new pod" })).toHaveValue(
        sourceRoot,
      ),
    );
    expect(
      within(screen.getByRole("region", { name: "source connection" })).getByText(targetRoot),
    ).toBeVisible();
    expect(
      within(screen.getByRole("region", { name: "target connection" })).getByText(sourceRoot),
    ).toBeVisible();
    expect(sessionStorage.getItem("pod-migrator:swapped:v1")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /Create migration plan/ }));
    await screen.findByRole("button", { name: "Start migration" });
    expect(planMigration).toHaveBeenCalledWith(
      expect.objectContaining({
        source: expect.objectContaining({
          root: targetRoot,
          ownerWebId: connections[1].snapshot().webId,
        }),
        target: expect.objectContaining({
          root: sourceRoot,
          ownerWebId: connections[0].snapshot().webId,
        }),
        targetContainer: sourceRoot,
        rewriteIris: false,
      }),
    );
  });

  it("keeps items with different options as separate questions", async () => {
    const plan = structuredClone(samplePlan);
    const sibling = plan.report.find((item) => item.id === "colleagues");
    if (!sibling) throw new Error("Missing fixture");
    sibling.options = sibling.options.filter((option) => option.id !== "skip");
    vi.mocked(planMigration).mockResolvedValue(plan);
    await review();
    fireEvent.click(screen.getByRole("radio", { name: /Leave out the group/ }));
    expect(screen.getByRole("button", { name: "Start migration" })).toBeDisabled();
    expect(screen.getByText("1 item still needs your choice.")).toBeVisible();
  });

  it("invalidates reviewed choices when options change", async () => {
    await review();
    chooseAll();
    fireEvent.click(screen.getByRole("button", { name: "Back to options" }));
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /Create migration plan/ }));
    await screen.findByRole("button", { name: "Start migration" });
    expect(screen.getByRole("button", { name: "Start migration" })).toBeDisabled();
    expect(planMigration).toHaveBeenLastCalledWith(expect.objectContaining({ rewriteIris: true }));
  });

  it.each([
    "https://storage.example/bob-evil/",
    "https://storage.example/alice/",
    "https://evil.example/",
    "https://storage.example/bob/%2fprivate/",
    "https://storage.example/bob/no-slash",
    "https://storage.example/bob/?query=1",
  ])("refuses destination %s before planning", async (url) => {
    await options();
    fireEvent.change(screen.getByRole("textbox", { name: "Folder in your new pod" }), {
      target: { value: url },
    });
    expect(screen.getByRole("button", { name: /Create migration plan/ })).toBeDisabled();
    expect(planMigration).not.toHaveBeenCalled();
  });
});

describe("running and results", () => {
  it("does not call a run that copied nothing a success", async () => {
    vi.mocked(executeMigration).mockResolvedValue({ ...result, copied: [] });
    await review();
    chooseAll();
    accept();
    fireEvent.click(screen.getByRole("button", { name: "Start migration" }));
    await screen.findByRole("heading", { name: "No files were copied" });
    expect(screen.getByText(/Do not delete the old pod/)).toBeVisible();
  });

  it("keeps the sign-in windows usable while the cards are away", async () => {
    await review();
    expect(screen.queryByRole("region", { name: "source connection" })).not.toBeInTheDocument();
    for (const flow of screen.getAllByTestId("solid-auth-flow"))
      expect(flow.closest("[hidden]")).toBeNull();
  });

  it("asks before leaving only while a migration runs", async () => {
    let finish: (value: typeof result) => void = () => {};
    vi.mocked(executeMigration).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const leaving = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    await review();
    chooseAll();
    accept();
    expect(leaving()).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Start migration" }));
    expect(leaving()).toBe(true);
    await act(async () => finish(result));
    await screen.findByRole("heading", { name: "Migration finished" });
    expect(leaving()).toBe(false);
  });

  it("keeps the record of a run that an account change ended", async () => {
    let finish: (value: typeof result) => void = () => {};
    vi.mocked(executeMigration).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const connections = await review();
    chooseAll();
    accept();
    fireEvent.click(screen.getByRole("button", { name: "Start migration" }));
    await act(async () => connections[1].logout());
    expect(screen.getByRole("alert")).toHaveTextContent(/stopped because an account signed out/);
    expect(screen.getByText(/Waiting for the last request/)).toBeVisible();
    // The last request is still out: leaving asks, and no other run can write over its record.
    const leaving = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(true);
    expect(screen.queryByText("(cancelled)", { exact: false })).not.toBeInTheDocument();
    expect(vi.mocked(executeMigration).mock.calls[0]?.[1].signal?.aborted).toBe(true);
    await act(async () => finish({ ...result, cancelled: true, verified: false }));
    expect(
      JSON.parse(sessionStorage.getItem("pod-migrator:run-report:v1") ?? "null"),
    ).toMatchObject({ status: "finished", result: { cancelled: true, copied: result.copied } });
    expect(screen.getByText("Migration cancelled")).toBeInTheDocument();
    expect(screen.getByText(/previous run \(cancelled\)/)).toBeVisible();
  });

  it("starts another migration with fresh options for the same connections", async () => {
    await options();
    const folder = `${targetRoot}old/`;
    fireEvent.change(screen.getByRole("textbox", { name: "Folder in your new pod" }), {
      target: { value: folder },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: /Update links/ }));
    fireEvent.click(screen.getByRole("button", { name: /Create migration plan/ }));
    const start = await screen.findByRole("button", { name: "Start migration" });
    expect(planMigration).toHaveBeenCalledWith(
      expect.objectContaining({ targetContainer: folder, rewriteIris: true }),
    );
    chooseAll();
    accept();
    fireEvent.click(start);
    fireEvent.click(await screen.findByRole("button", { name: "Plan another migration" }));
    fireEvent.click(screen.getByRole("button", { name: /Continue to target/ }));
    fireEvent.click(screen.getByRole("button", { name: /Continue to options/ }));
    expect(screen.getByRole("textbox", { name: "Folder in your new pod" })).toHaveValue(targetRoot);
    expect(screen.getByRole("checkbox", { name: /Update links/ })).not.toBeChecked();
  });

  it("finalizes before execution and displays actual counts and verification", async () => {
    await review();
    chooseAll();
    accept();
    fireEvent.click(screen.getByRole("button", { name: "Start migration" }));
    await screen.findByRole("heading", { name: "Migration finished" });
    expect(finalizePlan).toHaveBeenCalledExactlyOnceWith(
      samplePlan,
      { owner: "acknowledge", friends: "skip", colleagues: "skip" },
      [],
    );
    expect(executeMigration).toHaveBeenCalledOnce();
    expect(screen.getByText("Verification passed")).toBeVisible();
    const saved = JSON.parse(sessionStorage.getItem("pod-migrator:run-report:v1") ?? "null");
    expect(saved).toMatchObject({
      status: "finished",
      result: { verified: true, copied: [`${targetRoot}notes.txt`] },
    });
  });

  it("does not execute when the engine refuses finalization", async () => {
    await review();
    chooseAll();
    accept();
    vi.mocked(finalizePlan).mockImplementation(() => {
      throw new Error("Unsafe plan");
    });
    fireEvent.click(screen.getByRole("button", { name: "Start migration" }));
    expect(screen.getByRole("alert")).toHaveTextContent("This plan cannot run safely");
    expect(executeMigration).not.toHaveBeenCalled();
  });

  it("cancels in-flight execution, records progress, and waits for the engine result", async () => {
    let finish: (value: typeof result) => void = () => {};
    vi.mocked(executeMigration).mockImplementation((_plan, opts) => {
      opts.onProgress?.({ phase: "copy", done: 1, total: 2, current: `${targetRoot}notes.txt` });
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    await review();
    chooseAll();
    accept();
    fireEvent.click(screen.getByRole("button", { name: "Start migration" }));
    await screen.findByRole("button", { name: "Cancel migration" });
    expect(screen.getByRole("progressbar")).toHaveAttribute("value", "1");
    expect(sessionStorage.getItem("pod-migrator:run-report:v1")).toContain("Copying your files");
    fireEvent.click(screen.getByRole("button", { name: "Cancel migration" }));
    expect(vi.mocked(executeMigration).mock.calls[0]?.[1].signal?.aborted).toBe(true);
    expect(screen.getByText("Stopping after the current request…")).toBeVisible();
    await act(async () => finish({ ...result, verified: false, cancelled: true }));
    expect(screen.getByRole("heading", { name: "Migration cancelled" })).toBeVisible();
    expect(screen.getByText("Verification has not passed")).toBeVisible();
  });

  it("discards a plan returned after cancellation", async () => {
    let finish: (value: typeof samplePlan) => void = () => {};
    vi.mocked(planMigration).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await options();
    fireEvent.click(screen.getByRole("button", { name: /Create migration plan/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel planning" }));
    await act(async () => finish(samplePlan));
    expect(screen.queryByRole("button", { name: "Start migration" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Create migration plan/ })).toBeVisible();
  });

  it("reports unexpected partial execution as interrupted and never verified", async () => {
    vi.mocked(executeMigration).mockRejectedValue(new Error("network disconnected"));
    await review();
    chooseAll();
    accept();
    fireEvent.click(screen.getByRole("button", { name: "Start migration" }));
    await screen.findByRole("heading", { name: "Migration interrupted" });
    expect(screen.queryByText("Verification passed")).not.toBeInTheDocument();
    expect(screen.getByText(/The last request may have completed/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Download report JSON" })).toBeVisible();
  });

  it("restores an interrupted log after reload without resuming writes", async () => {
    sessionStorage.setItem(
      "pod-migrator:run-report:v1",
      JSON.stringify({
        version: 1,
        status: "running",
        source: { root: sourceRoot },
        target: { root: targetRoot },
        result: null,
        log: [{ at: "2026-10-27T00:00:00Z", message: "Copying your files" }],
      }),
    );
    render(<App connections={fakeConnections()} />);
    fireEvent.click(screen.getByText(/Report from your previous run/));
    expect(screen.getByRole("heading", { name: "Migration interrupted" })).toBeVisible();
    expect(executeMigration).not.toHaveBeenCalled();
  });

  it("ignores malformed saved reports without breaking the sign-in screen", () => {
    sessionStorage.setItem(
      "pod-migrator:run-report:v1",
      JSON.stringify({
        version: 1,
        status: "finished",
        source: { root: sourceRoot },
        target: { root: targetRoot },
        result: { verified: true },
        log: [],
      }),
    );
    render(<App connections={fakeConnections()} />);
    expect(screen.queryByText(/Report from your previous run/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Continue to target/ })).toBeVisible();
  });
});
