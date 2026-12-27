// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// Reviewing a request for one file or folder: the owner's own name for it, what to allow, and
// what else approving shares.
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, click, h, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  session: undefined as unknown as PodSession,
  list: vi.fn(),
  decide: vi.fn(),
  preview: vi.fn(),
  item: vi.fn(),
  companions: vi.fn(),
  inboxState: vi.fn(),
  setUpInbox: vi.fn(),
  toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() },
}));
vi.mock("../src/apps/home/components/home-app", () => ({ useHomeSession: () => mocks.session }));
vi.mock("../src/shell/share/asked-item", () => ({
  readAskedItem: mocks.item,
  askedCompanions: mocks.companions,
}));
vi.mock("../src/lib/shared/inbox-setup", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  inboxState: mocks.inboxState,
  setUpInbox: mocks.setUpInbox,
}));
vi.mock("@jeswr/pod-access/requests-solid", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  listRequests: mocks.list,
  requestsInbox: async () => "https://pod.test/inbox/",
  decide: mocks.decide,
  // Denying is a call of its own, which takes no decision.
  deny: (entry: unknown, options: unknown) => mocks.decide(entry, { approve: false }, options),
  previewDecision: mocks.preview,
}));
vi.mock("@jeswr/pod-access/roles", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  isRoleError: (error: unknown) => error instanceof Error && error.name === "RoleError",
}));
vi.mock("next/navigation", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../src/shell/environment", () => ({
  useSuiteEnvironment: () => ({ SUITE_TEST_CAPS: {} }),
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: mocks.toast,
}));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) =>
    h("a", { href }, children),
}));

import {
  type AccessRequestEntry,
  type DecisionPreview,
  type DecisionTarget,
  RequestControlDocumentError,
  RequestTargetMissingError,
} from "@jeswr/pod-access/requests-solid";
import {
  FEWER_INSTEAD,
  RequestReview,
  VIEWER_INSTEAD,
} from "../src/apps/home/components/requests/request-review";
import { REQUESTS_OFF, RequestsPage } from "../src/apps/home/components/requests/requests-page";

vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
vi.stubGlobal("HTMLButtonElement", window.HTMLButtonElement);

const ROOT = "https://pod.test/";
const FILE = `${ROOT}docs/a1.ttl`;
type Readable = Exclude<AccessRequestEntry, { status: "unreadable" }>;
const request = (url = FILE, modes: Readable["modes"] = ["read", "write"]): Readable => ({
  id: `${ROOT}inbox/1.ttl`,
  status: "pending",
  requester: "https://bob.example/profile/card#me",
  requesterName: "Bob",
  message: "This is your bank statement",
  dataTypes: [url],
  resources: [url],
  modes,
  modesByType: { [url]: modes },
  created: new Date().toISOString(),
});
const target = (url: string, role: DecisionTarget["role"] = "editor"): DecisionTarget => ({
  url,
  role,
  modes: role === "editor" ? ["read", "write", "append"] : ["read"],
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session = {
    mode: "solid",
    webId: `${ROOT}profile#me`,
    displayName: "Alice",
    storageUrl: ROOT,
    fetch: vi.fn<typeof fetch>(async () => new Response(null, { status: 404 })),
    publicFetch: vi.fn(),
    subscribe: () => () => {},
  } as unknown as PodSession;
  mocks.inboxState.mockResolvedValue("on");
  mocks.item.mockImplementation(async (_session, url: string) => ({
    url,
    thing: "document",
    name: "Trip plan",
    href: "/docs/d/abc",
  }));
  mocks.companions.mockResolvedValue([{ url: `${ROOT}docs/a1/`, role: "editor" }]);
  mocks.preview.mockImplementation(
    async (entry: Readable, decision: { role?: "viewer" }): Promise<DecisionPreview> => ({
      requestId: entry.id,
      webId: `${ROOT}profile#me`,
      storage: ROOT,
      requester: entry.requester,
      approve: true,
      model: "wac",
      dataTypes: entry.dataTypes,
      targets: [
        target(entry.dataTypes[0] as string, decision.role),
        target(`${ROOT}docs/a1/`, decision.role),
      ],
    }),
  );
  mocks.decide.mockImplementation(async (_entry, decision) => ({
    status: decision.approve ? "approved" : "denied",
    receiptUrl: `${ROOT}r`,
    notified: true,
    expiryEnforced: false,
  }));
});

const button = (root: ParentNode, name: string) => {
  const found = [...root.querySelectorAll<HTMLButtonElement>("button")].find(
    (item) => item.textContent?.trim() === name,
  );
  if (!found) throw new Error(`No ${name} button`);
  return found;
};
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]') as HTMLElement;
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));
async function review(entry = request()) {
  const onDone = vi.fn();
  await mount(h(RequestReview, { entry, onDone }));
  await settle();
  return onDone;
}

it("says who wants which file, by the owner's name for it, and approves with its parts", async () => {
  const onDone = await review();
  expect(dialog().querySelector("h2")?.textContent).toBe("Bob would like to edit Trip plan");
  expect(dialog().textContent).toContain("Document at docs/a1.ttl");
  expect(dialog().textContent).toContain("Request from https://bob.example/profile/card#me");
  // The requester's words are quoted as theirs, never shown as the file's name.
  expect(dialog().textContent).toContain("Bob wrote: “This is your bank statement”");
  const link = dialog().querySelector<HTMLAnchorElement>('a[href="/docs/d/abc"]');
  expect(link?.target).toBe("_blank");
  expect(dialog().querySelector("summary")?.textContent).toContain("Also shares 1 part");
  expect(dialog().querySelector("details")?.textContent).toContain("docs/a1/");
  // No data types to tick, and no end date a server can't keep.
  expect(dialog().querySelector('[role="checkbox"]')).toBeNull();
  expect(dialog().textContent).not.toContain("Until revoked");
  await click(button(dialog(), "Approve"));
  await settle();
  const [, decision, options] = mocks.decide.mock.calls[0] ?? [];
  expect(decision).toEqual({ approve: true, dataTypes: [FILE] });
  expect(options.resourceName).toBe("Trip plan");
  expect(options.expected.targets).toHaveLength(2);
  expect(await options.companions(FILE, "editor")).toEqual([
    { url: `${ROOT}docs/a1/`, role: "editor" },
  ]);
  expect(options.publicFetch).toBe((mocks.session as { publicFetch?: unknown }).publicFetch);
  expect(mocks.toast.success).toHaveBeenCalledWith("Bob can now edit Trip plan.");
  expect(onDone).toHaveBeenCalledWith("approved");
});

it("lets the owner give less than was asked for, never more", async () => {
  await review();
  const roles = [...dialog().querySelectorAll<HTMLInputElement>('input[type="radio"]')];
  expect(roles.map((input) => input.checked)).toEqual([false, true]);
  await click(roles[0] as HTMLElement);
  await settle();
  expect(mocks.preview.mock.calls.at(-1)?.[1]).toMatchObject({ role: "viewer" });
  await click(button(dialog(), "Approve"));
  await settle();
  expect(mocks.decide.mock.calls[0]?.[1]).toMatchObject({ approve: true, role: "viewer" });
  expect(mocks.toast.success).toHaveBeenCalledWith("Bob can now view Trip plan.");
});

it("offers no choice of role to someone who only asked to view", async () => {
  await review(request(FILE, ["read"]));
  expect(dialog().querySelector("h2")?.textContent).toBe("Bob would like to view Trip plan");
  expect(dialog().querySelector('input[type="radio"]')).toBeNull();
});

it("warns that a folder shares everything in it, now and later", async () => {
  mocks.item.mockImplementation(async (_session, url: string) => ({
    url,
    thing: "folder",
    name: "photos",
    href: "/drive/f/x",
  }));
  await review(request(`${ROOT}files/photos/`, ["read"]));
  expect(dialog().textContent).toContain(
    "Everything in it now, and anything you add later, will be shared.",
  );
});

it("warns about a folder whatever its app makes of it, and while its name can't be read", async () => {
  const warning = "This is a folder.";
  for (const thing of ["file", "album", "folder"]) {
    mocks.item.mockImplementation(async (_session, url: string) => ({
      url,
      thing,
      name: "photos",
      href: "/drive/f/x",
    }));
    const view = await mount(
      h(RequestReview, { entry: request(`${ROOT}x/`, ["read"]), onDone: vi.fn() }),
    );
    await settle();
    expect(dialog().textContent).toContain(warning);
    await view.unmount();
  }
  mocks.item.mockRejectedValue(new Error("offline"));
  const view = await mount(
    h(RequestReview, { entry: request(`${ROOT}x/`, ["read"]), onDone: vi.fn() }),
  );
  await settle();
  expect(dialog().textContent).toContain(warning);
  await view.unmount();
  // A workbook is a folder that its own app opens as one thing, and says so itself.
  mocks.item.mockImplementation(async (_session, url: string) => ({
    url,
    thing: "spreadsheet",
    name: "Budget",
    href: "/sheets/s/x",
  }));
  await review(request(`${ROOT}sheets/b/`, ["read"]));
  expect(dialog().textContent).not.toContain(warning);
});

// It used to be shown as a request for the one file, and approving shared the contacts too.
it("lists everything in a request for a file and a kind of data, and lets it only be denied", async () => {
  const contacts = "http://www.w3.org/2006/vcard/ns#Individual";
  const entry: Readable = {
    ...request(),
    dataTypes: [FILE, contacts],
    modesByType: { [FILE]: ["read"], [contacts]: ["read", "write"] },
  };
  const onDone = await review(entry);
  expect(dialog().querySelector("h2")?.textContent).toBe("Bob requests access to:");
  const cards = [...dialog().querySelectorAll('[aria-label="Data requested"] > li')];
  expect(cards).toHaveLength(2);
  expect(cards[0]?.textContent).toContain("a1.ttl");
  expect(cards[1]?.textContent).toContain("Can change");
  // There is nothing to tick, and nothing went wrong.
  expect(dialog().querySelector('[role="checkbox"]')).toBeNull();
  expect(dialog().textContent).not.toContain("Something went wrong");
  expect(dialog().textContent).toContain("can't be approved");
  expect(mocks.preview).not.toHaveBeenCalled();
  for (const name of ["Approve", "Share", "Try again"])
    expect(() => button(dialog(), name)).toThrow();
  await click(button(dialog(), "Deny"));
  await click(button(document.querySelector('[role="alertdialog"]') as HTMLElement, "Deny"));
  await settle();
  expect(mocks.decide.mock.calls[0]?.[1]).toEqual({ approve: false });
  expect(onDone).toHaveBeenCalledWith("denied");
});

// A note's editor could point it at any picture the owner keeps: it was shared behind a fold.
it("shows the owner every picture that comes with it", async () => {
  const pictures = Array.from({ length: 14 }, (_, i) => `${ROOT}notes/media/${i}.png`);
  const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
  const made = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:picture");
  const freed = vi.spyOn(URL, "revokeObjectURL").mockReturnValue(undefined);
  const serve = vi.fn<typeof fetch>(async (input) =>
    String(input).endsWith("/1.png")
      ? new Response(null, { status: 403 })
      : new Response(png, { headers: { "content-type": "image/png" } }),
  );
  mocks.session = { ...mocks.session, fetch: serve };
  mocks.preview.mockImplementation(async (entry: Readable) => ({
    requestId: entry.id,
    webId: `${ROOT}profile#me`,
    storage: ROOT,
    requester: entry.requester,
    approve: true,
    model: "wac",
    dataTypes: entry.dataTypes,
    targets: [target(FILE, "viewer"), ...pictures.map((url) => target(url, "viewer"))],
  }));
  const view = await mount(h(RequestReview, { entry: request(FILE, ["read"]), onDone: vi.fn() }));
  await settle();
  await settle();
  const section = dialog().querySelector(".hm-request-pictures") as HTMLElement;
  expect(section.textContent).toContain("Also shares these 14 pictures.");
  expect(section.closest("details")).toBeNull();
  expect(section.querySelectorAll("img")).toHaveLength(11);
  expect(section.querySelector("img")?.alt).toBe("notes/media/0.png");
  // One that can't be shown is still named, and every one opens in full.
  expect(section.textContent).toContain("notes/media/1.png");
  expect(section.querySelectorAll('a[href^="/drive/p/"]')).toHaveLength(12);
  expect(dialog().querySelector("summary")).toBeNull();
  await click(button(section, "Show all 14 pictures"));
  await settle();
  await settle();
  expect(section.querySelectorAll("li")).toHaveLength(14);
  expect(made).toHaveBeenCalledTimes(13);
  await view.unmount();
  expect(freed).toHaveBeenCalledTimes(13);
});

it("says so when only denying is possible on this storage, and denies", async () => {
  mocks.preview.mockRejectedValue(
    Object.assign(new Error("The server's root access rules are unreadable at https://x.test/"), {
      name: "RoleError",
      code: "invalid-response",
    }),
  );
  const onDone = await review();
  expect(dialog().textContent).toContain("You can then deny this request to clear it.");
  expect(() => button(dialog(), "Approve")).toThrow();
  mocks.decide.mockResolvedValue({ status: "denied", notified: false, expiryEnforced: false });
  await click(button(dialog(), "Deny"));
  await click(button(document.querySelector('[role="alertdialog"]') as HTMLElement, "Deny"));
  await settle();
  expect(onDone).toHaveBeenCalledWith("denied");
});

it("says when older requests aren't shown", async () => {
  mocks.list.mockImplementation(async (options: { onTruncated(a: number, b: number): void }) => {
    options.onTruncated(1510, 100);
    return [request()];
  });
  const view = await mount(h(RequestsPage));
  await settle();
  expect(view.host.textContent).toContain(
    "Your inbox holds 1,510 items. Only the newest 100 are shown here",
  );
  expect(mocks.list.mock.calls.at(-1)?.[0]).toMatchObject({ limit: 100 });
  await click(button(view.host, "Show older"));
  await settle();
  expect(mocks.list.mock.calls.at(-1)?.[0]).toMatchObject({ limit: 200 });
});

// It used to say that the request could only be denied, though Viewer works.
it("offers Viewer when only editing can't be approved", async () => {
  const approve = mocks.preview.getMockImplementation() as (...args: unknown[]) => unknown;
  for (const refusal of [
    new RequestControlDocumentError(`${ROOT}docs/team.ttl`),
    new RangeError("Too many files to share"),
  ]) {
    mocks.preview.mockImplementation(async (entry, decision: { role?: string }) => {
      if (decision.role !== "viewer") throw refusal;
      return approve(entry, decision);
    });
    const view = await mount(h(RequestReview, { entry: request(), onDone: vi.fn() }));
    await settle();
    expect(dialog().textContent).toContain(VIEWER_INSTEAD);
    expect(dialog().textContent).not.toContain("You can only deny it");
    expect(button(dialog(), "Approve").disabled).toBe(true);
    await click(dialog().querySelector('input[type="radio"]') as HTMLElement);
    await settle();
    expect(dialog().textContent).not.toContain(VIEWER_INSTEAD);
    expect(button(dialog(), "Approve").disabled).toBe(false);
    await view.unmount();
  }
  // When viewing is refused as well, denying is all that is left.
  mocks.preview.mockRejectedValue(new RangeError("Too many files to share"));
  await review();
  await click(dialog().querySelector('input[type="radio"]') as HTMLElement);
  await settle();
  expect(dialog().textContent).toContain("too many files to share from here");
  expect(() => button(dialog(), "Approve")).toThrow();
});

it("lets the owner untick the kind of data that can't be edited, and share the rest", async () => {
  const contacts = "http://www.w3.org/2006/vcard/ns#Individual";
  const recipes = "https://schema.org/Recipe";
  const { resources: _, ...rest } = request();
  const entry: Readable = {
    ...rest,
    dataTypes: [contacts, recipes],
    modesByType: { [contacts]: ["read", "write"], [recipes]: ["read"] },
  };
  mocks.preview.mockImplementation(async (_entry, { dataTypes }: { dataTypes: string[] }) => {
    if (dataTypes.includes(contacts)) throw new RequestControlDocumentError(`${ROOT}contacts/g`);
    return {
      requestId: entry.id,
      webId: `${ROOT}profile#me`,
      storage: ROOT,
      requester: entry.requester,
      approve: true,
      model: "wac",
      dataTypes,
      targets: [target(`${ROOT}recipes/`, "viewer")],
    };
  });
  await review(entry);
  expect(dialog().textContent).toContain(FEWER_INSTEAD);
  const box = [...dialog().querySelectorAll(".hm-request-card")]
    .find((card) => card.textContent?.includes("People"))
    ?.querySelector('[role="checkbox"]');
  await click((box ?? dialog().querySelector('.hm-request-card [role="checkbox"]')) as HTMLElement);
  await settle();
  expect(dialog().textContent).not.toContain(FEWER_INSTEAD);
  expect(button(dialog(), "Share").disabled).toBe(false);
});

// The list said "Until 1 January 2027", and the sheet nothing.
it("says that access won't end by itself when an end was asked for", async () => {
  const until = await mount(
    h(RequestReview, {
      entry: { ...request(), expiresAt: "2027-01-01T12:00:00Z" },
      onDone: vi.fn(),
    }),
  );
  await settle();
  expect(dialog().textContent).toMatch(
    /They asked for access until .*2027.* It won't end by itself here, so you will have to stop sharing\./,
  );
  await until.unmount();
  const span = await mount(
    h(RequestReview, { entry: { ...request(), requestedDuration: "P2W" }, onDone: vi.fn() }),
  );
  await settle();
  expect(dialog().textContent).toContain("They asked for access for 2 weeks.");
  await span.unmount();
  await review();
  expect(dialog().textContent).not.toContain("won't end by itself");
});

it("shows the pictures that come with a request for two files", async () => {
  const other = `${ROOT}files/b.pdf`;
  const picture = `${ROOT}notes/media/x.png`;
  mocks.preview.mockImplementation(async (entry: Readable) => ({
    requestId: entry.id,
    webId: `${ROOT}profile#me`,
    storage: ROOT,
    requester: entry.requester,
    approve: true,
    model: "wac",
    dataTypes: entry.dataTypes,
    targets: [FILE, other, picture].map((url) => target(url, "viewer")),
  }));
  await review({
    ...request(FILE, ["read"]),
    dataTypes: [FILE, other],
    resources: [FILE, other],
    modesByType: { [FILE]: ["read"], [other]: ["read"] },
  });
  const section = dialog().querySelector(".hm-request-pictures");
  expect(section?.textContent).toContain("Also shares this picture.");
  expect(section?.textContent).toContain("notes/media/x.png");
});

it("shows the role that was recorded when finishing, not the one asked for", async () => {
  await review({
    ...request(),
    status: "approving",
    recorded: { dataTypes: [FILE], role: "viewer" },
  } as Readable);
  const roles = [...dialog().querySelectorAll<HTMLInputElement>('input[type="radio"]')];
  expect(roles.map((input) => input.checked)).toEqual([true, false]);
});

it("says that a document's comments and earlier versions are shared with it", async () => {
  await review();
  expect(dialog().textContent).toContain("Its comments and earlier versions are shared too");
});

it("says so when denying had to delete the request", async () => {
  mocks.decide.mockResolvedValue({ status: "denied", notified: true, expiryEnforced: false });
  await review();
  await click(button(dialog(), "Deny"));
  await click(button(document.querySelector('[role="alertdialog"]') as HTMLElement, "Deny"));
  await settle();
  expect(mocks.toast.success).toHaveBeenCalledWith(
    "You denied Bob's request. It was deleted, because this storage can't keep a list of decisions.",
  );
});

it("denies after asking, and tells nobody the file's name", async () => {
  const onDone = await review();
  await click(button(dialog(), "Deny"));
  const confirm = document.querySelector('[role="alertdialog"]') as HTMLElement;
  await click(button(confirm, "Deny"));
  await settle();
  expect(mocks.decide.mock.calls[0]?.[1]).toEqual({ approve: false });
  expect(mocks.decide.mock.calls[0]?.[2]).not.toHaveProperty("resourceName");
  expect(onDone).toHaveBeenCalledWith("denied");
});

it("can only be denied once the file is gone", async () => {
  mocks.item.mockImplementation(async (_session, url: string) => ({
    url,
    thing: "document",
    name: "a1.ttl",
    href: "/docs/d/abc",
    missing: true,
  }));
  mocks.preview.mockRejectedValue(new RequestTargetMissingError(FILE));
  await review();
  expect(dialog().textContent).toContain("This isn't in your storage any more");
  expect(dialog().querySelector('a[href="/docs/d/abc"]')).toBeNull();
  expect(() => button(dialog(), "Approve")).toThrow();
  expect(button(dialog(), "Deny").disabled).toBe(false);
});

it("waits for the owner to check again when its parts couldn't be read", async () => {
  mocks.preview.mockRejectedValue(new Error("The parts of this item couldn't be checked"));
  mocks.item.mockRejectedValue(new Error("offline"));
  await review();
  // The name in its own address, when its title couldn't be read.
  expect(dialog().querySelector("h2")?.textContent).toBe("Bob would like to edit a1.ttl");
  expect(dialog().textContent).toContain("We couldn't check everything needed to open this.");
  expect(button(dialog(), "Approve").disabled).toBe(true);
  expect(button(dialog(), "Check again")).toBeTruthy();
});

it("lists the request by name, and offers to turn requests on when nobody can send one", async () => {
  mocks.list.mockResolvedValue([request()]);
  mocks.inboxState.mockResolvedValue("off");
  mocks.setUpInbox.mockRejectedValueOnce(new Error("That didn't work. Try again."));
  const view = await mount(h(RequestsPage));
  await settle();
  expect(view.host.textContent).toContain("Bob would like to edit Trip plan");
  expect(view.host.textContent).toContain(REQUESTS_OFF);
  expect(view.host.textContent).toContain(
    "Your profile will show your storage and inbox addresses.",
  );
  expect(mocks.inboxState).toHaveBeenCalledWith(mocks.session, "requests");
  expect(mocks.setUpInbox).not.toHaveBeenCalled();
  await click(button(view.host, "Turn on requests"));
  expect(mocks.setUpInbox).toHaveBeenCalledWith(mocks.session, "requests");
  await settle();
  expect(view.host.textContent).toContain("That didn't work. Try again.");
  await click(button(view.host, "Turn on requests"));
  await settle();
  expect(mocks.toast.success).toHaveBeenCalledWith("People can now ask you for access");
  expect(view.host.textContent).not.toContain("Turn on requests");
});
