// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY GPT-6.1 Sol
// AUTHORED-BY Codex GPT-6
// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../src/App.js";
import { PlanBlock } from "../../src/engine/blocked.js";
import {
  createPodHttp,
  executeMigration,
  finalizePlan,
  finalizePlanInSteps,
  planMigration,
} from "../../src/engine/index.js";
import { InventoryLimitError } from "../../src/engine/inventory-limit.js";
import { reasons } from "../../src/engine/places.js";
import { reportItem } from "../../src/engine/translation.js";
import type { MigrationPlan } from "../../src/engine/types.js";
import { accountPair, listMoves, openMove } from "../../src/history.js";
import {
  fakeAuth,
  fakeConnections,
  profileTurtle,
  samplePlan,
  sessionFor,
  sourceRoot,
  sourceWebId,
  targetRoot,
  targetWebId,
} from "./fixtures.js";
import { browserHistory } from "./history-fake.js";

vi.mock("../../src/engine/index.js", () => ({
  createPodHttp: vi.fn(({ root }) => ({ root })),
  planMigration: vi.fn(),
  finalizePlanInSteps: vi.fn(),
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
  browserHistory();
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
  const source = screen.getByRole("button", { name: /Continue to your new pod/ });
  await waitFor(() => expect(source).toBeEnabled());
  fireEvent.click(source);
  const target = screen.getByRole("button", { name: /Continue to options/ });
  await waitFor(() => expect(target).toBeEnabled());
  fireEvent.click(target);
  return connections;
}

async function review() {
  const connections = await options();
  fireEvent.click(screen.getByRole("button", { name: /Make the plan/ }));
  await screen.findByRole("button", { name: "Start the move" });
  return connections;
}

function chooseAll() {
  for (const radio of screen.getAllByRole("radio", { name: /Leave out the group/ }))
    fireEvent.click(radio);
}
function accept() {
  fireEvent.click(screen.getByRole("checkbox", { name: /I have checked where/ }));
}

describe("review gating", () => {
  it("says how many files can fit the check before the plan and explains when it is too big", async () => {
    const problem = new InventoryLimitError("new");
    vi.mocked(planMigration).mockRejectedValueOnce(problem);
    await options();
    expect(screen.getByText(/65,533 files and folders/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /Make the plan/ }));
    expect(await screen.findByText(problem.message)).toBeVisible();
    expect(screen.queryByText(/Check that both accounts/)).not.toBeInTheDocument();
  });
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
      expect(screen.getByRole("button", { name: /Continue to your new pod/ })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: /Continue to your new pod/ }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Continue to options/ })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: /Continue to options/ }));
    expect(
      within(screen.getByRole("region", { name: "Your old pod" })).getByText(
        /Community Solid Server \(CSS\)/,
      ),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Your new pod" })).getByText(
        /Enterprise Solid Server \(ESS\)/,
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Make the plan/ }));
    await screen.findByRole("button", { name: "Start the move" });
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
    fireEvent.click(screen.getByRole("button", { name: /Make the plan/ }));
    await screen.findByRole("button", { name: "Start the move" });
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
    expect(screen.getByRole("button", { name: /Continue to your new pod/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Swap old and new pod/ })).toBeDisabled();
    expect(planMigration).not.toHaveBeenCalled();
  });

  it("needs every choice, then a confirmation that a changed choice clears", async () => {
    await review();
    const good = within(screen.getByRole("region", { name: "Good to know" }));
    expect(good.getByText("Your old account keeps its access to the copies")).toBeVisible();
    const choice = screen.getByRole("radio", { name: /Leave out the group/ });
    const start = screen.getByRole("button", { name: "Start the move" });
    const confirm = screen.getByRole("checkbox", { name: /I have checked/ });
    expect(choice).not.toBeChecked();
    expect(start).toBeDisabled();
    expect(confirm).toBeDisabled();
    fireEvent.click(choice);
    expect(start).toBeDisabled();
    accept();
    expect(start).toBeEnabled();
    fireEvent.click(screen.getByRole("radio", { name: /Stop the move/ }));
    fireEvent.click(choice);
    expect(confirm).not.toBeChecked();
    expect(start).toBeDisabled();
    expect(executeMigration).not.toHaveBeenCalled();
  });

  it("shows the abort state and never finalizes or writes", async () => {
    await review();
    chooseAll();
    const abort = screen.getAllByRole("radio", { name: /Stop the move/ })[0];
    if (abort) fireEvent.click(abort);
    expect(screen.getByText("Nothing will be moved.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Start the move" })).toBeDisabled();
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
    expect(screen.getByText("1 question still needs your answer.")).toBeVisible();
    fireEvent.change(screen.getByRole("combobox", { name: "Choice 1: friends/" }), {
      target: { value: "abort" },
    });
    expect(screen.getByText("Nothing will be moved.")).toBeVisible();
    expect(screen.getByText(/You made different choices/)).toBeVisible();
    fireEvent.click(screen.getByRole("radio", { name: /Leave out the group/ }));
    accept();
    expect(screen.getByRole("button", { name: "Start the move" })).toBeEnabled();
    expect(screen.getAllByText(/The destination cannot follow this group/)).toHaveLength(2);
    expect(screen.getAllByText(/Turtle|acl:mode/)).toHaveLength(2);
  });

  it("swaps credentials and roots together, persists direction, and resets destination options", async () => {
    const connections = await options();
    fireEvent.click(screen.getByRole("checkbox", { name: /Update links/ }));
    fireEvent.click(screen.getByRole("button", { name: /Swap old and new pod/ }));
    expect(screen.getByRole("checkbox", { name: /Update links/ })).not.toBeChecked();
    await waitFor(() =>
      expect(screen.getByLabelText("Where your files will go")).toHaveTextContent(sourceRoot),
    );
    expect(screen.getByRole("textbox", { name: "Folder in your new pod" })).toHaveValue("");
    expect(
      within(screen.getByRole("region", { name: "Your old pod" })).getByText(targetRoot),
    ).toBeVisible();
    expect(
      within(screen.getByRole("region", { name: "Your new pod" })).getByText(sourceRoot),
    ).toBeVisible();
    expect(sessionStorage.getItem("pod-migrator:swapped:v1")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /Make the plan/ }));
    await screen.findByRole("button", { name: "Start the move" });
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
    expect(screen.getByRole("button", { name: "Start the move" })).toBeDisabled();
    expect(screen.getByText("1 question still needs your answer.")).toBeVisible();
  });

  it("invalidates reviewed choices when options change", async () => {
    await review();
    chooseAll();
    fireEvent.click(screen.getByRole("button", { name: "Back to options" }));
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /Make the plan/ }));
    await screen.findByRole("button", { name: "Start the move" });
    expect(screen.getByRole("button", { name: "Start the move" })).toBeDisabled();
    expect(planMigration).toHaveBeenLastCalledWith(expect.objectContaining({ rewriteIris: true }));
  });

  it("takes one folder name and shows its exact address before planning", async () => {
    await options();
    const folder = screen.getByRole("textbox", { name: "Folder in your new pod" });
    expect(folder).toHaveValue("");
    expect(screen.getByLabelText("Where your files will go")).toHaveTextContent(targetRoot);
    expect(screen.getByText(/Solid apps use links between records/)).toBeVisible();
    fireEvent.change(folder, { target: { value: "  My trip to Zürich  " } });
    const address = `${targetRoot}My%20trip%20to%20Z%C3%BCrich/`;
    expect(screen.getByLabelText("Where your files will go").textContent).toBe(address);
    fireEvent.click(screen.getByRole("button", { name: /Make the plan/ }));
    await screen.findByRole("button", { name: "Start the move" });
    expect(planMigration).toHaveBeenCalledWith(
      expect.objectContaining({ targetContainer: address }),
    );
  });

  it.each([
    ".",
    "..",
    "child/../",
    "child\\secret",
    "two/folders",
    "bad?query",
    "bad#hash",
    "file.acl",
    "%2e%2E",
    "%252F",
    "https://storage.example/bob/rules.acr/",
    "https://storage.example/bob/../bob/",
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
    expect(screen.getByRole("button", { name: /Make the plan/ })).toBeDisabled();
    expect(planMigration).not.toHaveBeenCalled();
  });
});

describe("running and results", () => {
  it("does not call a run that copied nothing a success", async () => {
    vi.mocked(executeMigration).mockResolvedValue({ ...result, copied: [] });
    await review();
    chooseAll();
    accept();
    fireEvent.click(screen.getByRole("button", { name: "Start the move" }));
    await screen.findByRole("heading", { name: "No files were copied" });
    expect(screen.getByText(/Do not delete the old pod/)).toBeVisible();
    expect(screen.queryByText("The copies are checked")).not.toBeInTheDocument();
  });

  it("keeps the sign-in windows usable while the cards are away", async () => {
    await review();
    expect(screen.queryByRole("region", { name: "Your old pod" })).not.toBeInTheDocument();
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
    fireEvent.click(screen.getByRole("button", { name: "Start the move" }));
    expect(leaving()).toBe(true);
    await waitFor(() => expect(executeMigration).toHaveBeenCalledOnce());
    expect(leaving()).toBe(true);
    await act(async () => finish(result));
    await screen.findByRole("heading", { name: "Your move is finished" });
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
    fireEvent.click(screen.getByRole("button", { name: "Start the move" }));
    await waitFor(() => expect(executeMigration).toHaveBeenCalledOnce());
    await act(async () => connections[1].logout());
    expect(screen.getByRole("alert")).toHaveTextContent(/stopped because an account signed out/);
    expect(screen.getByText(/Waiting for the last step/)).toBeVisible();
    // The last request is still out: leaving asks, and no other run can write over its record.
    const leaving = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(true);
    expect(screen.queryByText("(stopped)", { exact: false })).not.toBeInTheDocument();
    expect(vi.mocked(executeMigration).mock.calls[0]?.[1].signal?.aborted).toBe(true);
    await act(async () => finish({ ...result, cancelled: true, verified: false }));
    expect(
      JSON.parse(sessionStorage.getItem("pod-migrator:run-report:v1") ?? "null"),
    ).toMatchObject({ status: "finished", result: { cancelled: true, copied: result.copied } });
    expect(screen.getByText("You stopped the move")).toBeInTheDocument();
    expect(screen.getByText(/last move \(stopped\)/)).toBeVisible();
  });

  it("starts another migration with fresh options for the same connections", async () => {
    await options();
    const folder = `${targetRoot}old/`;
    fireEvent.change(screen.getByRole("textbox", { name: "Folder in your new pod" }), {
      target: { value: folder },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: /Update links/ }));
    fireEvent.click(screen.getByRole("button", { name: /Make the plan/ }));
    const start = await screen.findByRole("button", { name: "Start the move" });
    expect(planMigration).toHaveBeenCalledWith(
      expect.objectContaining({ targetContainer: folder, rewriteIris: true }),
    );
    chooseAll();
    accept();
    fireEvent.click(start);
    fireEvent.click(await screen.findByRole("button", { name: "Move something else" }));
    fireEvent.click(screen.getByRole("button", { name: /Continue to your new pod/ }));
    fireEvent.click(screen.getByRole("button", { name: /Continue to options/ }));
    expect(screen.getByRole("textbox", { name: "Folder in your new pod" })).toHaveValue("");
    expect(screen.getByLabelText("Where your files will go").textContent).toBe(targetRoot);
    expect(screen.getByRole("checkbox", { name: /Update links/ })).not.toBeChecked();
  });

  it("finalizes before execution and displays actual counts and verification", async () => {
    await review();
    chooseAll();
    accept();
    fireEvent.click(screen.getByRole("button", { name: "Start the move" }));
    await screen.findByRole("heading", { name: "Your move is finished" });
    expect(finalizePlan).toHaveBeenCalledExactlyOnceWith(
      samplePlan,
      { owner: "acknowledge", friends: "skip", colleagues: "skip" },
      [],
    );
    expect(executeMigration).toHaveBeenCalledOnce();
    expect(screen.getByText("The copies are checked")).toBeVisible();
    const saved = JSON.parse(sessionStorage.getItem("pod-migrator:run-report:v1") ?? "null");
    expect(saved).toMatchObject({
      status: "finished",
      result: { verified: true, copied: [`${targetRoot}notes.txt`] },
    });
  });

  it("shows the large plan proof and stops it before any write", async () => {
    const large = structuredClone(samplePlan);
    large.resources = Array.from({ length: 3000 }, (_, i) => ({
      kind: "resource" as const,
      sourceUrl: sourceRoot + i,
      targetUrl: targetRoot + i,
    }));
    vi.mocked(planMigration).mockResolvedValueOnce(large);
    vi.mocked(finalizePlanInSteps).mockImplementationOnce(
      async (_plan, _resolutions, _leftOut, { signal, onProgress }) => {
        onProgress?.({ phase: "prove", done: 103, total: 3000 });
        return new Promise((_, reject) =>
          signal?.addEventListener("abort", () => reject(signal.reason)),
        );
      },
    );
    await review();
    chooseAll();
    accept();
    fireEvent.click(screen.getByRole("button", { name: "Start the move" }));
    expect(
      await screen.findByRole("progressbar", { name: "Checking who can open each copy" }),
    ).toHaveValue(103);
    fireEvent.click(screen.getByRole("button", { name: "Stop the move" }));
    expect(await screen.findByRole("button", { name: "Start the move" })).toBeVisible();
    expect(executeMigration).not.toHaveBeenCalled();
  });

  it("does not execute when the engine refuses finalization", async () => {
    await review();
    chooseAll();
    accept();
    vi.mocked(finalizePlan).mockImplementation(() => {
      throw new Error("Unsafe plan");
    });
    fireEvent.click(screen.getByRole("button", { name: "Start the move" }));
    expect(screen.getByRole("alert")).toHaveTextContent("so nothing was copied");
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
    fireEvent.click(screen.getByRole("button", { name: "Start the move" }));
    await screen.findByRole("button", { name: "Stop the move" });
    expect(screen.getByRole("progressbar")).toHaveAttribute("value", "1");
    expect(sessionStorage.getItem("pod-migrator:run-report:v1")).toContain("Copying your files");
    fireEvent.click(screen.getByRole("button", { name: "Stop the move" }));
    expect(vi.mocked(executeMigration).mock.calls[0]?.[1].signal?.aborted).toBe(true);
    expect(screen.getByText("Stopping after the current step…")).toBeVisible();
    await act(async () => finish({ ...result, verified: false, cancelled: true }));
    expect(screen.getByRole("heading", { name: "You stopped the move" })).toBeVisible();
    expect(screen.getByText("The copies are not checked")).toBeVisible();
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
    fireEvent.click(screen.getByRole("button", { name: /Make the plan/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel planning" }));
    await act(async () => finish(samplePlan));
    expect(screen.queryByRole("button", { name: "Start the move" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Make the plan/ })).toBeVisible();
  });

  it("reports unexpected partial execution as interrupted and never verified", async () => {
    vi.mocked(executeMigration).mockRejectedValue(new Error("network disconnected"));
    await review();
    chooseAll();
    accept();
    fireEvent.click(screen.getByRole("button", { name: "Start the move" }));
    await screen.findByRole("heading", { name: "The move was interrupted" });
    expect(screen.queryByText("The copies are checked")).not.toBeInTheDocument();
    expect(screen.getByText(/The last step may still have been done/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Save this report" })).toBeVisible();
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
    fireEvent.click(screen.getByText(/Report of your last move/));
    expect(screen.getByRole("heading", { name: "The move was interrupted" })).toBeVisible();
    expect(executeMigration).not.toHaveBeenCalled();
  });

  it.each([
    ["the same two pods", sourceRoot, true],
    ["another old pod", "https://storage.example/carol/", false],
  ])("tells the plan what a stopped move of %s did not share yet", async (_name, root, same) => {
    sessionStorage.setItem(
      "pod-migrator:run-report:v1",
      JSON.stringify({
        version: 1,
        status: "running",
        source: { root, webId: sourceWebId },
        target: { root: targetRoot, webId: targetWebId },
        result: null,
        log: [],
      }),
    );
    const unshared = [`${targetRoot}notes.txt`];
    sessionStorage.setItem("pod-migrator:last-run", JSON.stringify({ ...result, unshared }));
    await review();
    expect(planMigration).toHaveBeenCalledWith(
      expect.objectContaining({ unshared: same ? unshared : [] }),
    );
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
    expect(screen.queryByText(/Report of your last move/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Continue to your new pod/ })).toBeVisible();
  });
});

describe("a move kept after closing the tab", () => {
  const pair = accountPair(
    { root: sourceRoot, ownerWebId: sourceWebId },
    { root: targetRoot, ownerWebId: targetWebId },
  );
  const settings = {
    destination: targetRoot,
    leaving: false,
    rewriteIris: false,
    rewriteWebId: false,
  };
  it.each([
    "leave out",
    "include",
    "include after a tab conflict",
  ])("suggests a finished move’s exclusions and saves the new choice (%s)", async (choice) => {
    const omit = `${sourceRoot}keep-here.txt`;
    const next = structuredClone(samplePlan);
    next.resources.unshift({ kind: "container", sourceUrl: sourceRoot, targetUrl: targetRoot });
    next.resources.push({
      kind: "resource",
      sourceUrl: omit,
      targetUrl: `${targetRoot}keep-here.txt`,
    });
    next.stats.resources++;
    vi.mocked(planMigration).mockResolvedValue(next);
    const first = await openMove(pair, settings);
    await first.run([omit], async () => true, {
      account: { registrations: false, profile: false },
      answers: new Map([[`${sourceRoot}friends/`, { friends: "skip" }]]),
    });
    await review();
    expect(screen.getByText(/Staying behind: keep-here.txt/)).toBeVisible();
    expect(screen.getByRole("radio", { name: /Leave out the group/ })).not.toBeChecked();
    fireEvent.click(screen.getByText("Choose what to move"));
    const box = screen.getByRole("checkbox", { name: "keep-here.txt" });
    expect(box).not.toBeChecked();
    expect(box).toBeEnabled();
    if (choice !== "leave out") {
      fireEvent.click(box);
      expect(box).toBeChecked();
      expect(screen.queryByText(/Staying behind: keep-here/)).toBeNull();
    }
    chooseAll();
    accept();
    if (choice === "include after a tab conflict") {
      const other = await openMove(pair, { ...settings, destination: `${targetRoot}elsewhere/` });
      await other.run([], async () => {
        fireEvent.click(screen.getByRole("button", { name: "Start the move" }));
        expect(await screen.findByRole("alert")).toHaveTextContent(/Another tab is moving files/);
        expect(executeMigration).not.toHaveBeenCalled();
        return true;
      });
      fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
      await screen.findByRole("button", { name: "Start the move" });
      expect(screen.queryByText(/Staying behind: keep-here/)).toBeNull();
      accept();
    }
    fireEvent.click(screen.getByRole("button", { name: "Start the move" }));
    await screen.findByRole("heading", { name: "Your move is finished" });
    const expected = choice === "leave out" ? [omit] : [];
    expect(vi.mocked(finalizePlan).mock.calls.at(-1)?.[2]).toEqual(expected);
    expect((await openMove(pair, settings)).excluded).toEqual(expected);
  });

  it("offers Finish again after reload without excluding the folder or undoing a separate choice", async () => {
    const next = structuredClone(samplePlan);
    const folder = `${sourceRoot}photos/`;
    const left = `${folder}left.txt`;
    next.resources.unshift({ sourceUrl: sourceRoot, targetUrl: targetRoot, kind: "container" });
    for (const path of ["photos/", "photos/file", "photos/left.txt"])
      next.resources.push({
        sourceUrl: sourceRoot + path,
        targetUrl: targetRoot + path,
        kind: path.endsWith("/") ? "container" : "resource",
      });
    const choice = reportItem(
      "target-exists",
      folder,
      "Empty.",
      ["skip", "per-resource", "abort"],
      "finish",
    );
    next.report = [{ ...choice, kind: "finish" }];
    vi.mocked(planMigration).mockResolvedValue(next);
    vi.mocked(executeMigration).mockResolvedValueOnce({
      ...result,
      unshared: [`${targetRoot}photos/`],
      skipped: [{ url: folder, reason: reasons.finish }],
    });
    const first = await openMove(pair, settings);
    await first.run([left], async () => false);
    render(<App connections={fakeConnections()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    fireEvent.click(await screen.findByRole("radio", { name: /^Leave it as it is/ }));
    accept();
    fireEvent.click(screen.getByRole("button", { name: "Start the move" }));
    await screen.findByRole("button", { name: "Continue" });
    const saved = await openMove(pair, settings);
    expect(saved.prior?.done).toBe(false);
    expect(saved.excluded).toEqual([left]);
    expect(saved.choices.answers.get(folder)).toEqual({ [choice.id]: "skip" });
    expect(screen.getByRole("heading", { name: "Some items are unfinished" })).toBeVisible();
    expect(screen.getByText(/Choose Continue.*Finish the move here/)).toBeVisible();
    cleanup();
    sessionStorage.clear();
    render(<App connections={fakeConnections()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    const finish = await screen.findByRole("radio", { name: /^Finish the move here/ });
    expect(finish).not.toBeChecked();
    expect(screen.getByRole("radio", { name: /^Leave it as it is/ })).not.toBeChecked();
    fireEvent.click(finish);
    accept();
    fireEvent.click(screen.getByRole("button", { name: "Start the move" }));
    await screen.findByRole("heading", { name: "Your move is finished" });
    expect(vi.mocked(finalizePlan).mock.calls.at(-1)?.slice(1)).toEqual([
      { [choice.id]: "per-resource" },
      [left],
    ]);
    expect((await openMove(pair, settings)).excluded).toEqual([left]);
  });

  it("does not select everything when a finished move’s exclusions are missing", async () => {
    const { stores } = browserHistory();
    const first = await openMove(pair, settings);
    await first.run([`${sourceRoot}private`], async () => true);
    stores.get("items")?.clear();
    await options();
    fireEvent.click(screen.getByRole("button", { name: /Make the plan/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn’t load your saved choices/i);
    expect(planMigration).not.toHaveBeenCalled();
    expect(executeMigration).not.toHaveBeenCalled();
  });

  it("keeps the paused move and its exclusions through sign-in on the report screen", async () => {
    const connections = fakeConnections();
    const options = { ...settings, destination: `${targetRoot}here/`, rewriteIris: true };
    const omitted = `${sourceRoot}keep-here.txt`;
    const next = structuredClone(samplePlan);
    next.resources.push({
      kind: "resource",
      sourceUrl: omitted,
      targetUrl: `${options.destination}keep-here.txt`,
    });
    next.stats.resources++;
    vi.mocked(planMigration).mockResolvedValue(next);
    vi.mocked(executeMigration).mockResolvedValueOnce({
      ...result,
      verified: false,
      paused: "signin",
    });
    const move = await openMove(pair, options);
    await move.run([omitted], async () => false);
    render(<App connections={connections} />);
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    const start = await screen.findByRole("button", { name: "Start the move" });
    chooseAll();
    accept();
    fireEvent.click(start);
    await screen.findByRole("heading", { name: "The move is paused" });
    await act(async () => connections[0].updateSession(sessionFor(fakeAuth(), null)));
    await act(async () => connections[0].updateSession(sessionFor(fakeAuth())));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByRole("button", { name: "Start the move" });
    expect(vi.mocked(planMigration).mock.calls[1]?.[0]).toMatchObject({
      targetContainer: options.destination,
      rewriteIris: true,
    });
    expect(screen.getByText(/Staying behind: keep-here/)).toBeVisible();
    expect(executeMigration).toHaveBeenCalledOnce();
  });
  it("checks the saved choices before offering Continue after reload", async () => {
    const { stores } = browserHistory();
    const first = await openMove(pair, settings);
    await first.run([`${sourceRoot}private`], async () => false);
    stores.get("items")?.clear();
    render(<App connections={fakeConnections()} />);
    const saved = await screen.findByRole("region", { name: "Saved move" });
    expect(saved).toHaveTextContent(/couldn’t load your saved choices/i);
    expect(within(saved).queryByRole("button", { name: "Continue" })).toBeNull();
    expect(within(saved).getByRole("button", { name: "Remove move record" })).toBeEnabled();
    expect(executeMigration).not.toHaveBeenCalled();
  });

  it("keeps current review choices if a second tab blocks starting the resumed move", async () => {
    const first = await openMove(pair, settings);
    await first.run([], async () => false);
    render(<App connections={fakeConnections()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    const start = await screen.findByRole("button", { name: "Start the move" });
    chooseAll();
    accept();
    const other = await openMove(pair, { ...settings, destination: `${targetRoot}elsewhere/` });
    await other.run([], async () => {
      fireEvent.click(start);
      expect(await screen.findByRole("alert")).toHaveTextContent(/Another tab is moving files/);
      expect(executeMigration).not.toHaveBeenCalled();
      return true;
    });
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    const retry = await screen.findByRole("button", { name: "Start the move" });
    expect(screen.getByRole("radio", { name: /Leave out the group/ })).toBeChecked();
    expect(retry).toBeDisabled();
    accept();
    fireEvent.click(retry);
    await screen.findByRole("heading", { name: "Your move is finished" });
    const recorded = await openMove(pair, settings);
    expect(recorded.choices.answers.get(`${sourceRoot}friends/`)).toEqual({ friends: "skip" });
  });

  it("retains a saved answer when that question is missing from an intermediate plan", async () => {
    const first = await openMove(pair, settings);
    const resource = `${sourceRoot}friends/`;
    await first.run([], async () => false, {
      account: { registrations: false, profile: false },
      answers: new Map([[resource, { friends: "skip" }]]),
    });
    const next = structuredClone(samplePlan);
    next.report = next.report.filter((i) => i.id !== "friends");
    vi.mocked(planMigration).mockResolvedValueOnce(next);
    vi.mocked(executeMigration).mockResolvedValueOnce({
      ...result,
      verified: false,
      cancelled: true,
    });
    render(<App connections={fakeConnections()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    const start = await screen.findByRole("button", { name: "Start the move" });
    chooseAll();
    accept();
    fireEvent.click(start);
    await screen.findByRole("heading", { name: "You stopped the move" });
    expect((await openMove(pair, settings)).choices.answers.get(resource)).toEqual({
      friends: "skip",
    });
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    await screen.findByRole("button", { name: "Start the move" });
    expect(screen.getByRole("radio", { name: /Leave out the group/ })).toBeChecked();
  });
  it.each([
    false,
    true,
  ])("keeps the saved exclusions on every Continue after a tab conflict (%s)", async (conflict) => {
    const options = {
      ...settings,
      destination: `${targetRoot}here/`,
      leaving: true,
      rewriteIris: true,
      rewriteWebId: true,
    };
    const omit = `${sourceRoot}keep-here.txt`;
    const first = await openMove(pair, options);
    const next = structuredClone(samplePlan);
    next.resources.push({
      kind: "resource",
      sourceUrl: omit,
      targetUrl: `${options.destination}keep-here.txt`,
    });
    next.stats.resources++;
    vi.mocked(planMigration).mockResolvedValue(next);
    await first.run([omit], async () => {
      if (conflict) {
        render(<App connections={fakeConnections()} />);
        for (let i = 0; i < 2; i++) {
          fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
          expect(await screen.findByRole("alert")).toHaveTextContent(/Another tab is moving files/);
        }
        expect(planMigration).not.toHaveBeenCalled();
      }
      return false;
    });
    if (!conflict) render(<App connections={fakeConnections()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    const start = await screen.findByRole("button", { name: "Start the move" });
    expect(vi.mocked(planMigration).mock.calls[0]?.[0]).toMatchObject({
      targetContainer: options.destination,
      rewriteIris: true,
      rewriteWebId: true,
      leaving: true,
    });
    expect(screen.getByText(/Staying behind: keep-here/)).toBeVisible();
    chooseAll();
    accept();
    fireEvent.click(start);
    await screen.findByRole("heading", { name: "Your move is finished" });
    expect(vi.mocked(finalizePlan).mock.calls[0]?.[2]).toEqual([omit]);
    expect((await openMove(pair, options)).excluded).toEqual([omit]);
  });

  it.each([
    "items",
    "moves",
  ])("does not offer another Continue when the saved %s can no longer be read", async (store) => {
    const { stores } = browserHistory();
    const first = await openMove(pair, settings);
    await first.run([`${sourceRoot}private`], async () => false);
    render(<App connections={fakeConnections()} />);
    const go = await screen.findByRole("button", { name: "Continue" });
    stores.get(store)?.clear();
    fireEvent.click(go);
    expect(await screen.findByRole("alert")).toHaveTextContent(/saved choices/i);
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
    expect(planMigration).not.toHaveBeenCalled();
    expect(executeMigration).not.toHaveBeenCalled();
  });

  it("continues with the same answers after a closed tab but still requires confirmation", async () => {
    vi.mocked(executeMigration).mockResolvedValueOnce({
      ...result,
      verified: false,
      cancelled: true,
    });
    await review();
    chooseAll();
    accept();
    fireEvent.click(screen.getByRole("button", { name: "Start the move" }));
    await screen.findByRole("heading", { name: "You stopped the move" });
    cleanup();
    sessionStorage.clear();
    render(<App connections={fakeConnections()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    const again = await screen.findByRole("button", { name: "Start the move" });
    expect(again).toBeDisabled();
    expect(screen.getByRole("radio", { name: /Leave out the group/ })).toBeChecked();
    accept();
    expect(again).toBeEnabled();
  });
  it("offers Continue for these accounts after tab storage is gone, reloads rows and options, then offers removal", async () => {
    const dest = `${targetRoot}moved/`,
      url = `${sourceRoot}notes.txt`;
    const move = await openMove(pair, {
      ...settings,
      destination: dest,
      leaving: true,
      rewriteIris: true,
    });
    await move.run([`${sourceRoot}left-out/`], async () => {
      await move.journal.put({
        sourceUrl: url,
        targetUrl: `${dest}notes.txt`,
        stage: "copying",
        pending: true,
      });
      return false;
    });
    sessionStorage.clear();
    render(<App connections={fakeConnections()} />);
    const resume = await screen.findByRole("button", { name: "Continue" });
    expect(executeMigration).not.toHaveBeenCalled();
    fireEvent.click(resume);
    expect(await screen.findByRole("button", { name: "Start the move" })).toBeDisabled();
    const opts = vi.mocked(planMigration).mock.calls[0]?.[0];
    expect(opts).toMatchObject({ targetContainer: dest, rewriteIris: true, leaving: true });
    expect(opts?.journal?.previous.get(url)?.pending).toBe(true);
    expect(executeMigration).not.toHaveBeenCalled();
    chooseAll();
    accept();
    fireEvent.click(screen.getByRole("button", { name: "Start the move" }));
    await screen.findByRole("heading", { name: "Your move is finished" });
    expect(vi.mocked(finalizePlan).mock.calls[0]?.[2]).toEqual([`${sourceRoot}left-out/`]);
    expect((await listMoves(pair))[0]?.done).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Remove move record" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Remove move record" })).toBeNull(),
    );
    expect(await listMoves(pair)).toEqual([]);
    expect(sessionStorage.getItem("pod-migrator:run-report:v1")).toBeNull();
  });

  it("lists any empty item whose removal could not be confirmed", async () => {
    vi.mocked(executeMigration).mockResolvedValueOnce({
      ...result,
      verified: false,
      cleanup: [`${targetRoot}unfinished.txt`],
    });
    await review();
    chooseAll();
    accept();
    fireEvent.click(screen.getByRole("button", { name: "Start the move" }));
    await screen.findByRole("button", { name: "Continue" });
    expect(screen.getByText(/unfinished.txt.*empty file may still be here/)).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Your move is finished" })).toBeNull();
  });

  it("says that sharing is unfinished even when all the files have arrived", async () => {
    vi.mocked(executeMigration).mockResolvedValueOnce({
      ...result,
      copied: [],
      skipped: [{ url: `${sourceRoot}notes.txt`, reason: "It is already in the new pod" }],
      unshared: [`${targetRoot}folder/`],
    });
    await review();
    chooseAll();
    accept();
    fireEvent.click(screen.getByRole("button", { name: "Start the move" }));
    await screen.findByRole("button", { name: "Continue" });
    expect(screen.getByRole("heading", { name: "Sharing is not finished" })).toBeVisible();
    expect(screen.queryByText(/Everything is in your new pod already/)).toBeNull();
  });

  it("blocks a stale review from another tab before execution", async () => {
    await review();
    const other = await openMove(pair, settings);
    await other.run([], async () => true);
    chooseAll();
    accept();
    fireEvent.click(screen.getByRole("button", { name: "Start the move" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/new plan/i);
    expect(executeMigration).not.toHaveBeenCalled();
    expect((await listMoves(pair))[0]?.done).toBe(true);
  });

  it("shows how to return when this browser cannot keep the record", async () => {
    const fixture = browserHistory();
    await review();
    chooseAll();
    accept();
    fixture.failWrite();
    fireEvent.click(screen.getByRole("button", { name: "Start the move" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/save the move/);
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
    expect(executeMigration).not.toHaveBeenCalled();
  });

  it("keeps a bounded tab summary even if copying and reading alternate 10,001 times", async () => {
    const saved = vi.spyOn(Storage.prototype, "setItem");
    try {
      const large = structuredClone(samplePlan);
      large.report = Array.from({ length: 48 }, (_, i) => ({
        ...(samplePlan.report[0] as MigrationPlan["report"][number]),
        id: `item${i}`,
        severity: "info",
        sourceRuleTurtle: "RULES".repeat(300),
      }));
      vi.mocked(planMigration).mockResolvedValueOnce(large);
      vi.mocked(finalizePlanInSteps).mockResolvedValue({ plan: large, resolutions: {} });
      vi.mocked(executeMigration).mockImplementation(async (_, options) => {
        for (let i = 0; i < 10001; i++) {
          if (saved.mock.calls.length > 60) throw new Error("A tab write for each progress event");
          options.onProgress?.({ phase: "read", done: i, total: 10001 });
          options.onProgress?.({ phase: "copy", done: i + 1, total: 10001 });
        }
        return result;
      });
      await review();
      accept();
      fireEvent.click(screen.getByRole("button", { name: "Start the move" }));
      await screen.findByRole("heading", { name: "Your move is finished" });
      const writes = saved.mock.calls.filter(([name]) => name === "pod-migrator:run-report:v1");
      expect(writes.length).toBeLessThan(12);
      for (const [, value] of writes) {
        expect(value.length).toBeLessThan(8192);
        expect(value).not.toContain("RULES");
      }
    } finally {
      saved.mockRestore();
    }
  });
});

it("can sign in, group choices and check accounts without newer Safari helpers", async () => {
  const originals = [
    [Map, "groupBy"],
    [AbortSignal, "any"],
    [AbortSignal, "timeout"],
    [Array.prototype, "toReversed"],
  ].map(([receiver, key]) => ({
    receiver,
    key: key as string,
    descriptor: Object.getOwnPropertyDescriptor(receiver, key as string),
  }));
  try {
    for (const { receiver, key } of originals)
      Object.defineProperty(receiver, key, { configurable: true, value: undefined });
    await review();
    chooseAll();
    accept();
    expect(screen.getByRole("button", { name: "Start the move" })).toBeEnabled();
  } finally {
    for (const { receiver, key, descriptor } of originals) {
      if (descriptor) Object.defineProperty(receiver, key, descriptor);
      else Reflect.deleteProperty(receiver as object, key);
    }
  }
});

it.each([
  ["content-version", "can’t check whether"],
  ["access-version", "can’t check the version of the sharing rules"],
  ["permissions", "open to more people"],
  ["control", "lock you out"],
  ["complex", "too complex"],
  ["choice", "Choose an answer"],
] as const)("names the affected path and gives a specific reason on blocked start (%s)", async (reason, words) => {
  await review();
  chooseAll();
  accept();
  vi.mocked(finalizePlan).mockImplementationOnce(() => {
    throw new PlanBlock(reason, `${targetRoot}my%20notes.txt`, "technical detail");
  });
  fireEvent.click(screen.getByRole("button", { name: "Start the move" }));
  const alert = screen.getByRole("alert");
  expect(alert).toHaveTextContent("my notes.txt");
  expect(alert).toHaveTextContent(words);
  expect(alert).not.toHaveTextContent(/technical detail|ETag/);
  if (reason !== "permissions") expect(alert).not.toHaveTextContent(/open to more people/);
  expect(executeMigration).not.toHaveBeenCalled();
});
