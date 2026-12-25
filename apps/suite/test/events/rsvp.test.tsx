// AUTHORED-BY Codex (GPT-6.1 Sol)

import { EVENT_STATUS, type Invitation, RSVP_RESPONSE } from "@jeswr/solid-events";
import { expect, it, vi } from "vitest";
import { RsvpPanel } from "../../src/apps/events/components/rsvp-panel";
import { act, deferred, h, mount } from "../drive-ui-dom";

const notices = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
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
  expect(notices.error.mock.lastCall?.[0]).toContain("You don't have access");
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

const sent = (input: RequestInfo | URL) =>
  new Response(null, {
    status: 201,
    headers: { location: new URL("one.ttl", String(input)).href },
  });
const named = () =>
  localStorage.setItem(
    `events:reply:anonymous:${event.url}`,
    JSON.stringify({ guestKey: "k", displayName: "Tavi" }),
  );
it("says who will see the answer above the button that sends it", async () => {
  localStorage.clear();
  const shown = async (patch: Partial<Invitation>, props = {}) => {
    const view = await mount(
      h(RsvpPanel, { event: { ...event, ...patch }, fetch: vi.fn(), onReply: vi.fn(), ...props }),
    );
    const text = view.host.querySelector("form")?.textContent ?? "";
    await view.unmount();
    return text;
  };
  const listed = "Anyone with the link can see your name and answer";
  expect(await shown({})).toMatch(/Only the host can see your reply\.Send reply$/);
  expect(await shown({ guestListVisible: true })).toMatch(new RegExp(`${listed}.*Send reply$`));
  expect(await shown({}, { own: true })).not.toContain("can see");
  expect(await shown({ guestListVisible: true }, { own: true })).toContain(listed);
});
it.each([
  ["the guest list is shown now", { guestListVisible: true }],
  ["the time moved", { startDate: new Date("2027-02-01T19:00:00Z") }],
  ["the place changed", { location: "The long barn" }],
  ["it was called off", { eventStatus: EVENT_STATUS.cancelled }],
  ["it isn't out any more", { publication: "draft" }],
] satisfies [string, Partial<Invitation>][])("doesn't send an answer when %s", async (_, patch) => {
  localStorage.clear();
  named();
  notices.warning.mockClear();
  const fetch = vi.fn(async (input: RequestInfo | URL) => sent(input));
  const onReply = vi.fn();
  const again = vi.fn(async () => ({ ...event, ...patch }));
  const view = await mount(h(RsvpPanel, { event, fetch, onReply, again }));
  await act(() => submit(view.host.querySelector("form") as HTMLFormElement));
  await vi.waitFor(() => expect(notices.warning).toHaveBeenCalled());
  expect(fetch).not.toHaveBeenCalled();
  expect(onReply).not.toHaveBeenCalled();
  expect(view.host.textContent).toContain("Will you be there?");
});
it("sends the answer when nothing that matters changed, or less is shown than before", async () => {
  for (const [before, now] of [
    [event, { ...event, name: "Dinner", etag: '"two"' }],
    [{ ...event, guestListVisible: true }, event],
  ] as const) {
    localStorage.clear();
    named();
    const onReply = vi.fn();
    const view = await mount(
      h(RsvpPanel, {
        event: before,
        fetch: vi.fn(async (input: RequestInfo | URL) => sent(input)),
        onReply,
        again: async () => now,
      }),
    );
    await act(() => submit(view.host.querySelector("form") as HTMLFormElement));
    await vi.waitFor(() => expect(onReply).toHaveBeenCalled());
    await view.unmount();
  }
});

it("limits additional guests to twenty in the RSVP form", async () => {
  localStorage.clear();
  const view = await mount(h(RsvpPanel, { event, fetch: vi.fn(), onReply: vi.fn() }));
  expect(view.host.querySelector<HTMLInputElement>('input[name="additionalGuests"]')?.max).toBe(
    "20",
  );
});

// AUTHORED-BY GPT-6.3 Astra
it("orders replies in two tabs and keeps a single guest even when both tabs started without a receipt", async () => {
  localStorage.clear();
  const pending = deferred<Response>();
  const fetch = vi
    .fn(async (input: RequestInfo | URL) => sent(input))
    .mockReturnValueOnce(pending.promise);
  const onReply = vi.fn();
  const first = await mount(h(RsvpPanel, { event, fetch, onReply }));
  const second = await mount(h(RsvpPanel, { event, fetch, onReply }));
  await act(() => {
    for (const view of [first, second]) {
      const name = view.host.querySelector("input") as HTMLInputElement;
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(
        name,
        "Tavi",
      );
      name.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
  const maybe = second.host.querySelectorAll("button")[1] as HTMLButtonElement;
  await act(() => maybe.click());
  await act(() => submit(first.host.querySelector("form") as HTMLFormElement));
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  await act(() => submit(second.host.querySelector("form") as HTMLFormElement));
  expect(fetch).toHaveBeenCalledTimes(1);
  await act(async () => pending.resolve(sent(fetch.mock.calls[0]?.[0] as string)));
  await vi.waitFor(() => expect(onReply).toHaveBeenCalledTimes(2));
  const one = onReply.mock.calls[0]?.[0];
  expect(one.guestKey).toBeTruthy();
  expect(one.response).toBe(RSVP_RESPONSE.yes);
  expect(onReply.mock.calls[1]?.[0]).toMatchObject({
    guestKey: one.guestKey,
    response: RSVP_RESPONSE.maybe,
  });
  expect(
    JSON.parse(localStorage.getItem(`events:reply:anonymous:${event.url}`) as string),
  ).toMatchObject({ guestKey: expect.any(String), response: RSVP_RESPONSE.maybe });
});
