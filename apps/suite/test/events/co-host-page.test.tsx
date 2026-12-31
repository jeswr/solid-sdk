// AUTHORED-BY GPT-6.3 Astra

import { type CoHostView, EVENT_STATUS, hostingPaths } from "@jeswr/solid-events";
import { beforeEach, expect, it, vi } from "vitest";
import type { HostingWorkspace } from "../../src/apps/events/components/hosting-workspace";
import { verifyOffer } from "../../src/apps/events/state/hosting";
import type { PodSession } from "../../src/lib/session/pod-session";
import { act, click, h, mount } from "../drive-ui-dom";

vi.mock("../../src/apps/events/state/hosting", () => ({ verifyOffer: vi.fn() }));
vi.mock("../../src/apps/events/state/contacts", () => ({
  useContacts: () => ({ people: [], status: "ready" }),
}));

// Load dialog effects after the test document exists.
import { CoHostPage } from "../../src/apps/events/components/co-host-page";

const webId = "https://helper.example/profile/card#me",
  owner = "https://host.example/profile/card#me";
const paths = hostingPaths("https://host.example/", "a".repeat(32));
const assignmentId = "b".repeat(32);
const { brief, request } = paths.assignment(assignmentId);
const session = { mode: "solid", webId, storageUrl: "https://helper.example/" } as PodSession;
const contact = { brief, request, eventUrl: paths.eventUrl, assignmentId, owner, webId };
const startDate = new Date("2099-01-01T16:00Z");
const event = {
  name: "Night walk",
  description: "Meet by the river",
  location: "North pier",
  organizer: owner,
  startDate,
  publication: "published",
  visibility: "invitees",
  guestListVisible: false,
  created: new Date(),
  modified: new Date(),
  eventStatus: EVENT_STATUS.scheduled,
} as const;
const open: CoHostView = {
  name: event.name,
  startDate,
  modified: new Date(),
  contact,
  briefEtag: '"one"',
  requestEtag: '"two"',
  stage: "offered",
  duties: ["edit", "notice"],
  answers: [],
  waiting: false,
  turn: {
    actor: webId,
    recipient: owner,
    requestId: "c".repeat(32),
    baseVersion: "d".repeat(32),
    event: `${paths.eventUrl}#it`,
    assignmentId,
  },
};
const active: CoHostView = { ...open, event, stage: "active" };
const send = vi.fn(),
  show = vi.fn(),
  check = vi.fn(),
  release = vi.fn(),
  remember = vi.fn(),
  forget = vi.fn(),
  hide = vi.fn(),
  refresh = vi.fn(),
  connect = vi.fn();
const work = {
  account: { links: { remember, forget } },
  views: new Map(),
  saved: [],
  denied: new Set(),
  show,
  check,
  connection: () => ({ send, release }),
  refresh,
  release,
} as unknown as HostingWorkspace;
const page = (view?: CoHostView, denied = false) =>
  h(CoHostPage, {
    url: brief,
    session,
    hide,
    sender: owner,
    work: {
      ...work,
      views: view ? new Map([[brief, view]]) : new Map(),
      denied: new Set(denied ? [brief] : []),
    },
  });
const button = (name: string) => {
  const found = [...document.querySelectorAll("button")].find((b) => b.textContent === name);
  if (!found) throw Error(`No button ${name} in ${document.body.textContent}`);
  return found;
};
beforeEach(() => {
  sessionStorage.clear();
  vi.resetAllMocks();
  vi.mocked(verifyOffer).mockResolvedValue({ contact, addresses: [brief, request], connect });
  connect.mockResolvedValue({ read: vi.fn(), release, send });
  check.mockResolvedValue(active);
});
it("shows both addresses before consent and sends nothing until an explicit acceptance, then keeps a private link", async () => {
  const ui = await mount(page());
  expect(connect).not.toHaveBeenCalled();
  await click(button("Check invitation"));
  expect(ui.host.textContent).toContain(brief.slice(8));
  expect(ui.host.textContent).toContain(request.slice(8));
  expect(connect).not.toHaveBeenCalled();
  await click(button("Open with your account"));
  expect(check).toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  await ui.render(page(open));
  const accepted = { ...open, waiting: true, request: { ...open.turn, operation: "accept" } };
  send.mockResolvedValue(accepted);
  await click(button("Accept"));
  expect(send).toHaveBeenCalledWith(open, { operation: "accept" }, false);
  expect(remember).toHaveBeenCalledWith(contact);
  expect(show).toHaveBeenCalledWith(accepted);
  await ui.render(page(accepted as CoHostView));
  expect(ui.host.textContent).toContain("Waiting for host");
  expect(ui.host.textContent).not.toContain(event.description);
});
it("a failed or stale send keeps only my writing through loss of access, and gates new edits while waiting", async () => {
  const ui = await mount(page(active));
  expect(ui.host.textContent).toContain(event.description);
  await click(button("Write a notice"));
  const box = ui.host.querySelector("textarea") as HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(
      box,
      "Meet me here",
    );
    box.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  send.mockRejectedValue(new Error("uncertain"));
  await click(button("Send to host"));
  expect(send).toHaveBeenCalledWith(
    active,
    { operation: "notice", actionText: "Meet me here" },
    false,
  );
  expect(show).not.toHaveBeenCalled();
  expect(box.value).toBe("Meet me here");
  await ui.render(page(undefined, true));
  expect(ui.host.textContent).toContain("Can’t check access");
  expect(ui.host.textContent).not.toContain(event.name);
  expect(ui.host.textContent).toContain("Meet me here");
  expect(ui.host.textContent).not.toContain("Send to host");
  await ui.render(
    page({
      ...active,
      waiting: true,
      request: { ...open.turn, operation: "notice", actionText: "Second tab" },
    }),
  );
  expect(ui.host.textContent).toContain("Waiting for host");
  expect(ui.host.textContent).toContain("Second tab");
  expect(ui.host.textContent).toContain("Meet me here");
  expect(ui.host.textContent).not.toContain("Send to host");
});
it("never reports a declined or departing co-host as removed, and asks before replacing work", async () => {
  const ui = await mount(page(open));
  send.mockResolvedValue({
    ...open,
    waiting: true,
    request: { ...open.turn, operation: "decline" },
  });
  await click(button("Decline"));
  expect(send).toHaveBeenCalledWith(open, { operation: "decline" }, false);
  expect(remember).not.toHaveBeenCalled();
  expect(hide).toHaveBeenCalled();
  expect(ui.host.textContent).toContain("Waiting for host to remove access");
  await ui.unmount();
  const waiting: CoHostView = {
    ...active,
    waiting: true,
    request: { ...open.turn, operation: "notice", actionText: "My earlier message" },
  };
  const next = await mount(page(waiting));
  await click(button("Step down"));
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("replace");
  expect(send).toHaveBeenCalledTimes(1);
  send.mockResolvedValue({ ...waiting, request: { ...open.turn, operation: "leave" } });
  const action = [...document.querySelectorAll('[role="alertdialog"] button')].find(
    (button) => button.textContent === "Step down",
  );
  await click(action as Element);
  expect(send).toHaveBeenLastCalledWith(waiting, { operation: "leave" }, true);
  expect(next.host.textContent).toContain("Waiting for host to remove access");
});

it("merges the active co-host view by invitation URL, leaving failed links and unverified claims separate", async () => {
  const { hostingLists } = await import("../../src/apps/events/components/hosting-cards");
  const oldId = "z".repeat(32);
  const old = { ...contact, assignmentId: oldId, ...paths.assignment(oldId) };
  const previous = {
    ...work,
    saved: [{ contact: old, url: "https://helper.example/settings/old", etag: '"old"' }],
    denied: new Set([old.brief]),
  };
  const claim = { url: brief, sender: owner, hosting: paths.eventUrl, received: undefined };
  const another = { ...claim, url: paths.assignment("x".repeat(32)).brief };
  const oldReply = {
    url: paths.eventUrl,
    senders: [],
    known: undefined,
    received: undefined,
    response: undefined,
    over: false,
  };
  const other = { ...oldReply, url: "https://other.example/events/dinner/index.ttl" };
  const before = hostingLists(previous, [claim], [oldReply, other]);
  expect(before.guests).toEqual([oldReply, other]);
  expect(before.offers).toEqual([claim]);
  expect(before.saved).toEqual([old]);
  const after = hostingLists(
    { ...previous, views: new Map([[brief, active]]) },
    [claim, another],
    [oldReply, other],
  );
  expect(after.guests).toEqual([other]);
  expect(after.offers).toEqual([another]);
  expect(after.saved).toEqual([old, contact]);
});
it("keeps host accounts on the same site distinguishable without looking anyone up", async () => {
  const { accountLabel, nameOf } = await import(
    "../../src/apps/events/components/hosting-controls"
  );
  const id = "https://pod.example/sam/profile/card#me";
  expect(accountLabel(id)).toBe("sam · pod.example");
  expect(accountLabel("https://pod.example/jo/profile/card#me")).toBe("jo · pod.example");
  expect(accountLabel(owner)).toBe("host.example");
  expect(
    nameOf(
      {
        status: "ready",
        people: [{ webId: id, displayName: "Sam Taylor", emails: [] }],
        withoutAccount: [],
      },
      id,
    ),
  ).toBe("Sam Taylor");
});

it("rechecks an already open co-host card before showing the private view on return", async () => {
  let resolve: (response: CoHostView) => void = () => {};
  check.mockImplementationOnce(
    () =>
      new Promise<CoHostView>((done) => {
        resolve = done;
      }),
  );
  const ui = await mount(page(active));
  expect(check).toHaveBeenCalledWith(brief);
  expect(ui.host.textContent).toContain("Checking access");
  expect(ui.host.textContent).not.toContain(event.description);
  expect(ui.host.textContent).not.toContain(event.name);
  await act(async () => {
    resolve(active);
  });
  expect(ui.host.textContent).toContain(event.description);
  expect(check).toHaveBeenCalledTimes(1);
});
it("after losing access, requires a new public check before offering another account grant", async () => {
  const ui = await mount(page());
  await click(button("Check invitation"));
  await click(button("Open with your account"));
  await ui.render(page(active));
  await ui.render(page(undefined, true));
  expect(ui.host.textContent).toContain("Can’t check access");
  expect(ui.host.textContent).toContain("Check invitation");
  expect(ui.host.textContent).not.toContain("Open with your account");
  expect(ui.host.textContent).not.toContain("request.ttl");
  expect(connect).toHaveBeenCalledTimes(1);
});

it("compares a stale edit with the current place and resubmits only the reviewed field", async () => {
  const input = { operation: "edit", detailField: "location", actionText: "South pier" } as const;
  const stale: CoHostView = {
    ...active,
    request: { ...open.turn, baseVersion: "f".repeat(32), ...input },
  };
  const ui = await mount(page(stale));
  const request = ui.host.querySelector('[aria-label="Last request"]');
  expect(request?.textContent).toContain("NowNorth pier");
  expect(request?.textContent).toContain("Your requestSouth pier");
  expect(send).not.toHaveBeenCalled();
  send.mockResolvedValue({ ...stale, waiting: true });
  await click(button("Send again"));
  expect(send).toHaveBeenCalledWith(stale, input, false);
  await ui.render(page({ ...stale, event: { ...event, location: "South pier" } }));
  expect(request?.textContent).toContain("This change is already in the event");
  expect(request?.textContent).not.toContain("Send again");
});

it("requires a fresh confirmation to resubmit a stale cancellation and never sends an obsolete skipped date", async () => {
  const stale: CoHostView = {
    ...active,
    duties: ["skip", "cancel"],
    request: { ...open.turn, baseVersion: "f".repeat(32), operation: "cancel" },
  };
  const ui = await mount(page(stale));
  send.mockResolvedValue({ ...stale, waiting: true });
  await click(button("Send again"));
  expect(send).not.toHaveBeenCalled();
  const confirm = document.querySelector('[role="alertdialog"]');
  expect(confirm?.textContent).toContain("whole event");
  await click(button("Send to host"));
  expect(send).toHaveBeenCalledWith(stale, { operation: "cancel" }, false);
  await ui.render(
    page({
      ...stale,
      request: {
        ...open.turn,
        baseVersion: "f".repeat(32),
        operation: "skip",
        actionDay: new Date("2020-04-14T00:00Z"),
      },
    }),
  );
  expect(ui.host.textContent).toContain("This request no longer fits the event");
  expect(ui.host.textContent).not.toContain("Send again");
  expect(send).toHaveBeenCalledTimes(1);
});
