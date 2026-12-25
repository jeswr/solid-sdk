// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";

const fixture = vi.hoisted(() => ({
  tasks: {} as Record<string, unknown>,
  completeTask: vi.fn(),
  navigate: vi.fn(),
  toastError: vi.fn(),
}));
vi.mock("../src/apps/home/components/home-app", () => ({
  useHomeSession: () => ({ storageUrl: "https://pod.example/alice/" }),
}));
vi.mock("../src/apps/tasks/state/actions", () => ({ completeTask: fixture.completeTask }));
vi.mock("../src/apps/tasks/state/tasks-context", () => ({
  TasksProvider: ({ children }: { children: React.ReactNode }) => children,
  useTasks: () => fixture.tasks,
}));
vi.mock("../src/shell/shell-link", async (original) => ({
  ...(await original<typeof import("../src/shell/shell-link")>()),
  useShellNavigate: () => fixture.navigate,
}));
vi.mock("@jeswr/suite-ui", async (original) => {
  const ui = await original<typeof import("@jeswr/suite-ui")>();
  return { ...ui, toast: Object.assign(() => {}, ui.toast, { error: fixture.toastError }) };
});

import { HomeCreate } from "../src/apps/home/components/home-create";
import { HomeToday } from "../src/apps/home/components/home-today";
import type { TodayLists } from "../src/apps/home/state/today";
import { takeHandedOver } from "../src/apps/photos/lib/browser/handed-over";

const lists = vi.hoisted(() => ({ value: undefined as unknown }));
vi.mock("../src/apps/home/state/today", async (original) => {
  const today = await original<typeof import("../src/apps/home/state/today")>();
  return { ...today, todayLists: () => lists.value, listsOn: (found: unknown) => found };
});

const now = new Date(2026, 5, 1, 10).getTime();
const PASSPORT = "https://pod.example/alice/tasks/passport.ttl";
const task = (day = "2026-06-01"): TodayLists["tasks"][number] => ({
  url: PASSPORT,
  href: "/tasks/t/passport",
  title: "Renew passport",
  day,
  overdue: false,
});
const event = (n: number, day: string) => ({
  key: `${n}`,
  title: `Event ${n}`,
  day,
  href: `/calendar/e/${n}`,
});
const view = (state: "open" | "closed", allDay = "2026-06-01") => ({
  url: PASSPORT,
  state,
  allDay,
});
const ready = (views: unknown[]) => ({ status: "ready", projects: [], tasks: {}, views });
function home(value: Partial<TodayLists>) {
  lists.value = { events: [], tasks: [task()], partial: false, ...value };
  return <HomeToday items={[]} status="ready" partial={false} now={now} />;
}
const circle = () => screen.getByRole("checkbox", { name: "Complete 'Renew passport'" });
let phone = false;

beforeEach(() => {
  phone = false;
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: phone && query.includes("max-width"),
    addEventListener() {},
    removeEventListener() {},
  }));
  fixture.tasks = ready([view("open")]);
  fixture.completeTask.mockReset().mockResolvedValue({ kind: "close" });
  fixture.toastError.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("completes a task with Tasks' own code, and takes the tick back after Undo", async () => {
  const page = render(home({}));
  fireEvent.click(circle());
  expect(circle().getAttribute("aria-checked")).toBe("true");
  await waitFor(() => expect(fixture.completeTask).toHaveBeenCalledTimes(1));
  expect(fixture.completeTask).toHaveBeenCalledWith(view("open"), fixture.tasks);
  fixture.tasks = ready([view("closed")]);
  page.rerender(home({}));
  fireEvent.click(circle());
  expect(circle().getAttribute("aria-checked")).toBe("true");
  expect(fixture.completeTask).toHaveBeenCalledTimes(1);
  fixture.tasks = ready([view("open")]);
  page.rerender(home({}));
  await waitFor(() => expect(circle().getAttribute("aria-checked")).toBe("false"));
});

it("keeps the tick of a task that repeats until the pod has been read again", async () => {
  const page = render(home({}));
  fireEvent.click(circle());
  await waitFor(() => expect(fixture.completeTask).toHaveBeenCalledTimes(1));
  await act(async () => {});
  fixture.tasks = ready([view("open", "2026-06-08")]);
  page.rerender(home({}));
  expect(circle().getAttribute("aria-checked")).toBe("true");
  page.rerender(home({ tasks: [task("2026-06-08")] }));
  expect(circle().getAttribute("aria-checked")).toBe("false");
});

it("takes the tick back when the task could not be saved, or is not found", async () => {
  fixture.completeTask.mockResolvedValue(undefined);
  render(home({}));
  fireEvent.click(circle());
  await waitFor(() => expect(circle().getAttribute("aria-checked")).toBe("false"));
  fixture.tasks = ready([]);
  fireEvent.click(circle());
  await waitFor(() => expect(circle().getAttribute("aria-checked")).toBe("false"));
  expect(fixture.toastError).toHaveBeenCalledWith(
    "Couldn't complete that task here. Open it in Tasks.",
  );
});

it("puts tasks due today above events of another day, and fewer events on a phone", () => {
  const headings = () => screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
  const page = render(home({ events: [event(1, "2026-06-03")] }));
  expect(headings().map((text) => text?.trim())).toEqual(["Tasks", "Events"]);
  const today = [1, 2, 3, 4, 5].map((n) => event(n, "2026-06-01"));
  page.rerender(home({ events: today }));
  expect(headings().map((text) => text?.trim())).toEqual(["Events", "Tasks"]);
  expect(screen.getAllByText(/^Event \d$/)).toHaveLength(5);
  cleanup();
  phone = true;
  render(home({ events: today }));
  expect(screen.getAllByText(/^Event \d$/)).toHaveLength(2);
  expect(screen.getByText("3 more today")).toBeTruthy();
  cleanup();
  render(home({ events: today, tasks: [] }));
  expect(screen.getAllByText(/^Event \d$/)).toHaveLength(3);
});

it("offers what people add most, and hands chosen photos to Photos", async () => {
  const { container } = render(<HomeCreate />);
  fireEvent.pointerDown(screen.getByRole("button", { name: "Add" }), { button: 0 });
  const names = screen.getAllByRole("menuitem").map((item) => item.textContent);
  expect(names).toEqual(["Event", "Task", "Note", "Expense", "Photos"]);
  fireEvent.click(screen.getByRole("menuitem", { name: "Expense" }));
  expect(fixture.navigate).toHaveBeenCalledWith("/money/transactions?create=transaction");
  const photo = new File(["x"], "beach.jpg", { type: "image/jpeg" });
  fireEvent.change(container.querySelector("input[type=file]") as HTMLElement, {
    target: { files: [photo] },
  });
  expect(fixture.navigate).toHaveBeenLastCalledWith("/photos");
  expect(takeHandedOver()).toEqual([photo]);
  expect(takeHandedOver()).toEqual([]);
});
