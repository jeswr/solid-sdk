// AUTHORED-BY Codex GPT-6.2-Astra
// AUTHORED-BY Claude Opus 5.5
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, click, deferred, h, key, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  session: undefined as unknown as PodSession,
  list: vi.fn(),
  decide: vi.fn(),
  preview: vi.fn(),
  denyUnreadable: vi.fn(),
  search: new URLSearchParams(),
  caps: {} as Record<string, boolean>,
  accounts: [] as { id: string; name: string; webId: string }[],
  switchTo: vi.fn(),
  toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() },
}));
vi.mock("../src/apps/home/components/home-app", () => ({ useHomeSession: () => mocks.session }));
vi.mock("@jeswr/pod-access/requests-solid", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  listRequests: mocks.list,
  // The listing resolves the inbox once and passes it on (504-F12).
  requestsInbox: async () => "https://pod.test/inbox/",
  decide: mocks.decide,
  // Denying is a call of its own, which takes no decision.
  deny: (entry: unknown, options: unknown) => mocks.decide(entry, { approve: false }, options),
  previewDecision: mocks.preview,
  denyUnreadable: mocks.denyUnreadable,
}));
vi.mock("next/navigation", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useSearchParams: () => mocks.search,
}));
vi.mock("../src/shell/environment", () => ({
  useSuiteEnvironment: () => ({ SUITE_TEST_CAPS: mocks.caps }),
}));
vi.mock("../src/shell/session/accounts-provider", () => ({
  useAccounts: () => ({
    accounts: mocks.accounts,
    active: mocks.accounts[0] ?? null,
    switchTo: mocks.switchTo,
  }),
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: mocks.toast,
}));
vi.mock("../src/apps/home/state/permissions", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  usePermissions: () => ({
    status: "loading",
    rows: [],
    failures: [],
    online: true,
    truncated: false,
    refresh: vi.fn(),
  }),
}));
vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    className,
  }: {
    href: string;
    children: ReactNode;
    className?: string;
  }) => h("a", { href, className }, children),
}));

import {
  type AccessRequestEntry,
  type DecisionPreview,
  DecisionPreviewConflictError,
  type RecordedChoices,
  RequestConflictError,
  type RequestDecision,
  UnsupportedAccessModelError,
} from "@jeswr/pod-access/requests-solid";
import { PermissionsPage } from "../src/apps/home/components/permissions/permissions-page";
import {
  PREVIEW_FOLDER_SCOPE,
  PREVIEW_LOADING,
} from "../src/apps/home/components/requests/decision-preview";
import {
  EXPIRY_UNAVAILABLE,
  FINISH_PREVIEW_TITLE,
  FINISHING_ONLY_TEXT,
  FINISHING_TEXT,
  FROZEN_NOTE,
  RECORDED_ONLY_TEXT,
  RECORDED_TEXT,
  RequestReview,
  SHARE_PREVIEW_TITLE,
} from "../src/apps/home/components/requests/request-review";
import {
  DENY_UNREADABLE_UNAVAILABLE,
  EMPTY_DECIDED,
  EMPTY_PENDING,
  RequestsPage,
  UNREADABLE_TITLE,
  UnreadableRow,
  unreadableText,
} from "../src/apps/home/components/requests/requests-page";
import {
  EXPIRY_NOT_ENFORCED,
  messageText,
  NOT_SAVED,
  PREVIEW_CHANGED,
} from "../src/apps/home/lib/requests/model";
import { ACTIVITY_CLASS } from "../src/lib/demo-pod/seed-requests";

vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
vi.stubGlobal("HTMLButtonElement", window.HTMLButtonElement);

const ROOT = "https://pod.test/";
const SLEEP = "https://jeswr.org/ns/sectors/health#SleepObservation";
type Readable = Exclude<AccessRequestEntry, { status: "unreadable" }>;
const request: Readable = {
  id: `${ROOT}inbox/1.ttl`,
  status: "pending",
  requester: "https://maracoach.example/profile/card#me",
  requesterName: "MaraCoach",
  purpose: "build your training plan",
  requestedDuration: "P1M",
  dataTypes: [ACTIVITY_CLASS, SLEEP],
  modes: ["read"],
  modesByType: { [ACTIVITY_CLASS]: ["read"], [SLEEP]: ["read"] },
  created: new Date().toISOString(),
};

/** A preview naming one folder per approved data type, as the SDK resolves them. */
async function previewFor(
  entry: Readable,
  decision: { approve: boolean; dataTypes?: string[]; expiresAt?: Date },
): Promise<DecisionPreview> {
  const dataTypes = decision.dataTypes ?? entry.dataTypes;
  return {
    requestId: entry.id,
    webId: `${ROOT}profile#me`,
    storage: ROOT,
    requester: entry.requester,
    approve: decision.approve,
    model: "wac",
    dataTypes,
    targets: decision.approve
      ? dataTypes.map((type) => ({
          url: `${ROOT}${type === SLEEP ? "health/sleep/" : "activity/"}`,
          role: "viewer" as const,
          modes: ["read" as const],
          dataTypes: [type],
        }))
      : [],
    ...(decision.expiresAt && { expiresAt: decision.expiresAt.toISOString() }),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.search = new URLSearchParams();
  mocks.caps = { accessRequests: true };
  mocks.accounts = [];
  mocks.session = {
    mode: "demo",
    webId: `${ROOT}profile#me`,
    displayName: "Alice",
    storageUrl: ROOT,
    // Home model discovery finds nothing here, so cards show no counts.
    fetch: vi.fn<typeof fetch>(async () => new Response(null, { status: 404 })),
    subscribe: () => () => {},
    reset: async () => {},
  };
  mocks.list.mockResolvedValue([request]);
  mocks.preview.mockImplementation(previewFor);
  mocks.decide.mockResolvedValue({
    status: "approved",
    receiptUrl: `${ROOT}r`,
    notified: false,
    expiryEnforced: false,
  });
});

function dialog(): HTMLElement {
  const found = document.querySelector<HTMLElement>('[role="dialog"]');
  if (!found) throw new Error("No review dialog");
  return found;
}
function button(root: ParentNode, name: string): HTMLButtonElement {
  const found = [...root.querySelectorAll<HTMLButtonElement>("button")].find(
    (item) => item.textContent?.trim() === name,
  );
  if (!found) throw new Error(`No ${name} button`);
  return found;
}
function checkbox(root: ParentNode, label: string): HTMLButtonElement {
  const forId = [...root.querySelectorAll("label")].find(
    (item) => item.textContent === label,
  )?.htmlFor;
  const found = forId ? root.querySelector<HTMLButtonElement>(`#${CSS.escape(forId)}`) : null;
  if (!found) throw new Error(`No ${label} checkbox`);
  return found;
}
async function review(onDone = vi.fn(), entry: Readable = request) {
  const view = await mount(h(RequestReview, { entry, onDone }));
  return { view, onDone };
}

it("lists pending requests with requester, data types, purpose, duration and Review", async () => {
  mocks.list.mockResolvedValue([request, { id: `${ROOT}inbox/bad`, status: "unreadable" }]);
  const view = await mount(h(RequestsPage));
  const row = view.host.querySelector('[aria-label="Request from MaraCoach"]');
  expect(row?.querySelector("h3")?.textContent).toBe("MaraCoach");
  // The account that would get access, in full: many people can share one host.
  expect(row?.textContent).toContain("https://maracoach.example/profile/card#me");
  expect(row?.querySelector(".hm-request-types")?.textContent).toBe("Activity, Vitals");
  expect(row?.textContent).toContain("Build your training plan");
  expect(row?.textContent).toContain("For 1 month");
  // The unreadable notification can't be answered: it is neither a row nor counted as waiting.
  expect(view.host.querySelectorAll(".hm-request-row")).toHaveLength(1);
  expect(view.host.querySelector(".hm-permission-count")?.textContent).toBe("1 waiting");
  await click(button(row as Element, "Review"));
  expect(dialog().textContent).toContain(
    "To build your training plan, MaraCoach requests access to:",
  );
});

it("shows the exact empty copy and the 30-day decided history", async () => {
  mocks.list.mockResolvedValue([
    { ...request, status: "denied", decidedAt: new Date().toISOString() },
  ]);
  const view = await mount(h(RequestsPage));
  expect(view.host.textContent).toContain(EMPTY_PENDING);
  expect(EMPTY_PENDING).toBe(
    "No requests waiting — when an app or person asks for access, it appears here.",
  );
  const decided = view.host.querySelectorAll<HTMLElement>('[role="tab"]')[1] as HTMLElement;
  await act(async () => {
    decided.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    decided.focus();
  });
  const panel = view.host.querySelector('[role="tabpanel"][data-state="active"]');
  expect(panel?.textContent).toContain("Denied");
  expect(panel?.querySelector("button")).toBeNull();
  expect(EMPTY_DECIDED).toBe("No requests decided in the last 30 days.");
});

it("renders loading and retryable error states", async () => {
  mocks.list.mockRejectedValueOnce(new Error("down"));
  const view = await mount(h(RequestsPage));
  const retry = button(view.host, "Retry");
  await click(retry);
  await vi.waitFor(() =>
    expect(view.host.querySelector('[aria-label="Request from MaraCoach"]')).not.toBeNull(),
  );
});

it("checks every card by default; Select all and per-card checks gate Share", async () => {
  await review();
  const sheet = dialog();
  const share = button(sheet, "Share");
  const all = checkbox(sheet, "Select all");
  const activity = checkbox(sheet, "Activity");
  expect(all.getAttribute("data-state")).toBe("checked");
  expect(activity.getAttribute("data-state")).toBe("checked");
  expect(sheet.textContent).toContain("Exercise and step counts.");
  expect(sheet.textContent).toContain("Can see");
  expect(sheet.textContent).not.toMatch(/\d+ items?/);
  expect(share.disabled).toBe(false);
  await click(activity);
  expect(all.getAttribute("data-state")).toBe("indeterminate");
  await click(checkbox(sheet, "Vitals"));
  expect(all.getAttribute("data-state")).toBe("unchecked");
  expect(share.disabled).toBe(true);
  await click(all);
  expect(share.disabled).toBe(false);
  expect(checkbox(sheet, "Vitals").getAttribute("data-state")).toBe("checked");
  await click(all);
  expect(share.disabled).toBe(true);
});

it("gives Cancel and Share equal weight", async () => {
  await review();
  const sheet = dialog();
  const [cancel, share] = [button(sheet, "Cancel"), button(sheet, "Share")];
  expect(cancel.dataset.variant).toBe(share.dataset.variant);
  expect(cancel.dataset.size).toBe(share.dataset.size);
  expect(cancel.className).toBe(share.className);
  expect(cancel.parentElement).toBe(share.parentElement);
});

it("with expiring access, preselects the requested month and approves with that expiry", async () => {
  mocks.caps = { accessRequests: true, grantExpiry: true };
  const { onDone } = await review();
  const sheet = dialog();
  const month = [...sheet.querySelectorAll('[role="radio"]')].find(
    (item) => item.textContent === "1 month",
  );
  expect(month?.getAttribute("aria-checked")).toBe("true");
  expect(sheet.querySelector("fieldset")?.disabled).toBe(false);
  await click(checkbox(sheet, "Vitals"));
  const before = new Date();
  await click(button(sheet, "Share"));
  expect(mocks.decide).toHaveBeenCalledTimes(1);
  const [entry, decision, options] = mocks.decide.mock.calls[0] ?? [];
  expect(entry).toBe(request);
  expect(decision).toMatchObject({ approve: true, dataTypes: [ACTIVITY_CLASS] });
  const expected = new Date(before);
  expected.setMonth(expected.getMonth() + 1);
  expect(Math.abs((decision.expiresAt as Date).getTime() - expected.getTime())).toBeLessThan(5000);
  expect(options).toMatchObject({ fetch: mocks.session.fetch, storage: ROOT });
  // An expiry was sent and the storage won't enforce it: the owner is told to remove it later.
  expect(mocks.toast.success).toHaveBeenCalledWith(
    "MaraCoach can now see your Activity. We couldn't tell MaraCoach; they'll see it next time they check. Access won't end automatically on this storage; remove it from Permissions when you're done.",
  );
  expect(onDone).toHaveBeenCalledWith("approved");
});

it("says nothing about expiry when Until revoked was chosen, or when the storage enforces it", async () => {
  mocks.caps = { accessRequests: true, grantExpiry: true };
  const { view } = await review();
  await click(
    [...dialog().querySelectorAll<HTMLElement>('[role="radio"]')].find(
      (item) => item.textContent === "Until revoked",
    ) as HTMLElement,
  );
  await click(button(dialog(), "Share"));
  expect(mocks.decide.mock.calls[0]?.[1]).not.toHaveProperty("expiresAt");
  expect(mocks.toast.success).toHaveBeenLastCalledWith(
    "MaraCoach can now see your Activity and Vitals. We couldn't tell MaraCoach; they'll see it next time they check.",
  );
  await view.unmount();
  mocks.decide.mockResolvedValueOnce({
    status: "approved",
    receiptUrl: `${ROOT}r`,
    notified: true,
    expiryEnforced: true,
  });
  await review();
  await click(button(dialog(), "Share"));
  expect(mocks.decide.mock.calls[1]?.[1]).toHaveProperty("expiresAt");
  expect(mocks.toast.success).toHaveBeenLastCalledWith(
    "MaraCoach can now see your Activity and Vitals.",
  );
});

it("without expiring access, disables the chips with a note and sends no expiry", async () => {
  mocks.decide.mockResolvedValueOnce({
    status: "approved",
    receiptUrl: `${ROOT}r`,
    notified: true,
    expiryEnforced: false,
  });
  await review();
  const sheet = dialog();
  expect(sheet.querySelector("fieldset")?.disabled).toBe(true);
  expect(sheet.textContent).toContain(EXPIRY_UNAVAILABLE);
  expect(EXPIRY_UNAVAILABLE).toBe("Expiring access isn't available on this storage");
  const untilRevoked = [...sheet.querySelectorAll('[role="radio"]')].find(
    (item) => item.textContent === "Until revoked",
  );
  expect(untilRevoked?.getAttribute("aria-checked")).toBe("true");
  await click(button(sheet, "Share"));
  expect(mocks.decide.mock.calls[0]?.[1]).toEqual({
    approve: true,
    dataTypes: [ACTIVITY_CLASS, SLEEP],
  });
  expect(mocks.toast.success).toHaveBeenCalledWith(
    "MaraCoach can now see your Activity and Vitals.",
  );
});

it("words the toast from the applied choices when another tab approved first", async () => {
  mocks.caps = { accessRequests: true, grantExpiry: true };
  // This sheet sends Activity and Vitals until revoked; the other tab recorded Activity with an
  // end date, and that is what was applied.
  mocks.decide.mockResolvedValueOnce({
    status: "approved",
    receiptUrl: `${ROOT}r`,
    notified: true,
    expiryEnforced: false,
    choices: {
      dataTypes: [ACTIVITY_CLASS],
      role: "editor",
      targetRoles: {},
      expiresAt: new Date("2027-01-01T00:00:00Z"),
    },
  });
  await review();
  await click(
    [...dialog().querySelectorAll<HTMLElement>('[role="radio"]')].find(
      (item) => item.textContent === "Until revoked",
    ) as HTMLElement,
  );
  await click(button(dialog(), "Share"));
  expect(mocks.decide.mock.calls[0]?.[1]).not.toHaveProperty("expiresAt");
  expect(mocks.toast.success).toHaveBeenCalledWith(
    `MaraCoach can now see your Activity. ${EXPIRY_NOT_ENFORCED}`,
  );
});

it("asks before denying: Keep reviewing returns, Deny decides once", async () => {
  mocks.decide.mockResolvedValue({
    status: "denied",
    receiptUrl: `${ROOT}r`,
    notified: false,
    expiryEnforced: false,
  });
  const { onDone } = await review();
  await click(button(dialog(), "Cancel"));
  let confirm = document.querySelector<HTMLElement>('[role="alertdialog"]');
  expect(confirm?.textContent).toContain("Deny this request?");
  await click(button(confirm as HTMLElement, "Keep reviewing"));
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  expect(mocks.decide).not.toHaveBeenCalled();
  await click(button(dialog(), "Cancel"));
  confirm = document.querySelector<HTMLElement>('[role="alertdialog"]');
  await click(button(confirm as HTMLElement, "Deny"));
  expect(mocks.decide).toHaveBeenCalledWith(request, { approve: false }, expect.anything());
  expect(mocks.toast.success).toHaveBeenCalledWith(
    "You denied MaraCoach's request. We couldn't tell MaraCoach; they'll see it next time they check.",
  );
  expect(onDone).toHaveBeenCalledWith("denied");
});

const NOT_APPROVABLE =
  "Requests can't be approved on this storage yet. You can still deny this one.";

it("keeps the sheet open with plain copy, and closes on a lost race", async () => {
  mocks.decide.mockRejectedValueOnce(new UnsupportedAccessModelError("acp"));
  const first = await review();
  await click(button(dialog(), "Share"));
  const alert = dialog().querySelector('[role="alert"]');
  expect(alert?.textContent).toContain(NOT_APPROVABLE);
  expect(first.onDone).not.toHaveBeenCalled();
  // Trying the same approval again can't help here: only denying is left.
  expect(() => button(dialog(), "Try again")).toThrow();
  expect(button(dialog(), "Deny").disabled).toBe(false);
  await first.view.unmount();
  const second = await review();
  mocks.decide.mockRejectedValueOnce(new RequestConflictError(request.id, "approved"));
  await click(button(dialog(), "Share"));
  expect(mocks.toast.info).toHaveBeenCalledWith("This request was already decided");
  expect(second.onDone).toHaveBeenCalledWith("already-decided");
});

it("never puts an unmapped SDK message in the page, only on the console", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const raw = new Error(
    "The access records folder https://pod.test/.access/records/ is shared; make it private first",
  );
  mocks.decide.mockRejectedValueOnce(raw);
  await review();
  await click(button(dialog(), "Share"));
  expect(dialog().querySelector('[role="alert"]')?.textContent).toContain(NOT_SAVED);
  expect(document.body.innerHTML).not.toContain("https://pod.test/.access");
  expect(document.body.textContent).not.toContain("records folder");
  expect(logged).toHaveBeenCalledWith(expect.any(String), raw);
  logged.mockRestore();
});

it("after an offline failure, Try again resends exactly the same approval", async () => {
  mocks.caps = { accessRequests: true, grantExpiry: true };
  Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  mocks.decide.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  const { onDone } = await review();
  await click(checkbox(dialog(), "Vitals"));
  await click(button(dialog(), "Share"));
  expect(dialog().textContent).toContain("You're offline. Reconnect and try again.");
  // Only the footer answers an approval: no second Retry inside the error.
  expect(dialog().querySelector('[role="alert"] button')).toBeNull();
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  await click(button(dialog(), "Try again"));
  expect(mocks.decide).toHaveBeenCalledTimes(2);
  const [first, second] = mocks.decide.mock.calls.map((call) => call[1]);
  expect(second).toEqual(first);
  expect(second.dataTypes).toEqual([ACTIVITY_CLASS]);
  expect(second.expiresAt).toBe(first.expiresAt);
  expect(mocks.toast.success).toHaveBeenCalledWith(
    "MaraCoach can now see your Activity. We couldn't tell MaraCoach; they'll see it next time they check. Access won't end automatically on this storage; remove it from Permissions when you're done.",
  );
  expect(onDone).toHaveBeenCalledWith("approved");
});

it("freezes the choices after any failed approval: no editing, only Try again or Deny", async () => {
  mocks.caps = { accessRequests: true, grantExpiry: true };
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.decide.mockRejectedValueOnce(new Error("socket hang up"));
  await review();
  await click(checkbox(dialog(), "Vitals"));
  await click(button(dialog(), "Share"));
  const sheet = dialog();
  expect(sheet.textContent).toContain(FROZEN_NOTE);
  for (const box of sheet.querySelectorAll<HTMLButtonElement>('[role="checkbox"]'))
    expect(box.disabled).toBe(true);
  expect(sheet.querySelector("fieldset")?.disabled).toBe(true);
  const names = [...sheet.querySelectorAll("button")]
    .map((item) => item.textContent?.trim())
    .filter((name) =>
      ["Share", "Cancel", "Deny", "Try again", "Finish approving"].includes(name ?? ""),
    );
  expect(names).toEqual(["Deny", "Try again"]);
  // Clicking a frozen card changes nothing that is sent.
  await click(checkbox(sheet, "Vitals"));
  mocks.decide.mockRejectedValueOnce(new Error("socket hang up"));
  await click(button(dialog(), "Try again"));
  mocks.decide.mockResolvedValueOnce({
    status: "approved",
    receiptUrl: `${ROOT}r`,
    notified: true,
    expiryEnforced: true,
  });
  await click(button(dialog(), "Try again"));
  const sent = mocks.decide.mock.calls.map((call) => call[1]);
  expect(sent).toHaveLength(3);
  for (const decision of sent) expect(decision).toBe(sent[0]);
  expect(sent[0]).toMatchObject({ approve: true, dataTypes: [ACTIVITY_CLASS] });
  // The toast names what the accepted payload shared.
  expect(mocks.toast.success).toHaveBeenCalledWith("MaraCoach can now see your Activity.");
  logged.mockRestore();
});

it("offers Finish approving when an earlier approval has no listed choices", async () => {
  mocks.decide.mockRejectedValueOnce(
    new Error(
      "An earlier approval of this request is still finishing with different choices; finish it first",
    ),
  );
  const { onDone } = await review();
  await click(checkbox(dialog(), "Vitals"));
  await click(button(dialog(), "Share"));
  const sheet = dialog();
  expect(sheet.querySelector('[role="alert"]')?.textContent).toContain(
    "Choose Finish approving to complete it as it was first chosen, or deny it.",
  );
  expect(sheet.textContent).not.toContain("Try again");
  expect(() => button(sheet, "Share")).toThrow();
  // The pin holds other choices: the cards picked here are hidden, never shown as what is sent.
  expect(sheet.querySelectorAll('[role="checkbox"]')).toHaveLength(0);
  expect(sheet.querySelector('[role="radio"]')).toBeNull();
  expect(sheet.textContent).not.toContain(FROZEN_NOTE);
  expect(sheet.textContent).toContain(RECORDED_TEXT);
  await click(button(sheet, "Finish approving"));
  expect(mocks.decide.mock.calls[1]?.[1]).toEqual({ approve: true });
  // The pinned choices may differ from the cards picked, so the toast names none, and it can't
  // know whether they had an end date the storage won't enforce.
  expect(mocks.toast.success).toHaveBeenCalledWith(
    `You finished approving MaraCoach's request. We couldn't tell MaraCoach; they'll see it next time they check. ${EXPIRY_NOT_ENFORCED}`,
  );
  expect(onDone).toHaveBeenCalledWith("approved");
});

it.each([
  "pending",
  "approving",
] as const)("uses the owner's listed choices to finish an approval (status %s) and names only granted types", async (status) => {
  const expiresAt = new Date("2028-05-09T12:34:56.789Z");
  const recorded: RecordedChoices = {
    dataTypes: status === "pending" ? [ACTIVITY_CLASS, SLEEP].sort() : [SLEEP],
    grantedTypes: [SLEEP],
    ...(status === "pending" && { role: "viewer" }),
    expiresAt,
  };
  const entry = {
    ...request,
    status,
    modesByType: { ...request.modesByType, [ACTIVITY_CLASS]: ["write"] },
  } satisfies Readable;
  // A concurrent approval can first appear in the refresh after Share is refused.
  if (status === "pending") mocks.list.mockResolvedValueOnce([entry]);
  mocks.list.mockResolvedValue([{ ...entry, recorded }]);
  mocks.decide.mockImplementation(async (_entry: Readable, decision: RequestDecision) => {
    // New pins compare role and expiry including omission. Omitted types keep the pinned set.
    if (
      decision.role !== recorded.role ||
      decision.expiresAt?.toISOString() !== expiresAt.toISOString() ||
      (decision.dataTypes &&
        [...new Set(decision.dataTypes)].sort().join("\n") !== recorded.dataTypes.join("\n"))
    )
      throw new Error(
        "An earlier approval of this request is still finishing with different choices; finish it first",
      );
    return {
      status: "approved",
      receiptUrl: `${ROOT}r`,
      notified: true,
      expiryEnforced: false,
      choices: {
        dataTypes: recorded.grantedTypes,
        role: "viewer",
        targetRoles: { [`${ROOT}sleep/1`]: "viewer" },
        expiresAt,
      },
    };
  });
  const view = await mount(h(RequestsPage));
  await click(button(view.host, status === "pending" ? "Review" : "Finish approving"));
  if (status === "pending") await click(button(dialog(), "Share"));
  await click(button(dialog(), "Finish approving"));
  expect(mocks.toast.success).toHaveBeenCalledWith(
    `MaraCoach can now see your Vitals. ${EXPIRY_NOT_ENFORCED}`,
  );
  expect(mocks.decide.mock.lastCall?.[1]).toStrictEqual({
    approve: true,
    dataTypes: recorded.dataTypes,
    ...(recorded.role && { role: recorded.role }),
    expiresAt,
  });
});

it("after closing and reopening, a pin from the first sheet's choices hides the new ones", async () => {
  mocks.caps = { accessRequests: true, grantExpiry: true };
  Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  mocks.decide.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  const first = await review();
  // Both cards are sent; the network fails after the SDK may have pinned them.
  await click(button(dialog(), "Share"));
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  await key(dialog(), "Escape");
  expect(first.onDone).toHaveBeenCalledWith("dismissed");
  await first.view.unmount();
  // A fresh sheet knows nothing of that pin: the owner picks fewer cards and is refused.
  const second = await review();
  mocks.decide.mockRejectedValueOnce(
    new Error(
      "An earlier approval of this request is still finishing with different choices; finish it first",
    ),
  );
  await click(checkbox(dialog(), "Vitals"));
  await click(button(dialog(), "Share"));
  expect(mocks.decide.mock.calls[1]?.[1]).toMatchObject({ dataTypes: [ACTIVITY_CLASS] });
  const sheet = dialog();
  expect(sheet.querySelectorAll('[role="checkbox"]')).toHaveLength(0);
  expect(sheet.querySelector('[role="radio"]')).toBeNull();
  expect(sheet.textContent).not.toContain(FROZEN_NOTE);
  expect(sheet.textContent).not.toContain("Activity");
  expect(sheet.textContent).toContain(RECORDED_TEXT);
  await click(button(sheet, "Finish approving"));
  expect(mocks.decide.mock.calls[2]?.[1]).toEqual({ approve: true });
  expect(mocks.toast.success).toHaveBeenCalledWith(
    `You finished approving MaraCoach's request. We couldn't tell MaraCoach; they'll see it next time they check. ${EXPIRY_NOT_ENFORCED}`,
  );
  expect(second.onDone).toHaveBeenCalledWith("approved");
});

it("finishes this sheet's own pinned approval with exactly the choices it shows", async () => {
  mocks.caps = { accessRequests: true, grantExpiry: true };
  Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  mocks.decide.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  const { onDone } = await review();
  await click(checkbox(dialog(), "Vitals"));
  await click(button(dialog(), "Share"));
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  // Denying is refused: the approval just sent (or another one) was pinned.
  mocks.decide.mockRejectedValueOnce(new Error("Cannot deny an approval"));
  await click(button(dialog(), "Deny"));
  await click(button(document.querySelector('[role="alertdialog"]') as HTMLElement, "Deny"));
  let sheet = dialog();
  expect(sheet.textContent).toContain(FROZEN_NOTE);
  expect(checkbox(sheet, "Activity").disabled).toBe(true);
  // Finishing resends the frozen payload, so the SDK applies the cards shown or refuses.
  mocks.decide.mockRejectedValueOnce(
    new Error(
      "An earlier approval of this request is still finishing with different choices; finish it first",
    ),
  );
  await click(button(sheet, "Finish approving"));
  const [sent, , finished] = mocks.decide.mock.calls.map((call) => call[1]);
  expect(finished).toBe(sent);
  expect(sent).toMatchObject({ approve: true, dataTypes: [ACTIVITY_CLASS] });
  // It was another pin after all: the cards go, and finishing now sends no choices. Denying was
  // already refused, so the copy doesn't offer it.
  sheet = dialog();
  expect(sheet.querySelectorAll('[role="checkbox"]')).toHaveLength(0);
  expect(sheet.textContent).not.toContain(FROZEN_NOTE);
  expect(sheet.textContent).toContain(RECORDED_ONLY_TEXT);
  expect(button(sheet, "Deny").disabled).toBe(true);
  await click(button(sheet, "Finish approving"));
  expect(mocks.decide.mock.calls[3]?.[1]).toEqual({ approve: true });
  expect(onDone).toHaveBeenCalledWith("approved");
});

it("finishing this sheet's pin names its choices and notes an unenforced end date", async () => {
  mocks.caps = { accessRequests: true, grantExpiry: true };
  Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  mocks.decide.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await review();
  await click(checkbox(dialog(), "Vitals"));
  await click(button(dialog(), "Share"));
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  mocks.decide.mockRejectedValueOnce(new Error("Cannot deny an approval"));
  await click(button(dialog(), "Deny"));
  await click(button(document.querySelector('[role="alertdialog"]') as HTMLElement, "Deny"));
  await click(button(dialog(), "Finish approving"));
  const [sent, , finished] = mocks.decide.mock.calls.map((call) => call[1]);
  expect(finished).toBe(sent);
  expect(sent.expiresAt).toBeInstanceOf(Date);
  expect(mocks.toast.success).toHaveBeenCalledWith(
    `MaraCoach can now see your Activity. We couldn't tell MaraCoach; they'll see it next time they check. ${EXPIRY_NOT_ENFORCED}`,
  );
});

it("keeps Try again off after a non-retryable approval, even when a later denial is retryable", async () => {
  mocks.decide.mockRejectedValueOnce(
    new Error("Every approved data type needs an owner registration"),
  );
  await review();
  await click(button(dialog(), "Share"));
  expect(button(dialog(), "Try again").disabled).toBe(true);
  Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  mocks.decide.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await click(button(dialog(), "Deny"));
  await click(button(document.querySelector('[role="alertdialog"]') as HTMLElement, "Deny"));
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  expect(dialog().textContent).toContain("You're offline. Reconnect and try again.");
  // The offline denial can be retried from its error, but the approval still can't.
  expect(button(dialog(), "Try again").disabled).toBe(true);
  expect(mocks.decide).toHaveBeenCalledTimes(2);
});

it("shows known SDK refusals in plain words; Retry re-runs a retryable denial", async () => {
  mocks.decide.mockRejectedValueOnce(
    new Error("Every approved data type needs an owner registration"),
  );
  await review();
  await click(button(dialog(), "Share"));
  let alert = dialog().querySelector('[role="alert"]');
  expect(alert?.textContent).toContain(
    "Some of this data isn't registered in your pod, so it can't be shared from here.",
  );
  expect(alert?.textContent).not.toContain("owner registration");
  expect(alert?.querySelector("button")).toBeNull();
  mocks.decide.mockRejectedValueOnce(new Error("Conditional write failed (412)"));
  await click(button(dialog(), "Deny"));
  await click(button(document.querySelector('[role="alertdialog"]') as HTMLElement, "Deny"));
  alert = dialog().querySelector('[role="alert"]');
  expect(alert?.textContent).toContain("Something else changed this request at the same time.");
  mocks.decide.mockResolvedValueOnce({
    status: "denied",
    receiptUrl: `${ROOT}r`,
    notified: true,
    expiryEnforced: false,
  });
  await click(button(alert as Element, "Retry"));
  expect(mocks.decide).toHaveBeenCalledTimes(3);
  expect(mocks.decide.mock.calls[2]?.[1]).toEqual({ approve: false });
  expect(mocks.toast.success).toHaveBeenCalledWith("You denied MaraCoach's request.");
});

it("never offers Change account (Home answers on its own session), and dismisses on Escape", async () => {
  mocks.accounts = [
    { id: "a", name: "Alice", webId: "https://a.test/#me" },
    { id: "b", name: "", webId: "https://b.test/#me" },
  ];
  const { onDone } = await review();
  expect(dialog().textContent).not.toContain("Change account");
  expect(dialog().querySelector("select")).toBeNull();
  await key(dialog(), "Escape");
  expect(onDone).toHaveBeenCalledWith("dismissed");
  expect(onDone).toHaveBeenCalledTimes(1);
  expect(mocks.switchTo).not.toHaveBeenCalled();
});

it("finishes an interrupted approval read-only, resuming the pinned choices", async () => {
  mocks.caps = { accessRequests: true, grantExpiry: true };
  const approving: Readable = { ...request, status: "approving" };
  const { onDone } = await review(vi.fn(), approving);
  const sheet = dialog();
  expect(sheet.querySelectorAll('[role="checkbox"]')).toHaveLength(0);
  expect(sheet.querySelector('[role="radio"]')).toBeNull();
  // The requester could have written "approving", so this never says the owner chose anything.
  expect(sheet.textContent).toContain(FINISHING_TEXT);
  expect(FINISHING_TEXT).toBe("This request says an approval was started. Finish it, or deny it.");
  expect(sheet.textContent).not.toContain("You already chose");
  const names = [...sheet.querySelectorAll("button")].map((item) => item.textContent?.trim());
  expect(names).toEqual(expect.arrayContaining(["Not now", "Deny", "Finish approving"]));
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.decide.mockRejectedValueOnce(new Error("socket hang up"));
  await click(button(sheet, "Finish approving"));
  expect(dialog().querySelector('[role="alert"]')?.textContent).toContain(NOT_SAVED);
  expect(button(dialog(), "Finish approving").disabled).toBe(false);
  await click(button(dialog(), "Finish approving"));
  expect(mocks.decide).toHaveBeenCalledTimes(2);
  for (const call of mocks.decide.mock.calls) expect(call[1]).toEqual({ approve: true });
  // The toast comes from the result, never from cards nobody chose here, and notes that any
  // recorded end date isn't enforced.
  expect(mocks.toast.success).toHaveBeenCalledWith(
    `You finished approving MaraCoach's request. We couldn't tell MaraCoach; they'll see it next time they check. ${EXPIRY_NOT_ENFORCED}`,
  );
  expect(onDone).toHaveBeenCalledWith("approved");
  logged.mockRestore();
});

it("stops offering Finish approving once it was refused for good", async () => {
  const approving: Readable = { ...request, status: "approving" };
  mocks.decide.mockRejectedValueOnce(new Error("Cannot approve a denial"));
  const { onDone } = await review(vi.fn(), approving);
  await click(button(dialog(), "Finish approving"));
  expect(dialog().querySelector('[role="alert"]')?.textContent).toContain(
    "You already denied this request, so it can't be approved.",
  );
  expect(button(dialog(), "Finish approving").disabled).toBe(true);
  await click(button(dialog(), "Finish approving"));
  expect(mocks.decide).toHaveBeenCalledTimes(1);
  expect(onDone).not.toHaveBeenCalled();
});

it("can deny a claimed approval, after asking, and puts Deny first when no approval was recorded", async () => {
  const approving: Readable = { ...request, status: "approving" };
  mocks.decide.mockRejectedValueOnce(
    new Error("This request claims an approval that was never recorded"),
  );
  const { onDone } = await review(vi.fn(), approving);
  await click(button(dialog(), "Finish approving"));
  const sheet = dialog();
  expect(sheet.querySelector('[role="alert"]')?.textContent).toContain("You can still deny it.");
  expect(() => button(sheet, "Finish approving")).toThrow();
  const deny = button(sheet, "Deny");
  expect(deny.dataset.variant).toBe("default");
  expect(button(sheet, "Not now").dataset.variant).toBe("outline");
  mocks.decide.mockResolvedValueOnce({
    status: "denied",
    receiptUrl: `${ROOT}r`,
    notified: true,
    expiryEnforced: false,
  });
  await click(deny);
  const confirm = document.querySelector<HTMLElement>('[role="alertdialog"]');
  expect(confirm?.textContent).toContain("Deny this request?");
  await click(button(confirm as HTMLElement, "Deny"));
  expect(mocks.decide.mock.calls[1]?.[1]).toEqual({ approve: false });
  expect(mocks.toast.success).toHaveBeenCalledWith("You denied MaraCoach's request.");
  expect(onDone).toHaveBeenCalledWith("denied");
});

it("labels an interrupted approval's row Finish approving", async () => {
  mocks.list.mockResolvedValue([{ ...request, status: "approving" }]);
  const view = await mount(h(RequestsPage));
  const row = view.host.querySelector('[aria-label="Request from MaraCoach"]') as Element;
  expect(row.textContent).toContain("Approving didn't finish");
  await click(button(row, "Finish approving"));
  expect(button(dialog(), "Finish approving")).toBeDefined();
});

it("plain-words a denial refused because approving already started, then offers Finish approving", async () => {
  mocks.decide.mockRejectedValueOnce(new Error("Cannot deny an approval"));
  await review();
  await click(button(dialog(), "Cancel"));
  await click(button(document.querySelector('[role="alertdialog"]') as HTMLElement, "Deny"));
  const sheet = dialog();
  expect(sheet.querySelector('[role="alert"]')?.textContent).toContain(
    "Approving this request has already started, so it can't be denied now.",
  );
  // An approval this sheet never sent is pinned: no cards claim to be what finishing applies.
  expect(sheet.querySelectorAll('[role="checkbox"]')).toHaveLength(0);
  expect(sheet.textContent).not.toContain(FROZEN_NOTE);
  expect(sheet.textContent).toContain(RECORDED_ONLY_TEXT);
  expect(() => button(sheet, "Share")).toThrow();
  await click(button(sheet, "Finish approving"));
  expect(mocks.decide.mock.calls[1]?.[1]).toEqual({ approve: true });
});

it("never offers Deny again once it was refused because approving already started", async () => {
  // A pending request: the refusal pins an approval this sheet never sent.
  mocks.decide.mockRejectedValueOnce(new Error("Cannot deny an approval"));
  const first = await review();
  await click(button(dialog(), "Cancel"));
  await click(button(document.querySelector('[role="alertdialog"]') as HTMLElement, "Deny"));
  let sheet = dialog();
  expect(sheet.textContent).toContain(RECORDED_ONLY_TEXT);
  // Nothing in the sheet still offers the denial it just refused.
  expect(sheet.textContent).not.toContain("or deny it");
  expect(RECORDED_ONLY_TEXT.endsWith("may differ from what you picked here.")).toBe(true);
  const deny = button(sheet, "Deny");
  expect(deny.disabled).toBe(true);
  await click(deny);
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  expect(mocks.decide).toHaveBeenCalledTimes(1);
  expect(button(sheet, "Finish approving").disabled).toBe(false);
  await key(sheet, "Escape");
  expect(first.onDone).toHaveBeenCalledWith("dismissed");
  await first.view.unmount();

  // An interrupted approval: the same refusal leaves Finish and Not now, never Deny.
  mocks.decide.mockRejectedValueOnce(new Error("Cannot deny an approval"));
  const second = await review(vi.fn(), { ...request, status: "approving" });
  await click(button(dialog(), "Deny"));
  await click(button(document.querySelector('[role="alertdialog"]') as HTMLElement, "Deny"));
  sheet = dialog();
  expect(sheet.textContent).toContain(FINISHING_ONLY_TEXT);
  expect(sheet.textContent).not.toContain("or deny it");
  expect(FINISHING_ONLY_TEXT).toBe("This request says an approval was started. Finish it.");
  expect(button(sheet, "Deny").disabled).toBe(true);
  expect(button(sheet, "Finish approving").disabled).toBe(false);
  await click(button(sheet, "Not now"));
  expect(second.onDone).toHaveBeenCalledWith("dismissed");
  expect(mocks.decide).toHaveBeenCalledTimes(2);
});

it("treats a denial refused after a non-retryable approval as someone else's recorded pin", async () => {
  mocks.decide.mockRejectedValueOnce(
    new Error("Every approved data type needs an owner registration"),
  );
  const { onDone } = await review();
  await click(checkbox(dialog(), "Vitals"));
  await click(button(dialog(), "Share"));
  expect(button(dialog(), "Try again").disabled).toBe(true);
  // That approval was refused outright, so it can't be what is pinned.
  mocks.decide.mockRejectedValueOnce(new Error("Cannot deny an approval"));
  await click(button(dialog(), "Deny"));
  await click(button(document.querySelector('[role="alertdialog"]') as HTMLElement, "Deny"));
  const sheet = dialog();
  expect(sheet.querySelectorAll('[role="checkbox"]')).toHaveLength(0);
  expect(sheet.textContent).not.toContain(FROZEN_NOTE);
  expect(sheet.textContent).toContain(RECORDED_ONLY_TEXT);
  expect(button(sheet, "Deny").disabled).toBe(true);
  await click(button(sheet, "Finish approving"));
  // Finishing sends no choices: the frozen ones were never pinned.
  expect(mocks.decide.mock.calls[2]?.[1]).toEqual({ approve: true });
  expect(onDone).toHaveBeenCalledWith("approved");
});

it("keeps Finish approving on after a retryable failure and resends the same frozen payload", async () => {
  mocks.caps = { accessRequests: true, grantExpiry: true };
  Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  mocks.decide.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  const { onDone } = await review();
  await click(checkbox(dialog(), "Vitals"));
  await click(button(dialog(), "Share"));
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  mocks.decide.mockRejectedValueOnce(new Error("Cannot deny an approval"));
  await click(button(dialog(), "Deny"));
  await click(button(document.querySelector('[role="alertdialog"]') as HTMLElement, "Deny"));
  // This sheet's own approval may be the pin: its choices stay shown, frozen.
  expect(dialog().textContent).toContain(FROZEN_NOTE);
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.decide.mockRejectedValueOnce(new Error("socket hang up"));
  await click(button(dialog(), "Finish approving"));
  const sheet = dialog();
  expect(sheet.querySelector('[role="alert"]')?.textContent).toContain(NOT_SAVED);
  expect(sheet.textContent).toContain(FROZEN_NOTE);
  expect(button(sheet, "Finish approving").disabled).toBe(false);
  expect(button(sheet, "Deny").disabled).toBe(true);
  await click(button(sheet, "Finish approving"));
  const [sent, , failed, finished] = mocks.decide.mock.calls.map((call) => call[1]);
  expect(mocks.decide).toHaveBeenCalledTimes(4);
  expect(failed).toBe(sent);
  expect(finished).toBe(sent);
  expect(sent).toMatchObject({ approve: true, dataTypes: [ACTIVITY_CLASS] });
  expect(onDone).toHaveBeenCalledWith("approved");
  logged.mockRestore();
});

it("leaves unsorted classes unchecked, named by class with the full IRI beneath", async () => {
  const thing = "https://vocab.example/ns#Thing";
  const other = "https://other.example/types/Thing";
  const entry: Readable = {
    ...request,
    dataTypes: [ACTIVITY_CLASS, thing, other],
    modesByType: { [ACTIVITY_CLASS]: ["read"], [thing]: ["read"], [other]: ["read"] },
  };
  await review(vi.fn(), entry);
  const sheet = dialog();
  const cards = [...sheet.querySelectorAll(".hm-request-card")];
  expect(cards.map((card) => card.querySelector("label")?.textContent)).toEqual([
    "Activity",
    "Thing",
    "Thing",
  ]);
  expect(cards[1]?.querySelector(".hm-request-iri")?.textContent).toBe(thing);
  expect(cards[2]?.querySelector(".hm-request-iri")?.textContent).toBe(other);
  const states = cards.map((card) =>
    card.querySelector('[role="checkbox"]')?.getAttribute("data-state"),
  );
  expect(states).toEqual(["checked", "unchecked", "unchecked"]);
  expect(checkbox(sheet, "Select all").getAttribute("data-state")).toBe("indeterminate");
  await click(cards[2]?.querySelector('[role="checkbox"]') as HTMLElement);
  await click(button(sheet, "Share"));
  expect(mocks.decide.mock.calls[0]?.[1]).toEqual({
    approve: true,
    dataTypes: [ACTIVITY_CLASS, other],
  });
});

it("keeps add-only data unchecked and disabled, and Share off when nothing shareable is checked", async () => {
  const note = "https://vocab.example/ns#Note";
  const entry: Readable = {
    ...request,
    dataTypes: [ACTIVITY_CLASS, note],
    modes: ["read", "append"],
    modesByType: { [ACTIVITY_CLASS]: ["read"], [note]: ["append"] },
  };
  await review(vi.fn(), entry);
  const sheet = dialog();
  const [activity, add] = [...sheet.querySelectorAll(".hm-request-card")] as [Element, Element];
  const addBox = add.querySelector('[role="checkbox"]') as HTMLButtonElement;
  expect(addBox.disabled).toBe(true);
  expect(addBox.getAttribute("data-state")).toBe("unchecked");
  expect(add.textContent).toContain("Can only add — can't be shared yet");
  expect(activity.textContent).toContain("Can see");
  expect(checkbox(sheet, "Select all").getAttribute("data-state")).toBe("checked");
  await click(checkbox(sheet, "Activity"));
  expect(button(sheet, "Share").disabled).toBe(true);
  await click(checkbox(sheet, "Select all"));
  expect(addBox.getAttribute("data-state")).toBe("unchecked");
  expect(button(sheet, "Share").disabled).toBe(false);
  await click(button(sheet, "Share"));
  expect(mocks.decide.mock.calls[0]?.[1]).toEqual({ approve: true, dataTypes: [ACTIVITY_CLASS] });
});

it("disables Select all and Share when nothing in the request can be shared", async () => {
  const note = "https://vocab.example/ns#Note";
  await review(vi.fn(), {
    ...request,
    dataTypes: [note],
    modes: ["append"],
    modesByType: { [note]: ["append"] },
  });
  const sheet = dialog();
  expect((checkbox(sheet, "Select all") as HTMLButtonElement).disabled).toBe(true);
  expect(button(sheet, "Share").disabled).toBe(true);
});

it("notes unreadable inbox items, uncounted, each deniable, dismissable", async () => {
  const bad: AccessRequestEntry = { id: `${ROOT}inbox/bad`, status: "unreadable" };
  const worse: AccessRequestEntry = { id: `${ROOT}inbox/worse`, status: "unreadable" };
  mocks.list.mockResolvedValue([bad, worse]);
  const view = await mount(h(RequestsPage));
  expect(view.host.textContent).toContain(EMPTY_PENDING);
  expect(view.host.querySelector(".hm-permission-count")).toBeNull();
  const note = view.host.querySelector(".hm-request-note") as HTMLElement;
  expect(note.textContent).toContain(
    "2 items in your inbox aren't access requests or couldn't be read.",
  );
  expect(unreadableText(1)).toBe(
    "1 item in your inbox isn't an access request or couldn't be read.",
  );
  // §5.4: each unreadable item is a row with Deny only; nothing from the item itself is shown.
  const rows = view.host.querySelectorAll(".hm-request-unreadable");
  expect(rows).toHaveLength(2);
  expect(rows[0]?.querySelector("h3")?.textContent).toBe(UNREADABLE_TITLE);
  expect(rows[0]?.textContent).not.toContain("inbox/bad");
  expect(button(rows[0] as Element, "Deny").disabled).toBe(false);
  expect(rows[0]?.querySelector(`[aria-label="${DENY_UNREADABLE_UNAVAILABLE}"]`)).toBeNull();
  await click(note.querySelector("button") as HTMLButtonElement);
  expect(view.host.querySelector(".hm-request-note")).toBeNull();
  // Dismissing hides the note only; each item can still be denied.
  expect(view.host.querySelectorAll(".hm-request-unreadable")).toHaveLength(2);
  expect(mocks.decide).not.toHaveBeenCalled();
  // Dismissed for the session: coming back to the page doesn't bring it back.
  await view.unmount();
  const again = await mount(h(RequestsPage));
  expect(again.host.querySelector(".hm-request-note")).toBeNull();
  expect(again.host.querySelectorAll(".hm-request-unreadable")).toHaveLength(2);
});

it("denies an unreadable item through pod-access and drops it from the list", async () => {
  const bad: AccessRequestEntry = { id: `${ROOT}inbox/bad`, status: "unreadable" };
  mocks.list.mockResolvedValue([bad]);
  mocks.denyUnreadable.mockResolvedValue({ status: "denied", recordUrl: `${ROOT}r` });
  const view = await mount(h(RequestsPage));
  await click(button(view.host.querySelector(".hm-request-unreadable") as Element, "Deny"));
  await click(button(document.querySelector('[role="alertdialog"]') as Element, "Deny"));
  expect(mocks.denyUnreadable).toHaveBeenCalledWith(
    bad,
    expect.objectContaining({ webId: mocks.session.webId, storage: ROOT }),
  );
  expect(mocks.toast.success).toHaveBeenCalledWith("Request denied");
  await vi.waitFor(() => expect(view.host.querySelector(".hm-request-unreadable")).toBeNull());
  expect(mocks.list).toHaveBeenCalledTimes(2);
});

// It used to be deleted for good, and it can be an invitation or a message.
it("only hides an item that isn't a request, where the storage can't keep a record", async () => {
  const bad: AccessRequestEntry = { id: `${ROOT}inbox/kept`, status: "unreadable" };
  mocks.list.mockResolvedValue([bad]);
  mocks.denyUnreadable.mockRejectedValue(new UnsupportedAccessModelError("unknown"));
  const view = await mount(h(RequestsPage));
  await click(button(view.host.querySelector(".hm-request-unreadable") as Element, "Deny"));
  const confirm = document.querySelector('[role="alertdialog"]') as Element;
  expect(confirm.textContent).toContain("The item itself isn't deleted.");
  await click(button(confirm, "Deny"));
  expect(mocks.denyUnreadable.mock.calls[0]?.[1]).not.toHaveProperty("orDelete");
  await vi.waitFor(() => expect(view.host.querySelector(".hm-request-unreadable")).toBeNull());
  await view.unmount();
  // Hidden the next time as well: a new session starts with a list of its own.
  mocks.session = { ...mocks.session, fetch: vi.fn() } as typeof mocks.session;
  const again = await mount(h(RequestsPage));
  await vi.waitFor(() => expect(again.host.textContent).toContain("No requests waiting"));
  expect(again.host.querySelector(".hm-request-unreadable")).toBeNull();
});

it("keeps an unreadable item when its denial fails", async () => {
  const bad: AccessRequestEntry = { id: `${ROOT}inbox/bad`, status: "unreadable" };
  mocks.list.mockResolvedValue([bad]);
  mocks.denyUnreadable.mockRejectedValue(new Error("not in your inbox"));
  const view = await mount(h(RequestsPage));
  await click(button(view.host.querySelector(".hm-request-unreadable") as Element, "Deny"));
  await click(button(document.querySelector('[role="alertdialog"]') as Element, "Deny"));
  expect(mocks.toast.error).toHaveBeenCalled();
  await vi.waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
  expect(view.host.querySelector(".hm-request-unreadable")).not.toBeNull();
});

it("opens the ConsentSheet a tray link names, and shows the requester's message", async () => {
  const noted: Readable = { ...request, message: "Hi!\u202e  I coach your\nrunning club." };
  mocks.search = new URLSearchParams({ request: noted.id });
  mocks.list.mockResolvedValue([noted]);
  const view = await mount(h(RequestsPage));
  await vi.waitFor(() => expect(document.querySelector(".hm-request-sheet")).not.toBeNull());
  const sheet = dialog();
  expect(sheet.textContent).toContain("MaraCoach wrote: “Hi! I coach your running club.”");
  const row = view.host.querySelector('[aria-label="Request from MaraCoach"]');
  expect(row?.querySelector(".hm-request-message")?.textContent).toBe(
    "“Hi! I coach your running club.”",
  );
  expect(messageText("   ")).toBeUndefined();
  expect(messageText(undefined)).toBeUndefined();
  expect(Array.from(messageText("x".repeat(400)) as string)).toHaveLength(300);
  await view.unmount();
});

it("opens a tray-linked request that arrives in a later listing", async () => {
  const late: Readable = { ...request, id: `${ROOT}inbox/late.ttl` };
  mocks.search = new URLSearchParams({ request: late.id });
  mocks.list.mockResolvedValue([request]);
  const view = await mount(h(RequestsPage));
  await vi.waitFor(() =>
    expect(view.host.querySelector('[aria-label="Request from MaraCoach"]')).not.toBeNull(),
  );
  expect(document.querySelector(".hm-request-sheet")).toBeNull();
  mocks.list.mockResolvedValue([request, late]);
  const later = Date.now() + 61_000;
  const clock = vi.spyOn(Date, "now").mockReturnValue(later);
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  await vi.waitFor(() => expect(document.querySelector(".hm-request-sheet")).not.toBeNull());
  clock.mockRestore();
  await view.unmount();
});

it("ignores a tray link to a request that isn't waiting", async () => {
  mocks.search = new URLSearchParams({ request: `${ROOT}inbox/elsewhere.ttl` });
  mocks.list.mockResolvedValue([request]);
  const view = await mount(h(RequestsPage));
  await vi.waitFor(() =>
    expect(view.host.querySelector('[aria-label="Request from MaraCoach"]')).not.toBeNull(),
  );
  expect(document.querySelector(".hm-request-sheet")).toBeNull();
});

it("leaves unreadable inbox items out of the Permissions Requests badge", async () => {
  mocks.list.mockResolvedValue([request, { id: `${ROOT}inbox/bad`, status: "unreadable" }]);
  const view = await mount(h(PermissionsPage));
  await vi.waitFor(() =>
    expect(
      view.host.querySelector(".hm-permission-requests .hm-permission-count")?.textContent,
    ).toBe("1 pending"),
  );
  mocks.list.mockResolvedValue([{ id: `${ROOT}inbox/bad`, status: "unreadable" }]);
  mocks.session = { ...mocks.session, fetch: vi.fn<typeof fetch>() };
  const other = await mount(h(PermissionsPage));
  await vi.waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
  await act(async () => {});
  expect(other.host.querySelector(".hm-permission-requests")?.textContent).toBe("Requests");
});

it("sends one decision for a double click", async () => {
  await review();
  const share = button(dialog(), "Share");
  await act(async () => {
    share.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    share.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(mocks.decide).toHaveBeenCalledTimes(1);
});

it("shows exactly what will be shared and sends that preview as the decision's pin", async () => {
  await review();
  const sheet = dialog();
  const shared = sheet.querySelector<HTMLElement>(`[aria-label="${SHARE_PREVIEW_TITLE}"]`);
  expect(shared?.textContent).toContain("activity/");
  expect(shared?.textContent).toContain("health/sleep/");
  expect(shared?.textContent).toContain("Can see");
  // Unchecking a card reads a fresh preview for the new choices before Share is enabled.
  await click(checkbox(sheet, "Vitals"));
  expect(mocks.preview).toHaveBeenLastCalledWith(
    request,
    { approve: true, dataTypes: [ACTIVITY_CLASS] },
    expect.objectContaining({ storage: ROOT }),
  );
  expect(sheet.querySelector(`[aria-label="${SHARE_PREVIEW_TITLE}"]`)?.textContent).not.toContain(
    "health/sleep/",
  );
  await click(button(sheet, "Share"));
  expect(mocks.decide).toHaveBeenCalledTimes(1);
  const [, decision, options] = mocks.decide.mock.calls[0] ?? [];
  const pinned = (await mocks.preview.mock.results.at(-1)?.value) as DecisionPreview;
  // The decision sent is the one previewed, pinned to that preview.
  expect(decision).toEqual({ approve: true, dataTypes: [ACTIVITY_CLASS] });
  expect(options.expected).toEqual(pinned);
  expect(options.expected.targets.map((target: { url: string }) => target.url)).toEqual([
    `${ROOT}activity/`,
  ]);
});

it("keeps Share disabled until the preview is read", async () => {
  const pending = deferred<DecisionPreview>();
  mocks.preview.mockReturnValueOnce(pending.promise);
  await review();
  expect(button(dialog(), "Share").disabled).toBe(true);
  expect(dialog().textContent).toContain(PREVIEW_LOADING);
  await click(button(dialog(), "Share"));
  expect(mocks.decide).not.toHaveBeenCalled();
  await act(async () => pending.resolve(await previewFor(request, { approve: true })));
  expect(button(dialog(), "Share").disabled).toBe(false);
});

it("after a changed preview shows the old and new targets and asks again before sharing", async () => {
  const { onDone } = await review();
  const stale = (await mocks.preview.mock.results.at(-1)?.value) as DecisionPreview;
  const fresh: DecisionPreview = {
    ...stale,
    targets: [
      ...stale.targets,
      {
        url: `${ROOT}health/new-sleep/`,
        role: "viewer",
        modes: ["read"],
        dataTypes: [SLEEP],
      },
    ],
  };
  mocks.decide.mockRejectedValueOnce(new DecisionPreviewConflictError());
  mocks.preview.mockResolvedValueOnce(fresh);
  const liveRegion = dialog().querySelector('.hm-request-preview > [role="status"]');
  expect(liveRegion?.textContent).toBe("");
  await click(button(dialog(), "Share"));
  expect(onDone).not.toHaveBeenCalled();
  const sheet = dialog();
  expect(sheet.textContent).toContain(PREVIEW_CHANGED);
  // #610b B9: the same live region that was there before is filled, and it takes focus.
  expect(sheet.querySelector(".hm-request-changed")).toBe(liveRegion);
  expect(document.activeElement).toBe(liveRegion);
  expect(sheet.querySelector('[aria-label="Before"]')?.textContent).not.toContain(
    "health/new-sleep/",
  );
  expect(sheet.querySelector('[aria-label="Now"]')?.textContent).toContain("health/new-sleep/");
  // Nothing was written, so the choices are still editable and nothing is frozen.
  expect(sheet.textContent).not.toContain(FROZEN_NOTE);
  await click(button(sheet, "Share"));
  expect(mocks.decide).toHaveBeenCalledTimes(2);
  expect(mocks.decide.mock.calls[1]?.[2].expected).toEqual(fresh);
  expect(onDone).toHaveBeenCalledWith("approved");
});

it("says approving is unavailable when the storage's access model can't be approved", async () => {
  mocks.preview.mockRejectedValue(new UnsupportedAccessModelError("acp"));
  mocks.decide.mockResolvedValue({
    status: "denied",
    receiptUrl: `${ROOT}r`,
    notified: true,
    expiryEnforced: false,
  });
  const { onDone } = await review();
  const sheet = dialog();
  expect(sheet.querySelector('[role="alert"]')?.textContent).toContain(NOT_APPROVABLE);
  expect(() => button(sheet, "Share")).toThrow();
  // Unsupported is final: there is nothing to check again.
  expect([...sheet.querySelectorAll("button")].some((b) => b.textContent === "Check again")).toBe(
    false,
  );
  expect(mocks.decide).not.toHaveBeenCalled();
  // Denying is still offered, and needs no preview.
  await click(button(sheet, "Deny"));
  await click(button(document.querySelector('[role="alertdialog"]') as HTMLElement, "Deny"));
  expect(mocks.decide).toHaveBeenCalledWith(request, { approve: false }, expect.anything());
  expect(mocks.decide.mock.calls[0]?.[2]).not.toHaveProperty("expected");
  expect(onDone).toHaveBeenCalledWith("denied");
});

it("offers Check again for a preview that failed for a passing reason", async () => {
  mocks.preview.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await review();
  expect(button(dialog(), "Share").disabled).toBe(true);
  await click(button(dialog(), "Check again"));
  expect(button(dialog(), "Share").disabled).toBe(false);
});

it("turns a preview refusal of a pinned approval into Finish approving with its recorded targets", async () => {
  mocks.preview.mockRejectedValueOnce(
    new Error("An earlier approval of this request is still finishing with different choices"),
  );
  await review();
  const sheet = dialog();
  expect(sheet.textContent).toContain(RECORDED_TEXT);
  expect(mocks.preview).toHaveBeenLastCalledWith(request, { approve: true }, expect.anything());
  expect(sheet.querySelector(`[aria-label="${FINISH_PREVIEW_TITLE}"]`)?.textContent).toContain(
    "activity/",
  );
  await click(button(sheet, "Finish approving"));
  expect(mocks.decide.mock.calls[0]?.[1]).toEqual({ approve: true });
});

it("keeps the reason visible and announced when a preview refusal leaves only Deny", async () => {
  mocks.preview.mockRejectedValueOnce(
    new Error("This request claims an approval that was never recorded"),
  );
  await review();
  const sheet = dialog();
  const alert = sheet.querySelector('[role="alert"]');
  expect(alert?.textContent).toContain("your pod has no record of that");
  expect(alert?.textContent).toContain("You can still deny it");
  // The preview panel is gone with the actions it offered; the reason is not.
  expect(sheet.querySelector(`[aria-label="${SHARE_PREVIEW_TITLE}"]`)).toBeNull();
  expect(() => button(sheet, "Share")).toThrow();
  expect(button(sheet, "Deny").disabled).toBe(false);
});

it("says a folder includes everything inside it, later items too", async () => {
  await review();
  const sheet = dialog();
  expect(sheet.textContent).toContain(PREVIEW_FOLDER_SCOPE);
  expect(sheet.textContent).toContain("including items added later");
});

it("closes when the preview finds the request was already decided", async () => {
  mocks.preview.mockRejectedValueOnce(new RequestConflictError(request.id, "approved"));
  const { onDone } = await review();
  expect(mocks.toast.info).toHaveBeenCalledWith("This request was already decided");
  expect(onDone).toHaveBeenCalledWith("already-decided");
});

it("denies an unreadable item through the injected SDK call after confirmation", async () => {
  const entry = { id: `${ROOT}inbox/bad`, status: "unreadable" as const };
  const onDeny = vi.fn(async () => {});
  const view = await mount(h("ul", null, h(UnreadableRow, { entry, onDeny })));
  await click(button(view.host, "Deny"));
  await click(button(document.body, "Keep reviewing"));
  expect(onDeny).not.toHaveBeenCalled();
  await click(button(view.host, "Deny"));
  const confirm = document.querySelector('[role="alertdialog"]') as HTMLElement;
  expect(confirm.textContent).toContain("Deny this request?");
  await click(button(confirm, "Deny"));
  expect(onDeny).toHaveBeenCalledWith(entry);
  expect(mocks.toast.success).toHaveBeenCalledWith("Request denied");
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();

  onDeny.mockRejectedValueOnce(new Error("refused"));
  await click(button(view.host, "Deny"));
  await click(button(document.querySelector('[role="alertdialog"]') as HTMLElement, "Deny"));
  expect(mocks.toast.error).toHaveBeenCalledWith("Couldn't deny this request", {
    duration: Infinity,
  });
  // A failed denial keeps the confirmation open to try again.
  expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
});

it("names the account that would get access, in full, in the list and the review", async () => {
  // Two accounts on one host used to read the same when they used one name.
  const ids = ["alice", "a1ice"].map((id) => `https://pods.example/${id}/profile/card#me`);
  const entries = ids.map((requester, n) => ({
    ...request,
    id: `${ROOT}inbox/same-${n}.ttl`,
    requester,
    requesterName: "Alice Smith",
  }));
  mocks.list.mockResolvedValue(entries);
  const list = await mount(h(RequestsPage));
  const rows = [...list.host.querySelectorAll('[aria-label="Request from Alice Smith"]')];
  expect(rows.map((row) => row.querySelector(".hm-request-id")?.textContent)).toEqual(ids);
  await review(vi.fn(), entries[1]);
  expect(dialog().textContent).toContain(`Request from ${ids[1]}`);
});
