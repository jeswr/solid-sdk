// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it, vi } from "vitest";
import { planDrop, planToSection } from "../../src/apps/tasks/lib/dnd/plan";
import type { StoredProject, StoredTask } from "../../src/apps/tasks/lib/model/store";
import { moveTasksToProject } from "../../src/apps/tasks/state/bulk-actions";
import { applyDropPlan } from "../../src/apps/tasks/state/drop-actions";
import type { TasksCache } from "../../src/apps/tasks/state/tasks-cache";
import type { TasksContextValue } from "../../src/apps/tasks/state/tasks-context";
import { undoDrop, undoMove } from "../../src/apps/tasks/state/undo-move";
import { frameCache } from "./tasks-frame-fixtures";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), dismiss: vi.fn() }));
vi.mock("@jeswr/suite-ui", () => ({ toast }));

const writer = (cache: TasksCache) => ({
  cache,
  updateTask: cache.updateTask.bind(cache),
  moveTaskToProject: cache.moveTaskToProject.bind(cache),
});
const view = (cache: TasksCache, title: string) => {
  const found = cache.getSnapshot().views.find((task) => task.title === title);
  if (!found) throw new Error(`Missing ${title}`);
  return found;
};
const stored = (cache: TasksCache, title: string) => {
  const { url, projectUrl } = view(cache, title);
  return cache
    .getSnapshot()
    .tasks[projectUrl]?.items.find((item) => item.url === url) as StoredTask;
};
const project = (cache: TasksCache, url: string) =>
  cache.getSnapshot().projects.find((item) => item.url === url) as StoredProject;
/** 'Pay rent' in Doing with a label and a parent, and a project that has none of those. */
async function setup() {
  const result = await frameCache();
  const { cache, inbox } = result;
  await cache.addSection(inbox, "Doing");
  await cache.ensureLabels(project(cache, inbox.url), ["money"]);
  const { sections, labels } = project(cache, inbox.url).tracker;
  await cache.createTask(project(cache, inbox.url), { title: "House" });
  await cache.createTask(project(cache, inbox.url), {
    title: "Pay rent",
    sectionId: sections[0]?.id,
    labelIds: [labels[0]?.id as string],
    parent: stored(cache, "House").task.id,
    position: 7,
  });
  const home = (await cache.createProject("Home")) as StoredProject;
  return { ...result, home };
}

describe("undo of a move", () => {
  it("brings a task dropped on another project back to its section, labels, parent and place", async () => {
    const { cache, inbox, home, store } = await setup();
    const before = view(cache, "Pay rent");
    const plan = { kind: "project", url: before.url, projectUrl: home.url } as const;
    const undo = undoDrop(plan, writer(cache));
    expect(await applyDropPlan(plan, writer(cache))).toBe(true);
    expect(view(cache, "Pay rent")).toMatchObject({ projectUrl: home.url, labelIds: [] });
    await undo?.();
    const after = view(cache, "Pay rent");
    expect(after).toMatchObject({
      projectUrl: inbox.url,
      sectionId: before.sectionId,
      labelIds: before.labelIds,
      parentId: before.parentId,
      position: 7,
    });
    // What the pod holds, not only what is shown.
    const { task } = await store.readTask(after.url);
    expect(task.types.has(before.sectionId as string)).toBe(true);
    expect(task.rank).toBe(7);
  });

  it("follows a task that was moved again, and leaves one that is gone alone", async () => {
    const { cache, inbox, home } = await setup();
    const away = (await cache.createProject("Away")) as StoredProject;
    const undo = undoMove(stored(cache, "Pay rent"), inbox.url, writer(cache));
    await cache.moveTaskToProject(stored(cache, "Pay rent"), home);
    await cache.moveTaskToProject(stored(cache, "Pay rent"), away);
    await undo();
    expect(view(cache, "Pay rent").projectUrl).toBe(inbox.url);
    const again = undoMove(stored(cache, "Pay rent"), inbox.url, writer(cache));
    await cache.moveTaskToProject(stored(cache, "Pay rent"), home);
    await cache.deleteTask(stored(cache, "Pay rent"));
    await again();
    expect(cache.getSnapshot().views.map(({ title }) => title)).toEqual(["House"]);
  });

  it("puts back a section move, and the rows it numbered again", async () => {
    const { cache, inbox, store } = await frameCache();
    await cache.addSection(inbox, "Doing");
    const doing = project(cache, inbox.url).tracker.sections[0]?.id as string;
    for (const [title, rank] of [
      ["a", 0.5],
      ["b", 0.5 + 1e-9],
    ] as const)
      await store.createTask(inbox, { title, state: "open", rank, categoryTypes: [doing] });
    await store.createTask(inbox, { title: "c", state: "open", rank: 3 });
    await cache.loadTasks(inbox, true);
    const plan = planDrop(
      view(cache, "c"),
      {
        kind: "task",
        url: view(cache, "a").url,
        container: { kind: "section", projectUrl: inbox.url, sectionId: doing },
        placement: "after",
      },
      cache.getSnapshot().views,
    );
    expect(plan).toMatchObject({ kind: "position", sectionChanged: true });
    const ranks = () => cache.getSnapshot().views.map(({ title, position }) => [title, position]);
    const before = new Map(ranks() as [string, number][]);
    const undo = undoDrop(plan, writer(cache));
    await applyDropPlan(plan, writer(cache));
    expect(new Map(ranks() as [string, number][])).not.toEqual(before);
    undo?.();
    await vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([]));
    expect(new Map(ranks() as [string, number][])).toEqual(before);
    expect(view(cache, "c").sectionId).toBeUndefined();
  });

  it("undoes a board row's priority or person only for the row that set it", async () => {
    const { cache, inbox } = await setup();
    const task = view(cache, "Pay rent");
    const section = planToSection(task, undefined, cache.getSnapshot().views);
    const position = { ...section, kind: "position", renumber: [] } as never;
    const lanes = [
      [{ group: "priority", value: "1" }, 1],
      [{ group: "assignee", value: "https://bob.example/#me" }, 4],
    ] as const;
    for (const [lane, priority] of lanes) {
      const plan = { ...(position as object), lane } as never;
      const undo = undoDrop(plan, writer(cache));
      await applyDropPlan(plan, writer(cache));
      expect(view(cache, "Pay rent").priority).toBe(priority);
      undo?.();
      await vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([]));
      expect(view(cache, "Pay rent")).toMatchObject({
        priority: 4,
        assignee: undefined,
        projectUrl: inbox.url,
        sectionId: task.sectionId,
      });
    }
    expect(undoDrop({ kind: "none" }, writer(cache))).toBeUndefined();
    expect(
      undoDrop(
        { kind: "reschedule", url: "https://gone.example/", dayKey: "2026-11-02" },
        writer(cache),
      ),
    ).toBeUndefined();
  });

  it("offers one Undo for tasks moved together", async () => {
    const { cache, inbox, home } = await setup();
    await moveTasksToProject([view(cache, "Pay rent"), view(cache, "House")], home, {
      ...writer(cache),
      ensureLabels: cache.ensureLabels.bind(cache),
    } as unknown as TasksContextValue);
    expect(cache.getSnapshot().views.every((task) => task.projectUrl === home.url)).toBe(true);
    const [message, options] = toast.success.mock.lastCall as [
      string,
      { action: { onClick(): void } },
    ];
    expect(message).toBe("Moved 2 tasks");
    options.action.onClick();
    await vi.waitFor(() => {
      expect(cache.getSnapshot().saving).toEqual([]);
      expect(cache.getSnapshot().views.every((task) => task.projectUrl === inbox.url)).toBe(true);
    });
    expect(view(cache, "Pay rent").parentId).toBe(view(cache, "House").id);
  });
});
