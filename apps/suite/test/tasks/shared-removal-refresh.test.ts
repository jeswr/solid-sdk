// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { serialize } from "../../src/apps/tasks/lib/model/rdf";
import { createTracker } from "../../src/apps/tasks/lib/model/tracker";
import { now } from "./pod";
import { frameCache } from "./tasks-frame-fixtures";

it.each([
  ["from the menu, which forgets it first", true],
  ["in another tab", false],
])("shows what a refresh found when a shared project is removed %s", async (_, menu) => {
  const { cache, store, pod } = await frameCache();
  const shared = async (name: string) => {
    const url = `https://foreign.test/tasks/projects/${name}.ttl`;
    const { dataset, tracker } = createTracker(url, name, `${url.slice(0, -4)}/`, [], now);
    pod.seed(url, await serialize(dataset));
    await pod.emptyContainer(tracker.stateStore as string);
    return { url, title: name };
  };
  const [kept, removed] = [await shared("kept"), await shared("removed")];
  await cache.setSharedProjects([kept, removed]);
  const added = await store.createProject("From another tab");
  const refresh = cache.refreshProjects();
  // The removal overtakes the refresh, whose result used to be dropped and never read again.
  if (menu) cache.forgetSharedProject(removed.url);
  await cache.setSharedProjects([kept]);
  await refresh;
  await vi.waitFor(() =>
    expect(cache.getSnapshot().projects.map(({ url }) => url)).toEqual(
      expect.arrayContaining([added.url, kept.url]),
    ),
  );
  expect(cache.getSnapshot().projects.map(({ url }) => url)).not.toContain(removed.url);
});
