// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// Reuse the suite-ui DOM harness already used by the shell and Drive tests.
import { createRequire } from "node:module";
import { Fragment, useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, deferred, h } from "./drive-ui-dom";

const requireUi = createRequire(
  new URL("../../../packages/suite-ui/package.json", import.meta.url),
);
const { cleanup, fireEvent, render, screen, waitFor, within } = requireUi(
  "@testing-library/react",
) as typeof import("../../../packages/suite-ui/node_modules/@testing-library/react");
const axe = requireUi(
  "axe-core",
) as typeof import("../../../packages/suite-ui/node_modules/axe-core");

import { MAX_PURPOSE_LENGTH } from "@jeswr/pod-access/requests-solid";
import { Toaster } from "@jeswr/suite-ui";
import { SessionContext } from "../src/lib/session/shell-pod-session";
import type { PodSession } from "../src/lib/session/types";
import { MemorySharingAdapter } from "../src/shell/share/memory-adapter";
import { RequestAccess } from "../src/shell/share/request-access";
import { ShareDialog, type ShareDialogProps } from "../src/shell/share/share-dialog";
import { type ShareCapabilities, ShareError, type SharingState } from "../src/shell/share/types";

const caps: ShareCapabilities = {
  publicLinks: true,
  authenticatedAgentGrants: true,
  grantExpiry: true,
  grantPurpose: true,
  notifyAgents: true,
  accessRequests: true,
  managerRole: true,
};
const initial: SharingState = {
  people: [
    { webId: "https://example.org/rowan#me", name: "Rowan Vale", role: "owner" },
    { webId: "https://example.org/ash#me", name: "Ash Reed", role: "viewer" },
    {
      webId: "https://example.org/ivo#me",
      name: "Ivo Marsh",
      role: "viewer",
      inherited: { from: "https://example.org/storage/", fromName: "My storage" },
    },
  ],
  general: { mode: "restricted" },
  canManage: true,
};
const url = "https://example.org/storage/notes";
const defaults = (adapter = new MemorySharingAdapter(initial, 0)): ShareDialogProps => ({
  open: true,
  onOpenChange: vi.fn(),
  adapter,
  caps,
  url,
  name: "Project notes",
  kind: "document",
  suiteHref: "https://suite.example/docs/d/notes",
});
beforeEach(() => {
  for (const name of [
    "HTMLFormElement",
    "HTMLSelectElement",
    "HTMLButtonElement",
    "SVGElement",
    "DocumentFragment",
  ] as const)
    vi.stubGlobal(name, window[name]);
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })),
  );
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  window.HTMLElement.prototype.hasPointerCapture = () => false;
  window.HTMLElement.prototype.setPointerCapture = () => {};
  window.HTMLElement.prototype.releasePointerCapture = () => {};
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
});
afterEach(cleanup);
async function loaded() {
  await screen.findByRole("heading", { name: "People with access" });
  return screen.getByRole("dialog");
}
async function accessible() {
  const result = await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } });
  expect(
    result.violations.filter((issue) => issue.impact === "serious" || issue.impact === "critical"),
  ).toEqual([]);
}
async function selectRawPerson() {
  const picker = screen.getByRole("combobox", { name: "Add people" });
  fireEvent.change(picker, { target: { value: "https://example.org/sage#me" } });
  fireEvent.keyDown(picker, { key: "Enter" });
  fireEvent.click(screen.getByRole("button", { name: "Share" }));
}
it("names people from their public profiles, and always shows whose account it is", async () => {
  // Access rules hold only Account IDs, so on a real server the dialog listed bare addresses.
  const root = "https://pod.example/ash/";
  const profile = `${root}profile/card`;
  const ash = `${profile}#me`;
  const publicFetch = vi.fn(async (input: RequestInfo | URL) =>
    String(input) === "https://pod.example/bo/profile/card"
      ? new Response('<#me> <http://xmlns.com/foaf/0.1/name> "Bo Lind".', {
          headers: { "content-type": "text/turtle" },
        })
      : new Response(null, { status: 404 }),
  );
  const session = {
    mode: "solid",
    webId: ash,
    displayName: "Ash Reed",
    storageUrl: root,
    fetch: vi.fn(),
    publicFetch,
    subscribe: () => () => {},
  } as unknown as PodSession;
  const adapter = new MemorySharingAdapter(
    {
      ...initial,
      people: [
        { webId: ash, role: "owner" },
        { webId: "https://pod.example/bo/profile/card#me", role: "viewer" },
        { webId: "https://pod.example/unknown/profile/card#me", role: "viewer" },
      ],
    },
    0,
  );
  render(
    h(
      SessionContext,
      {
        value: {
          status: "ready",
          session,
          extension: { status: "absent" },
          connectExtension: async () => {},
        } as never,
      },
      h(ShareDialog, { ...defaults(adapter), selfWebId: ash }),
    ),
  );
  await loaded();
  const bo = await screen.findByRole("listitem", { name: "Bo Lind" });
  expect(within(bo).getByText("pod.example/bo")).toBeTruthy();
  expect(within(bo).getByRole("combobox", { name: "Role for Bo Lind" })).toBeTruthy();
  expect(screen.getByRole("listitem", { name: "Ash Reed (you)" })).toBeTruthy();
  expect(
    screen.getByRole("listitem", { name: "https://pod.example/unknown/profile/card#me" }),
  ).toBeTruthy();
  // The account's credentials are for its own contacts, never for another person's profile.
  for (const [input] of vi.mocked(session.fetch).mock.calls) {
    const url = input instanceof Request ? input.url : String(input);
    expect(url.startsWith(root)).toBe(true);
    expect(url).not.toContain("/bo/");
  }
});
it("does not show an unconfirmed grant and locks the confirmed list after forbidden writes", async () => {
  const adapter = new MemorySharingAdapter(initial, 0);
  const pending = deferred<void>();
  vi.spyOn(adapter, "setPerson").mockImplementationOnce(() => pending.promise);
  render(h(ShareDialog, defaults(adapter)));
  await loaded();
  await selectRawPerson();
  expect(screen.getByText("Saving access…")).toBeTruthy();
  expect(screen.queryByRole("listitem", { name: "https://example.org/sage#me" })).toBeNull();
  await act(() => pending.reject(new ShareError("forbidden")));
  await screen.findByRole("alert");
  expect(screen.getByRole("listitem", { name: "Ash Reed" })).toBeTruthy();
  expect(
    (screen.getByRole("combobox", { name: "Role for Ash Reed" }) as HTMLButtonElement).disabled,
  ).toBe(true);
  expect(adapter.notifications).toHaveLength(0);
  await accessible();
});
it("changes a role, removes access and undoes only the confirmed removal", async () => {
  const adapter = new MemorySharingAdapter(initial, 0);
  render(h(ShareDialog, defaults(adapter)));
  await loaded();
  let row = screen.getByRole("listitem", { name: "Ash Reed" });
  fireEvent.keyDown(within(row).getByRole("combobox"), { key: "ArrowDown" });
  fireEvent.click(screen.getByRole("option", { name: "Editor" }));
  await waitFor(() =>
    expect(
      within(screen.getByRole("listitem", { name: "Ash Reed" })).getByRole("combobox").textContent,
    ).toContain("Editor"),
  );
  row = screen.getByRole("listitem", { name: "Ash Reed" });
  fireEvent.keyDown(within(row).getByRole("combobox"), { key: "ArrowDown" });
  fireEvent.click(screen.getByRole("option", { name: "Remove access" }));
  await waitFor(() => expect(screen.queryByRole("listitem", { name: "Ash Reed" })).toBeNull());
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  await waitFor(() =>
    expect(screen.getByRole("listitem", { name: "https://example.org/ash#me" })).toBeTruthy(),
  );
  expect(
    (await adapter.load(url, new AbortController().signal)).people.find(
      (person) => person.webId === "https://example.org/ash#me",
    )?.role,
  ).toBe("editor");
  await accessible();
});
it.each([
  "named",
  "link",
  "group",
])("doesn't claim access is gone with %s access still present", async (via) => {
  const adapter = new MemorySharingAdapter(
    {
      ...initial,
      ...(via === "link" && { general: { mode: "link" as const, role: "viewer" as const } }),
      ...(via === "group" && { groups: ["https://example.org/team"] }),
    },
    0,
  );
  if (via === "named") vi.spyOn(adapter, "setPerson").mockResolvedValue(undefined);
  render(h(ShareDialog, defaults(adapter)));
  await loaded();
  const row = screen.getByRole("listitem", { name: "Ash Reed" });
  fireEvent.keyDown(within(row).getByRole("combobox"), { key: "ArrowDown" });
  fireEvent.click(screen.getByRole("option", { name: "Remove access" }));
  if (via === "named") {
    await screen.findByText(/This person still has access/);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  } else {
    await screen.findByText(/Access through a link or group may still apply/);
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
  }
  expect(screen.queryByText(/Removed access for Ash Reed/)).toBeNull();
});
it("keeps its Undo toast inside the modal while the page has its own region", async () => {
  const adapter = new MemorySharingAdapter(initial, 0);
  // An app's page region is mounted first and outranks the shell's; the modal makes it inert.
  render(
    h(Fragment, null, h(Toaster, { position: "bottom-center" }), h(ShareDialog, defaults(adapter))),
  );
  const dialog = await loaded();
  const row = screen.getByRole("listitem", { name: "Ash Reed" });
  fireEvent.keyDown(within(row).getByRole("combobox"), { key: "ArrowDown" });
  fireEvent.click(screen.getByRole("option", { name: "Remove access" }));
  const undo = await screen.findByRole("button", { name: "Undo" });
  expect(dialog.contains(undo)).toBe(true);
  expect(screen.getAllByText("Removed access for Ash Reed")).toHaveLength(1);
  fireEvent.click(undo);
  await waitFor(() =>
    expect(screen.getByRole("listitem", { name: "https://example.org/ash#me" })).toBeTruthy(),
  );
});
it("shows its message under the title on phones, clear of Done", async () => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: query === "(max-width: 767px)",
      addEventListener() {},
      removeEventListener() {},
    })),
  );
  render(h(ShareDialog, defaults()));
  const dialog = await loaded();
  const row = screen.getByRole("listitem", { name: "Ash Reed" });
  fireEvent.keyDown(within(row).getByRole("combobox"), { key: "ArrowDown" });
  fireEvent.click(screen.getByRole("option", { name: "Remove access" }));
  const undo = await screen.findByRole("button", { name: "Undo" });
  const region = undo.closest<HTMLElement>("[data-sonner-toaster]");
  expect(region?.dataset.yPosition).toBe("top");
  // In the page's order too: after the title, before everything it describes.
  const before = (a: Element, b: Element) =>
    !!(a.compareDocumentPosition(b) & window.Node.DOCUMENT_POSITION_FOLLOWING);
  expect(before(within(dialog).getByRole("heading", { name: /Share Project notes/ }), undo)).toBe(
    true,
  );
  expect(before(undo, within(dialog).getByRole("region", { name: "Add people" }))).toBe(true);
});
it("keeps owner and inherited rows read-only and gates roles, expiry and general access", async () => {
  render(
    h(ShareDialog, {
      ...defaults(),
      kind: "folder",
      caps: {
        ...caps,
        managerRole: false,
        grantExpiry: false,
        grantPurpose: false,
        notifyAgents: false,
        publicLinks: false,
        authenticatedAgentGrants: false,
      },
    }),
  );
  await loaded();
  expect(
    within(screen.getByRole("listitem", { name: "Rowan Vale" })).queryByRole("combobox"),
  ).toBeNull();
  expect(
    (screen.getByRole("combobox", { name: "Role for Ivo Marsh" }) as HTMLButtonElement).disabled,
  ).toBe(true);
  expect(screen.getByRole("link", { name: "Inherited from My storage" }).getAttribute("href")).toBe(
    "https://example.org/storage/",
  );
  // End dates this storage can't enforce are explained in one line, not offered.
  expect(screen.queryByRole("radio", { name: "1 day" })).toBeNull();
  expect(screen.getByText(/^Not available on this storage: .* and end dates\./)).toBeTruthy();
  expect(screen.queryByText("What is this for?")).toBeNull();
  expect(screen.queryByText("Notify people")).toBeNull();
  expect(screen.getByRole("radio", { name: "Editor" })).toBeTruthy();
  expect(screen.queryByRole("radio", { name: "Manager" })).toBeNull();
  expect(screen.queryByRole("radio", { name: "Commenter" })).toBeNull();
  fireEvent.keyDown(screen.getByRole("combobox", { name: "General access" }), {
    key: "ArrowDown",
  });
  expect(
    screen.getByRole("option", { name: "Anyone with the link" }).getAttribute("aria-disabled"),
  ).toBe("true");
  expect(
    screen.getByRole("option", { name: "Anyone signed in" }).getAttribute("aria-disabled"),
  ).toBe("true");
  await accessible();
});
it("reacts to browser offline events and copies the suite URL", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  render(h(ShareDialog, defaults()));
  await loaded();
  await act(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    window.dispatchEvent(new Event("offline"));
  });
  expect(screen.getByText("Reconnect to change sharing")).toBeTruthy();
  expect(
    (screen.getByRole("combobox", { name: "General access" }) as HTMLButtonElement).disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
  await screen.findByText("Link copied");
  expect(writeText).toHaveBeenCalledWith("https://suite.example/docs/d/notes");
  await accessible();
});
it("restores focus to the opener after Done", async () => {
  const adapter = new MemorySharingAdapter(initial, 0);
  function Harness() {
    const [open, onOpenChange] = useState(false);
    return h(
      "main",
      {},
      h("button", { onClick: () => onOpenChange(true) }, "Open sharing"),
      h(ShareDialog, { ...defaults(adapter), open, onOpenChange }),
    );
  }
  render(h(Harness));
  const opener = screen.getByRole("button", { name: "Open sharing" });
  await act(() => opener.focus());
  fireEvent.click(opener);
  await loaded();
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(opener);
});
it("requests access only after an accepted write, reports errors, retries, and falls back to account copy", async () => {
  const adapter = new MemorySharingAdapter(initial, 0);
  const pending = deferred<void>();
  const request = vi.spyOn(adapter, "requestAccess").mockImplementationOnce(() => pending.promise);
  const copy = vi.fn();
  const view = render(h(RequestAccess, { url, adapter, caps, onCopyAccountId: copy }));
  fireEvent.change(screen.getByRole("textbox", { name: "Message (optional)" }), {
    target: { value: "Please share" },
  });
  const purpose = screen.getByRole("textbox", { name: "What is this for?" });
  // The input stops at the sender's purpose cap rather than failing the request later.
  expect(purpose.getAttribute("maxlength")).toBe(String(MAX_PURPOSE_LENGTH));
  fireEvent.change(purpose, { target: { value: "Planning" } });
  fireEvent.click(screen.getByRole("button", { name: "Request access" }));
  expect(screen.queryByText("Request sent to the owner")).toBeNull();
  expect(request).toHaveBeenCalledWith(url, {
    role: "viewer",
    message: "Please share",
    purpose: "Planning",
  });
  await act(() => pending.reject(new ShareError("network")));
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "Request access" }));
  await screen.findByText("Request sent to the owner");
  view.rerender(
    h(RequestAccess, {
      url,
      adapter,
      caps: { ...caps, accessRequests: false },
      onCopyAccountId: copy,
    }),
  );
  expect(screen.getByText("Ask the owner to share this with you")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Copy my Account ID" }));
  await screen.findByText("Account ID copied");
  expect(copy).toHaveBeenCalledOnce();
  await accessible();
});
it("ignores a late grant completion after the resource changes", async () => {
  const adapter = new MemorySharingAdapter(initial, 0);
  const pending = deferred<void>();
  vi.spyOn(adapter, "setPerson").mockImplementationOnce(() => pending.promise);
  const view = render(h(ShareDialog, defaults(adapter)));
  await loaded();
  await selectRawPerson();
  view.rerender(h(ShareDialog, { ...defaults(adapter), url: `${url}-other` }));
  await loaded();
  await act(() => pending.resolve());
  expect(screen.queryByRole("listitem", { name: "https://example.org/sage#me" })).toBeNull();
  expect(adapter.notifications).toHaveLength(0);
});
it("uses a bottom sheet on small screens and recovers a failed initial load", async () => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: true, addEventListener() {}, removeEventListener() {} })),
  );
  const adapter = new MemorySharingAdapter(initial, 0);
  adapter.failNext("network");
  const load = vi.spyOn(adapter, "load");
  render(h(ShareDialog, defaults(adapter)));
  // Switching from the server's desktop fallback aborts that first load; exactly one live load fails.
  await screen.findByRole("alert");
  expect(screen.getByRole("dialog").getAttribute("data-slot")).toBe("sheet-content");
  expect(screen.getByRole("button", { name: "Copy link" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await loaded();
  expect(load.mock.calls.some(([, signal]) => signal.aborted)).toBe(true);
  await accessible();
});
it("ignores a request completion after switching accounts on the same resource", async () => {
  const oldAdapter = new MemorySharingAdapter(initial, 0);
  const pending = deferred<void>();
  vi.spyOn(oldAdapter, "requestAccess").mockImplementationOnce(() => pending.promise);
  const view = render(
    h(RequestAccess, { url, adapter: oldAdapter, caps, onCopyAccountId: vi.fn() }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Request access" }));
  const adapter = new MemorySharingAdapter(initial, 0);
  view.rerender(h(RequestAccess, { url, adapter, caps, onCopyAccountId: vi.fn() }));
  await act(() => pending.resolve());
  expect(screen.queryByText("Request sent to the owner")).toBeNull();
  expect(screen.getByRole("button", { name: "Request access" })).toBeTruthy();
});

it("keeps an existing unsupported general grant visible while preventing role widening", async () => {
  const adapter = new MemorySharingAdapter(
    { ...initial, general: { mode: "link", role: "viewer" } },
    0,
  );
  render(h(ShareDialog, { ...defaults(adapter), caps: { ...caps, publicLinks: false } }));
  await loaded();
  expect(screen.getByText("Anyone with the link can view")).toBeTruthy();
  expect(
    (screen.getByRole("combobox", { name: "General access role" }) as HTMLButtonElement).disabled,
  ).toBe(true);
  // Restriction remains available even when this storage cannot create new public grants.
  expect(
    (screen.getByRole("combobox", { name: "General access" }) as HTMLButtonElement).disabled,
  ).toBe(false);
});

// AUTHORED-BY Claude Opus 5.6
it("starts on the dialog's name, then in the box for people once access has loaded", async () => {
  const adapter = new MemorySharingAdapter(initial, 0);
  const answer = deferred<SharingState>();
  adapter.load = () => answer.promise;
  render(h(ShareDialog, defaults(adapter)));
  const title = screen.getByRole("heading", { name: "Share Project notes" });
  await waitFor(() => expect(document.activeElement).toBe(title));
  await act(async () => answer.resolve(initial));
  const box = screen.getByRole("combobox", { name: "Add people" });
  await waitFor(() => expect(document.activeElement).toBe(box));
  // Its list waits, so that it doesn't cover who has access.
  expect(box.getAttribute("aria-expanded")).toBe("false");
});

it("leaves focus where the person has put it while access loads", async () => {
  const adapter = new MemorySharingAdapter(initial, 0);
  const answer = deferred<SharingState>();
  adapter.load = () => answer.promise;
  render(h(ShareDialog, defaults(adapter)));
  const copy = screen.getByRole("button", { name: "Copy link" });
  await act(() => copy.focus());
  await act(async () => answer.resolve(initial));
  await loaded();
  expect(document.activeElement).toBe(copy);
});

it("stays on the name on a phone, where the box would bring up the keyboard", async () => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: true, addEventListener() {}, removeEventListener() {} })),
  );
  render(h(ShareDialog, defaults()));
  await loaded();
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Share Project notes" }));
});

const SAGE = "https://example.org/sage#me";
const SAGE_NAMED = { webId: SAGE, displayName: "Sage Lind" };
async function choose(query: string) {
  const picker = screen.getByRole("combobox", { name: "Add people" });
  fireEvent.change(picker, { target: { value: query } });
  fireEvent.click(await screen.findByRole("option", { name: /Sage Lind/ }));
}
function hosted(adapter: MemorySharingAdapter, props: Partial<ShareDialogProps> = {}) {
  const closed = vi.fn();
  const setPerson = vi.spyOn(adapter, "setPerson");
  const setGeneral = vi.spyOn(adapter, "setGeneral");
  function Host() {
    const [open, setOpen] = useState(true);
    return h(ShareDialog, {
      ...defaults(adapter),
      contacts: [SAGE_NAMED],
      ...props,
      open,
      onOpenChange: (next: boolean) => {
        if (!next) closed();
        setOpen(next);
      },
    });
  }
  render(h(Host));
  return { closed, setPerson, setGeneral };
}

it.each([
  false,
  true,
])("keeps the invitation and the pending grant on rotation (phone %s)", async (phone) => {
  const screenSize = Object.assign(new window.EventTarget(), { matches: phone });
  vi.stubGlobal("matchMedia", (query: string) =>
    query === "(max-width: 767px)"
      ? screenSize
      : Object.assign(new window.EventTarget(), { matches: false }),
  );
  const rotate = async () => {
    screenSize.matches = !screenSize.matches;
    await act(() => screenSize.dispatchEvent(new window.Event("change")));
  };
  const adapter = new MemorySharingAdapter(initial, 0);
  const write = adapter.setPerson.bind(adapter);
  const { setPerson } = hosted(adapter);
  const pending = deferred<void>();
  setPerson.mockImplementationOnce(async (...args) => {
    await pending.promise;
    await write(...args);
  });
  await loaded();
  await choose("sage");
  fireEvent.click(screen.getByRole("radio", { name: "Editor" }));
  const message = () => screen.getByLabelText<HTMLInputElement>("Message");
  fireEvent.change(message(), { target: { value: "Please edit the last paragraph." } });
  await rotate();
  await loaded();
  expect(message().value).toBe("Please edit the last paragraph.");
  expect(screen.getByRole<HTMLInputElement>("radio", { name: "Editor" }).checked).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Share" }));
  await waitFor(() => expect(setPerson).toHaveBeenCalledOnce());
  await rotate();
  expect(setPerson.mock.calls[0]?.[3]?.signal?.aborted).toBe(false);
  await act(() => pending.resolve());
  await waitFor(() =>
    expect(adapter.notifications).toEqual([
      { url, webIds: [SAGE], message: "Please edit the last paragraph." },
    ]),
  );
  expect(setPerson).toHaveBeenCalledExactlyOnceWith(url, SAGE, "editor", expect.anything());
});

it("shares from its main button while someone is chosen, and says so only once it is true", async () => {
  const adapter = new MemorySharingAdapter(initial, 0);
  const { closed, setPerson } = hosted(adapter);
  await loaded();
  expect(screen.getByRole("button", { name: "Done" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Share" })).toBeNull();
  await choose("sage");
  expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
  expect(screen.queryByText(/^(?:Added|Shared with) Sage/)).toBeNull();
  // Role and Share: two presses after the person.
  fireEvent.click(screen.getByRole("radio", { name: "Editor" }));
  fireEvent.click(screen.getByRole("button", { name: "Share" }));
  await screen.findByText("Shared with Sage Lind");
  expect(setPerson).toHaveBeenCalledWith(url, SAGE, "editor", expect.anything());
  // The second half of a double-click lands on Done, which took the button's place.
  const done = screen.getByRole("button", { name: "Done" });
  fireEvent.click(done, { detail: 2 });
  expect(closed).not.toHaveBeenCalled();
  fireEvent.click(done);
  expect(closed).toHaveBeenCalledTimes(1);
});

it.each([
  "query",
  "message",
  "purpose",
])("asks before closing on a typed %s without picked people", async (field) => {
  const { closed, setPerson } = hosted(new MemorySharingAdapter(initial, 0));
  const dialog = await loaded();
  const box =
    field === "query"
      ? screen.getByRole<HTMLInputElement>("combobox", { name: "Add people" })
      : screen.getByLabelText<HTMLInputElement>(
          field === "message" ? "Message" : "What is this for?",
        );
  fireEvent.change(box, { target: { value: "Sage" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
  expect(closed).not.toHaveBeenCalled();
  const question = await screen.findByRole("alertdialog");
  fireEvent.click(within(question).getByRole("button", { name: "Keep editing" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(box.isConnected).toBe(true);
  expect(box.value).toBe("Sage");
  expect(setPerson).not.toHaveBeenCalled();
});

it("asks before Close or Escape throws away someone who was chosen", async () => {
  const { closed, setPerson } = hosted(new MemorySharingAdapter(initial, 0));
  const dialog = await loaded();
  await choose("sage");
  fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
  const question = await screen.findByRole("alertdialog", {
    name: "Close without sharing with Sage Lind?",
  });
  fireEvent.click(within(question).getByRole("button", { name: "Keep editing" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(screen.getByRole("button", { name: "Share" })).toBeTruthy();
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  fireEvent.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard" }),
  );
  expect(closed).toHaveBeenCalledTimes(1);
  expect(setPerson).not.toHaveBeenCalled();
});

it("says whether the people it shares with are told", async () => {
  hosted(new MemorySharingAdapter(initial, 0), { caps: { ...caps, notifyAgents: false } });
  await loaded();
  expect(screen.queryByText(/aren't told/)).toBeNull();
  await choose("sage");
  expect(screen.getByText("They aren't told. Send them the link.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Share" }));
  await screen.findByText("Sage Lind can open this, but isn't told. Send them the link.");
  const email = screen.getByRole("link", { name: "Email" });
  const href = new URL(email.getAttribute("href") ?? "");
  expect(href.protocol).toBe("mailto:");
  expect(href.pathname).toBe("");
  expect(href.searchParams.get("subject")).toBe("Project notes");
  expect(href.searchParams.get("body")).toContain("https://suite.example/docs/d/notes");
  expect(href.searchParams.get("body")).not.toContain(url);
});

it("doesn't offer an empty email when the link won't fit", async () => {
  hosted(new MemorySharingAdapter(initial, 0), {
    caps: { ...caps, notifyAgents: false },
    suiteHref: `https://suite.example/docs/d/${"a".repeat(2000)}`,
  });
  await loaded();
  await choose("sage");
  fireEvent.click(screen.getByRole("button", { name: "Share" }));
  await screen.findByText(/Sage Lind can open this, but isn't told/);
  expect(screen.queryByRole("link", { name: "Email" })).toBeNull();
  expect(screen.getByRole("button", { name: "Copy link" })).toBeTruthy();
});

it("names what the storage lacks, and says what link sharing did, with Undo", async () => {
  const { setGeneral } = hosted(new MemorySharingAdapter(initial, 0), {
    caps: { ...caps, authenticatedAgentGrants: false },
  });
  await loaded();
  expect(screen.getByText(/^Not available on this storage/).textContent).toBe(
    "Not available on this storage: “Anyone signed in”. See what works here",
  );
  fireEvent.keyDown(screen.getByRole("combobox", { name: "General access" }), { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: "Anyone with the link" }));
  await screen.findByText("Anyone who has the link can see this, without signing in.");
  await screen.findByText("Anyone with the link now has access");
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() =>
    expect(setGeneral).toHaveBeenLastCalledWith(url, { mode: "restricted" }, expect.anything()),
  );
  await waitFor(() => expect(screen.getByRole("dialog").textContent).toContain("Shared with 2"));
});
