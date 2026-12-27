// AUTHORED-BY Codex (GPT-6.1 Sol)

import { EVENT_STATUS, type Invitation, RSVP_RESPONSE } from "@jeswr/solid-events";
import { withJournalLock } from "@jeswr/solid-offline/journal";
import { expect, it, vi } from "vitest";
import { RsvpPanel } from "../../src/apps/events/components/rsvp-panel";
import { readReceipt, receiptKey } from "../../src/apps/events/lib/invitations";
import { forgetReplies } from "../../src/apps/events/lib/reply-session";
import type { PodSession } from "../../src/lib/session/pod-session";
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
it("keeps the confirmed reply visible while a new answer is pending or fails", async () => {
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
  const going = form.querySelector("button") as HTMLButtonElement;
  expect(going.textContent).toBe("Going");
  await act(() => going.click());
  await act(() => submit(form));
  expect(view.host.textContent).toContain("Sending…");
  expect(view.host.textContent).toContain("You replied: Maybe");
  expect(view.host.textContent).not.toContain("You replied: Going");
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

it("warns when the host received the answer but the device has no space for it", async () => {
  localStorage.clear();
  named();
  notices.warning.mockClear();
  const onReply = vi.fn();
  const fetch = vi.fn(async (input: RequestInfo | URL) => sent(input));
  const view = await mount(h(RsvpPanel, { event, fetch, onReply }));
  const blocked = vi
    .spyOn(Object.getPrototypeOf(localStorage), "setItem")
    .mockImplementation(() => {
      throw new DOMException("Full", "QuotaExceededError");
    });
  try {
    await act(async () => {
      submit(view.host.querySelector("form") as HTMLFormElement);
      await vi.waitFor(() => expect(onReply).toHaveBeenCalledOnce());
    });
    expect(notices.warning.mock.lastCall?.[0]).toContain("Your reply was sent");
    expect(notices.warning.mock.lastCall?.[0]).toContain("this device");
    expect(view.host.textContent).toContain("You replied: Going");
    expect(readReceipt(undefined, event.url)?.response).toBe(RSVP_RESPONSE.yes);
  } finally {
    blocked.mockRestore();
    localStorage.clear();
  }
});

it.each([
  "leave",
  "leave the app",
  "sign out",
  "sign out on another page",
  "leave and the host changes the time",
  "leave and lose the connection",
])("finishes the note during a slow refresh only in the same session when I %s", async (action) => {
  localStorage.clear();
  let active = true;
  const session: PodSession = {
    webId: "https://guest.example/me",
    displayName: "Tavi",
    storageUrl: "https://guest.example/",
    mode: "demo",
    active: () => active,
    resume: () => action === "leave the app",
    reset: vi.fn(),
    subscribe: vi.fn(),
    fetch: vi.fn(),
  };
  const slow = deferred<Invitation>();
  const again = vi.fn(() => slow.promise);
  const fetch = vi.fn(async (input: RequestInfo | URL) => sent(input));
  const onReply = vi.fn();
  const view = await mount(h(RsvpPanel, { event, session, fetch, again, onReply }));
  const field = view.host.querySelector("textarea");
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(
      field,
      "I'll bring cake",
    );
    field?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => submit(view.host.querySelector("form") as HTMLFormElement));
  await vi.waitFor(() => expect(again).toHaveBeenCalledOnce());
  await view.unmount();
  active = action !== "sign out" && action !== "leave the app";
  if (action === "sign out on another page") forgetReplies(session.webId);
  const changed = action === "leave and the host changes the time";
  const failed = action === "leave and lose the connection";
  if (failed) slow.reject(new Error("Offline"));
  else
    slow.resolve(changed ? { ...event, startDate: new Date(+event.startDate + 3600000) } : event);
  await withJournalLock(receiptKey(session.webId, event.url), async () => {});
  if (action.startsWith("sign out") || changed || failed) {
    expect(fetch).not.toHaveBeenCalled();
    expect(onReply).not.toHaveBeenCalled();
    expect(readReceipt(session.webId, event.url)).toBeUndefined();
    const fresh = await mount(h(RsvpPanel, { event, session, fetch, onReply }));
    expect(fresh.host.querySelector("textarea")?.value).toBe(
      changed || failed ? "I'll bring cake" : "",
    );
    if (changed || failed) {
      expect(fresh.host.textContent).toContain("Unsent reply");
      await act(async () => {
        submit(fresh.host.querySelector("form") as HTMLFormElement);
        await vi.waitFor(() => expect(onReply).toHaveBeenCalledOnce());
      });
      expect(fresh.host.textContent).not.toContain("Unsent reply");
      expect(readReceipt(session.webId, event.url)?.comment).toBe("I'll bring cake");
    }
  } else {
    expect(fetch).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(onReply).toHaveBeenCalledOnce());
    expect(readReceipt(session.webId, event.url)).toMatchObject({
      response: RSVP_RESPONSE.yes,
      comment: "I'll bring cake",
    });
  }
});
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
