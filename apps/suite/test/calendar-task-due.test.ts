// AUTHORED-BY Claude Opus 5.5
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StoredProject, StoredTask } from "../src/apps/tasks/lib/model/store";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, click, deferred, h, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  session: undefined as PodSession | undefined,
  path: "/calendar/week",
  router: { replace: vi.fn(), push: vi.fn() },
  store: undefined as
    | undefined
    | {
        options?: unknown;
        listProjects: (onError: (url: string, error: unknown) => void) => Promise<unknown[]>;
        listTasks: (stateStore: string) => Promise<unknown[]>;
      },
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
  useSearchParams: () => new URLSearchParams({ d: "2026-11-02" }),
  useRouter: () => mocks.router,
}));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: Record<string, unknown>) => h("a", props, children as never),
}));
vi.mock("../src/apps/tasks/lib/model/store", () => ({
  TaskStore: class {
    constructor(options: unknown) {
      (mocks.store as { options?: unknown }).options = options;
    }
    listProjects(onError: (url: string, error: unknown) => void) {
      return mocks.store?.listProjects(onError);
    }
    listTasks(stateStore: string) {
      return mocks.store?.listTasks(stateStore);
    }
  },
}));

import { CalendarApp } from "../src/apps/calendar/components/calendar-app";
import { CalendarScreen } from "../src/apps/calendar/components/calendar-views";
import {
  dueTaskSource,
  dueTasksOn,
  loadDueTasks,
  showTasksKey,
  taskHref,
} from "../src/apps/calendar/state/task-due";
import { encodeRef } from "../src/lib/refs";

const NOW = Date.UTC(2026, 10, 1, 12);
const P1 = `${DEMO_ROOT}tasks/projects/home.ttl`;
const S1 = `${DEMO_ROOT}tasks/projects/home/`;
function project(url: string, stateStore?: string, title?: string) {
  return { url, tracker: { stateStore, title } } as unknown as StoredProject;
}
function task(
  name: string | undefined,
  due: Date | undefined,
  { allDay, open = true }: { allDay?: string | (() => string); open?: boolean } = {},
) {
  return {
    url: `${S1}${name ?? "untitled"}.ttl`,
    task: {
      title: name,
      isOpen: open,
      dueDate: due,
      get allDay() {
        return typeof allDay === "function" ? allDay() : allDay;
      },
    },
  } as unknown as StoredTask;
}
const tasks = () => [
  task("Pay rent", new Date(2026, 10, 3), { allDay: "2026-11-03" }),
  task("Call plumber", new Date(2026, 10, 3, 9, 30)),
  task("Before", new Date(2026, 9, 31, 9)),
  task("After", new Date(2026, 10, 9, 9)),
  task("Done", new Date(2026, 10, 3, 9), { open: false }),
  task("Someday", undefined),
  task("Broken date", new Date(Number.NaN)),
  task("Bad marker", new Date(2026, 10, 4), {
    allDay: () => {
      throw new TypeError("Invalid all-day due date.");
    },
  }),
  task(undefined, new Date(2026, 10, 3, 9, 30)),
];

describe("loadDueTasks", () => {
  it("keeps open dated tasks in range, sorted, and reports unreadable lists", async () => {
    const result = await loadDueTasks(
      {
        listProjects: async (onError) => {
          onError("https://elsewhere.example/tasks/", new Error("gone"));
          return [
            project(P1, S1, "Home"),
            project("p2"),
            project("p3", "s3"),
            project(`${DEMO_ROOT}tasks/projects/garden.ttl`, "s4"),
            project("p5", "s5"),
          ];
        },
        listTasks: async (stateStore) => {
          if (stateStore === "s4") return [task("Water plants", new Date(2026, 10, 8, 18))];
          // A project address that cannot be linked leaves its tasks out.
          if (stateStore === "s5") return [task("Unlinkable", new Date(2026, 10, 8, 18))];
          if (stateStore !== S1) throw new Error("forbidden");
          return tasks();
        },
      },
      "2026-11-02",
      "2026-11-09",
    );
    expect(result.incomplete).toBe(true);
    expect(result.tasks.map((t) => [t.title, t.projectTitle, t.due])).toEqual([
      ["Pay rent", "Home", "2026-11-03"],
      ["Call plumber", "Home", new Date(2026, 10, 3, 9, 30)],
      ["Untitled task", "Home", new Date(2026, 10, 3, 9, 30)],
      ["Water plants", "Tasks", new Date(2026, 10, 8, 18)],
    ]);
    expect(result.tasks[0]?.href).toBe(taskHref(P1, `${S1}Pay rent.ttl`));
    expect(dueTasksOn(result.tasks, "2026-11-03")).toHaveLength(3);
    expect(dueTasksOn(result.tasks, "2026-11-04")).toHaveLength(0);
  });
  it("is complete when every list reads", async () => {
    const result = await loadDueTasks(
      { listProjects: async () => [project(P1, S1)], listTasks: async () => [] },
      "2026-11-02",
      "2026-11-09",
    );
    expect(result).toEqual({ tasks: [], incomplete: false });
  });
  it("links into the Tasks detail pane", () => {
    expect(taskHref(P1, `${S1}a.ttl`)).toBe(
      `/tasks/p/${encodeRef(P1)}?task=${encodeRef(`${S1}a.ttl`)}`,
    );
    expect(showTasksKey("w")).toBe("suite:calendar:show-tasks:w");
  });
});

describe("tasks lane", () => {
  let notify: (url: string) => void = () => {};
  beforeEach(async () => {
    localStorage.clear();
    Object.defineProperty(window.navigator, "language", { value: "en-GB", configurable: true });
    const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(NOW), now: () => NOW });
    const listeners = new Set<(url: string) => void>();
    notify = (url) => {
      for (const listener of listeners) listener(url);
    };
    mocks.session = {
      mode: "demo",
      webId: DEMO_WEBID,
      displayName: "Alice",
      storageUrl: DEMO_ROOT,
      fetch: pod.fetch,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      reset: vi.fn(),
    };
    mocks.store = {
      listProjects: async () => [project(P1, S1, "Home")],
      listTasks: async () => tasks(),
    };
    vi.stubGlobal("HTMLButtonElement", window.HTMLButtonElement);
    vi.stubGlobal("HTMLAnchorElement", window.HTMLAnchorElement);
    vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
  });
  async function settle() {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 80));
    });
  }
  const screen = () => h(CalendarApp, { children: h(CalendarScreen, { view: "week" }) });
  const lane = () => document.querySelector('[aria-label="Tasks due"]');

  it("shows open dated tasks above the week, links into Tasks and can be switched off", async () => {
    const mounted = await mount(screen());
    await settle();
    expect(mocks.store?.options).toMatchObject({ storage: DEMO_ROOT, webId: DEMO_WEBID });
    const links = [...(lane()?.querySelectorAll("a") ?? [])];
    expect(links.map((a) => a.textContent)).toEqual([
      "Tue 3 Nov Pay rent in Home",
      "Tue 3 Nov, 09:30 Call plumber in Home",
      "Tue 3 Nov, 09:30 Untitled task in Home",
    ]);
    expect(links[0]?.getAttribute("href")).toBe(taskHref(P1, `${S1}Pay rent.ttl`));
    expect(lane()?.textContent).toContain("Some task lists couldn't be read.");
    // A pod change reloads the lane without blanking it first.
    mocks.store = {
      listProjects: async () => [project(P1, S1, "Home")],
      listTasks: async () => [],
    };
    await act(() => notify(S1));
    expect(lane()).not.toBeNull();
    await settle();
    expect(lane()).toBeNull();
    const toggle = document.querySelector(
      '[aria-label="Show tasks with due dates"]',
    ) as HTMLElement;
    await click(toggle);
    expect(localStorage.getItem(showTasksKey(DEMO_WEBID))).toBe("off");
    await click(toggle);
    expect(localStorage.getItem(showTasksKey(DEMO_WEBID))).toBe("on");
    await mounted.unmount();
  });

  it("says when tasks cannot be loaded and ignores results that arrive too late", async () => {
    const late = deferred<unknown[]>();
    const lateFailure = deferred<unknown[]>();
    const failing = deferred<unknown[]>();
    mocks.store = { listProjects: () => late.promise, listTasks: async () => [] };
    const mounted = await mount(screen());
    await settle();
    expect(lane()).toBeNull();
    const toggle = document.querySelector(
      '[aria-label="Show tasks with due dates"]',
    ) as HTMLElement;
    for (const next of [lateFailure, failing]) {
      await click(toggle);
      mocks.store = { listProjects: () => next.promise, listTasks: async () => [] };
      await click(toggle);
    }
    await act(async () => {
      late.resolve([project(P1, S1)]);
      lateFailure.reject(new Error("slow"));
      failing.reject(new Error("offline"));
    });
    await settle();
    expect(document.querySelector(".cal-task-lane")?.textContent).toBe(
      "Couldn't load tasks with due dates.",
    );
    await mounted.unmount();
  });

  it("builds a read-only Tasks store from the session", () => {
    mocks.store = { listProjects: async () => [], listTasks: async () => [] };
    dueTaskSource({ storageUrl: DEMO_ROOT, webId: DEMO_WEBID, fetch: vi.fn() });
    expect(mocks.store.options).toMatchObject({ storage: DEMO_ROOT, webId: DEMO_WEBID });
  });
});
