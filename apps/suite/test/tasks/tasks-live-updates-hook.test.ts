// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  tasks: undefined as unknown,
  caps: { liveUpdates: true } as { liveUpdates?: boolean },
  create: vi.fn(),
}));
vi.mock("../../src/apps/tasks/state/tasks-context", () => ({ useTasks: () => mocks.tasks }));
vi.mock("@/shell/environment", () => ({
  useSuiteEnvironment: () => ({ SUITE_TEST_CAPS: mocks.caps }),
}));
vi.mock("../../src/apps/tasks/lib/share/live", async (original) => ({
  ...(await original<typeof import("../../src/apps/tasks/lib/share/live")>()),
  createLiveWatcher: mocks.create,
}));

const { useLiveUpdates } = await import("../../src/apps/tasks/state/live-updates");

const storageUrl = "http://localhost:3000/alice/";
const webId = `${storageUrl}profile/card#me`;
const project = {
  url: `${storageUrl}tasks/projects/home.ttl`,
  tracker: { stateStore: `${storageUrl}tasks/projects/home/`, groupMembers: [webId] },
};

function Probe({ open }: { open?: string }) {
  useLiveUpdates(open);
  return null;
}
function setup(mode: "solid" | "demo", active = true) {
  const invalidate = vi.fn(async () => {});
  const loadTasks = vi.fn(async () => {});
  const session = { mode, storageUrl, webId, fetch: vi.fn(), active: () => active };
  mocks.tasks = {
    groupSession: session,
    projects: [project],
    tasks: {},
    cache: { invalidate, loadTasks },
  };
  return { invalidate, loadTasks, session };
}
afterEach(() => {
  mocks.create.mockReset();
  mocks.caps = { liveUpdates: true };
  document.body.replaceChildren();
});
async function render(open?: string) {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(createElement(Probe, open ? { open } : {})));
  return root;
}

function watcher() {
  const live = { update: vi.fn(), stop: vi.fn() };
  mocks.create.mockReturnValue(live);
  return live;
}

describe("useLiveUpdates", () => {
  it("watches the open own project and reloads changed lists for the live account", async () => {
    const live = watcher();
    const { invalidate, loadTasks, session } = setup("solid");
    const root = await render(project.url);
    expect(mocks.create).toHaveBeenCalledOnce();
    const options = mocks.create.mock.calls[0]?.[0];
    expect(options).toMatchObject({
      storageUrl,
      fetch: session.fetch,
      allowInsecureLoopback: true,
    });
    expect(live.update).toHaveBeenLastCalledWith([
      { url: project.url, topics: [project.url, project.tracker.stateStore] },
    ]);
    options.onChange([project.url]);
    expect(invalidate).toHaveBeenCalledWith([project.url]);
    options.onReconcile(project.url);
    expect(loadTasks).toHaveBeenCalledExactlyOnceWith(project, true);
    options.onReconcile("https://elsewhere.example/gone.ttl");
    expect(loadTasks).toHaveBeenCalledOnce();
    // The same topics on a later render keep the watcher and its watches.
    await act(async () => root.render(createElement(Probe, { open: project.url })));
    expect(mocks.create).toHaveBeenCalledOnce();
    await act(async () => root.unmount());
    expect(live.stop).toHaveBeenCalledOnce();
  });

  it("ignores changes once the account is no longer active", async () => {
    watcher();
    const { invalidate, loadTasks } = setup("solid", false);
    await render(project.url);
    const options = mocks.create.mock.calls[0]?.[0];
    options.onChange([project.url]);
    options.onReconcile(project.url);
    expect(invalidate).not.toHaveBeenCalled();
    expect(loadTasks).not.toHaveBeenCalled();
  });

  it("is opt-in and stays off for the demo pod", async () => {
    mocks.caps = {};
    setup("solid");
    await render(project.url);
    mocks.caps = { liveUpdates: false };
    await render(project.url);
    mocks.caps = { liveUpdates: true };
    setup("demo");
    await render(project.url);
    mocks.tasks = { ...(mocks.tasks as object), groupSession: undefined };
    await render(project.url);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("watches nothing when no project qualifies", async () => {
    const live = watcher();
    setup("solid");
    await render();
    expect(live.update).toHaveBeenLastCalledWith([]);
  });
});
