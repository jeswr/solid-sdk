// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6

import { EVENT_STATUS, type Invitation, RSVP_RESPONSE } from "@jeswr/solid-events";
import { withJournalLock } from "@jeswr/solid-offline/journal";
import { expect, it, vi } from "vitest";
import { RsvpPanel } from "../../src/apps/events/components/rsvp-panel";
import { readReceipt, receiptKey } from "../../src/apps/events/lib/invitations";
import { purgeDeviceKeys } from "../../src/lib/session/device-storage";
import type { PodSession } from "../../src/lib/session/pod-session";
import type { SuiteAccount } from "../../src/shell/session/types";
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
const signOut = ({ webId, storageUrl }: PodSession) =>
  purgeDeviceKeys({ kind: "solid", id: webId, webId, storageUrl } as SuiteAccount);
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
  expect(notices.error).toHaveBeenCalledWith(
    expect.stringContaining("You don't have access. Your reply wasn't sent."),
    { id: expect.any(String), position: "top-center" },
  );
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
  if (action === "sign out on another page") signOut(session);
  const changed = action === "leave and the host changes the time";
  const failed = action === "leave and lose the connection";
  if (failed) slow.reject(new Error("Offline"));
  else
    slow.resolve(changed ? { ...event, startDate: new Date(+event.startDate + 3600000) } : event);
  await repliesDone(session);
  if (action.startsWith("sign out") || changed || failed) {
    expect(fetch).not.toHaveBeenCalled();
    expect(onReply).not.toHaveBeenCalled();
    expect(readReceipt(session.webId, event.url)).toBeUndefined();
    const fresh = await mount(h(RsvpPanel, { event, session, fetch, onReply }));
    expect(fresh.host.querySelector("textarea")?.value).toBe(
      changed || failed ? "I'll bring cake" : "",
    );
    if (changed || failed) {
      expect(fresh.host.textContent).toContain("Your changes haven't been sent");
      await act(async () => {
        submit(fresh.host.querySelector("form") as HTMLFormElement);
        await vi.waitFor(() => expect(onReply).toHaveBeenCalledOnce());
      });
      expect(fresh.host.textContent).not.toContain("Your changes haven't been sent");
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
/** The event is read before the reply waits for its turn, so let that happen first. */
async function repliesDone({ webId }: PodSession) {
  await new Promise((done) => setTimeout(done));
  await withJournalLock(receiptKey(webId, event.url), async () => {});
}

function guest(id: string, active: () => boolean = () => true): PodSession {
  return {
    webId: `https://${id}.example/me`,
    storageUrl: `https://${id}.example/`,
    displayName: "Tavi",
    mode: "demo",
    active,
    resume: () => false,
    reset: vi.fn(),
    subscribe: vi.fn(),
    fetch: vi.fn(),
  };
}

async function edit(host: HTMLElement, field: string, value: string) {
  const input = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(field);
  if (!input) throw new Error(`Missing ${field}`);
  await act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it.each([
  "offline",
  "changed",
  "sent",
  "failed while open",
  "reopened",
])("keeps the latest fields if I amend a reply while sending (%s)", async (outcome) => {
  localStorage.clear();
  const session = guest("amend");
  signOut(session);
  const slow = deferred<Invitation>();
  const again = vi.fn(() => slow.promise);
  const fetch = vi.fn(async (input: RequestInfo | URL) => sent(input));
  const onReply = vi.fn();
  const props = { event, session, fetch, onReply };
  let view = await mount(h(RsvpPanel, { ...props, again }));
  await edit(view.host, "textarea", "The submitted note");
  await act(() => submit(view.host.querySelector("form") as HTMLFormElement));
  await vi.waitFor(() => expect(again).toHaveBeenCalledOnce());
  if (outcome === "reopened") {
    await view.unmount();
    view = await mount(h(RsvpPanel, props));
  }
  await edit(view.host, "input", "My new name");
  await edit(view.host, '[name="additionalGuests"]', "3");
  await edit(view.host, "textarea", "  The newer note  ");
  await act(() => (view.host.querySelectorAll("button")[1] as HTMLButtonElement).click());
  if (outcome !== "failed while open") await view.unmount();
  await act(async () => {
    if (outcome === "sent") slow.resolve(event);
    else if (outcome === "changed") slow.resolve({ ...event, location: "New hall" });
    else slow.reject(new Error("offline"));
    await repliesDone(session);
  });
  if (outcome === "failed while open") await view.unmount();
  const saved = readReceipt(session.webId, event.url);
  if (outcome === "sent")
    expect(saved).toMatchObject({ response: RSVP_RESPONSE.yes, comment: "The submitted note" });
  else expect(saved).toBeUndefined();
  const fresh = await mount(h(RsvpPanel, props));
  expect(fresh.host.querySelector("textarea")?.value).toBe("  The newer note  ");
  expect(fresh.host.querySelector("input")?.value).toBe("My new name");
  expect(fresh.host.querySelector('button[aria-pressed="true"]')?.textContent).toBe("Maybe");
  expect(fresh.host.textContent).toContain("Your changes haven't been sent");
  if (outcome === "sent") expect(fresh.host.textContent).toContain("You replied: Going");
  await act(() => (fresh.host.querySelector("button") as HTMLButtonElement).click());
  expect(fresh.host.querySelector<HTMLInputElement>('[name="additionalGuests"]')?.value).toBe("3");
  await act(() => submit(fresh.host.querySelector("form") as HTMLFormElement));
  await vi.waitFor(() => expect(onReply.mock.lastCall?.[0]?.comment).toBe("The newer note"));
  expect(fresh.host.textContent).not.toContain("Your changes haven't been sent");
  expect(readReceipt(session.webId, event.url)).toMatchObject({
    displayName: "My new name",
    additionalGuests: 3,
  });
});

it.each([
  "original",
  "amended",
  "signed out",
])("only offers a pending reply to the returning account (%s)", async (kind) => {
  localStorage.clear();
  let active = true;
  const session = guest("switch", () => active);
  signOut(session);
  const pending = deferred<Invitation>();
  const again = vi.fn(() => pending.promise);
  const fetch = vi.fn();
  const onReply = vi.fn();
  const props = { event, session, fetch, again, onReply };
  const view = await mount(h(RsvpPanel, props));
  await edit(view.host, "textarea", "Private note");
  await act(() => submit(view.host.querySelector("form") as HTMLFormElement));
  await vi.waitFor(() => expect(again).toHaveBeenCalledOnce());
  if (kind !== "original") await edit(view.host, "textarea", "Private amendment");
  active = false;
  await view.unmount();
  if (kind === "signed out") signOut(session);
  const other = await mount(h(RsvpPanel, { ...props, session: guest("other") }));
  notices.error.mockClear();
  pending.reject(new Error("offline"));
  await repliesDone(session);
  expect(other.host.querySelector("textarea")?.value).toBe("");
  expect(notices.error).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(onReply).not.toHaveBeenCalled();
  expect(readReceipt(session.webId, event.url)).toBeUndefined();
  const back = await mount(h(RsvpPanel, { ...props, session: guest("switch") }));
  expect(back.host.querySelector("textarea")?.value).toBe(
    kind === "signed out" ? "" : kind === "amended" ? "Private amendment" : "Private note",
  );
  expect(back.host.textContent?.includes("Your changes haven't been sent")).toBe(
    kind !== "signed out",
  );
  expect(again).toHaveBeenCalledOnce();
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
