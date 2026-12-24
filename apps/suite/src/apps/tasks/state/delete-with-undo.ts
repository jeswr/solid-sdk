// AUTHORED-BY Claude Opus 5.6
import { toast } from "@jeswr/suite-ui";
import type { StoredProject } from "../lib/model/store";
import type { Category } from "../lib/model/tracker";
import type { SavedFilter } from "../lib/views/filter-query";
import { UNDO_WINDOW } from "./delayed-delete";
import type { TasksContextValue } from "./tasks-context";

type Tasks = Pick<TasksContextValue, "cache">;

function deletedToast(name: string, undo: () => void) {
  toast.success(`Deleted '${name}'`, {
    duration: UNDO_WINDOW,
    action: { label: "Undo", onClick: undo },
  });
}

/** Resolves true once the filter is gone. Undo saves it again under the same address. */
export async function deleteFilter(filter: SavedFilter, { cache }: Tasks): Promise<boolean> {
  const inbox = cache.getSnapshot().projects.find((project) => project.url === cache.inboxUrl);
  const view = inbox?.tracker.savedViews.find((item) => item.iri === filter.iri);
  if (!inbox || !view || !(await cache.removeFilter(filter.iri))) return false;
  deletedToast(view.name, () => {
    void cache.updateProject(inbox, (tracker) => {
      tracker.defineSavedView(view.name, view.payload, view.iri);
    });
  });
  return true;
}

/** Its tasks stay in the project. Undo brings the section back and returns the tasks to it. */
export async function deleteSection(
  project: StoredProject,
  section: Category,
  { cache }: Tasks,
): Promise<void> {
  const before = cache.getSnapshot();
  const described = [...project.dataset].filter((quad) => quad.subject.value === section.id);
  const urls = new Set(
    before.tasks[project.url]?.items
      .filter((item) => item.task.types.has(section.id))
      .map((item) => item.url),
  );
  if (!(await cache.deleteSection(project, section.id))) return;
  const undo = async () => {
    const restored = await cache.updateProject(project, (tracker) => {
      if (tracker.sections.some((item) => item.id === section.id)) return;
      for (const quad of described) tracker.dataset.add(quad);
    });
    if (!restored) return;
    const sections = restored.tracker.sections.map((item) => item.id);
    const returning = () =>
      (cache.getSnapshot().tasks[project.url]?.items ?? [])
        // A task put in another section meanwhile stays there.
        .filter((item) => urls.has(item.url) && !sections.some((id) => item.task.types.has(id)))
        .map((item) => ({
          item,
          change: (task: typeof item.task) => {
            task.types.add(section.id);
          },
        }));
    const put = () => void cache.updateTasks(returning(), put);
    put();
  };
  deletedToast(section.name, () => void undo());
}
