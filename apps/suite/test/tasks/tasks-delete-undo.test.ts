// AUTHORED-BY Claude Opus 5.6
import { beforeEach, expect, it, vi } from "vitest";
import { deleteFilter, deleteSection } from "../../src/apps/tasks/state/delete-with-undo";
import { frameCache } from "./tasks-frame-fixtures";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@jeswr/suite-ui", async (load) => ({
  ...(await load<typeof import("@jeswr/suite-ui")>()),
  toast,
}));
beforeEach(() => vi.clearAllMocks());

type Cache = Awaited<ReturnType<typeof frameCache>>["cache"];
const settled = (cache: Cache) => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([]));
const undo = async (cache: Cache) => {
  toast.success.mock.calls.at(-1)?.[1].action.onClick();
  await settled(cache);
};
async function withSection() {
  const { cache, pod, inbox } = await frameCache();
  await cache.addSection(inbox, "Doing");
  await cache.addSection(cache.getSnapshot().projects[0] as typeof inbox, "Waiting");
  const project = cache.getSnapshot().projects[0] as typeof inbox;
  const [doing, waiting] = project.tracker.sections;
  if (!doing || !waiting) throw new Error("Missing sections");
  await cache.createTask(project, { title: "Pay rent", sectionId: doing.id });
  await cache.createTask(project, { title: "Call mum", sectionId: doing.id });
  await cache.createTask(project, { title: "Elsewhere" });
  const sectionOf = (title: string) =>
    cache.getSnapshot().views.find((view) => view.title === title)?.sectionId;
  const current = () => cache.getSnapshot().projects[0] as typeof inbox;
  return { cache, pod, doing, waiting, sectionOf, current };
}

it("brings a deleted section back with its tasks, saved in the pod", async () => {
  const { cache, doing, sectionOf, current } = await withSection();
  await deleteSection(current(), doing, { cache });
  expect(current().tracker.sections.map((item) => item.name)).toEqual(["Waiting"]);
  expect(toast.success).toHaveBeenCalledWith("Deleted 'Doing'", expect.anything());
  await undo(cache);
  await vi.waitFor(() => expect(sectionOf("Call mum")).toBe(doing.id));
  await settled(cache);
  expect(current().tracker.sections.map((item) => item.name)).toEqual(["Doing", "Waiting"]);
  expect(sectionOf("Pay rent")).toBe(doing.id);
  expect(sectionOf("Elsewhere")).toBeUndefined();
  const stored = await cache.store.readProject(current().url);
  expect(stored.tracker.sections).toMatchObject([doing, { name: "Waiting" }]);
  const tasks = await cache.store.listTasks(stored.tracker.stateStore as string);
  expect(tasks.filter((item) => item.task.types.has(doing.id))).toHaveLength(2);
});
it("leaves a task in the section it was given after the deletion", async () => {
  const { cache, doing, waiting, sectionOf, current } = await withSection();
  await deleteSection(current(), doing, { cache });
  const moved = cache
    .getSnapshot()
    .tasks[current().url]?.items.find((item) => item.task.title === "Pay rent");
  if (!moved) throw new Error("Missing task");
  await cache.updateTasks(
    [{ item: moved, change: (task) => void task.types.add(waiting.id) }],
    vi.fn(),
  );
  await undo(cache);
  await vi.waitFor(() => expect(sectionOf("Call mum")).toBe(doing.id));
  expect(sectionOf("Pay rent")).toBe(waiting.id);
});
it("keeps a section that is already back as it is", async () => {
  const { cache, doing, current } = await withSection();
  await deleteSection(current(), doing, { cache });
  await undo(cache);
  await settled(cache);
  const before = [...current().dataset].length;
  await undo(cache);
  expect([...current().dataset]).toHaveLength(before);
});
it("offers no Undo for a section or filter that was not deleted", async () => {
  const { cache, doing, current } = await withSection();
  const project = current();
  vi.spyOn(cache, "deleteSection").mockResolvedValue(undefined);
  await deleteSection(project, doing, { cache });
  expect(await deleteFilter({ iri: "https://pod.example/none" } as never, { cache })).toBe(false);
  expect(toast.success).not.toHaveBeenCalled();
});
it("puts no task back when the section could not be restored", async () => {
  const { cache, doing, sectionOf, current } = await withSection();
  await deleteSection(current(), doing, { cache });
  vi.spyOn(cache, "updateProject").mockResolvedValue(undefined);
  await undo(cache);
  expect(sectionOf("Pay rent")).toBeUndefined();
});
