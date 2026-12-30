// AUTHORED-BY GPT-6.3 Astra
import { createInboxReader, type InboxNotification } from "@jeswr/pod-access/notify";
import { expect, it, vi } from "vitest";
import { claimOf, offeredEvent } from "../../src/apps/events/lib/invitations";
import { coHostHref, eventInvitationHref } from "../../src/lib/event-invitation";
import { createPodNotificationSource } from "../../src/shell/notifications/pod-source";

vi.mock("@jeswr/pod-access/notify", async (original) => ({
  ...(await original<typeof import("@jeswr/pod-access/notify")>()),
  createInboxReader: vi.fn(),
}));
const root = "https://example.org/river/",
  owner = `${root}profile/card#me`,
  own = "https://ours.example/",
  webId = `${own}profile/card#me`;
const folder = `${root}hosted/events/${"a".repeat(32)}/`;
const event = `${folder}index.ttl`,
  brief = `${folder}hosting/${"b".repeat(32)}/brief.ttl`;
const activity: InboxNotification = {
  url: `${own}inbox/1`,
  actor: owner,
  object: brief,
  type: "Offer",
};
it("routes an exact briefing to account consent, kept separate from guest invitations, without contacting the sender", async () => {
  const href = `/events?cohost=${encodeURIComponent(brief)}`;
  expect(coHostHref(brief)).toBe(href);
  expect(eventInvitationHref(brief)).toBeUndefined();
  expect(eventInvitationHref(event)).toBe(`/events/view?event=${encodeURIComponent(event)}`);
  expect(offeredEvent(brief, own)).toBeUndefined();
  expect(claimOf(activity, own)?.value).toEqual({ url: brief, hosting: event, sender: owner });
  expect(claimOf(activity, root)).toBeNull();
  const { actor: _sender, ...anonymous } = activity;
  expect(claimOf(anonymous, own)).toBeNull();
  const fetch = vi.fn();
  vi.mocked(createInboxReader).mockReturnValue({
    inbox: async () => `${own}inbox/`,
    list: async () => [activity],
    listPage: vi.fn(),
  });
  const source = createPodNotificationSource({ webId, fetch });
  const tray = await source.list(new AbortController().signal);
  expect(tray[0]).toMatchObject({ href, title: "You were invited to co-host an event" });
  expect(fetch).not.toHaveBeenCalled();
});
it("rejects neighbouring paths, requests, aliases, query strings, fragments and malformed hosted event links", () => {
  for (const url of [
    event,
    brief.replace("brief", "request"),
    `${brief}#it`,
    `${brief}?`,
    `${brief}?other`,
    brief.replace("river/", "other/../river/"),
    brief.replace("river/", "river%2f"),
    brief.replace("river/", "river//"),
    brief.replace("https:", "http:"),
    brief.replace("//example", "//me@example"),
    brief.replace("hosting/", "host/"),
    brief.replace("b".repeat(32), "tiny"),
    brief.replace("a".repeat(32), "a".repeat(129)),
    brief.replace("river/", `${"x".repeat(2000)}/`),
    "bad",
    brief.replace("river/", "river./"),
  ])
    expect(coHostHref(url), url).toBeUndefined();
  for (const url of [
    event.replace("a".repeat(32), "bad"),
    event.replace("river/", "other/../river/"),
    `${event}#bad`,
  ]) {
    expect(eventInvitationHref(url)).toBeUndefined();
    expect(offeredEvent(url, own)).toBeUndefined();
  }
});
