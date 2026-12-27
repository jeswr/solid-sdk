// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import type { NotificationDraft } from "@jeswr/pod-access/notify";
import { EVENT_STATUS, type Invitation, type InviteeData } from "@jeswr/solid-events";
import { beforeEach, expect, it, vi } from "vitest";
import {
  afterCancelling,
  emailGuests,
  sendInvitations,
  tellOfChange,
} from "../../src/apps/events/components/send-invitations";
import { noteEmail } from "../../src/apps/events/lib/links";
import { forgetReplies } from "../../src/apps/events/lib/reply-session";
import type { EventsController } from "../../src/apps/events/state/controller";
import { tellGuests } from "../../src/apps/events/state/telling";
import type { PodSession } from "../../src/lib/session/pod-session";
import { deferred } from "../drive-ui-dom";

const mocks = vi.hoisted(() => ({
  notify: vi.fn(),
  options: vi.fn(),
  emails: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
}));
vi.mock("@jeswr/pod-access/notify", async (original) => ({
  ...(await original<typeof import("@jeswr/pod-access/notify")>()),
  createNotify: (options: unknown) => {
    mocks.options(options);
    return mocks.notify;
  },
}));
vi.mock("../../src/apps/events/state/contacts", () => ({ emailsOf: mocks.emails }));
vi.mock("@jeswr/suite-ui", () => ({ toast: mocks }));

const event = {
  url: "https://host.example/events/e/index.ttl",
  name: "Supper",
  startDate: new Date("2099-02-01T18:00:00Z"),
  eventStatus: EVENT_STATUS.cancelled,
  visibility: "invitees",
} as Invitation;
const session = {
  webId: "https://host.example/me",
  storageUrl: "https://host.example/",
  fetch: vi.fn(),
} as unknown as PodSession;
const guest = (displayName: string, webId?: string) => ({ displayName, webId }) as InviteeData;
const cleo = guest("Cleo", "https://cleo.example/me");
const maya = guest("Maya", "https://maya.example/me");
beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.emails.mockResolvedValue([]);
});
it("tells each guest in their own inbox, naming neither the event nor its date", async () => {
  const sam = guest("Sam", "https://sam.example/me");
  const paper = guest("Paper");
  mocks.notify.mockImplementation(async (webId: string, _draft: NotificationDraft) => {
    if (webId === sam.webId) throw new Error("offline");
    return { delivered: webId === cleo.webId };
  });
  await expect(tellGuests(session, event, [cleo, maya, sam, paper], "cancelled")).resolves.toEqual({
    reached: [cleo],
    missed: [maya, sam, paper],
  });
  expect(mocks.options).toHaveBeenCalledWith({
    fetch: session.fetch,
    webId: session.webId,
    ownStorageRoots: [session.storageUrl],
  });
  expect(mocks.notify).toHaveBeenCalledTimes(3);
  expect(mocks.notify).toHaveBeenCalledWith(cleo.webId, {
    type: "Offer",
    object: event.url,
    summary: "An event you were invited to is cancelled",
    actor: session.webId,
  });
});
/** The mail drafts that are opened while something runs. */
async function drafts(run: () => unknown): Promise<string[]> {
  const opened: string[] = [];
  const click = vi.spyOn(window.HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    opened.push(this.href);
  });
  await run();
  await vi.waitFor(() => expect(opened).toHaveLength(1));
  click.mockRestore();
  return opened.map((href) => decodeURIComponent(href));
}
type Offer = [string, { action: { label: string; onClick(): void } }];
const planned = {
  ...event,
  eventStatus: EVENT_STATUS.scheduled,
  publication: "published",
} as const;
const moved = { ...planned, startDate: new Date("2099-02-08T18:00:00Z"), location: "The barn" };
function account() {
  let active = true;
  return {
    session: { ...session, active: () => active },
    switchAway() {
      active = false;
    },
  };
}
const delivery = (notify: () => Promise<{ delivered: boolean }[]>) =>
  ({ repository: { notify } }) as unknown as EventsController;

it.each(["missed", "delivered", "offline", "signed out"])(
  "doesn't offer the previous host's invitation after delayed delivery (%s)",
  async (outcome) => {
    const owner = account();
    const pending = deferred<{ delivered: boolean }[]>();
    const notify = vi.fn(() => pending.promise);
    const done = sendInvitations(delivery(notify), planned, [maya], owner.session);
    expect(notify).toHaveBeenCalledWith(planned, [maya.webId]);
    if (outcome === "signed out") forgetReplies(owner.session.webId);
    else owner.switchAway();
    if (outcome === "offline") pending.reject(new Error("offline"));
    else pending.resolve([{ delivered: outcome === "delivered" }]);
    await done;
    expect(mocks.warning).not.toHaveBeenCalled();
    expect(mocks.error).not.toHaveBeenCalled();
    expect(mocks.success).not.toHaveBeenCalled();
  },
);

it("a previous account's Copy link action cannot copy an invitation", async () => {
  const owner = account();
  const writeText = vi.fn(async () => {});
  const original = navigator;
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  try {
    await sendInvitations(delivery(async () => [{ delivered: false }]), planned, [maya], owner.session);
    const [said, offer] = mocks.warning.mock.lastCall as Offer;
    expect(said).toContain("Maya");
    expect(offer.action.label).toBe("Copy link");
    owner.switchAway();
    offer.action.onClick();
    expect(writeText).not.toHaveBeenCalled();
  } finally {
    vi.stubGlobal("navigator", original);
  }
});

it.each(["change", "cancellation"])("drops the late %s notice when accounts change", async (kind) => {
  const owner = account();
  const pending = deferred<{ delivered: boolean }>();
  mocks.notify.mockReturnValueOnce(pending.promise);
  const done =
    kind === "change"
      ? tellOfChange(owner.session, { before: planned, event: moved, guests: [maya] })
      : afterCancelling(owner.session, event, { guests: [maya], tell: true });
  expect(mocks.notify).toHaveBeenCalledOnce();
  owner.switchAway();
  pending.resolve({ delivered: false });
  await done;
  expect(mocks.warning).not.toHaveBeenCalled();
  expect(mocks.emails).not.toHaveBeenCalled();
});

it.each(["change", "cancellation", "note"])(
  "doesn't hand a private %s to the mail app after switching during the address lookup",
  async (kind) => {
    const owner = account();
    const pending = deferred<string[]>();
    mocks.notify.mockResolvedValue({ delivered: false });
    mocks.emails.mockReturnValueOnce(pending.promise);
    const click = vi.spyOn(window.HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    try {
      let done: Promise<void> | void;
      if (kind === "change") {
        await tellOfChange(owner.session, { before: planned, event: moved, guests: [maya] });
        done = (mocks.warning.mock.lastCall as Offer)[1].action.onClick();
        mocks.warning.mockClear();
      } else if (kind === "cancellation")
        done = afterCancelling(owner.session, event, { guests: [maya], tell: false });
      else done = emailGuests(owner.session, [maya.webId], (to) => noteEmail(planned, event.url, to));
      expect(mocks.emails).toHaveBeenCalledOnce();
      owner.switchAway();
      pending.resolve(["maya@example.org"]);
      await done;
      expect(click).not.toHaveBeenCalled();
      expect(mocks.warning).not.toHaveBeenCalled();
    } finally {
      click.mockRestore();
    }
  },
);

it("disables both Email guests actions when the host switches away", async () => {
  const owner = account();
  mocks.notify.mockResolvedValue({ delivered: false });
  await afterCancelling(owner.session, event, { guests: [maya], tell: true });
  await tellOfChange(owner.session, { before: planned, event: moved, guests: [maya] });
  expect(mocks.warning).toHaveBeenCalledTimes(2);
  mocks.emails.mockClear();
  owner.switchAway();
  const click = vi.spyOn(window.HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  try {
    for (const [, offer] of mocks.warning.mock.calls as Offer[]) await offer.action.onClick();
    expect(click).not.toHaveBeenCalled();
    expect(mocks.emails).not.toHaveBeenCalled();
  } finally {
    click.mockRestore();
  }
});

it("tells guests of a new time or place, and drafts an email to those it didn't reach", async () => {
  mocks.notify.mockImplementation(async (webId: string) => ({ delivered: webId === cleo.webId }));
  mocks.emails.mockResolvedValue(["maya@example.org"]);
  await tellOfChange(session, { before: planned, event: moved, guests: [cleo, maya] });
  expect(mocks.notify.mock.calls.map(([webId]) => webId)).toEqual([cleo.webId, maya.webId]);
  expect(mocks.notify.mock.lastCall?.[1].summary).toBe(
    "The time or place of an event you were invited to has changed",
  );
  const [missed, instead] = mocks.warning.mock.lastCall as Offer;
  expect(missed).toBe("Sent to the Solid inbox of Cleo. Couldn't reach Maya through their inbox.");
  const [email] = await drafts(instead.action.onClick);
  expect(mocks.emails).toHaveBeenCalledWith(session, [maya.webId]);
  expect(email).toMatch(/^mailto:maya@example\.org\?subject=Changed: Supper/);
  expect(email).toMatch(/When: .*February 8, 2099.*\(it was .*February 1, 2099/);
  expect(email).toContain("Where: The barn");
  // Everyone reached needs nothing more.
  await tellOfChange(session, { before: planned, event: moved, guests: [cleo] });
  expect(mocks.success).toHaveBeenLastCalledWith("Sent to the Solid inbox of Cleo.");
  // Unless others can't be reached from here.
  const rest = "Anyone else hasn't been told.";
  await tellOfChange(session, { before: planned, event: moved, guests: [cleo], rest });
  expect(mocks.warning.mock.lastCall?.[0]).toBe(`Sent to the Solid inbox of Cleo. ${rest}`);
});
it("drafts what is new without what it was when only the place is", async () => {
  mocks.notify.mockResolvedValue({ delivered: false });
  await tellOfChange(session, {
    before: planned,
    event: { ...planned, location: "The barn" },
    guests: [maya],
  });
  const [email] = await drafts((mocks.warning.mock.lastCall as Offer)[1].action.onClick);
  expect(email).toContain("mailto:?subject=Changed: Supper");
  expect(email).not.toContain("it was");
});
it("starts one note to everyone whose address is in Contacts, and says who isn't", async () => {
  mocks.emails.mockResolvedValue(["cleo@example.org", "maya@example.org"]);
  const note = (to: readonly string[]) => noteEmail(planned, "https://suite.example/x", to);
  const [email] = await drafts(() =>
    emailGuests(session, [session.webId, cleo.webId, maya.webId, maya.webId, undefined], note),
  );
  expect(mocks.emails.mock.lastCall?.[1]).toEqual([cleo.webId, maya.webId]);
  expect(email).toMatch(/^mailto:\?bcc=cleo@example\.org,maya@example\.org&subject=Supper&body=/);
  expect(email).toContain("https://suite.example/x");
  expect(mocks.info).not.toHaveBeenCalled();
  mocks.emails.mockResolvedValue([]);
  await drafts(() => emailGuests(session, [cleo.webId], note));
  expect(mocks.info).toHaveBeenCalledWith(
    "Contacts has no email address for 1 guest, so add it yourself.",
  );
  await drafts(() => emailGuests(session, [cleo.webId, maya.webId], note));
  expect(mocks.info.mock.lastCall?.[0]).toContain("2 guests, so add them yourself");
});
it("writes to nobody unless asked, says so, and only offers an email", async () => {
  await afterCancelling(session, event, { guests: [cleo, maya], tell: false });
  expect(mocks.notify).not.toHaveBeenCalled();
  expect(mocks.warning.mock.lastCall?.[0]).toBe(
    "Event cancelled. Cleo and Maya haven't been told.",
  );
  await afterCancelling(session, event, { guests: [cleo], tell: false });
  expect(mocks.warning.mock.lastCall?.[0]).toBe("Event cancelled. Cleo hasn't been told.");
  await afterCancelling(session, event, { guests: [], tell: false });
  expect(mocks.success).toHaveBeenCalledWith("Event cancelled.");
});
it("names who was reached and who wasn't, and drafts an email to the rest", async () => {
  mocks.notify.mockImplementation(async (webId: string) => ({ delivered: webId === cleo.webId }));
  await afterCancelling(session, event, { guests: [cleo], tell: true });
  expect(mocks.success).toHaveBeenCalledWith("Event cancelled. Sent to the Solid inbox of Cleo.");
  mocks.emails.mockResolvedValue(["maya@example.org"]);
  await afterCancelling(session, event, {
    guests: [cleo, maya],
    tell: true,
    rest: "Anyone else hasn't been told.",
  });
  expect(mocks.emails).toHaveBeenCalledWith(session, [maya.webId]);
  const [said, options] = mocks.warning.mock.lastCall as [
    string,
    { action: { label: string; onClick(): void } },
  ];
  expect(said).toBe(
    "Event cancelled. Sent to the Solid inbox of Cleo. Couldn't reach Maya through their inbox. Anyone else hasn't been told.",
  );
  const opened: string[] = [];
  const click = vi.spyOn(window.HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    opened.push(this.href);
  });
  options.action.onClick();
  click.mockRestore();
  expect(opened).toEqual([
    expect.stringMatching(/^mailto:maya%40example\.org\?subject=Cancelled%3A%20Supper&body=/),
  ]);
});
