// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// @vitest-environment jsdom
// Drive's Share on the suite's one share dialog (shell/share) through DriveSharingAdapter.

import type { GrantSnapshot } from "@jeswr/pod-access/roles";
import { serialize } from "@jeswr/rdf-serialize";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
// Reuse the workspace's installed UI test tooling; this app adds no dependencies.
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import {
  DriveShareDialog,
  type DriveShareDialogProps,
} from "../src/apps/drive/components/drive-share";
import {
  applySharing,
  CONTENTS_DIFFER,
  loadSharing,
  SharingConflictError,
  SharingIncompleteError,
  SharingRefreshError,
  type SharingSession,
  type SharingSnapshot,
} from "../src/apps/drive/lib/sharing/adapter";
import type { SharingState } from "../src/apps/drive/lib/sharing/types";
import { CLOSE_PROFILE, PROFILE_STAYS_PUBLIC } from "../src/apps/home/lib/permissions";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import {
  ACP,
  ALICE,
  document as accessDocument,
  authorization,
  BOB,
  FILE,
  PUBLIC,
  policy,
} from "./sharing-fixtures";

vi.mock("../src/apps/drive/lib/sharing/adapter", async (original) => ({
  ...(await original<typeof import("../src/apps/drive/lib/sharing/adapter")>()),
  loadSharing: vi.fn(),
  applySharing: vi.fn(),
}));
const load = vi.mocked(loadSharing);
const apply = vi.mocked(applySharing);
vi.mock("../src/shell/groups/group-sharing", () => ({
  GroupSharing: ({
    url,
    targets = [url],
    onSaved,
  }: {
    url: string;
    targets?: string[];
    onSaved(): void;
  }) => (
    <button type="button" data-targets={targets.join(" ")} onClick={onSaved}>
      Share group fixture
    </button>
  ),
}));
const own = { inherited: false, explicit: true, sources: [`${FILE}.acl`] };
const state: SharingState = {
  people: [
    { webId: ALICE, role: "owner", ...own },
    { webId: BOB, role: "viewer", ...own },
  ],
  link: "none",
  public: "none",
  general: { inherited: false, explicit: false, sources: [] },
};
function snapshot(next = state, canManage = true): SharingSnapshot {
  // The SDK token is opaque; the mocked adapter never inspects it.
  const grants = { url: FILE, grants: [], version: "test" } as unknown as GrantSnapshot;
  return { resource: FILE, grants, state: next, canManage, contentsDiffer: false };
}
const session: SharingSession = { fetch, webId: ALICE, storageUrl: "https://example.org/" };
const onClose = vi.fn();
const onSaved = vi.fn();
function show(options: Partial<DriveShareDialogProps> = {}) {
  return render(
    <DriveShareDialog
      item={{ name: "report.txt", url: FILE }}
      session={session}
      link="/drive/p/shared-file"
      onClose={onClose}
      onSaved={onSaved}
      {...options}
    />,
  );
}
async function ready() {
  await screen.findByRole("heading", { name: "People with access" });
}
// The signed-in account (Alice) reads "(you)" through the shell dialog's selfWebId.
const row = (webId: string) =>
  screen.getByRole("listitem", { name: webId === ALICE ? `${webId} (you)` : webId });
function choose(combobox: HTMLElement, option: string) {
  fireEvent.keyDown(combobox, { key: "ArrowDown" });
  fireEvent.click(screen.getByRole("option", { name: option }));
}
const general = () => screen.getByRole("combobox", { name: "General access" }) as HTMLButtonElement;

beforeEach(() => {
  vi.clearAllMocks();
  load.mockResolvedValue(snapshot());
  apply.mockImplementation(async (_session, _snapshot, selection) =>
    snapshot({
      ...state,
      ...selection,
      people: selection.people.map((p) => ({ ...p, ...own })),
    }),
  );
  load.mockResolvedValue(snapshot());
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })),
  );
  Element.prototype.scrollIntoView = vi.fn();
  HTMLElement.prototype.hasPointerCapture = () => false;
  HTMLElement.prototype.setPointerCapture = () => {};
  HTMLElement.prototype.releasePointerCapture = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("keeps the app's own access checks, notice and cancellation when changing a person", async () => {
  const notice = "Comments are shared with the document.";
  let saved = snapshot();
  const read = vi.fn(async () => saved);
  const write = vi.fn<NonNullable<DriveShareDialogProps["apply"]>>(
    async (_session, shown, selection) => {
      expect(shown).toBe(saved);
      saved = snapshot({
        ...state,
        people: selection.people.map((person) => ({ ...person, ...own })),
      });
      return saved;
    },
  );
  show({ load: read, apply: write, collabNote: notice });
  await ready();
  expect(screen.getByText(notice)).toBeTruthy();
  choose(screen.getByRole("combobox", { name: `Role for ${BOB}` }), "Editor");
  await waitFor(() => expect(within(row(BOB)).getByText("Editor")).toBeTruthy());
  expect(write).toHaveBeenCalledOnce();
  expect(write.mock.calls[0]?.[3]).toBeInstanceOf(AbortSignal);
  expect(read).toHaveBeenCalledTimes(2);
  expect(apply).not.toHaveBeenCalled();
  expect(load).not.toHaveBeenCalled();
});

it("shows Drive access in the shared dialog with the owner locked and Commenter not offered", async () => {
  show();
  await ready();
  expect(screen.getByRole("dialog", { name: "Share report.txt" })).toBeTruthy();
  expect(within(row(ALICE)).queryByRole("combobox")).toBeNull();
  expect(within(row(ALICE)).getByText("Owner")).toBeTruthy();
  expect(load).toHaveBeenCalledWith(session, FILE);
  fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
  await screen.findByText("Link copied");
  expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
    `${window.location.origin}/drive/p/shared-file`,
  );
  expect(screen.getByRole("radio", { name: "Editor" })).toBeTruthy();
  expect(screen.queryByRole("radio", { name: "Commenter" })).toBeNull();
  expect(screen.queryByRole("radio", { name: "Manager" })).toBeNull();
});

it("asks before the account's own profile is closed, and says it stays public with its folder", async () => {
  const open = { ...state, link: "viewer", public: "viewer" } as SharingState;
  load.mockResolvedValue(snapshot(open));
  const profile = ALICE.replace(/#.*$/, "");
  show({ item: { name: "card", url: profile } });
  await ready();
  choose(general(), "Restricted");
  expect(await screen.findByText(CLOSE_PROFILE.title)).toBeTruthy();
  cleanup();
  show({ item: { name: "example.org", url: session.storageUrl } });
  await ready();
  expect(await screen.findByText(PROFILE_STAYS_PUBLIC)).toBeTruthy();
  expect(apply).not.toHaveBeenCalled();
});

it("adds, changes and removes people through conditional full selections", async () => {
  const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null));
  show({ session: { ...session, fetch: send } });
  await ready();
  const input = screen.getByRole("combobox", { name: "Add people" });
  fireEvent.change(input, { target: { value: "https://example.org/carol#me" } });
  fireEvent.keyDown(input, { key: "Enter" });
  fireEvent.click(screen.getByRole("button", { name: "Share" }));
  await waitFor(() => expect(apply).toHaveBeenCalledOnce());
  // The write keeps this exact account's fetch, with the dialog's timeout.
  const transport = apply.mock.calls[0]?.[0];
  if (!transport) throw new Error("Missing sharing transport");
  expect(transport.fetch).not.toBe(send);
  await transport.fetch(FILE, { method: "HEAD" });
  expect(send).toHaveBeenCalledExactlyOnceWith(FILE, {
    method: "HEAD",
    signal: expect.any(AbortSignal),
  });
  expect(apply).toHaveBeenLastCalledWith({ ...session, fetch: transport.fetch }, snapshot(), {
    people: [
      { webId: ALICE, role: "owner" },
      { webId: BOB, role: "viewer" },
      { webId: "https://example.org/carol#me", role: "viewer" },
    ],
    link: "none",
    public: "none",
  });
  expect(onSaved).toHaveBeenCalledOnce();
  await ready();
  choose(screen.getByRole("combobox", { name: `Role for ${BOB}` }), "Editor");
  await waitFor(() => expect(apply).toHaveBeenCalledTimes(2));
  expect(apply.mock.lastCall?.[2].people).toContainEqual({ webId: BOB, role: "editor" });
  await waitFor(() =>
    expect(
      (screen.getByRole("combobox", { name: `Role for ${BOB}` }) as HTMLButtonElement).disabled,
    ).toBe(false),
  );
  choose(screen.getByRole("combobox", { name: `Role for ${BOB}` }), "Remove access");
  await waitFor(() => expect(apply).toHaveBeenCalledTimes(3));
  expect(apply.mock.lastCall?.[2].people).toEqual([{ webId: ALICE, role: "owner" }]);
});

it("changes general access to a public link, its role, and back to restricted", async () => {
  load.mockImplementation(async () => apply.mock.results.at(-1)?.value ?? snapshot());
  show();
  await ready();
  choose(general(), "Anyone with the link");
  await waitFor(() => expect(apply).toHaveBeenCalledOnce());
  expect(apply.mock.lastCall?.[2]).toMatchObject({ link: "viewer", public: "viewer" });
  const role = await screen.findByRole("combobox", { name: "General access role" });
  await waitFor(() => expect((role as HTMLButtonElement).disabled).toBe(false));
  choose(role, "Editor");
  await waitFor(() => expect(apply).toHaveBeenCalledTimes(2));
  expect(apply.mock.lastCall?.[2]).toMatchObject({ link: "editor", public: "viewer" });
  await waitFor(() => expect(general().disabled).toBe(false));
  choose(general(), "Restricted");
  await waitFor(() => expect(apply).toHaveBeenCalledTimes(3));
  expect(apply.mock.lastCall?.[2]).toMatchObject({ link: "none", public: "none" });
});

it("locks inherited people and explains inherited general access", async () => {
  load.mockResolvedValue(
    snapshot({
      ...state,
      people: state.people.map((p) =>
        p.webId === BOB ? { ...p, inherited: true, sources: ["https://example.org/.acl"] } : p,
      ),
      link: "viewer",
      public: "viewer",
      general: { inherited: true, explicit: false, sources: ["https://example.org/drive/.acl"] },
    }),
  );
  show();
  await ready();
  expect(
    (screen.getByRole("combobox", { name: `Role for ${BOB}` }) as HTMLButtonElement).disabled,
  ).toBe(true);
  // The place is named, never the address of its rules.
  expect(within(row(BOB)).getByText("Inherited from your storage")).toBeTruthy();
  expect(screen.queryByText(/Inherited from .*\.acl/)).toBeNull();
  expect(
    screen.getByText(/General access is inherited from https:\/\/example.org\/drive\/.acl/),
  ).toBeTruthy();
});

it("shows a read-only reason with every change disabled, and folder and app notes", async () => {
  load.mockResolvedValue({
    ...snapshot(state, false),
    readOnly: "Sharing is unavailable for this item",
    contentsDiffer: true,
    notice: "Coordinated with companions",
  });
  show();
  await ready();
  expect(screen.getByText("Sharing is unavailable for this item").getAttribute("role")).toBe(
    "status",
  );
  expect(screen.getByText("You can't change who has access to this")).toBeTruthy();
  expect(general().disabled).toBe(true);
  expect(screen.queryByRole("button", { name: "Share" })).toBeNull();
  expect(screen.getByRole("combobox", { name: "Add people" }).matches(":disabled")).toBe(true);
  expect(screen.getByText(CONTENTS_DIFFER).getAttribute("role")).toBe("note");
  expect(screen.getByText("Coordinated with companions").getAttribute("role")).toBe("note");
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});

it("notes how a folder's items with their own sharing are affected", async () => {
  load.mockResolvedValue({ ...snapshot(), resource: "https://example.org/drive/Work/" });
  show({ item: { name: "Work", url: "https://example.org/drive/Work/" } });
  await ready();
  expect(screen.getByText(CONTENTS_DIFFER).getAttribute("role")).toBe("note");
});

it("shows load failures and retries them", async () => {
  load.mockRejectedValueOnce(new Error("Cannot read ACL"));
  show();
  expect((await screen.findByRole("alert")).textContent).toBe("Can't load sharing. Try again.");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await ready();
});

it("shows Drive's conflict copy and the reloaded access, never retrying the save", async () => {
  apply.mockRejectedValueOnce(
    new SharingConflictError(
      snapshot({ ...state, people: state.people.filter((p) => p.webId !== BOB) }),
    ),
  );
  load.mockResolvedValueOnce(snapshot());
  load.mockResolvedValue(snapshot({ ...state, people: state.people.slice(0, 1) }));
  show();
  await ready();
  choose(screen.getByRole("combobox", { name: `Role for ${BOB}` }), "Remove access");
  await screen.findByText(
    "Sharing changed since you opened it. The current access is shown; review it and try again.",
  );
  await waitFor(() => expect(screen.queryByRole("listitem", { name: BOB })).toBeNull());
  expect(apply).toHaveBeenCalledOnce();
});

it("reports a partly applied selection and shows the reloaded access", async () => {
  apply.mockRejectedValueOnce(new SharingIncompleteError(snapshot(), [BOB]));
  show();
  await ready();
  choose(screen.getByRole("combobox", { name: `Role for ${BOB}` }), "Remove access");
  await screen.findByText(
    `Sharing wasn't saved as chosen for ${BOB}. The current access is shown; review it and try again.`,
  );
  expect(row(BOB)).toBeTruthy();
  expect(onSaved).toHaveBeenCalledOnce();
});

it("clears controls and group sharing after an unconfirmed save whose reload fails", async () => {
  apply.mockRejectedValueOnce(new SharingRefreshError(new Error("Refresh returned 503")));
  load.mockResolvedValueOnce(snapshot());
  load.mockRejectedValue(new Error("Still unavailable"));
  const groupTargets = vi.fn((loaded: SharingSnapshot) => [loaded.resource, `${FILE}-parts/`]);
  show({ groupTargets });
  await ready();
  expect(screen.getByRole("button", { name: "Share group fixture" })).toBeTruthy();
  choose(general(), "Anyone with the link");
  await screen.findByText(/sharing change was sent, but current access couldn't be reloaded/);
  // The write and the dropped snapshot each refresh Drive's cached access (idempotent).
  expect(onSaved).toHaveBeenCalled();
  // No access that can't be confirmed stays editable, and groups never fall back to the item.
  await screen.findByRole("button", { name: "Retry" });
  expect(screen.queryByRole("heading", { name: "People with access" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Share group fixture" })).toBeNull();
  expect(screen.queryByRole("combobox", { name: "General access" })).toBeNull();
  load.mockResolvedValue(snapshot({ ...state, link: "viewer", public: "viewer" }));
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await ready();
  expect(general().textContent).toContain("Anyone with the link");
  expect(
    screen.getByRole("button", { name: "Share group fixture" }).getAttribute("data-targets"),
  ).toBe(`${FILE} ${FILE}-parts/`);
  expect(apply).toHaveBeenCalledOnce();
});

it("refreshes Drive's access after a group change reported by the shell dialog (sst-c92e)", async () => {
  show();
  await ready();
  expect(onSaved).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Share group fixture" }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  await ready();
  expect(onSaved).toHaveBeenCalledOnce();
});
it("marks the signed-in account's row as you (sst-c92e)", async () => {
  show();
  await ready();
  expect(screen.getByRole("listitem", { name: `${ALICE} (you)` }).textContent).toContain("(you)");
  expect(row(BOB).textContent).not.toContain("(you)");
});

it("never shows a replaced account's snapshot, nor its late reloads", async () => {
  load.mockResolvedValue({ ...snapshot(), notice: "First account notice" });
  const view = show();
  await screen.findByText("First account notice");
  let finish!: (value: SharingSnapshot) => void;
  load.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
  view.rerender(
    <DriveShareDialog
      item={{ name: "report.txt", url: FILE }}
      session={{ ...session, webId: BOB }}
      link="/drive/p/shared-file"
      onClose={onClose}
      onSaved={onSaved}
    />,
  );
  expect(screen.queryByText("First account notice")).toBeNull();
  await act(async () => finish({ ...snapshot(), notice: "Second account notice" }));
  await screen.findByText("Second account notice");
});

it("keeps every dismissal route closed while a write is in flight", async () => {
  load.mockResolvedValue(snapshot({ ...state, link: "viewer", public: "viewer" }));
  let reject!: (reason: unknown) => void;
  apply.mockImplementationOnce(
    () =>
      new Promise((_resolve, fail) => {
        reject = fail;
      }),
  );
  show();
  await ready();
  choose(general(), "Restricted");
  await screen.findByText("Saving general access…");
  fireEvent.keyDown(document, { key: "Escape" });
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => reject(new Error("Couldn't save sharing (500)")));
  await screen.findByText("Couldn't save sharing (500)");
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  expect(onClose).toHaveBeenCalledOnce();
});

it("runs the app's repair Save and passes group targets from the loaded snapshot", async () => {
  load.mockResolvedValue({ ...snapshot(), needsSave: true, notice: "Parts differ" });
  const groupTargets = vi.fn((loaded: SharingSnapshot) => [loaded.resource, `${FILE}-parts/`]);
  show({ groupTargets });
  await ready();
  expect(
    screen.getByRole("button", { name: "Share group fixture" }).getAttribute("data-targets"),
  ).toBe(`${FILE} ${FILE}-parts/`);
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(apply).toHaveBeenCalledOnce());
  expect(apply.mock.lastCall?.[2]).toEqual(state);
  await screen.findByText("Sharing saved");
});

it("refuses writes and shows the reason an app blocks sharing for", async () => {
  const view = show();
  await ready();
  view.rerender(
    <DriveShareDialog
      item={{ name: "report.txt", url: FILE }}
      session={session}
      link="/drive/p/shared-file"
      onClose={onClose}
      onSaved={onSaved}
      disabledReason="Read-only documents cannot be shared."
    />,
  );
  expect(screen.getByText("Read-only documents cannot be shared.")).toBeTruthy();
  choose(screen.getByRole("combobox", { name: `Role for ${BOB}` }), "Editor");
  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toBe("Read-only documents cannot be shared."),
  );
  expect(apply).not.toHaveBeenCalled();
});

it("hands focus back to Drive once the dialog has closed", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  try {
    const restore = vi.fn();
    const view = show({ onCloseAutoFocus: restore });
    view.unmount();
    expect(restore).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(restore).toHaveBeenCalledOnce();
    const plain = show();
    plain.unmount();
    vi.runAllTimers();
    expect(restore).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

it.each(
  (["wac", "acp"] as const).flatMap((model) =>
    [false, true].map((wasPublic) => ({ model, wasPublic })),
  ),
)("rechecks the real $model policy after a committed PUT loses its response (was public: $wasPublic)", async ({
  model,
  wasPublic,
}) => {
  const actual = await vi.importActual<typeof import("../src/apps/drive/lib/sharing/adapter")>(
    "../src/apps/drive/lib/sharing/adapter",
  );
  const pod = createDemoPod({ root: session.storageUrl });
  await pod.fetch(FILE, { method: "PUT", body: "report" });
  const doc = accessDocument(model);
  if (model === "wac") {
    authorization(doc, ALICE, ["Read", "Write", "Control"]);
    if (wasPublic) authorization(doc, PUBLIC, ["Read"]);
  } else {
    // CSS ACP managers hold resource Control (the SDK's default dialect).
    policy(doc, ALICE, ["Read", "Write", "Control"]);
    if (wasPublic) policy(doc, PUBLIC, ["Read"]);
  }
  await pod.fetch(doc.source, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: await serialize([...doc.dataset]),
  });
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    const response = await pod.fetch(url, init);
    if (init?.method === "PUT") throw new TypeError("Failed to fetch");
    if (model === "wac" || String(url).endsWith(".acr")) return response;
    const headers = new Headers(response.headers);
    headers.set("link", `<${String(url)}.acr>; rel="${ACP}accessControl"`);
    return new Response(response.body, { status: response.status, headers });
  });
  load.mockImplementation(actual.loadSharing);
  apply.mockImplementation(actual.applySharing);
  show({ session: { ...session, fetch } });
  await ready();
  choose(general(), wasPublic ? "Restricted" : "Anyone with the link");
  await screen.findByText(/sharing write outcome is unknown/);
  // The dialog reloads the real policy, which the lost PUT did change.
  await waitFor(() =>
    expect(general().textContent).toContain(wasPublic ? "Restricted" : "Anyone with the link"),
  );
  expect(fetch.mock.calls.filter(([, init]) => init?.method === "PUT")).toHaveLength(1);
});
