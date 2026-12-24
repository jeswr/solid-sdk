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
  hasInbox: vi.fn(),
  ensureInbox: vi.fn(),
  toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() },
}));
vi.mock("../src/apps/home/components/home-app", () => ({ useHomeSession: () => mocks.session }));
vi.mock("../src/shell/share/asked-item", () => ({
  readAskedItem: mocks.item,
  askedCompanions: mocks.companions,
}));
vi.mock("../src/shell/share/inbox", () => ({
  hasInbox: mocks.hasInbox,
  ensureInbox: mocks.ensureInbox,
}));
vi.mock("@jeswr/pod-access/requests-solid", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  listRequests: mocks.list,
  requestsInbox: async () => "https://pod.test/inbox/",
  decide: mocks.decide,
  previewDecision: mocks.preview,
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
  RequestTargetMissingError,
} from "@jeswr/pod-access/requests-solid";
import { RequestReview } from "../src/apps/home/components/requests/request-review";
import {
  REQUESTS_FAILED,
  REQUESTS_OFF,
  RequestsPage,
} from "../src/apps/home/components/requests/requests-page";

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
  mocks.hasInbox.mockResolvedValue(true);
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
  mocks.hasInbox.mockResolvedValue(false);
  mocks.ensureInbox.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const view = await mount(h(RequestsPage));
  await settle();
  expect(view.host.textContent).toContain("Bob would like to edit Trip plan");
  expect(view.host.textContent).toContain(REQUESTS_OFF);
  expect(mocks.ensureInbox).not.toHaveBeenCalled();
  await click(button(view.host, "Turn on requests"));
  await settle();
  expect(view.host.textContent).toContain(REQUESTS_FAILED);
  await click(button(view.host, "Turn on requests"));
  await settle();
  expect(mocks.toast.success).toHaveBeenCalledWith("People can now ask you for access");
  expect(view.host.textContent).not.toContain("Turn on requests");
});
