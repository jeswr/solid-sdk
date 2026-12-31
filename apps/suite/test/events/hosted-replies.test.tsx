// AUTHORED-BY GPT-6.3 Astra
import {
  EVENT_STATUS,
  entities,
  hostingPaths,
  type Invitation,
  RSVP_RESPONSE,
} from "@jeswr/solid-events";
import { beforeEach, expect, it, vi } from "vitest";
import { RsvpPanel } from "../../src/apps/events/components/rsvp-panel";
import { readReplyDrafts, replyDraftKey } from "../../src/apps/events/lib/reply-drafts";
import type { PodSession } from "../../src/lib/session/pod-session";
import { act, click, h, mount } from "../drive-ui-dom";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast,
}));
vi.mock("../../src/apps/events/state/contacts", () => ({
  useContacts: () => ({
    people: [{ displayName: "Rose", webId: "https://helper.example/profile#me" }],
    status: "ready",
  }),
}));
const paths = hostingPaths("https://host.example/", "a".repeat(32));
const webId = "https://guest.example/profile#me",
  helper = "https://helper.example/profile#me";
const session = {
  mode: "solid",
  webId,
  displayName: "Private person",
  storageUrl: "https://guest.example/",
} as PodSession;
const event: Invitation = {
  name: "Supper",
  url: paths.eventUrl,
  etag: '"first"',
  startDate: new Date("2099-01-01T16:00:00Z"),
  organizer: "https://host.example/profile#me",
  visibility: "invitees",
  guestListVisible: false,
  eventStatus: EVENT_STATUS.scheduled,
  publication: "published",
  created: new Date(),
  modified: new Date(),
  teamVersion: "c".repeat(32),
  coHosts: [helper],
};
const fetch = vi.fn(
  async (input: RequestInfo | URL, _init?: RequestInit) =>
    new Response(null, {
      status: 201,
      headers: { location: new URL("answer.ttl", String(input)).href },
    }),
);
const onReply = vi.fn(),
  again = vi.fn();
const box = (host: HTMLElement) => host.querySelector('input[type="checkbox"]') as HTMLInputElement;
const label = (host: HTMLElement) =>
  host.querySelector('input[name="sharedName"]') as HTMLInputElement;
const submit = (host: HTMLElement) =>
  act(async () => {
    host
      .querySelector("form")
      ?.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  });
async function type(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set?.call(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}
async function offered() {
  const view = await mount(h(RsvpPanel, { event, session, fetch, again, onReply }));
  expect(box(view.host).checked).toBe(false);
  expect(view.host.textContent).toContain("Share this answer and date with Rose?");
  await click(box(view.host));
  expect(label(view.host).value).toBe("");
  await type(label(view.host), "Fran");
  return view;
}
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.clearAllMocks();
  again.mockResolvedValue(event);
});
it("shares an answer with the exact team only on an explicit choice, and defaults the next reply to private", async () => {
  const { host } = await offered();
  await type(host.querySelector("textarea") as HTMLTextAreaElement, "No nuts");
  expect(host.textContent).toContain("Fran");
  expect(host.textContent).not.toContain("Only the host can see your reply.");
  await submit(host);
  await vi.waitFor(() => expect(onReply).toHaveBeenCalledTimes(1));
  expect(fetch.mock.calls[0]?.[0]).toBe(paths.replies);
  const body = String(fetch.mock.calls[0]?.[1]?.body);
  const url = new URL(
    new Headers(fetch.mock.calls[0]?.[1]?.headers).get("slug") as string,
    paths.replies,
  ).href;
  expect(await entities.Rsvp.parseDocument(url, body, "text/turtle")).toMatchObject({
    agent: webId,
    sharedWithTeam: event.teamVersion,
    sharedName: "Fran",
    displayName: "Private person",
    comment: "No nuts",
    response: RSVP_RESPONSE.yes,
  });
  expect(box(host).checked).toBe(false);
  await submit(host);
  await vi.waitFor(() => expect(onReply).toHaveBeenCalledTimes(2));
  expect(onReply.mock.calls[1]?.[0].sharedWithTeam).toBeUndefined();
  expect(onReply.mock.calls[1]?.[0].sharedName).toBeUndefined();
});
it.each([
  { teamVersion: "d".repeat(32) },
  { coHosts: ["https://different.example/#me"] },
  { visibility: "link" as const },
  { guestListVisible: true },
  { organizer: "https://other.example/#me" },
  { repeats: "FREQ=WEEKLY;COUNT=3", timeZone: "Europe/Paris" },
  { startDate: new Date("2099-01-01T17:00Z") },
  { eventStatus: EVENT_STATUS.cancelled },
])("rechecks the audience and timing before POST, keeps writing but drops consent after a change %o", async (patch) => {
  const { host } = await offered();
  await type(host.querySelector("textarea") as HTMLTextAreaElement, "Still here");
  again.mockResolvedValueOnce({ ...event, ...patch });
  await submit(host);
  await vi.waitFor(() => expect(toast.warning).toHaveBeenCalled());
  expect(fetch).not.toHaveBeenCalled();
  expect(box(host).checked).toBe(false);
  expect(host.querySelector("textarea")?.value).toBe("Still here");
  await click(box(host));
  expect(label(host).value).toBe("Fran");
});
it("a reload preserves typed fields but never restores consent or shares private names by default", async () => {
  const first = await offered();
  await first.unmount();
  const { host } = await mount(h(RsvpPanel, { event, session, fetch, again, onReply }));
  expect(box(host).checked).toBe(false);
  await click(box(host));
  expect(label(host).value).toBe("Fran");
  await type(label(host), "person@private.example");
  await submit(host);
  await vi.waitFor(() => expect(onReply).toHaveBeenCalledTimes(1));
  expect(onReply.mock.calls[0]?.[0].sharedWithTeam).toBe(event.teamVersion);
  expect(onReply.mock.calls[0]?.[0].sharedName).toBeUndefined();
});
it("an invalid stored shared name is never accepted as consent", () => {
  const key = replyDraftKey(webId, event.url);
  sessionStorage.setItem(
    key,
    JSON.stringify({
      guestKey: "ok",
      rows: [
        [
          null,
          {
            response: RSVP_RESPONSE.yes,
            scope: "every",
            name: "Me",
            extra: "0",
            comment: "",
            sharedName: 1,
          },
        ],
      ],
    }),
  );
  expect(readReplyDrafts(key)).toBeUndefined();
});
