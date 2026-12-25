// AUTHORED-BY Claude Opus 5.6
import "./helpers/british-dates";
import { beforeEach, expect, it, vi } from "vitest";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, click, h, mount } from "./drive-ui-dom";
import { openSession } from "./open-session";

const mocks = vi.hoisted(() => ({
  session: undefined as PodSession | undefined,
  path: "/calendar/trash",
  router: { replace: vi.fn(), push: vi.fn() },
}));
vi.mock("@/lib/session/pod-session", () => ({
  usePodSessionState: () => ({ status: "ready", session: mocks.session }),
  PodSessionProvider: ({ children }: { children: unknown }) => children,
}));
vi.mock(
  "@/components/interim-shell/suite-frame",
  async () => import("../src/components/interim-shell/suite-frame"),
);
vi.mock("next/navigation", () => ({
  usePathname: () => mocks.path,
  useSearchParams: () => new URLSearchParams({ d: "2027-01-06" }),
  useRouter: () => mocks.router,
}));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: Record<string, unknown>) => h("a", props, children as never),
}));

import { CalendarApp } from "../src/apps/calendar/components/calendar-app";
import { CalendarTrash } from "../src/apps/calendar/components/calendar-trash";
import { CalendarScreen } from "../src/apps/calendar/components/calendar-views";
import { calendarIO } from "../src/apps/calendar/lib/model";
import { outboxKey } from "../src/apps/calendar/state/outbox";
import { trashFolder } from "../src/apps/calendar/state/trash";
import { DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/constants";

const url = `${DEMO_ROOT}calendar/work/picnic.ttl`;
const folder = trashFolder(DEMO_ROOT);
let demo: Awaited<ReturnType<typeof openSession>>;
let etag: string;
beforeEach(async () => {
  localStorage.clear();
  mocks.router.push.mockReset();
  for (const name of ["HTMLButtonElement", "HTMLAnchorElement", "HTMLFormElement"] as const)
    vi.stubGlobal(name, window[name]);
  demo = await openSession();
  mocks.session = demo.visit().session;
  etag = (await calendarIO(demo.pod.fetch, DEMO_ROOT).saveEvent(
    url,
    {
      name: "Picnic",
      start: new Date("2027-01-06T12:00Z"),
      end: new Date("2027-01-06T13:00Z"),
      inCalendar: `${DEMO_ROOT}calendar/work.ttl#it`,
    },
    { create: true },
  )) as string;
});
const text = () => document.body.textContent ?? "";
const button = (name: string | RegExp) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")]
    .filter((found) =>
      typeof name === "string"
        ? found.textContent === name
        : name.test(found.getAttribute("aria-label") ?? found.textContent ?? ""),
    )
    .at(-1);
const until = (check: () => void) =>
  vi.waitFor(
    async () => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      check();
    },
    { timeout: 10_000 },
  );
const press = async (name: string | RegExp) => {
  await until(() => {
    expect(button(name)).toBeDefined();
    expect(button(name)?.disabled).toBe(false);
  });
  await click(button(name) as HTMLButtonElement);
};
const stored = () =>
  demo.pod
    .snapshot()
    .resources.map(([at]) => at)
    .filter((at) => at.startsWith(folder));

it("keeps an event that is deleted from its details, and gives it back", async () => {
  mocks.path = "/calendar/week";
  const calendar = await mount(h(CalendarApp, { children: h(CalendarScreen, { view: "week" }) }));
  await press(/^Picnic,/);
  await until(() => expect(text()).toContain("Invite people in Events"));
  await press("Delete");
  await until(() => expect(text()).toContain("Deleted 'Picnic'"));
  expect(text()).not.toContain("isn't in Trash");
  expect(stored()).toHaveLength(1);
  await calendar.unmount();

  mocks.path = "/calendar/trash";
  await mount(h(CalendarApp, { children: h(CalendarTrash) }));
  await until(() => expect(text()).toContain("Picnic"));
  const row = document.querySelector(".cal-trash li") as HTMLElement;
  expect(row.textContent).toContain("Work");
  expect(row.textContent).toMatch(/Deleted \d/);
  await press("Restore Picnic");
  await until(() => expect(text()).toContain("Restored 'Picnic' to Work"));
  await until(() => expect(text()).toContain("Trash is empty"));
  expect(demo.pod.has(url)).toBe(true);
  expect(stored()).toEqual([]);
  await press("View");
  expect(mocks.router.push).toHaveBeenCalledWith("/calendar/day?d=2027-01-06");
});

it("says so when the event isn't kept, and still offers Undo", async () => {
  demo.hooks.intercept = (method, at) =>
    method === "PUT" && at === folder ? new Response(null, { status: 403 }) : undefined;
  mocks.path = "/calendar/week";
  const calendar = await mount(h(CalendarApp, { children: h(CalendarScreen, { view: "week" }) }));
  await press(/^Picnic,/);
  await press("Delete");
  await until(() => expect(text()).toContain("isn't in Trash"));
  expect(demo.pod.has(url)).toBe(false);
  await press("Undo");
  await until(() => expect(demo.pod.has(url)).toBe(true));
  await calendar.unmount();
});

it("leaves the event and says so when the pod can't keep it just now", async () => {
  demo.hooks.intercept = (method, at) =>
    method === "PUT" && at === folder ? new Response(null, { status: 503 }) : undefined;
  mocks.path = "/calendar/week";
  const calendar = await mount(h(CalendarApp, { children: h(CalendarScreen, { view: "week" }) }));
  await press(/^Picnic,/);
  await press("Delete");
  await until(() => expect(text()).toContain("Couldn't delete the event. Please try again."));
  expect(text()).not.toContain("Deleted 'Picnic'");
  expect(demo.pod.has(url)).toBe(true);
  await calendar.unmount();
});

it("says so when a deletion that had waited is sent and its event isn't kept", async () => {
  demo.hooks.intercept = (method, at) =>
    method === "PUT" && at === folder ? new Response(null, { status: 403 }) : undefined;
  localStorage.setItem(
    outboxKey(DEMO_WEBID),
    JSON.stringify({
      v: 1,
      webId: DEMO_WEBID,
      writes: [{ kind: "delete", url, etag, keep: `${folder}one.ttl` }],
    }),
  );
  const mounted = await mount(h(CalendarApp, { children: h(CalendarTrash) }));
  await until(() => expect(text()).toContain("'Picnic', which you deleted, isn't in Trash"));
  expect(demo.pod.has(url)).toBe(false);
  await mounted.unmount();
});

it("keeps an event that is restored while its deletion still waits", async () => {
  demo.hooks.intercept = (method, at) => {
    if (method === "DELETE" && at === url) throw new TypeError("Failed to fetch");
    return undefined;
  };
  localStorage.setItem(
    outboxKey(DEMO_WEBID),
    JSON.stringify({
      v: 1,
      webId: DEMO_WEBID,
      writes: [{ kind: "delete", url, etag, keep: `${folder}one.ttl` }],
    }),
  );
  const mounted = await mount(h(CalendarApp, { children: h(CalendarTrash) }));
  await press("Restore Picnic");
  await until(() => expect(text()).toContain("Restored 'Picnic' to Work"));
  demo.hooks.intercept = undefined;
  expect(localStorage.getItem(outboxKey(DEMO_WEBID)) ?? "").not.toContain("picnic");
  await until(() => expect(text()).toContain("Trash is empty"));
  expect(demo.pod.has(url)).toBe(true);
  await mounted.unmount();
});

it("keeps the copy when its event is restored just as the deletion is being sent", async () => {
  let arrive = () => {};
  demo.hooks.intercept = (method, at) =>
    method === "DELETE" && at === url
      ? new Promise<Response>((resolve) => {
          arrive = () => resolve(demo.pod.fetch(at, { method }));
        })
      : undefined;
  localStorage.setItem(
    outboxKey(DEMO_WEBID),
    JSON.stringify({
      v: 1,
      webId: DEMO_WEBID,
      writes: [{ kind: "delete", url, etag, keep: `${folder}one.ttl` }],
    }),
  );
  const mounted = await mount(h(CalendarApp, { children: h(CalendarTrash) }));
  await press("Restore Picnic");
  await until(() => expect(text()).toContain("It is still in Trash"));
  arrive();
  await until(() => expect(demo.pod.has(url)).toBe(false));
  expect(stored()).toEqual([`${folder}one.ttl`]);
  await mounted.unmount();
});

/** Puts events in Trash that were in these calendars. */
async function fill(...originals: string[]) {
  const { keepCopy } = await import("../src/apps/calendar/state/trash-store");
  const io = calendarIO(demo.pod.fetch, DEMO_ROOT);
  for (const [index, original] of originals.entries()) {
    await io.saveEvent(
      original,
      { name: `Event ${index}`, start: "2027-01-06", end: "2027-01-07" },
      { create: true },
    );
    await keepCopy(mocks.session as PodSession, original, `${folder}${index}.ttl`);
    await demo.pod.fetch(original, { method: "DELETE" });
  }
}

it("asks for a calendar when the event's own is gone", async () => {
  await fill(`${DEMO_ROOT}calendar/gone/fair.ttl`);
  const mounted = await mount(h(CalendarApp, { children: h(CalendarTrash) }));
  await until(() => expect(text()).toContain("Calendar no longer there"));
  await until(() => expect(text()).toContain("for 30 days, where only you can see them."));
  await press("Restore Event 0");
  await until(() => expect(text()).toContain("The calendar it was in is no longer there"));
  expect(stored()).toHaveLength(1);
  await press("Restore");
  await until(() => expect(text()).toContain("Restored 'Event 0' to"));
  expect(stored()).toEqual([]);
  await mounted.unmount();
});

it("asks before deleting one for good, and before emptying Trash", async () => {
  await fill(...["a", "b", "c"].map((name) => `${DEMO_ROOT}calendar/work/${name}.ttl`));
  const mounted = await mount(h(CalendarApp, { children: h(CalendarTrash) }));
  await press("Delete forever Event 1");
  await until(() => expect(text()).toContain("Delete 'Event 1' forever?"));
  await press("Cancel");
  expect(stored()).toHaveLength(3);
  await press("Delete forever Event 1");
  await press("Delete forever");
  await until(() => expect(stored()).toHaveLength(2));
  await until(() => expect(text()).not.toContain("Event 1"));
  await press("Empty trash");
  await until(() => expect(text()).toContain("2 events will be deleted forever"));
  demo.hooks.intercept = (method, at) =>
    method === "DELETE" && at.endsWith("/0.ttl") ? new Response(null, { status: 500 }) : undefined;
  await press("Empty trash");
  await until(() => expect(text()).toContain("1 event couldn't be deleted"));
  expect(stored()).toEqual([`${folder}0.ttl`]);
  expect(text()).toContain("Event 0");
  await mounted.unmount();
});

it("shows a failure, never an empty Trash, when it can't be read", async () => {
  demo.hooks.intercept = (method, at) =>
    method === "GET" && at === folder ? new Response(null, { status: 503 }) : undefined;
  const mounted = await mount(h(CalendarApp, { children: h(CalendarTrash) }));
  await until(() => expect(document.querySelector(".cal-trash button")).not.toBeNull());
  expect(text()).not.toContain("Trash is empty");
  await mounted.unmount();
});
