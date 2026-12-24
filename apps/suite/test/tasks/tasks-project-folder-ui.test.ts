// AUTHORED-BY Claude Opus 5.6
import { useSyncExternalStore } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { ProjectError } from "../../src/apps/tasks/components/views/project-error";
import { NS, node, serialize } from "../../src/apps/tasks/lib/model/rdf";
import type { TasksCache } from "../../src/apps/tasks/state/tasks-cache";
import { click, h, mount } from "../drive-ui-dom";
import type { Pod } from "./pod";
import { frameCache } from "./tasks-frame-fixtures";

let cache: TasksCache;
vi.mock("../../src/apps/tasks/state/tasks-context", () => ({
  useTasks: () => ({
    ...useSyncExternalStore(cache.subscribe, cache.getSnapshot),
    cache,
    inboxUrl: cache.inboxUrl,
    sharingAvailable: true,
  }),
}));
vi.mock("../../src/apps/tasks/components/share-project", () => ({
  ShareProject: () => h("p", null, "Share dialog"),
}));

let pod: Pod;
let url: string;
beforeEach(async () => {
  const fixture = await frameCache();
  ({ cache, pod } = fixture);
  const home = await cache.createProject("Home");
  if (!home) throw new Error("Missing Home");
  url = home.url;
  const dataset = await pod.dataset(url);
  node(`${url}#this`, dataset).setIri(`${NS.WF}stateStore`, "https://other.test/drop/");
  pod.seed(url, await serialize(dataset));
  await cache.refreshProjects();
});
const button = (root: ParentNode, text: string) => {
  const found = [...root.querySelectorAll("button")].find((item) => item.textContent === text);
  if (!found) throw new Error(`Missing ${text}`);
  return found;
};

it("says the task folder was changed, opens Share and repairs the project", async () => {
  const load = cache.getSnapshot().tasks[url];
  const { host: view } = await mount(h(ProjectError, { error: load?.error, retry: () => {} }));
  const text = view.textContent ?? "";
  expect(text).toContain("This project's task folder was changed");
  expect(text).toContain("delete it from its menu");
  await click(button(view, "Check who can edit"));
  expect(document.body.textContent).toContain("Share dialog");
  await click(button(view, "Repair project"));
  await vi.waitFor(() => expect(cache.getSnapshot().tasks[url]?.error).toBeUndefined());
  expect((await cache.store.readProject(url)).tracker.stateStore).toBe(url.replace(/\.ttl$/, "/"));
});
