// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY GPT-6.3 Astra
import { setGrants } from "@jeswr/pod-access/roles";
import { EVENT_STATUS } from "@jeswr/solid-events";
import { toast } from "@jeswr/suite-ui";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { ensureEventsSample } from "../../src/apps/events/demo/sample";
import { EventsProvider, useEvents } from "../../src/apps/events/state/events-context";
import { createDemoPod } from "../../src/lib/demo-pod/pod";
import type { PodSession } from "../../src/lib/session/pod-session";
import { act, click, h, mount } from "../drive-ui-dom";

vi.mock("@/shell/app-frame", () => ({
  AppFrame: ({ app, children }: { app: string; children: ReactNode }) => (
    <main data-frame={app}>{children}</main>
  ),
  AppHeading: () => null,
}));
vi.mock("../../src/apps/events/demo/sample", () => ({
  ensureEventsSample: vi.fn().mockResolvedValue(undefined),
}));
const root = "https://events.context.test/";
function fixture() {
  const pod = createDemoPod({ root });
  const session: PodSession = {
    mode: "demo",
    webId: `${root}profile#me`,
    storageUrl: root,
    displayName: "Cleo Wren",
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  return session;
}
let value: ReturnType<typeof useEvents>;
function Probe() {
  value = useEvents();
  return h("p", null, value.loading ? "Opening" : "Ready");
}
it("owns an account controller, refreshes on online/subscription and fences it after unmount", async () => {
  vi.mocked(ensureEventsSample).mockResolvedValue(undefined);
  const session = fixture();
  const view = await mount(h(EventsProvider, { session, children: h(Probe) }));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(view.host.textContent).toBe("Ready");
  });
  expect(value.events).toEqual([]);
  const refresh = vi.spyOn(value.controller, "refresh");
  await act(() => {
    window.dispatchEvent(new Event("online"));
  });
  expect(refresh).toHaveBeenCalled();
  const controller = value.controller;
  await view.unmount();
  const before = controller.snapshot();
  await controller.refresh();
  expect(controller.snapshot()).toBe(before);
});
it("keeps background notices with the active account", async () => {
  let active = true;
  const session = { ...fixture(), active: () => active };
  const view = await mount(h(EventsProvider, { session, children: h(Probe) }));
  await vi.waitFor(() => expect(view.host.textContent).toBe("Ready"));
  const warning = vi.spyOn(toast, "warning");
  const error = vi.spyOn(toast, "error");
  const alert = () => {
    value.controller.onWarning("Check your event");
    value.controller.onFailure(new Error("Could not save"));
  };
  alert();
  expect(warning).toHaveBeenCalledOnce();
  expect(error).toHaveBeenCalledOnce();
  active = false;
  alert();
  expect(warning).toHaveBeenCalledOnce();
  expect(error).toHaveBeenCalledOnce();
  warning.mockRestore();
  error.mockRestore();
});

// The access that an organiser had given to a draft in another app went without a word.
it("says so when an edit takes away access that somebody had to a draft", async () => {
  vi.mocked(ensureEventsSample).mockResolvedValue(undefined);
  const warn = vi.spyOn(toast, "warning");
  const session = fixture();
  const view = await mount(h(EventsProvider, { session, children: h(Probe) }));
  await vi.waitFor(() => expect(view.host.textContent).toBe("Ready"));
  const nobody = { added: [], removed: [] };
  const data = {
    name: "Supper",
    startDate: new Date("2099-02-01T18:00:00Z"),
    organizer: session.webId,
    eventStatus: EVENT_STATUS.scheduled,
    visibility: "invitees" as const,
    guestListVisible: false,
    publication: "draft" as const,
    created: new Date(),
    modified: new Date(),
  };
  const { controller } = value;
  const save = async (...args: Parameters<typeof controller.submit>) => {
    const saving = controller.submit(...args);
    await act(() => saving);
    return saving;
  };
  const removed = expect.stringContaining("their access was removed");
  const draft = await save(data, nobody);
  const edited = await save({ ...draft, name: "Dinner" }, nobody, draft);
  expect(warn).not.toHaveBeenCalledWith(removed);
  const grant = (id: string, role: "manager" | "viewer") => ({
    agent: { type: "webid" as const, id },
    role,
    inherited: false,
    source: draft.url,
  });
  const shared = await setGrants(
    [draft.url],
    [grant(session.webId, "manager"), grant("https://cleo.example/me", "viewer")],
    {
      fetch: session.fetch,
      root,
      webId: session.webId,
      kind: "resource",
      ownOnly: true,
      model: "wac",
    },
  );
  expect(shared.failed).toEqual([]);
  await save({ ...edited, name: "Lunch" }, nobody, edited);
  expect(warn).toHaveBeenCalledWith(removed);
  expect(await controller.repository.isShared(edited)).toBe(false);
  warn.mockRestore();
});
it("reads the invitations again when the reading beside the sample check fails", async () => {
  vi.mocked(ensureEventsSample).mockResolvedValue(undefined);
  const session = fixture();
  let failing = true;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (!failing) return session.fetch(input, init);
    failing = false;
    return new Response(null, { status: 503 });
  };
  const view = await mount(
    h(EventsProvider, { session: { ...session, fetch }, children: h(Probe) }),
  );
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(view.host.textContent).toBe("Ready");
  });
  expect(failing).toBe(false);
  expect(value.error).toBe(false);
  await view.unmount();
});
it("offers retry when demo initialisation fails", async () => {
  vi.mocked(ensureEventsSample)
    .mockRejectedValueOnce(new Error("storage unavailable"))
    .mockResolvedValue(undefined);
  const view = await mount(h(EventsProvider, { session: fixture(), children: h(Probe) }));
  await vi.waitFor(() => expect(view.host.textContent).toContain("Couldn't prepare"));
  const retry = view.host.querySelector("button");
  if (!retry) throw new Error("Missing retry button");
  await click(retry);
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(view.host.textContent).toBe("Ready");
  });
});
it("requires its context", async () => {
  await expect(mount(h(Probe))).rejects.toThrow("EventsProvider is required");
});

it("retries repeated initialisation failures before recovering", async () => {
  vi.mocked(ensureEventsSample)
    .mockRejectedValueOnce(new Error("first"))
    .mockRejectedValueOnce(new Error("second"))
    .mockResolvedValue(undefined);
  const view = await mount(h(EventsProvider, { session: fixture(), children: h(Probe) }));
  await vi.waitFor(() => expect(view.host.textContent).toContain("Couldn't prepare"));
  await click(view.host.querySelector("button") as HTMLButtonElement);
  await vi.waitFor(() => expect(ensureEventsSample).toHaveBeenCalled());
  expect(view.host.textContent).toContain("Couldn't prepare");
  // The suite's own menus stay around it.
  expect(view.host.querySelector('[data-frame="events"]')).not.toBeNull();
  await click(view.host.querySelector("button") as HTMLButtonElement);
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(view.host.textContent).toBe("Ready");
  });
});

it.each(["resolve", "reject"] as const)("fences initial seed %s after unmount", async (outcome) => {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const pending = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  vi.mocked(ensureEventsSample).mockReturnValueOnce(pending);
  const view = await mount(h(EventsProvider, { session: fixture(), children: h(Probe) }));
  const controller = value.controller;
  const refresh = vi.spyOn(controller, "refresh");
  await view.unmount();
  await act(async () => {
    if (outcome === "resolve") resolve();
    else reject(new Error("late seed"));
  });
  expect(refresh).not.toHaveBeenCalled();
});

it.each(["resolve", "reject"] as const)("fences a seed retry %s after unmount", async (outcome) => {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const pending = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  vi.mocked(ensureEventsSample)
    .mockRejectedValueOnce(new Error("initial"))
    .mockReturnValueOnce(pending);
  const view = await mount(h(EventsProvider, { session: fixture(), children: h(Probe) }));
  await vi.waitFor(() => expect(view.host.textContent).toContain("Couldn't prepare"));
  await click(view.host.querySelector("button") as HTMLButtonElement);
  const controller = value.controller;
  const refresh = vi.spyOn(controller, "refresh");
  await view.unmount();
  await act(async () => {
    if (outcome === "resolve") resolve();
    else reject(new Error("late retry"));
  });
  expect(refresh).not.toHaveBeenCalled();
});

it("suppresses subscription refresh during saves, reports a failed write, and changes accounts safely", async () => {
  vi.mocked(ensureEventsSample).mockResolvedValue(undefined);
  let invalidate = () => {};
  const session = {
    ...fixture(),
    subscribe: (listener: (url: string) => void) => {
      invalidate = () => listener(root);
      return () => {};
    },
  };
  const view = await mount(h(EventsProvider, { session, children: h(Probe) }));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(view.host.textContent).toBe("Ready");
  });
  let reject!: (error: Error) => void;
  const pending = new Promise<never>((_yes, no) => {
    reject = no;
  });
  vi.spyOn(value.controller.repository, "create").mockReturnValueOnce(pending);
  const refresh = vi.spyOn(value.controller, "refresh");
  const failure = vi.spyOn((await import("@jeswr/suite-ui")).toast, "error");
  const { EVENT_STATUS } = await import("@jeswr/solid-events");
  await act(() => {
    value.controller.save({
      name: "New",
      startDate: new Date(),
      organizer: session.webId,
      eventStatus: EVENT_STATUS.scheduled,
      visibility: "link",
      guestListVisible: false,
      publication: "published",
      created: new Date(),
      modified: new Date(),
    });
    invalidate();
  });
  expect(refresh).not.toHaveBeenCalled();
  await act(async () => {
    reject(new Error("write failed"));
    await value.controller.settled();
  });
  expect(failure).toHaveBeenLastCalledWith(
    "Couldn't save the event. Check your connection and try again.",
  );
  // A publication failure explains itself, including when sharing could not be confirmed withdrawn.
  const { PublicationError } = await import("@jeswr/solid-events");
  const unsure = new PublicationError(false, new Error("offline"));
  vi.spyOn(value.controller.repository, "create").mockRejectedValueOnce(unsure);
  await act(async () => {
    value.controller.save({
      name: "Again",
      startDate: new Date(),
      organizer: session.webId,
      eventStatus: EVENT_STATUS.scheduled,
      visibility: "link",
      guestListVisible: false,
      publication: "published",
      created: new Date(),
      modified: new Date(),
    });
    await value.controller.settled();
  });
  expect(failure).toHaveBeenLastCalledWith(unsure.message);
  expect(unsure.message).toContain("some people may still be able to open it");
  const { RepliesClosedError } = await import("@jeswr/solid-events");
  const closed = new RepliesClosedError(new Error("412"));
  vi.spyOn(value.controller.repository, "create").mockRejectedValueOnce(closed);
  await act(async () => {
    value.controller.save({
      name: "Closed",
      startDate: new Date(),
      organizer: session.webId,
      eventStatus: EVENT_STATUS.cancelled,
      visibility: "link",
      guestListVisible: false,
      publication: "published",
      created: new Date(),
      modified: new Date(),
    });
    await value.controller.settled();
  });
  expect(failure).toHaveBeenLastCalledWith(closed.message);
  const { UnshareError } = await import("@jeswr/solid-events");
  const unshared = new UnshareError(true, new Error("412"));
  vi.spyOn(value.controller.repository, "unshare").mockRejectedValueOnce(unshared);
  await act(async () => {
    await value.controller.unshare({
      url: `${root}events/x/index.ttl`,
      etag: '"1"',
      name: "Shared",
      startDate: new Date(),
      organizer: session.webId,
      eventStatus: EVENT_STATUS.scheduled,
      visibility: "link",
      guestListVisible: false,
      publication: "published",
      created: new Date(),
      modified: new Date(),
    });
  });
  expect(failure).toHaveBeenLastCalledWith(unshared.message);
  const liveSession: PodSession = {
    ...session,
    mode: "solid",
    publicFetch: session.fetch,
    webId: `${root}new-account#me`,
  };
  await view.render(h(EventsProvider, { session: liveSession, children: h(Probe) }));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(value.session.webId).toBe(liveSession.webId);
    expect(view.host.textContent).toBe("Ready");
  });
});

it("reports unreadable invitations while still showing the readable ones", async () => {
  vi.mocked(ensureEventsSample).mockResolvedValue(undefined);
  const session = fixture();
  const view = await mount(h(EventsProvider, { session, children: h(Probe) }));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(view.host.textContent).toBe("Ready");
  });
  const failure = vi.spyOn((await import("@jeswr/suite-ui")).toast, "error");
  const broken = new URL("broken/index.ttl", value.controller.repository.base).href;
  const put = await session.fetch(broken, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: "this is not turtle <",
  });
  expect(put.ok).toBe(true);
  await act(async () => {
    await value.controller.refresh();
  });
  expect(failure).toHaveBeenCalledWith(
    "Some events couldn't be read just now, so they may be missing or out of date.",
  );
  expect(value.events).toEqual([]);
  failure.mockRestore();
  await view.unmount();
});

it("shows a Type Index registration warning from the controller as a warning toast", async () => {
  vi.mocked(ensureEventsSample).mockResolvedValue(undefined);
  const warning = vi.spyOn((await import("@jeswr/suite-ui")).toast, "warning");
  const view = await mount(h(EventsProvider, { session: fixture(), children: h(Probe) }));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(view.host.textContent).toBe("Ready");
  });
  value.controller.onWarning("Not in your Type Index");
  expect(warning).toHaveBeenCalledWith("Not in your Type Index");
  warning.mockRestore();
  await view.unmount();
});

it("shows no events and keeps loading while the samples are being made one by one", async () => {
  let finish!: () => void;
  vi.mocked(ensureEventsSample).mockReturnValueOnce(
    new Promise<void>((done) => {
      finish = done;
    }),
  );
  const session = fixture();
  const view = await mount(h(EventsProvider, { session, children: h(Probe) }));
  const refresh = vi.spyOn(value.controller, "refresh");
  // Each sample written changes the pod, which used to list the ones made so far.
  await session.fetch(new URL("events/a/index.ttl", root), {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: "",
  });
  await act(() => {
    window.dispatchEvent(new Event("online"));
  });
  expect(refresh).not.toHaveBeenCalled();
  expect(view.host.textContent).toBe("Opening");
  await act(async () => finish());
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(view.host.textContent).toBe("Ready");
  });
  await view.unmount();
});
