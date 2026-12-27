// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../src/App.js";
import { addRegistrations, addToProfile } from "../../src/auth/account.js";
import {
  executeMigration,
  finalizePlan,
  type MigrationPlan,
  type MigrationResult,
  planMigration,
} from "../../src/engine/index.js";
import { reasons } from "../../src/engine/places.js";
import { formatSize, peopleLeftBehind, planTree, selection } from "../../src/ui/leaving.js";
import { kindOfData } from "../../src/ui/NewAccount.js";
import { connectionFor, fakeAuth, samplePlan } from "./fixtures.js";
import { browserHistory } from "./history-fake.js";

vi.mock("../../src/engine/index.js", () => ({
  createPodHttp: vi.fn(({ root, fetch }) => ({
    root,
    get: (url: string) => fetch(url),
    head: (url: string) => fetch(url),
  })),
  planMigration: vi.fn(),
  finalizePlan: vi.fn((plan, resolutions) => ({ plan, resolutions })),
  executeMigration: vi.fn(),
}));
vi.mock("../../src/auth/account.js", async (original) => ({
  ...(await original<typeof import("../../src/auth/account.js")>()),
  addRegistrations: vi.fn(),
  addToProfile: vi.fn(),
}));

const oldWebId = "https://id.inrupt.com/alice";
const old = "https://storage.inrupt.com/1111/";
const fresh = "https://alice.solidcommunity.net/";
const newWebId = `${fresh}profile/card#me`;
const friend = "https://id.inrupt.com/bob";
const book = "http://www.w3.org/2006/vcard/ns#AddressBook";

const documents: Record<string, string> = {
  [oldWebId]: `<${oldWebId}> <http://www.w3.org/ns/pim/space#storage> <${old}>;
    <http://xmlns.com/foaf/0.1/name> "Alice Example"; <http://www.w3.org/2006/vcard/ns#hasPhoto> <${old}photos/me.jpg>;
    <http://www.w3.org/ns/solid/terms#publicTypeIndex> <${old}index.ttl>.`,
  [`${old}index.ttl`]: `<#1> a <http://www.w3.org/ns/solid/terms#TypeRegistration>;
    <http://www.w3.org/ns/solid/terms#forClass> <${book}>;
    <http://www.w3.org/ns/solid/terms#instanceContainer> <${old}contacts/>.`,
  [`${fresh}profile/card`]: `<${newWebId}> <http://www.w3.org/ns/pim/space#storage> <${fresh}>.`,
};
const serve: typeof fetch = async (input) => {
  const body = documents[String(input)];
  return new Response(body ?? "", {
    status: body === undefined && !String(input).endsWith("/") ? 404 : 200,
    headers: { "content-type": "text/turtle" },
  });
};
function connections() {
  return [
    ["source", oldWebId],
    ["target", newWebId],
  ].map(([id, webId]) => {
    const auth = fakeAuth(webId);
    auth.fetch.mockImplementation(serve);
    auth.publicFetch.mockImplementation(serve);
    return connectionFor(id as "source" | "target", auth);
  }) as [ReturnType<typeof connectionFor>, ReturnType<typeof connectionFor>];
}

const item = (path: string, size?: number) => ({
  sourceUrl: old + path,
  targetUrl: fresh + path,
  kind: path === "" || path.endsWith("/") ? ("container" as const) : ("resource" as const),
  ...(size === undefined ? {} : { size }),
});
const plan: MigrationPlan = {
  ...samplePlan,
  resources: [
    item(""),
    item("contacts/"),
    item("contacts/index.ttl", 1000),
    item("photos/"),
    item("photos/me.jpg", 2_000_000),
    item("photos/trip/"),
    item("photos/trip/film.mp4", 60_000_000),
    item("notes.txt"),
  ],
  agents: [oldWebId, friend, "https://carol.example/#me"],
  stats: { resources: 4, containers: 4, bytes: 62_001_000, aclDocuments: 3 },
  report: samplePlan.report
    .filter((entry) => entry.id === "friends")
    .map((entry) => ({ ...entry, resourceUrl: `${old}photos/` })),
};
const result: MigrationResult = {
  copied: ["contacts/index.ttl", "photos/me.jpg", "notes.txt"].map((path) => fresh + path),
  skipped: [],
  failed: [],
  aclWritten: [],
  verified: true,
  cancelled: false,
  log: [],
};

beforeEach(() => {
  browserHistory();
  vi.clearAllMocks();
  sessionStorage.clear();
  localStorage.clear();
  vi.mocked(planMigration).mockResolvedValue(structuredClone(plan));
  vi.mocked(executeMigration).mockResolvedValue(structuredClone(result));
  vi.mocked(addRegistrations).mockImplementation(async (_account, entries) => ({
    added: [...entries],
    failed: [],
  }));
  vi.mocked(addToProfile).mockResolvedValue(true);
});
afterEach(cleanup);

async function options() {
  render(<App connections={connections()} />);
  for (const name of [/Continue to your new pod/, /Continue to options/]) {
    await waitFor(() => expect(screen.getByRole("button", { name })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name }));
  }
}
async function review() {
  await options();
  fireEvent.click(screen.getByRole("button", { name: /Make the plan/ }));
  await screen.findByRole("button", { name: "Start the move" });
}
const box = (name: RegExp) => screen.getByRole("checkbox", { name });
async function run() {
  const choice = screen.queryByRole("radio", { name: /Leave out the group/ });
  if (choice) fireEvent.click(choice);
  fireEvent.click(box(/I have checked/));
  fireEvent.click(screen.getByRole("button", { name: "Start the move" }));
  await screen.findByRole("button", { name: "Save this report" });
}

describe("leaving a service", () => {
  it("chooses leaving for a PodSpaces pod, with links updated, and claims nothing about it", async () => {
    await options();
    const question = screen.getByRole("group", { name: "Are you leaving this service?" });
    expect(within(question).getByRole("radio", { name: /leaving it/ })).toBeChecked();
    expect(within(question).getByText(/first answer is chosen for you/)).toBeVisible();
    expect(question).not.toHaveTextContent(/PodSpaces|clos/i);
    expect(box(/Update links/)).toBeChecked();
    expect(box(/Put your new account in place/)).not.toBeChecked();
    fireEvent.click(box(/Put your new account in place/));
    fireEvent.click(screen.getByRole("button", { name: /Make the plan/ }));
    await screen.findByRole("button", { name: "Start the move" });
    expect(planMigration).toHaveBeenLastCalledWith(
      expect.objectContaining({ rewriteIris: true, rewriteWebId: true, leaving: true }),
    );
  });

  it("keeps the old pod's links when the person keeps the pod", async () => {
    await options();
    fireEvent.click(box(/Put your new account in place/));
    fireEvent.click(screen.getByRole("radio", { name: /keeping it/ }));
    expect(box(/Update links/)).not.toBeChecked();
    expect(
      screen.queryByRole("checkbox", { name: /Put your new account in place/ }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Make the plan/ }));
    await screen.findByRole("button", { name: "Start the move" });
    expect(planMigration).toHaveBeenLastCalledWith(
      expect.objectContaining({ rewriteIris: false, rewriteWebId: false, leaving: false }),
    );
    expect(screen.queryByText(/accounts with your old service too/)).not.toBeInTheDocument();
    await run();
    expect(screen.queryByRole("region", { name: "What to do now" })).not.toBeInTheDocument();
  });

  it("names people with accounts at the same service, and nobody else", async () => {
    await review();
    expect(screen.getByText("Some people have accounts with your old service too")).toBeVisible();
    expect(screen.getByText("People (1)")).toBeVisible();
    expect(screen.getByText(friend)).toBeInTheDocument();
    expect(screen.queryByText("https://carol.example/#me")).not.toBeInTheDocument();
  });

  it("ends with the new WebID to copy and what to do with it", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal(
      "navigator",
      Object.assign(Object.create(navigator), { clipboard: { writeText } }),
    );
    await review();
    await run();
    const steps = within(screen.getByRole("region", { name: "What to do now" }));
    expect(steps.getByText(newWebId)).toBeVisible();
    expect(steps.getByText(friend)).toBeVisible();
    fireEvent.click(steps.getByRole("button", { name: "Copy your new WebID" }));
    await steps.findByText("Copied");
    expect(writeText).toHaveBeenCalledExactlyOnceWith(newWebId);
    writeText.mockRejectedValue(new Error("refused"));
    fireEvent.click(steps.getByRole("button", { name: "Copy your new WebID" }));
    await steps.findByText(/Copying did not work/);
    vi.unstubAllGlobals();
  });

  it("does not send anyone to the new account when the move was not verified", async () => {
    vi.mocked(executeMigration).mockResolvedValue({ ...result, verified: false });
    await review();
    await run();
    expect(screen.queryByRole("region", { name: "What to do now" })).not.toBeInTheDocument();
  });
});

describe("choosing what to move", () => {
  it("can move an empty folder and finish its sharing even with no files", async () => {
    vi.mocked(planMigration).mockResolvedValue({
      ...plan,
      resources: [item(""), item("photos/")],
      stats: { resources: 0, containers: 2, bytes: 0, aclDocuments: 2 },
      report: [],
    });
    vi.mocked(executeMigration).mockResolvedValue({
      ...result,
      copied: [],
      folders: [`${fresh}photos/`],
    });
    await review();
    fireEvent.click(box(/I have checked/));
    const start = screen.getByRole("button", { name: "Start the move" });
    expect(start).toBeEnabled();
    fireEvent.click(start);
    expect(await screen.findByRole("heading", { name: "1 folder checked" })).toBeVisible();
    expect(screen.queryByText("The copies are checked")).not.toBeInTheDocument();
    expect(screen.queryByText(/Everything was left out/)).not.toBeInTheDocument();
  });

  it("counts verified earlier copies separately from an unreadable file on resume", async () => {
    vi.mocked(executeMigration).mockResolvedValue({
      ...result,
      copied: [],
      skipped: [
        { url: `${old}contacts/index.ttl`, reason: reasons.already },
        { url: `${old}notes.txt`, reason: reasons.missing },
      ],
      stillPrivate: [`${fresh}contacts/index.ttl`],
    });
    await review();
    await run();
    expect(screen.getByRole("heading", { name: "1 file left out" })).toBeVisible();
    expect(screen.getByText("The copies are checked")).toBeVisible();
    expect(screen.queryByText(/open to the people your plan names/)).not.toBeInTheDocument();
    expect(screen.getByText("Still private in your new pod (1)")).toBeVisible();
    expect(screen.getByText(`notes.txt: ${reasons.missing}`)).toBeVisible();
  });

  it.each([
    ["network", "The connection was lost"],
    ["busy", "The pod asked us to wait"],
    ["signin", "Sign in again"],
  ] as const)("offers Continue and a fresh review after a %s pause", async (paused, words) => {
    vi.mocked(executeMigration).mockResolvedValue({
      ...result,
      verified: false,
      paused,
      failed: [{ url: `${fresh}note`, error: "Temporary problem" }],
    });
    await review();
    await run();
    expect(screen.getByRole("heading", { name: "The move is paused" })).toBeVisible();
    expect(screen.getByText(new RegExp(words))).toBeVisible();
    expect(screen.queryByText("The copies are checked")).not.toBeInTheDocument();
    expect(addRegistrations).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("button", { name: "Start the move" })).toBeDisabled();
    expect(planMigration).toHaveBeenCalledTimes(2);
    expect(executeMigration).toHaveBeenCalledTimes(1);
  });

  it("requests a screen wake lock during the move and releases it after", async () => {
    const release = vi.fn().mockResolvedValue(undefined);
    const request = vi.fn().mockResolvedValue({ release });
    Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request } });
    try {
      await review();
      await run();
      expect(request).toHaveBeenCalledWith("screen");
      await waitFor(() => expect(release).toHaveBeenCalledTimes(request.mock.calls.length));
    } finally {
      Reflect.deleteProperty(navigator, "wakeLock");
    }
  });
  it.each([
    reasons.unchecked,
    reasons.changed,
    reasons.targetChanged,
    reasons.links,
    reasons.missing,
    reasons.ruleChanged,
    reasons.refused,
  ])("does not claim a copy is absent when the check failed: %s", async (reason) => {
    vi.mocked(executeMigration).mockResolvedValue({
      ...result,
      verified: false,
      copied: [],
      skipped: [{ url: `${old}contacts/index.ttl`, reason }],
    });
    await review();
    await run();
    expect(screen.getByRole("heading", { name: "Some copies need checking" })).toBeVisible();
    expect(screen.getByText(`contacts/index.ttl: ${reason}`)).toBeInTheDocument();
    expect(screen.queryByText(/stayed only in your old pod|old pod only/)).toBeNull();
    expect(screen.queryByText(/The check at the end did not run/)).toBeNull();
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
  });
  it("lists the reason even when the only file is damaged", async () => {
    vi.mocked(executeMigration).mockResolvedValue({
      ...result,
      verified: false,
      copied: [],
      skipped: [{ url: `${old}contacts/index.ttl`, reason: reasons.invalid }],
      failed: [{ url: `${fresh}contacts/index.ttl`, error: "Invalid RDF" }],
    });
    await review();
    await run();
    expect(screen.getByRole("heading", { name: "No files were copied" })).toBeVisible();
    expect(screen.getByText("Files that were left out (1)")).toBeVisible();
    expect(screen.getByText(`contacts/index.ttl: ${reasons.invalid}`)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "What stopped the move" })).not.toBeInTheDocument();
  });
  it("shows the size, the largest file and files of unknown size", async () => {
    await review();
    expect(screen.getByText(/needs room for at least 62/)).toBeVisible();
    expect(screen.getByText(/did not say how big 1 file is/)).toBeVisible();
    expect(screen.getByText(/The largest file is photos\/trip\/film\.mp4/)).toBeVisible();
  });

  it("leaves out a folder with its questions, or only part of it", async () => {
    await review();
    expect(screen.getByText("1 question still needs your answer.")).toBeVisible();
    fireEvent.click(screen.getByText("Choose what to move"));
    fireEvent.click(box(/^photos\/$/));
    expect(screen.getByText(/Every question has an answer/)).toBeVisible();
    expect(screen.queryByRole("radio", { name: /Leave out the group/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Staying behind: photos\//)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Open photos/" }));
    expect(box(/^trip\/$/)).toBeDisabled();
    // Back in, then only the inner folder out.
    fireEvent.click(box(/^photos\/$/));
    fireEvent.click(box(/^trip\/$/));
    expect((box(/^photos\/$/) as HTMLInputElement).indeterminate).toBe(true);
    await run();
    expect(finalizePlan).toHaveBeenCalledExactlyOnceWith(plan, { friends: "skip" }, [
      `${old}photos/trip/`,
    ]);
  });

  it("says that no size is known instead of counting to zero", async () => {
    vi.mocked(planMigration).mockResolvedValue({
      ...structuredClone(plan),
      resources: plan.resources.map(({ size: _, ...rest }) => rest),
    });
    await review();
    expect(screen.getByText("Not known")).toBeVisible();
    expect(screen.getByText(/does not say how big your files are/)).toBeVisible();
    expect(screen.queryByText(/0 bytes/)).not.toBeInTheDocument();
  });

  it("says before the start how many files are left out, and what happens to them", async () => {
    await review();
    fireEvent.click(screen.getByRole("button", { name: "Use all suggestions" }));
    expect(screen.getByText("No file is left out.")).toBeVisible();
    expect(
      screen.getByRole("checkbox", { name: "I have checked where my files go." }),
    ).toBeEnabled();
    fireEvent.click(screen.getByText("Choose what to move"));
    fireEvent.click(box(/^photos\/$/));
    expect(screen.getByText("2 files will not be copied.")).toBeVisible();
    expect(screen.getByText(/are gone if its service closes/)).toBeVisible();
    expect(box(/I know that 2 files will not be copied/)).not.toBeChecked();
  });

  it("does not start with nothing to move", async () => {
    await review();
    fireEvent.click(screen.getByText("Choose what to move"));
    for (const name of [/^contacts\/$/, /^photos\/$/, /^notes\.txt$/]) fireEvent.click(box(name));
    fireEvent.click(box(/I have checked/));
    expect(screen.getByText(/There are no files to move/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Start the move" })).toBeDisabled();
  });

  it("says how far a stopped move came, and which file stopped it", async () => {
    vi.mocked(executeMigration).mockResolvedValue({
      ...result,
      copied: [`${fresh}notes.txt`],
      failed: [{ url: `${fresh}photos/me.jpg`, error: "Pod request failed (500)" }],
      skipped: [
        { url: old, reason: reasons.notChosen },
        { url: `${old}contacts/`, reason: reasons.already },
        { url: `${old}contacts/index.ttl`, reason: reasons.leftOut },
        { url: `${old}photos/me.jpg`, reason: reasons.unfinished },
        { url: `${old}photos/trip/film.mp4`, reason: reasons.unfinished },
      ],
      verified: false,
    });
    await review();
    await run();
    expect(screen.getByRole("heading", { name: "The move stopped before the end" })).toBeVisible();
    expect(screen.getByText("1 file arrived.")).toBeVisible();
    expect(screen.getByText(/1 file was not tried\./)).toBeVisible();
    const stopped = within(screen.getByRole("region", { name: "What stopped the move" }));
    expect(stopped.getByText("photos/me.jpg")).toBeVisible();
    expect(stopped.getByText(/Pod request failed/)).not.toBeVisible();
    expect(screen.getByText("Files that were not tried (1)")).toBeVisible();
    expect(screen.getByText("Files that were left out (1)")).toBeVisible();
  });

  it("explains the missing mark and offers Continue to review the saved move before any more writes", async () => {
    const url = `${fresh}photos/me.jpg`;
    vi.mocked(executeMigration).mockResolvedValue({
      ...result,
      copied: [],
      verified: false,
      failed: [{ url, error: reasons.unconfirmed }],
      skipped: [{ url: `${old}notes.txt`, reason: reasons.unfinished }],
      stopped: "unconfirmed",
      cleanup: [url],
    });
    await review();
    await run();
    expect(screen.getByText(/our mark is missing/)).toBeVisible();
    expect(screen.getByText(/An empty file may still be here/)).toBeVisible();
    expect(screen.getByText(/1 file was not tried/)).toBeVisible();
    expect(screen.queryByText(/Make a new plan to go on/)).toBeNull();
    expect(screen.getByRole("region", { name: "What stopped the move" })).toHaveTextContent(
      "photos/me.jpg",
    );
    const resume = screen.getByRole("button", { name: "Continue" });
    expect(resume).toBeEnabled();
    expect(screen.getByText(/Continue to review the saved move/)).toHaveTextContent(
      /leave it out/i,
    );
    expect(screen.queryByRole("button", { name: "Remove move record" })).toBeNull();
    fireEvent.click(resume);
    expect(await screen.findByRole("button", { name: "Start the move" })).toBeDisabled();
    expect(planMigration).toHaveBeenCalledTimes(2);
    expect(executeMigration).toHaveBeenCalledTimes(1);
    expect(addRegistrations).not.toHaveBeenCalled();
  });

  it("explains a full pod and what can be done", async () => {
    vi.mocked(executeMigration).mockResolvedValue({
      ...result,
      copied: [`${fresh}notes.txt`],
      failed: [{ url: `${fresh}photos/me.jpg`, error: "Pod request failed (413)" }],
      skipped: [
        { url: `${old}contacts/index.ttl`, reason: reasons.full },
        { url: `${old}photos/trip/film.mp4`, reason: reasons.full },
      ],
      verified: false,
      stopped: "quota",
    });
    await review();
    await run();
    expect(screen.getByRole("heading", { name: "Your new pod is full" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
    const full = within(screen.getByRole("region", { name: "The new pod is full" }));
    expect(full.getByText(/1 file arrived/)).toBeVisible();
    expect(full.getByText(/2 files were not tried/)).toBeVisible();
    expect(full.getByText(`${fresh}photos/me.jpg`)).toBeVisible();
    expect(full.getByText(/leave out some folders/)).toBeVisible();
    expect(screen.queryByRole("region", { name: "What stopped the move" })).not.toBeInTheDocument();
    expect(screen.queryByText("The copies are not checked")).not.toBeInTheDocument();
  });

  it("says which items are not shared yet when the sharing did not fit", async () => {
    vi.mocked(executeMigration).mockResolvedValue({
      ...result,
      copied: [`${fresh}notes.txt`],
      failed: [{ url: `${fresh}notes.txt`, error: "The new pod is full", sharing: true }],
      verified: false,
      stopped: "quota",
      sharingLeft: [`${fresh}notes.txt`],
    });
    await review();
    await run();
    const full = within(screen.getByRole("region", { name: "The new pod is full" }));
    expect(full.getByText(/For now only you can open it in the new pod/)).toBeVisible();
    expect(full.getByText(`${fresh}notes.txt`)).toBeInTheDocument();
    expect(full.queryByText(/which did not fit/)).not.toBeInTheDocument();
  });

  it("names the file that did not fit when some sharing did not fit either", async () => {
    vi.mocked(executeMigration).mockResolvedValue({
      ...result,
      copied: [`${fresh}notes.txt`],
      failed: [{ url: `${fresh}photos/me.jpg`, error: "The new pod is full" }],
      verified: false,
      stopped: "quota",
      sharingLeft: [`${fresh}notes.txt`],
      skipped: [{ url: `${old}photos/trip/film.mp4`, reason: reasons.tooBig }],
    });
    await review();
    await run();
    const full = within(screen.getByRole("region", { name: "The new pod is full" }));
    expect(full.getByText(/which did not fit/)).toHaveTextContent(`${fresh}photos/me.jpg`);
    expect(full.getByText(/1 file was too big/)).toBeVisible();
    // The one that stopped the move did not arrive either.
    expect(screen.getByText("2 files stayed only in your old pod.")).toBeVisible();
    expect(full.getByText(/For now only you can open it/)).toBeVisible();
  });

  it("does not call a move finished when files stayed behind, and names them", async () => {
    vi.mocked(executeMigration).mockResolvedValue({
      ...result,
      skipped: [
        { url: old, reason: reasons.notChosen },
        { url: `${old}photos/me.jpg`, reason: reasons.leftOut },
        { url: `${old}photos/trip/film.mp4`, reason: reasons.tooBig },
      ],
    });
    await review();
    await run();
    expect(screen.getByRole("heading", { name: "Copied, except 2 files" })).toBeVisible();
    expect(screen.queryByText("Your move is finished")).not.toBeInTheDocument();
    expect(screen.getByText("2 files stayed only in your old pod.")).toBeVisible();
    expect(screen.getByText(`photos/me.jpg: ${reasons.leftOut}`)).toBeVisible();
    expect(screen.getByText(`photos/trip/film.mp4: ${reasons.tooBig}`)).toBeVisible();
    const big = within(screen.getByRole("region", { name: "Files that did not fit" }));
    expect(big.getByText(/1 file is too big for the room/)).toBeVisible();
    expect(big.getByText(/ask its service for more room/)).toBeVisible();
  });

  it.each([
    "file",
    "folder",
  ])("shows how to share a folder kept private by a left-out %s", async (kind) => {
    const folder = `${fresh}photos/`;
    vi.mocked(executeMigration).mockResolvedValue({
      ...result,
      copied: [`${fresh}notes.txt`],
      skipped: [
        {
          url: old + (kind === "file" ? "photos/me.jpg" : "photos/trip/"),
          reason: reasons.leftOut,
        },
      ],
      stillPrivate: [folder],
      foldersWithKeptItems: [folder],
    });
    await review();
    await run();
    expect(screen.getByRole("heading", { name: "Some folders stayed private" })).toBeVisible();
    expect(screen.getByText("Still private in your new pod (1)")).toBeVisible();
    expect(screen.getByText(/Sharing this folder could reveal/).closest("li")).toHaveTextContent(
      "photos/",
    );
    expect(screen.getByText(/Keep the move record/)).toHaveTextContent(/include.*again.*share/i);
    expect(screen.queryByText(/stayed only in your old pod/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove move record" })).toBeVisible();
  });

  it("names held folders first even when hundreds of files also stayed private", async () => {
    const folder = `${fresh}photos/`;
    vi.mocked(executeMigration).mockResolvedValue({
      ...result,
      stillPrivate: [...Array.from({ length: 201 }, (_, i) => `${fresh}notes/${i}.txt`), folder],
      foldersWithKeptItems: [folder],
    });
    await review();
    await run();
    const summary = screen.getByText("Still private in your new pod (202)");
    const list = within(summary.closest("details") as HTMLElement);
    expect(list.getAllByRole("listitem")[0]).toHaveTextContent(/photos\/.*Sharing this folder/);
    expect(list.queryByText("notes/200.txt")).toBeNull();
    fireEvent.click(list.getByRole("button", { name: "Show more (2 left)" }));
    expect(list.getByText("notes/200.txt")).toBeVisible();
    expect(list.getAllByRole("listitem")).toHaveLength(202);
  });

  it("ends a resumed move that found everything there like any other", async () => {
    vi.mocked(executeMigration).mockResolvedValue({
      ...result,
      copied: [],
      skipped: plan.resources.map(({ sourceUrl: url }) => ({ url, reason: reasons.already })),
      stillPrivate: [`${fresh}photos/me.jpg`],
    });
    await review();
    await run();
    expect(
      screen.getByRole("heading", { name: "Everything is in your new pod already" }),
    ).toBeVisible();
    expect(screen.queryByText(/stayed only in your old pod/)).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "What to do now" })).toBeVisible();
    expect(screen.getByText("Still private in your new pod (1)")).toBeVisible();
    expect(screen.getByText("photos/me.jpg")).toBeVisible();
    // The lists that apps look in were never filled by the run that stopped.
    expect(addRegistrations).toHaveBeenCalledOnce();
  });
});

describe("the new account", () => {
  const entry = { forClass: book, location: `${fresh}contacts/`, folder: true, index: "public" };
  it("adds the old list's places by default and the profile only when asked", async () => {
    await review();
    expect(box(/Help your apps find your data/)).toBeChecked();
    expect(box(/Use your old name and photo/)).not.toBeChecked();
    await run();
    expect(addRegistrations).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ root: fresh, webId: newWebId }),
      [entry],
      expect.anything(),
    );
    expect(addToProfile).not.toHaveBeenCalled();
    expect(screen.getByText(/Your apps can find your data in 1 new/)).toBeVisible();
    expect(JSON.parse(sessionStorage.getItem("pod-migrator:run-report:v1") ?? "{}")).toMatchObject({
      leaving: true,
      people: [friend],
      account: { added: [entry] },
    });
  });

  it("points the photo at its copy, and reports what could not be done", async () => {
    vi.mocked(addRegistrations).mockImplementation(async (_account, entries) => ({
      added: [],
      failed: [...entries],
    }));
    vi.mocked(addToProfile).mockResolvedValue(false);
    await review();
    fireEvent.click(box(/Use your old name and photo/));
    await run();
    expect(addToProfile).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ webId: newWebId }),
      { name: "Alice Example", photo: `${fresh}photos/me.jpg` },
      expect.anything(),
    );
    expect(screen.getByText(/Not added to the list your apps look in/)).toBeVisible();
    expect(screen.getByText(/Your new profile could not be changed/)).toBeVisible();
  });

  it("offers no entry for part of a file that stays behind", async () => {
    const index = documents[`${old}index.ttl`] as string;
    documents[`${old}index.ttl`] = `<#1> a <http://www.w3.org/ns/solid/terms#TypeRegistration>;
        <http://www.w3.org/ns/solid/terms#forClass> <${book}>;
        <http://www.w3.org/ns/solid/terms#instance> <${old}notes.txt#this>.`;
    try {
      await review();
      expect(box(/Help your apps find your data/)).toBeChecked();
      fireEvent.click(screen.getByText("Choose what to move"));
      fireEvent.click(box(/^notes\.txt$/));
      expect(
        screen.queryByRole("checkbox", { name: /Help your apps find your data/ }),
      ).not.toBeInTheDocument();
    } finally {
      documents[`${old}index.ttl`] = index;
    }
  });

  it("writes nothing extra when the person says no, or the place stays behind", async () => {
    await review();
    fireEvent.click(screen.getByText("Choose what to move"));
    fireEvent.click(box(/^contacts\/$/));
    expect(
      screen.queryByRole("checkbox", { name: /Help your apps find your data/ }),
    ).not.toBeInTheDocument();
    fireEvent.click(box(/^contacts\/$/));
    fireEvent.click(box(/Help your apps find your data/));
    await run();
    expect(addRegistrations).not.toHaveBeenCalled();
    expect(addToProfile).not.toHaveBeenCalled();
  });

  it("lists copied files that still mention the old pod", async () => {
    vi.mocked(executeMigration).mockResolvedValue({ ...result, oldLinks: [`${fresh}page.html`] });
    await review();
    await run();
    expect(screen.getByText("Files that still mention the old pod (1)")).toBeVisible();
  });
});

describe("sums and names", () => {
  it("adds folders up", () => {
    const tree = planTree(plan);
    expect(tree).toMatchObject({ files: 4, bytes: 62_001_000, unknown: 1 });
    expect(tree?.children.map((entry) => [entry.url, entry.files])).toEqual([
      [`${old}contacts/`, 1],
      [`${old}photos/`, 2],
      [`${old}notes.txt`, 1],
    ]);
    expect(planTree({ ...plan, resources: [] })).toBeUndefined();
    expect(selection(plan, [`${old}photos/`])).toMatchObject({ files: 2, folders: 2, bytes: 1000 });
  });
  it("matches people by service", () => {
    const agents = ["https://a.example/bob", "https://b.example/x", "mailto:x"];
    expect(peopleLeftBehind({ ...plan, agents }, "https://a.example/me")).toEqual([agents[0]]);
  });
  it("puts kinds and sizes in words", () => {
    expect(kindOfData(book)).toBe("Address book");
    expect(kindOfData("https://schema.org/Recipe")).toBe("Recipe");
    expect(formatSize(1)).toMatch(/1 byte/);
  });
});
