// @vitest-environment jsdom
// AUTHORED-BY Codex GPT-6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PlacementOffers } from "@/apps/drive/components/placement-offers";
import type { FolderDocument } from "@/apps/drive/lib/documents/document-access";
import {
  applyToDocuments,
  checkAudienceDocuments,
} from "@/apps/drive/lib/documents/folder-sharing";
import { hrefFor } from "@/apps/drive/lib/files/urls";
import { loadSharing, type SharingSnapshot } from "@/apps/drive/lib/sharing/adapter";
import {
  closePlacement,
  currentPlacement,
  offerPlacement,
  recoverPlacement,
  savePlacementRetry,
} from "@/apps/drive/state/placement-offers";
import type { PodSession } from "@/lib/session/types";
import { tellShared } from "@/lib/shared/tell";
import { PUBLIC_SUITE_URL } from "@/lib/urls";
import { groupDirectory } from "@/shell/groups/client";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";

vi.mock("@/apps/drive/lib/sharing/adapter", async (original) => ({
  ...(await original<typeof import("@/apps/drive/lib/sharing/adapter")>()),
  loadSharing: vi.fn(),
}));
vi.mock("@/apps/drive/lib/documents/folder-sharing", async (original) => ({
  ...(await original<typeof import("@/apps/drive/lib/documents/folder-sharing")>()),
  applyToDocuments: vi.fn(),
  checkAudienceDocuments: vi.fn(),
}));
vi.mock("@/shell/groups/client", () => ({ groupDirectory: vi.fn() }));
vi.mock("@/lib/shared/tell", async (original) => ({
  ...(await original<typeof import("@/lib/shared/tell")>()),
  tellShared: vi.fn(),
}));
const session: PodSession = {
  mode: "solid",
  webId: "https://pod.example/alex/profile#me",
  storageUrl: "https://pod.example/alex/",
  fetch: vi.fn(),
  publicFetch: vi.fn(),
  displayName: "Alex",
  subscribe: () => () => {},
};
const folder = `${session.storageUrl}drive/Family/`;
const documents: FolderDocument[] = ["Budget", "Plan"].map((name) => ({
  url: `${session.storageUrl}docs/${name}.ttl`,
  name,
  app: "docs",
  shortcut: `${folder}${name}.shortcut.ttl`,
}));
const [first, second] = documents as [FolderDocument, FolderDocument];
const viewer = "https://pod.example/lee/profile#me";
const editor = "https://pod.example/lin/profile#me";
const people = [
  { webId: session.webId, role: "owner" },
  { webId: viewer, role: "viewer" },
  { webId: editor, role: "editor" },
];
const snapshot = (withPeople = true, others = false) =>
  ({
    state: {
      people: withPeople ? people : [],
      link: others ? "viewer" : "none",
      groups: others ? ["group"] : [],
    },
    contentsDiffer: false,
  }) as unknown as SharingSnapshot;
const load = vi.mocked(loadSharing);
const run = vi.mocked(applyToDocuments);
const tell = vi.mocked(tellShared);
const preflight = vi.mocked(checkAudienceDocuments);
const group = { name: "Book club", id: `${session.storageUrl}groups/book-club.ttl#this` };
function withChoices() {
  load.mockResolvedValue({
    ...snapshot(false),
    canManage: true,
    grants: {
      ...snapshot(false).grants,
      grants: [
        {
          agent: { type: "group", id: group.id },
          role: "editor",
          inherited: false,
          source: folder,
        },
      ],
    },
    state: {
      people: [],
      groups: [group.id],
      link: "viewer",
      public: "viewer",
      general: { explicit: true, inherited: false, sources: [folder] },
    },
  });
  const listing = vi.fn().mockResolvedValue({ groups: [group], unreadable: [] });
  vi.mocked(groupDirectory).mockResolvedValue({ listing } as unknown as Awaited<
    ReturnType<typeof groupDirectory>
  >);
  preflight.mockImplementation(async (_session, _client, _folder, change, docs) => ({
    change,
    documents: [...docs],
    remaining: [],
  }));
  return listing;
}

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  load.mockResolvedValue(snapshot());
  run.mockResolvedValue({ added: documents, failed: [], remaining: [] });
  tell.mockResolvedValue([]);
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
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
  const offer = currentPlacement(session);
  if (offer) closePlacement(offer);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function show(
  items = documents,
  title = "Share with the 2 people who can open Family?",
  moved = false,
) {
  await offerPlacement(session, folder, items, { moved });
  render(<PlacementOffers session={session} />);
  await screen.findByRole("dialog", { name: title }, { timeout: 10000 });
}
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const click = (name: string) => fireEvent.click(button(name));

it("never offers a private folder or an empty batch and keeps another account's choices apart", async () => {
  load.mockResolvedValueOnce(snapshot(false));
  await offerPlacement(session, folder, []);
  await offerPlacement(session, folder, documents);
  expect(load).toHaveBeenCalledOnce();
  expect(currentPlacement(session)).toBeUndefined();
  await offerPlacement(session, folder, documents);
  expect(currentPlacement({ ...session, webId: viewer })).toBeUndefined();
  expect(
    currentPlacement({ ...session, storageUrl: "https://elsewhere.example/" }),
  ).toBeUndefined();
  expect(run).not.toHaveBeenCalled();
});
it("leaves a closed account alone if the folder check returns after sign-out", async () => {
  let active = true;
  const account = { ...session, active: () => active };
  load.mockImplementationOnce(async () => {
    active = false;
    return snapshot();
  });
  await offerPlacement(account, folder, documents);
  await offerPlacement(account, folder, documents);
  expect(load).toHaveBeenCalledOnce();
  expect(currentPlacement(session)).toBeUndefined();
});
it("keeps a choice across app navigation only while the original sign-in can still finish the save", async () => {
  let canFinish = true;
  const account = { ...session, active: () => false, canFinishSave: () => canFinish };
  load.mockImplementationOnce(async () => {
    canFinish = false;
    return snapshot();
  });
  await offerPlacement(account, folder, documents);
  expect(load).toHaveBeenCalledOnce();
  expect(currentPlacement(session)).toBeUndefined();
  canFinish = true;
  await offerPlacement(account, folder, documents);
  expect(currentPlacement(session)?.documents).toEqual(documents);
  expect(run).not.toHaveBeenCalled();
});
it("offers one document only once after moving two of its shortcuts", async () => {
  const duplicate = { ...first, shortcut: `${folder}Budget%20(1).shortcut.ttl` };
  await show([first, duplicate], undefined, true);
  await screen.findByText(/Undoing the move/);
  expect(screen.getAllByText(first.name)).toHaveLength(1);
  click("Share document");
  await screen.findByText("Document access confirmed.");
  expect(run).toHaveBeenCalledTimes(2);
  for (const call of run.mock.calls) expect(call[3].documents).toEqual([duplicate]);
  expect(tell).toHaveBeenCalledTimes(2);
});
it("offers a real opt-out, and doesn't copy a public link or a group", async () => {
  load.mockResolvedValueOnce(snapshot(true, true));
  await show(documents, "Share with people in Family?");
  expect(screen.getByText(/including links and groups/)).toBeTruthy();
  expect(screen.getAllByRole("checkbox")).toHaveLength(3);
  click("Keep existing access");
  expect(run).not.toHaveBeenCalled();
  expect(tell).not.toHaveBeenCalled();
  expect(currentPlacement(session)).toBeUndefined();
});
it("offers a retry when folder access can't be read and shares only with chosen people", async () => {
  load.mockRejectedValueOnce(new Error("offline"));
  await show([first], "Share with people in Family?");
  expect(screen.getByRole("alert").textContent).toMatch(/Couldn't check/);
  click("Check again");
  fireEvent.click(await screen.findByRole("checkbox", { name: /lin.*Editor/ }));
  click("Share document");
  await screen.findByText("Document access confirmed.");
  expect(run).toHaveBeenCalledOnce();
  expect(run.mock.lastCall?.[3]).toEqual({
    change: { webId: viewer, role: "viewer", narrowOnly: false },
    documents: [first],
  });
  expect(tell.mock.lastCall?.[1]).toMatchObject({
    url: first.url,
    people: [viewer],
    role: "viewer",
  });
});
it("holds the offer open, retries failed pairs and sends one notice per person", async () => {
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof applyToDocuments>>>();
  run.mockReturnValueOnce(pending.promise);
  await show();
  click("Share documents");
  expect(button("Keep existing access").disabled).toBe(true);
  await act(async () => pending.resolve({ added: [first], failed: [second], remaining: [] }));
  await screen.findByText(/Couldn't confirm access/);
  expect(tell).toHaveBeenCalledTimes(2);
  expect(tell.mock.calls.map(([, delivery]) => delivery)).toEqual([
    { url: folder, name: "Family", role: "viewer", people: [viewer] },
    { url: folder, name: "Family", role: "editor", people: [editor] },
  ]);
  click("Retry documents");
  await screen.findByText("Document access confirmed.");
  expect(run).toHaveBeenCalledTimes(3);
  expect(run.mock.lastCall?.[3].documents).toEqual([second]);
  expect(run.mock.lastCall?.[3].change.webId).toBe(viewer);
  expect(tell).toHaveBeenCalledTimes(2);
  click("Done");
});
it("keeps an unconfirmed batch retryable and respects the notification checkbox on retry", async () => {
  run.mockRejectedValueOnce(new Error("lost"));
  await show();
  fireEvent.click(screen.getByRole("checkbox", { name: "Notify people" }));
  click("Share documents");
  await screen.findByRole("button", { name: "Retry documents" });
  click("Retry documents");
  await screen.findByText("Document access confirmed.");
  expect(tell).not.toHaveBeenCalled();
});

it("recovers only the selected unfinished pairs after a reload, without a second notice", async () => {
  run.mockImplementationOnce(async (_session, _client, _folder, batch, _signal, inviting) => {
    expect(JSON.stringify(sessionStorage)).toContain(batch.change.webId);
    inviting?.add(second.url);
    return { added: [first], failed: [second], remaining: [] };
  });
  await show();
  fireEvent.click(screen.getAllByRole("checkbox")[1] as HTMLElement);
  click("Share documents");
  await screen.findByRole("button", { name: "Retry documents" });
  expect(tell).toHaveBeenCalledOnce();
  const key = sessionStorage.key(0) as string;
  const saved = sessionStorage.getItem(key) as string;
  expect(saved).not.toContain(editor);
  expect(saved).not.toContain(first.url);
  cleanup();
  const offer = currentPlacement(session);
  if (!offer) throw new Error("Missing failed offer");
  closePlacement(offer);
  expect(sessionStorage.length).toBe(0);
  sessionStorage.setItem(key, saved);
  await recoverPlacement({ ...session, webId: editor });
  expect(currentPlacement({ ...session, webId: editor })).toBeUndefined();
  render(<PlacementOffers session={session} />);
  await screen.findByText(/Sharing in Family was interrupted/);
  expect(screen.getByRole("alert").textContent).toContain(viewer);
  expect(screen.getByRole("alert").textContent).toContain("a viewer");
  expect(screen.queryByText(first.name)).toBeNull();
  expect(run).toHaveBeenCalledOnce();
  expect(tell).toHaveBeenCalledOnce();
  click("Retry documents");
  await screen.findByText("Document access confirmed.");
  expect(run.mock.lastCall?.[3].documents).toEqual([second]);
  expect(run.mock.lastCall?.[5]).toEqual(new Set([second.url]));
  expect(tell).toHaveBeenCalledOnce();
  expect(sessionStorage.length).toBe(0);
});

it("doesn't offer a forged placement that could remove access, cross accounts or reach a hidden folder", async () => {
  const entry = {
    webId: viewer,
    role: "editor",
    narrowOnly: false,
    files: [[first.shortcut, first.url]],
  };
  for (const value of [
    { folder, entries: [{ ...entry, role: null, narrowOnly: true }] },
    { folder, entries: [{ ...entry, narrowOnly: true }] },
    { folder, entries: [{ ...entry, webId: session.webId }] },
    { folder, entries: null },
    { folder: 7, entries: [entry] },
    ...["https://elsewhere.example/", `${folder}.trash/`, `${session.storageUrl}docs/`].map(
      (folder) => ({
        folder,
        entries: [{ ...entry, files: [[`${folder}Budget.shortcut.ttl`, first.url]] }],
      }),
    ),
  ]) {
    savePlacementRetry(session, value);
    await recoverPlacement(session);
    expect(currentPlacement(session)).toBeUndefined();
  }
  sessionStorage.setItem(sessionStorage.key(0) as string, "{");
  await recoverPlacement(session);
  expect(currentPlacement(session)).toBeUndefined();
  expect(run).not.toHaveBeenCalled();
  expect(session.fetch).not.toHaveBeenCalled();
});

it("a grant confirmed only after retry gets one notice, an existing reader gets none", async () => {
  const tried: Set<string>[] = [];
  run.mockImplementation(async (_session, _client, _folder, batch, _signal, inviting) => {
    if (!inviting) throw new Error("Missing invitation record");
    tried.push(inviting);
    if (batch.change.webId === editor) {
      expect(inviting.size).toBe(0);
      return { failed: [], added: [], remaining: [] };
    }
    if (!inviting.has(first.url)) {
      inviting.add(first.url);
      throw new Error("Lost the answer");
    }
    return { failed: [], added: [first], remaining: [] };
  });
  await show([first]);
  click("Share document");
  await screen.findByRole("button", { name: "Retry documents" });
  expect(tell).not.toHaveBeenCalled();
  click("Retry documents");
  await screen.findByText("Document access confirmed.");
  expect(tried).toEqual([new Set([first.url]), new Set(), new Set([first.url])]);
  expect(tell).toHaveBeenCalledOnce();
  expect(tell.mock.calls[0]?.[1].people).toEqual([viewer]);
});

it("distinguishes a notice failure from an access failure", async () => {
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  tell.mockResolvedValueOnce([viewer]);
  await show();
  click("Share documents");
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain(viewer));
  expect(screen.queryByRole("button", { name: "Retry documents" })).toBeNull();
  expect(button("Done").disabled).toBe(false);
  click("Copy link");
  await screen.findByText("Link copied");
  expect(writeText).toHaveBeenCalledWith(
    location.origin + hrefFor({ url: folder, kind: "folder" }),
  );
});

it("offers a selectable web link to just the document when the phone can't copy it", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
  tell.mockResolvedValueOnce([viewer]);
  await show([first]);
  click("Share document");
  await screen.findByRole("alert");
  click("Copy link");
  const input = (await screen.findByRole("textbox", {
    name: "Copy this link",
  })) as HTMLInputElement;
  expect(input.value).toBe(PUBLIC_SUITE_URL + hrefFor({ ...first, kind: "file" }));
  fireEvent.focus(input);
  expect(input.selectionStart).toBe(0);
  expect(input.selectionEnd).toBe(input.value.length);
});

it("offers link and group access separately, with neither selected, and doesn't notify a group as a person", async () => {
  withChoices();
  await show(documents, "Share the 2 documents in Family?", true);
  const share = button("Share documents");
  expect(share.disabled).toBe(true);
  const link = screen.getByRole("checkbox", { name: /Anyone with the link.*public.*Viewer/ });
  const team = screen.getByRole("checkbox", { name: /Book club.*Editor/ });
  for (const choice of [link, team]) expect(choice.getAttribute("aria-checked")).toBe("false");
  expect(screen.queryByText("Notify people")).toBeNull();
  fireEvent.click(team);
  fireEvent.click(share);
  await screen.findByText("Document access confirmed.");
  expect(run).toHaveBeenCalledOnce();
  expect(run.mock.lastCall?.[3]).toEqual({
    change: { kind: "group", ...group, before: null, role: "editor", narrowOnly: false },
    documents,
  });
  expect(tell).not.toHaveBeenCalled();
});

it("says when groups cannot be read, lets the person check again and offers only verified groups", async () => {
  const listing = withChoices();
  listing
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ groups: [], unreadable: [group] });
  await show([first], "Share the document in Family?");
  expect(screen.getByRole("alert").textContent).toContain("Couldn't read");
  expect(screen.getAllByRole("checkbox")).toHaveLength(1);
  click("Check groups again");
  await screen.findByText(/Couldn't verify.*Book club/);
  expect(screen.getAllByRole("checkbox")).toHaveLength(1);
  click("Check groups again");
  await screen.findByRole("checkbox", { name: /Book club/ });
  click("Keep existing access");
  expect(preflight).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
});

it("checking groups again cannot turn a selected public viewer into a public editor", async () => {
  const listing = withChoices();
  listing.mockRejectedValueOnce(new Error("offline"));
  const current = await load(session, folder);
  await show([first], "Share the document in Family?");
  const link = screen.getByRole("checkbox", { name: /Anyone with the link.*Viewer/ });
  fireEvent.click(link);
  expect(button("Share document").disabled).toBe(false);
  load.mockResolvedValueOnce({ ...current, state: { ...current.state, link: "editor" } });
  click("Check groups again");
  const refreshed = await screen.findByRole("checkbox", { name: /Anyone with the link.*Editor/ });
  expect(refreshed.getAttribute("aria-checked")).toBe("false");
  expect(button("Share document").disabled).toBe(true);
  expect(run).not.toHaveBeenCalled();
});

it("checking groups again keeps the chosen people and roles without adding new or promoted people", async () => {
  const listing = withChoices();
  listing.mockRejectedValueOnce(new Error("offline"));
  const current = await load(session, folder);
  const earlier = snapshot().state.people;
  const later = earlier.map((person) =>
    person.webId === viewer ? { ...person, role: "editor" as const } : person,
  );
  const newcomers = later
    .filter(({ webId }) => webId === viewer)
    .map((person) => ({ ...person, webId: "https://pod.example/jo/profile#me" }));
  load.mockResolvedValueOnce({ ...current, state: { ...current.state, people: earlier } });
  await show([first], "Share the document in Family?");
  expect(screen.getByRole("checkbox", { name: /lee.*Viewer/ }).getAttribute("aria-checked")).toBe(
    "true",
  );
  load.mockResolvedValueOnce({
    ...current,
    state: { ...current.state, people: [...later, ...newcomers] },
  });
  click("Check groups again");
  await screen.findByRole("checkbox", { name: /Book club/ });
  for (const name of [/lee.*Editor/, /jo.*Editor/])
    expect(screen.getByRole("checkbox", { name }).getAttribute("aria-checked")).toBe("false");
  expect(screen.getByRole("checkbox", { name: /lin.*Editor/ }).getAttribute("aria-checked")).toBe(
    "true",
  );
  click("Share document");
  await screen.findByText("Document access confirmed.");
  expect(run).toHaveBeenCalledOnce();
  expect(run.mock.lastCall?.[3].change).toMatchObject({ webId: editor, role: "editor" });
});

it("doesn't write if a selected audience is unsupported and names documents with separate sharing", async () => {
  withChoices();
  await show(documents, "Share the 2 documents in Family?");
  const link = screen.getByRole("checkbox", { name: /Anyone with the link/ });
  fireEvent.click(link);
  const body = screen.getByRole("region", { name: "Document access" });
  expect(body.tabIndex).toBe(0);
  body.scrollTop = 300;
  preflight.mockRejectedValueOnce(new Error("This server doesn't support links."));
  click("Share documents");
  await screen.findByText(/doesn't support links/);
  await waitFor(() => expect(body.scrollTop).toBe(0));
  expect(run).not.toHaveBeenCalled();
  expect(link.getAttribute("aria-checked")).toBe("true");
  preflight.mockImplementationOnce(async (_session, _client, _folder, change) => ({
    change,
    documents: [second],
    remaining: ["Budget has different access."],
  }));
  body.scrollTop = 200;
  click("Share documents");
  await screen.findByText("Some documents kept their own sharing.");
  await waitFor(() => expect(body.scrollTop).toBe(0));
  expect(screen.getByText("Budget has different access.")).toBeTruthy();
  expect(run.mock.lastCall?.[3]).toEqual({
    change: { kind: "public", role: "viewer", before: null, narrowOnly: false },
    documents: [second],
  });
  expect(tell).not.toHaveBeenCalled();
});

it("restores just the failed group and public pairs and requires a fresh retry click", async () => {
  withChoices();
  run
    .mockResolvedValueOnce({ failed: [first], remaining: [], added: [] })
    .mockResolvedValueOnce({ failed: [second], remaining: [], added: [] });
  await show(documents, "Share the 2 documents in Family?");
  for (const choice of screen.getAllByRole("checkbox")) fireEvent.click(choice);
  click("Share documents");
  await screen.findByText(/Retrying makes these documents public/);
  const key = sessionStorage.key(0) as string;
  const saved = sessionStorage.getItem(key) as string;
  expect(saved).not.toContain(group.name);
  cleanup();
  const unfinished = currentPlacement(session);
  if (!unfinished) throw new Error("The failed offer was lost");
  closePlacement(unfinished);
  sessionStorage.setItem(key, saved);
  await recoverPlacement(session);
  render(<PlacementOffers session={session} />);
  await screen.findByText(/Retrying makes these documents public/);
  expect(screen.getByText(/Group https:/).textContent).toContain(group.id);
  expect(run).toHaveBeenCalledTimes(2);
  click("Retry documents");
  await screen.findByText("Document access confirmed.");
  expect(
    run.mock.calls
      .slice(2)
      .map((call) => [call[3].change.kind, call[3].documents.map((doc) => doc.url)]),
  ).toEqual([
    ["public", [first.url]],
    ["group", [second.url]],
  ]);
  expect(tell).not.toHaveBeenCalled();
});
