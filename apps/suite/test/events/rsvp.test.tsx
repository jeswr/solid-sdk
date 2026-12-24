// AUTHORED-BY Codex (GPT-6.1 Sol)

import { EVENT_STATUS, type Invitation, RSVP_RESPONSE } from "@jeswr/solid-events";
import { expect, it, vi } from "vitest";
import { RsvpPanel } from "../../src/apps/events/components/rsvp-panel";
import { act, deferred, h, mount } from "../drive-ui-dom";

const notices = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: notices,
}));
const event: Invitation = {
  url: "https://host.example/events/e/index.ttl",
  etag: '"one"',
  name: "Supper",
  startDate: new Date("2027-02-01T18:00:00Z"),
  organizer: "https://host.example/me",
  eventStatus: EVENT_STATUS.scheduled,
  visibility: "link",
  guestListVisible: false,
  publication: "published",
  created: new Date(),
  modified: new Date(),
};
function submit(form: HTMLFormElement) {
  form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}
it("shows closed and sign-in states without fetching replies", async () => {
  const fetch = vi.fn();
  const view = await mount(
    h(RsvpPanel, { event: { ...event, publication: "draft" }, fetch, onReply: vi.fn() }),
  );
  expect(view.host.textContent).toContain("Replies are closed");
  await view.render(
    h(RsvpPanel, { event: { ...event, visibility: "invitees" }, fetch, onReply: vi.fn() }),
  );
  expect(view.host.textContent).toContain("Sign in with the account that was invited");
  expect(fetch).not.toHaveBeenCalled();
});
it("hydrates its scoped guest receipt, submits optimistically and rolls back on failure", async () => {
  localStorage.clear();
  localStorage.setItem(
    `events:reply:anonymous:${event.url}`,
    JSON.stringify({
      guestKey: "receipt",
      response: RSVP_RESPONSE.maybe,
      displayName: "Tavi Moss",
    }),
  );
  const pending = deferred<Response>();
  const fetch = vi.fn().mockReturnValue(pending.promise);
  const onReply = vi.fn();
  const view = await mount(h(RsvpPanel, { event, fetch, onReply }));
  expect(view.host.textContent).toContain("You replied: Maybe");
  const form = view.host.querySelector("form");
  if (!form) throw new Error("Missing RSVP form");
  // Native FormData differs between jsdom and Node; use the browser's form implementation.
  const BrowserFormData = window.FormData;
  vi.stubGlobal("FormData", BrowserFormData);
  await act(() => submit(form));
  expect(view.host.textContent).toContain("Sending…");
  await act(async () => {
    pending.resolve(new Response(null, { status: 403 }));
  });
  await vi.waitFor(() => expect(notices.error).toHaveBeenCalled());
  expect(onReply).not.toHaveBeenCalled();
  expect(view.host.textContent).toContain("You replied: Maybe");
  expect(view.host.textContent).toContain("Update reply");
});
it("sends the note and extra guests, and fills them in again on the next visit", async () => {
  localStorage.clear();
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    return new Response(null, {
      status: 201,
      headers: { location: new URL("one.ttl", String(input)).href },
    });
  });
  const onReply = vi.fn();
  localStorage.setItem(
    `events:reply:anonymous:${event.url}`,
    JSON.stringify({ guestKey: "k", displayName: "Tavi", additionalGuests: 2, comment: "No nuts" }),
  );
  const view = await mount(h(RsvpPanel, { event, fetch, onReply }));
  expect(view.host.textContent).toContain("Will you be there?");
  await act(() => submit(view.host.querySelector("form") as HTMLFormElement));
  await vi.waitFor(() => expect(onReply).toHaveBeenCalled());
  expect(onReply.mock.lastCall?.[0]).toMatchObject({
    displayName: "Tavi",
    additionalGuests: 2,
    comment: "No nuts",
    response: RSVP_RESPONSE.yes,
  });
  await view.unmount();
  const again = await mount(h(RsvpPanel, { event, fetch, onReply }));
  expect(again.host.textContent).toContain("You replied: Going");
  expect(again.host.querySelector("textarea")?.value).toBe("No nuts");
});

it("limits additional guests to twenty in the RSVP form", async () => {
  localStorage.clear();
  const view = await mount(h(RsvpPanel, { event, fetch: vi.fn(), onReply: vi.fn() }));
  expect(view.host.querySelector<HTMLInputElement>('input[name="additionalGuests"]')?.max).toBe(
    "20",
  );
});
it("says what the host changed since the reply, until it is answered again", async () => {
  localStorage.clear();
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const location = new URL("one.ttl", String(input)).href;
    return new Response(null, { status: 201, headers: { location } });
  });
  const onReply = vi.fn();
  const send = async (view: Awaited<ReturnType<typeof mount>>) => {
    await act(() => submit(view.host.querySelector("form") as HTMLFormElement));
    await vi.waitFor(() => expect(onReply).toHaveBeenCalled());
    onReply.mockClear();
  };
  const props = { fetch, onReply, session: undefined };
  localStorage.setItem(
    `events:reply:anonymous:${event.url}`,
    JSON.stringify({ guestKey: "k", displayName: "Tavi" }),
  );
  const first = await mount(h(RsvpPanel, { ...props, event: { ...event, location: "The hall" } }));
  await send(first);
  expect(first.host.querySelector(".ev-changed")).toBeNull();
  await first.unmount();
  const changed = {
    ...event,
    location: "The long barn",
    onlineUrl: "https://meet.example/a",
  };
  const again = await mount(h(RsvpPanel, { ...props, event: changed }));
  const said = again.host.querySelector(".ev-changed")?.textContent;
  expect(said).toContain("The host changed the place and online link since you replied.");
  expect(said).toContain("The place was The hall.");
  expect(said).toContain("There was no online link before.");
  await send(again);
  expect(again.host.querySelector(".ev-changed")).toBeNull();
  await again.unmount();
  // The host made the change, and doesn't need to hear of it.
  const own = await mount(h(RsvpPanel, { ...props, event, own: true }));
  expect(own.host.querySelector(".ev-changed")).toBeNull();
});
