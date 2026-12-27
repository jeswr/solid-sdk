// @vitest-environment jsdom
// AUTHORED-BY Codex GPT-6
import type { GrantSnapshot } from "@jeswr/pod-access/roles";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ShareFolder } from "@/apps/drive/components/share-folder";
import type { DriveClient } from "@/apps/drive/lib/client/client";
import type { FolderDocument } from "@/apps/drive/lib/documents/document-access";
import { applyToDocuments, folderDocuments } from "@/apps/drive/lib/documents/folder-sharing";
import {
  applySharing,
  loadSharing,
  SharingRefreshError,
  type SharingSnapshot,
} from "@/apps/drive/lib/sharing/adapter";
import { reportsFor } from "@/apps/drive/state/folder-retries";
import type { PodSession } from "@/lib/session/types";
import { tellShared } from "@/lib/shared/tell";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";

vi.mock("@/apps/drive/lib/sharing/adapter", async (original) => ({
  ...(await original<typeof import("@/apps/drive/lib/sharing/adapter")>()),
  loadSharing: vi.fn(),
  applySharing: vi.fn(),
}));
vi.mock("@/apps/drive/lib/documents/folder-sharing", async (original) => ({
  ...(await original<typeof import("@/apps/drive/lib/documents/folder-sharing")>()),
  folderDocuments: vi.fn(),
  applyToDocuments: vi.fn(),
}));
vi.mock("@/shell/share/share-people", () => ({
  useShareSession: () => session,
  useShareNames: () => () => undefined,
  useShareContacts: () => ({ people: [], unaddressed: [] }),
}));
vi.mock("@/shell/groups/group-sharing", () => ({ GroupSharing: () => null }));
vi.mock("@/shell/share/inside-access", async (original) => ({
  ...(await original<typeof import("@/shell/share/inside-access")>()),
  clearInside: async () => ({ changed: [], unchecked: [], remaining: [] }),
}));
vi.mock("@/lib/shared/tell", () => ({
  canTell: () => true,
  tellShared: vi.fn(),
  MESSAGE_LIMIT: 500,
}));

const owner = "https://pod.example/alex/me";
const guest = "https://pod.example/friend/me";
const root = "https://pod.example/alex/";
const folder = `${root}drive/Team/`;
const documents: FolderDocument[] = ["Budget", "Plan", "Agenda"].map((name) => ({
  app: "docs",
  name,
  url: `${root}docs/${name}.ttl`,
  shortcut: `${folder}${name}.shortcut.ttl`,
}));
const [first, second] = documents as [FolderDocument, FolderDocument];
const direct = { sources: [folder], explicit: true, inherited: false };
const complete = { added: documents, failed: [], remaining: [] };
const partial = { added: [first], failed: [second], remaining: [] };
const apply = vi.mocked(applySharing);
const run = vi.mocked(applyToDocuments);
const list = vi.mocked(folderDocuments);
let session: PodSession;
let snapshot: SharingSnapshot;

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  session = {
    mode: "solid",
    webId: owner,
    storageUrl: root,
    fetch: vi.fn(),
    publicFetch: vi.fn(),
    displayName: "Alex",
    subscribe: () => () => {},
  };
  snapshot = {
    resource: folder,
    grants: {} as GrantSnapshot,
    canManage: true,
    contentsDiffer: false,
    state: {
      people: [{ webId: owner, role: "owner", ...direct }],
      general: direct,
      link: "none",
      public: "none",
    },
  };
  vi.mocked(loadSharing).mockImplementation(async () => snapshot);
  apply.mockImplementation(async (_session, before, selection) => {
    snapshot = {
      ...before,
      state: {
        ...before.state,
        ...selection,
        people: selection.people.map((p) => ({ ...p, ...direct })),
      },
    };
    return snapshot;
  });
  run.mockResolvedValue(complete);
  list.mockResolvedValue(documents);
  vi.mocked(tellShared).mockResolvedValue([]);
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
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

const show = () =>
  render(
    <ShareFolder
      session={session}
      client={{} as DriveClient}
      item={{ url: folder, name: "Team" }}
      link="/drive/f/team"
      onSaved={vi.fn()}
      onClose={vi.fn()}
    />,
  );
const scope = () =>
  screen.findByRole("checkbox", { name: "Changes here also apply to the 3 documents in it" });
function invite() {
  const input = screen.getByRole("combobox", { name: "Add people" });
  fireEvent.change(input, { target: { value: guest } });
  fireEvent.keyDown(input, { key: "Enter" });
  fireEvent.click(screen.getByRole("button", { name: "Share" }));
}
function remove() {
  fireEvent.click(screen.getByRole("combobox", { name: `Role for ${guest}` }));
  fireEvent.click(screen.getByRole("option", { name: "Remove access" }));
}

it("lists the documents and sends just the folder notice for a new person", async () => {
  show();
  expect((await scope()).getAttribute("aria-checked")).toBe("true");
  expect(screen.getByText("Budget")).toBeTruthy();
  expect(screen.getByText(/several folders/).textContent).toContain("including deleted text");
  invite();
  await waitFor(() => expect(tellShared).toHaveBeenCalledOnce());
  expect(run.mock.calls[0]?.[3]).toEqual({
    documents,
    change: { webId: guest, role: "viewer", narrowOnly: false },
  });
  expect(vi.mocked(tellShared).mock.calls[0]?.[1]).toMatchObject({ people: [guest], url: folder });
});
it("keeps the documents' access if the person unticks the choice, also on removal", async () => {
  show();
  fireEvent.click(await scope());
  expect(screen.queryByText(/Changes apply everywhere/)).toBeNull();
  invite();
  await waitFor(() => expect(tellShared).toHaveBeenCalledOnce());
  remove();
  await waitFor(() => expect(apply).toHaveBeenCalledTimes(2));
  expect(run).not.toHaveBeenCalled();
  expect(screen.queryByText("Undo")).toBeNull();
});
it("leaves a partial grant visible on reopening and retries only the missed document, without another notice", async () => {
  run.mockResolvedValueOnce(partial);
  const view = show();
  await scope();
  invite();
  await waitFor(() => expect(tellShared).toHaveBeenCalledOnce());
  expect(screen.getByText(/Couldn't confirm sharing/)).toBeTruthy();
  view.unmount();
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Retry documents" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Retry documents" })).toBeNull());
  expect(run).toHaveBeenCalledTimes(2);
  expect(run.mock.lastCall?.[3].documents).toEqual([second]);
  expect(apply).toHaveBeenCalledOnce();
  expect(tellShared).toHaveBeenCalledOnce();
});
it("never announces removal on a failed document or after the person regained access", async () => {
  snapshot.state.people.push({ webId: guest, role: "editor", ...direct });
  run.mockResolvedValueOnce({ ...partial, added: [] });
  show();
  await scope();
  remove();
  await screen.findByText(/may still have access/);
  expect(run.mock.lastCall?.[3].change).toEqual({ webId: guest, role: null, narrowOnly: true });
  expect(screen.queryByText(/Removed access|from the folder’s people list/)).toBeNull();
  snapshot.state.people.push({ webId: guest, role: "viewer", ...direct });
  const retry = screen.getByRole("button", { name: "Retry documents" }) as HTMLButtonElement;
  await waitFor(() => expect(retry.disabled).toBe(false));
  fireEvent.click(retry);
  await screen.findByText(/Folder access has changed/);
  expect(run).toHaveBeenCalledOnce();
  expect(tellShared).not.toHaveBeenCalled();
  snapshot.state.people = snapshot.state.people.filter((person) => person.webId !== guest);
  await waitFor(() => expect(retry.disabled).toBe(false));
  fireEvent.click(retry);
  await waitFor(() => expect(run).toHaveBeenCalledTimes(2));
  expect(run.mock.lastCall?.[3].documents).toEqual([second]);
});
it("keeps the full choice through a reload during either write, then clears it after confirmation", async () => {
  snapshot.state.people.push({ webId: guest, role: "editor", ...direct });
  const check = () => {
    expect(reportsFor({ ...session }, folder).get(guest)).toMatchObject({
      change: { webId: guest, role: null, narrowOnly: true },
      documents: documents.map(({ url, shortcut }) => ({ url, shortcut })),
    });
    expect(screen.queryByText(/may still have access/)).toBeNull();
  };
  apply.mockImplementationOnce(async () => {
    check();
    snapshot.state.people = snapshot.state.people.filter((person) => person.webId !== guest);
    return snapshot;
  });
  run.mockImplementationOnce(async () => {
    check();
    return { ...complete, added: [] };
  });
  show();
  await scope();
  remove();
  await screen.findByText(/from the folder’s people list/);
  expect(run).toHaveBeenCalledOnce();
  expect(reportsFor({ ...session }, folder).size).toBe(0);
});

it("can dismiss an obsolete reminder without writing or claiming access changed", async () => {
  snapshot.state.people.push({ webId: guest, role: "editor", ...direct });
  run.mockResolvedValueOnce({ ...partial, added: [] });
  show();
  await scope();
  remove();
  await screen.findByText(/may still have access/);
  const dismiss = screen.getByRole("button", { name: "Dismiss reminder" }) as HTMLButtonElement;
  await waitFor(() => expect(dismiss.disabled).toBe(false));
  expect(screen.getByText(/leaves access as it is/)).toBeTruthy();
  fireEvent.click(dismiss);
  expect(screen.queryByRole("button", { name: "Retry documents" })).toBeNull();
  expect(screen.queryByText(/Removed access|from the folder’s people list/)).toBeNull();
  expect(reportsFor({ ...session }, folder).size).toBe(0);
  expect(apply).toHaveBeenCalledOnce();
  expect(run).toHaveBeenCalledOnce();
  expect(tellShared).not.toHaveBeenCalled();
});

it("after a reload shows a failed removal under the current title and waits for an explicit retry", async () => {
  snapshot.state.people.push({ webId: guest, role: "viewer", ...direct });
  run.mockResolvedValueOnce({ ...partial, added: [] });
  const view = show();
  await scope();
  remove();
  await screen.findByText(/may still have access/);
  view.unmount();
  session = { ...session };
  list.mockResolvedValueOnce([{ ...second, name: "New title" }]);
  show();
  const retry = (await screen.findByRole("button", {
    name: "Retry documents",
  })) as HTMLButtonElement;
  await waitFor(() => expect(retry.disabled).toBe(false));
  expect(run).toHaveBeenCalledOnce();
  expect(screen.getAllByText("New title")).toHaveLength(2);
  fireEvent.click(retry);
  await waitFor(() => expect(screen.queryByText(/may still have access/)).toBeNull());
  expect(run).toHaveBeenCalledTimes(2);
  expect(run.mock.lastCall?.[3].documents).toMatchObject([
    { url: second.url, shortcut: second.shortcut },
  ]);
  expect(apply).toHaveBeenCalledOnce();
  expect(tellShared).not.toHaveBeenCalled();
});
it("warns about editing after a failed downgrade and clears the failure after a successful retry", async () => {
  snapshot.state.people.push({ webId: guest, role: "editor", ...direct });
  run.mockResolvedValueOnce({ ...partial, added: [] });
  show();
  await scope();
  fireEvent.click(screen.getByRole("combobox", { name: `Role for ${guest}` }));
  fireEvent.click(screen.getByRole("option", { name: "Viewer" }));
  await screen.findByText(/may still be able to edit/);
  expect(run.mock.lastCall?.[3].change).toEqual({ webId: guest, role: "viewer", narrowOnly: true });
  const retry = screen.getByRole("button", { name: "Retry documents" }) as HTMLButtonElement;
  await waitFor(() => expect(retry.disabled).toBe(false));
  fireEvent.click(retry);
  await waitFor(() => expect(screen.queryByText("Sharing not saved as chosen")).toBeNull());
  expect(screen.queryByText(/may still be able to edit/)).toBeNull();
  expect(run.mock.lastCall?.[3].documents).toEqual([second]);
  expect(apply).toHaveBeenCalledOnce();
  expect(tellShared).not.toHaveBeenCalled();
});
it("never writes a document when the folder write fails, even if previously selected", async () => {
  apply.mockRejectedValueOnce(new Error("Access refused"));
  show();
  await scope();
  invite();
  await screen.findByText("Access refused");
  expect(reportsFor({ ...session }, folder).size).toBe(0);
  expect(run).not.toHaveBeenCalled();
  expect(tellShared).not.toHaveBeenCalled();
});
it("keeps an unsent invitation through a lost answer and a fresh read of the folder", async () => {
  apply.mockRejectedValueOnce(new SharingRefreshError("lost", false));
  show();
  await scope();
  const message = "Please review the agenda before Friday";
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: message } });
  fireEvent.click(screen.getByRole("radio", { name: "Editor" }));
  invite();
  await screen.findByRole("button", { name: "Retry documents" });
  expect(tellShared).not.toHaveBeenCalled();
  expect(screen.getByLabelText<HTMLInputElement>("Message").value).toBe(message);
  const share = screen.getByRole<HTMLButtonElement>("button", { name: "Share" });
  await waitFor(() => expect(share.disabled).toBe(false));
  fireEvent.click(share);
  await waitFor(() =>
    expect(tellShared).toHaveBeenCalledExactlyOnceWith(
      session,
      expect.objectContaining({ message, people: [guest], role: "editor" }),
    ),
  );
  expect(run).toHaveBeenCalledOnce();
  expect(screen.queryByRole("button", { name: "Retry documents" })).toBeNull();
});
it("clears the invitation when the account changes at the same folder", async () => {
  const view = show();
  await scope();
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Keep this private" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Add people" }), {
    target: { value: guest },
  });
  list.mockImplementationOnce(() => new Promise(() => {}));
  view.rerender(
    <ShareFolder
      session={{ ...session, webId: "https://pod.example/other/me" }}
      client={{} as DriveClient}
      item={{ url: folder, name: "Team" }}
      link="/drive/f/team"
      onSaved={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  expect((await screen.findByLabelText<HTMLInputElement>("Message")).value).toBe("");
  expect(screen.queryByText("Budget")).toBeNull();
  expect(screen.getByText("Checking documents in this folder…")).toBeTruthy();
  expect(screen.getByRole<HTMLInputElement>("combobox", { name: "Add people" }).value).toBe("");
  expect(tellShared).not.toHaveBeenCalled();
});
it("offers a read and a separate document retry for a lost answer to the folder write", async () => {
  apply.mockImplementationOnce(async () => {
    snapshot.state.people.push({ webId: guest, role: "viewer", ...direct });
    throw new SharingRefreshError("lost");
  });
  show();
  await scope();
  invite();
  const button = (await screen.findByRole("button", {
    name: "Retry documents",
  })) as HTMLButtonElement;
  expect(run).not.toHaveBeenCalled();
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
  await waitFor(() => expect(run).toHaveBeenCalledOnce());
  expect(apply).toHaveBeenCalledOnce();
});
it("remembers every unchecked document after a lost folder removal response", async () => {
  snapshot.state.people.push({ webId: guest, role: "editor", ...direct });
  apply.mockImplementationOnce(async () => {
    snapshot.state.people = snapshot.state.people.filter((person) => person.webId !== guest);
    throw new SharingRefreshError("Gateway error", false);
  });
  show();
  await scope();
  remove();
  await screen.findByText(/may still have access/);
  expect(run).not.toHaveBeenCalled();
  expect(screen.queryByText(/Removed access|from the folder’s people list/)).toBeNull();
  const retry = screen.getByRole("button", { name: "Retry documents" }) as HTMLButtonElement;
  await waitFor(() => expect(retry.disabled).toBe(false));
  expect(
    reportsFor({ ...session }, folder)
      .get(guest)
      ?.documents.map(({ url }) => url),
  ).toEqual(documents.map(({ url }) => url));
  fireEvent.click(retry);
  await waitFor(() => expect(run).toHaveBeenCalledOnce());
  expect(run.mock.lastCall?.[3]).toEqual({
    documents,
    change: { webId: guest, role: null, narrowOnly: true },
  });
  await waitFor(() => expect(screen.queryByText(/may still have access/)).toBeNull());
  expect(apply).toHaveBeenCalledOnce();
  expect(tellShared).not.toHaveBeenCalled();
});

it("requires a fresh list or explicit folder-only consent after an unreadable listing", async () => {
  list.mockRejectedValueOnce(new Error("offline"));
  show();
  await screen.findByText(/Couldn't check all/);
  const input = screen.getByRole("combobox", { name: "Add people" });
  expect(input.matches(":disabled")).toBe(true);
  expect(input.closest("fieldset")?.disabled).toBe(true);
  expect(apply).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Check documents again" }));
  expect((await scope()).getAttribute("aria-checked")).toBe("true");
  expect(list).toHaveBeenCalledTimes(2);
  expect(input.matches(":disabled")).toBe(false);
  expect(apply).not.toHaveBeenCalled();
});

it("lets the owner explicitly continue with the folder alone after a read failure", async () => {
  list.mockRejectedValueOnce(new Error("offline"));
  show();
  fireEvent.click(await screen.findByRole("checkbox", { name: "Change only the folder" }));
  invite();
  await waitFor(() => expect(apply).toHaveBeenCalledOnce());
  expect(run).not.toHaveBeenCalled();
});
