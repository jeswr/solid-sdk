// AUTHORED-BY GPT-6.3 Astra
import { createNotify } from "@jeswr/pod-access/notify";
import { EVENT_STATUS, type HostView, hostingPaths } from "@jeswr/solid-events";
import { beforeEach, expect, it, vi } from "vitest";
import type { HostingAccount } from "../../src/apps/events/state/hosting";
import type { PodSession } from "../../src/lib/session/pod-session";
import { click, h, mount } from "../drive-ui-dom";

vi.mock("@jeswr/pod-access/notify", async (o) => ({
  ...(await o<typeof import("@jeswr/pod-access/notify")>()),
  createNotify: vi.fn(),
}));

import { HostHistory, HostMessages } from "../../src/apps/events/components/host-messages";

const root = "https://host.example/",
  owner = `${root}profile/card#me`;
const url = hostingPaths(root, "a".repeat(32)).eventUrl;
const first = "https://first.example/card#me",
  second = "https://second.example/card#me",
  helper = "https://helper.example/card#me";
const row = (id: string, webId: string) => ({
  id,
  data: { webId, invitedAt: new Date(), event: `${url}#it` },
});
const guest = row("one", first),
  other = row("two", second);
const card = {
  url,
  etag: '"before"',
  log: {
    guests: [guest, other],
    event: {
      organizer: owner,
      hostUpdate: "Private notice",
      updateAuthor: helper,
      coHosts: [helper],
      publication: "published",
      eventStatus: EVENT_STATUS.scheduled,
    },
    assignments: [],
    history: [],
  },
} as unknown as HostView;
const recipients = vi.fn(),
  notify = vi.fn(),
  history = vi.fn();
const session = {
  webId: owner,
  mode: "solid",
  storageUrl: root,
  fetch: vi.fn(),
} as unknown as PodSession;
const contacts = { people: [], withoutAccount: [], status: "ready" as const };
const account = { repo: { recipients, history } } as unknown as HostingAccount;
const button = (name: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent === name) as HTMLButtonElement;
const props = { card, session, contacts, account, blocked: false };
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(createNotify).mockReturnValue(notify);
});
it("only the host’s checked guests get a generic message, and a retry only targets failed inboxes", async () => {
  const view = await mount(h(HostMessages, props));
  expect(notify).not.toHaveBeenCalled();
  await click(button("Tell guests"));
  const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
  expect(dialog.textContent).toContain(first);
  expect(dialog.textContent).not.toContain(helper);
  expect(dialog.querySelectorAll('input[type="checkbox"]:checked')).toHaveLength(0);
  expect(button("Send invitation").disabled).toBe(true);
  await click(dialog.querySelector('input[value="update"]') as Element);
  for (const box of dialog.querySelectorAll('input[type="checkbox"]')) await click(box);
  recipients.mockResolvedValueOnce([guest.data, other.data]).mockResolvedValueOnce([other.data]);
  notify
    .mockResolvedValueOnce({ delivered: true })
    .mockResolvedValueOnce({ delivered: false })
    .mockResolvedValueOnce({ delivered: true });
  await click(button("Send update"));
  expect(recipients).toHaveBeenCalledWith(card, [first, second]);
  expect(notify).toHaveBeenCalledTimes(2);
  expect(notify).toHaveBeenCalledWith(
    first,
    expect.objectContaining({
      object: url,
      actor: owner,
      summary: "An event you were invited to has an update",
    }),
  );
  expect(JSON.stringify(notify.mock.calls)).not.toContain("Private notice");
  expect(dialog.textContent).toContain("Couldn’t reach");
  await click(button("Retry failed deliveries"));
  expect(recipients).toHaveBeenLastCalledWith(card, [second]);
  expect(notify).toHaveBeenCalledTimes(3);
  expect(notify.mock.calls.at(-1)?.[0]).toBe(second);
  await view.unmount();
});
it("a stale or changed selection sends nothing and keeps the host's choice visible", async () => {
  await mount(h(HostMessages, props));
  await click(button("Tell guests"));
  const box = document.querySelector('[role="dialog"] input[type="checkbox"]') as HTMLInputElement;
  await click(box);
  recipients.mockRejectedValueOnce(Error("stale"));
  await click(button("Send invitation"));
  expect(notify).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("Couldn’t check these guests");
  expect(box.checked).toBe(true);
  recipients.mockResolvedValueOnce([guest.data]);
  notify.mockResolvedValueOnce({ delivered: true });
  await click(button("Send invitation"));
  expect(notify).toHaveBeenCalledWith(
    first,
    expect.objectContaining({ object: url, actor: owner, summary: "You’re invited to an event" }),
  );
});
it("shows the decision, author, host, time and exact original and proposed text, including rejected changes", async () => {
  history.mockResolvedValue([
    {
      id: "test",
      operation: "edit",
      actor: helper,
      created: new Date("2026-12-10T12:00Z"),
      outcome: "rejected",
      before: { actionText: "Original" },
      after: { actionText: "Rejected idea" },
    },
  ]);
  await mount(h(HostHistory, props));
  await click(button("History"));
  expect(history).toHaveBeenCalledWith(card);
  const box = document.querySelector('[role="dialog"]');
  for (const word of ["Rejected", "helper.example", "Original", "Rejected idea", owner, helper])
    expect(box?.textContent).toContain(word);
  expect(notify).not.toHaveBeenCalled();
});

it("uses names in history and keeps the exact chosen guest or co-host in the account disclosure", async () => {
  const change = { actor: owner, created: new Date(), outcome: "applied", before: {} };
  history.mockResolvedValue([
    {
      ...change,
      id: "offer",
      operation: "offer",
      after: { recipient: helper, actionText: "Invited" },
    },
    { ...change, id: "guest", operation: "guest", after: { suggestedGuest: first } },
  ]);
  const people = [
    { displayName: "Mika", webId: helper, emails: [] },
    { displayName: "Sam", webId: first, emails: [] },
  ];
  await mount(h(HostHistory, { ...props, contacts: { ...contacts, people } }));
  await click(button("History"));
  const rows = document.querySelectorAll('[role="dialog"] ol > li');
  expect(rows).toHaveLength(2);
  for (const person of people) {
    const row = [...rows].find((el) =>
      el.querySelector("details")?.textContent?.includes(person.webId),
    );
    expect(row?.querySelector("dl")?.textContent).toContain(person.displayName);
    expect(row?.querySelector("dl")?.textContent).not.toContain(person.webId);
  }
});
