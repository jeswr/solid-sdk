// AUTHORED-BY GPT-6.3 Astra
import { EVENT_STATUS, type HostView, hostingPaths } from "@jeswr/solid-events";
import { beforeEach, expect, it, vi } from "vitest";
import { deliverOffer, type HostingAccount } from "../../src/apps/events/state/hosting";
import type { PodSession } from "../../src/lib/session/pod-session";
import { act, click, h, mount } from "../drive-ui-dom";

vi.mock("../../src/apps/events/state/hosting", () => ({ deliverOffer: vi.fn() }));
vi.mock("../../src/apps/events/state/contacts", () => ({
  useContacts: () => ({ people: [], status: "ready" }),
}));

// Dialogs need to load after the DOM.
import {
  type HostControls,
  HostGuests,
  HostTeam,
} from "../../src/apps/events/components/host-team";

const storageUrl = "https://me.example/",
  webId = `${storageUrl}profile/card#me`,
  helper = "https://helper.example/profile/card#me",
  guest = "https://guest.example/profile/card#me";
const id = "b".repeat(32),
  paths = hostingPaths(storageUrl, "a".repeat(32));
const session = { webId, storageUrl, mode: "solid" } as PodSession;
const card = {
  url: paths.eventUrl,
  etag: '"version"',
  log: {
    event: {
      name: "Party",
      organizer: webId,
      publication: "published",
      eventStatus: EVENT_STATUS.scheduled,
      startDate: new Date("2099-02-01T16:00:00Z"),
    },
    guests: [{ id: "guest", data: { webId: guest } }],
    assignments: [],
  },
} as unknown as HostView;
const change = vi.fn(),
  ask = vi.fn(),
  check = vi.fn(),
  draft = vi.fn();
const props: HostControls = {
  card,
  session,
  contacts: { people: [], status: "ready", withoutAccount: [] },
  account: { repo: { preview: vi.fn() } } as unknown as HostingAccount,
  blocked: false,
  change,
  ask,
  writing: { entries: new Map(), temporary: false, change: draft },
};
const button = (name: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent === name) as HTMLButtonElement;
beforeEach(() => {
  vi.resetAllMocks();
  change.mockResolvedValue(true);
});
it("shows what a new co-host will see, starts with edits alone and never submits an existing guest", async () => {
  const custom = {
    ...props,
    writing: { ...props.writing, entries: new Map([["offer", { webId: helper }]]) },
  };
  const view = await mount(h(HostTeam, { ...custom, check }));
  if (button("Add co-host")) await click(button("Add co-host"));
  expect(view.host.textContent).toContain(helper);
  expect(view.host.textContent).toContain("request");
  expect(view.host.querySelectorAll('input[type="checkbox"]:checked')).toHaveLength(1);
  await click(button("Invite co-host"));
  expect(change).toHaveBeenCalledWith({ operation: "offer", webId: helper, duties: ["edit"] });
  expect(deliverOffer).not.toHaveBeenCalled();
  await view.render(
    h(HostTeam, {
      ...custom,
      writing: { ...custom.writing, entries: new Map([["offer", { webId: guest }]]) },
      check,
    }),
  );
  if (button("Add co-host")) await click(button("Add co-host"));
  await click(button("Invite co-host"));
  expect(change).toHaveBeenCalledTimes(1);
  expect(view.host.textContent).toContain("already");
});
it("retries an inbox failure without a second offer and removes without reading the request body", async () => {
  const shared = structuredClone(card);
  shared.log.assignments.push({
    id,
    webId: helper,
    duties: ["edit"],
    stage: "offered",
    requestId: "c".repeat(32),
  });
  const view = await mount(h(HostTeam, { ...props, card: shared, check }));
  vi.mocked(deliverOffer).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  await click(button("Send to inbox"));
  expect(view.host.textContent).toContain("delivery failed");
  await click(button("Try delivery again"));
  expect(deliverOffer).toHaveBeenCalledTimes(2);
  expect(change).not.toHaveBeenCalled();
  await click(button("Remove co-host"));
  expect(change).not.toHaveBeenCalled();
  await act(async () => {
    await ask.mock.calls[0]?.[0].confirm();
  });
  expect(change).toHaveBeenCalledWith({ operation: "remove", assignmentId: id });
  expect(check).not.toHaveBeenCalled();
});
it("confirms both guest rights, retains the WebID on failure and never notifies while granting", async () => {
  const entry = { ...props.writing, entries: new Map([["guest", { webId: helper }]]) };
  await mount(h(HostGuests, { ...props, writing: entry }));
  change.mockResolvedValue(false);
  await click(button("Add guest"));
  expect(change).not.toHaveBeenCalled();
  await act(async () => {
    await ask.mock.calls[0]?.[0].confirm();
  });
  expect(change).toHaveBeenCalledWith(
    { operation: "guest", suggestedGuest: helper },
    { webId: helper, grants: true },
  );
  expect(draft).not.toHaveBeenCalled();
  expect(deliverOffer).not.toHaveBeenCalled();
});

it("names each co-host when focusing copy, delivery and removal controls for two offers", async () => {
  const offered = structuredClone(card);
  const people = ["Mika", "Sam"].map((displayName) => ({
    displayName,
    webId: `https://pod.example/${displayName}/profile/card#me`,
    emails: [],
  }));
  for (const [i, person] of people.entries()) {
    offered.log.assignments.push({
      id: String(i).repeat(32),
      requestId: String(i + 2).repeat(32),
      duties: ["edit"],
      stage: "offered",
      webId: person.webId,
    });
  }
  const view = await mount(
    h(HostTeam, { ...props, contacts: { ...props.contacts, people }, card: offered, check }),
  );
  for (const name of ["Remove co-host", "Copy private link", "Send to inbox"]) {
    const buttons = [...view.host.querySelectorAll("button")].filter((b) => b.textContent === name);
    expect(
      buttons.map(
        (b) => document.getElementById(b.getAttribute("aria-describedby") ?? "")?.textContent,
      ),
    ).toEqual(["Mika", "Sam"]);
  }
});
