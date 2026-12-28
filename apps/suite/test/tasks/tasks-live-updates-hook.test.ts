// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  tasks: undefined as unknown,
  caps: {} as { liveUpdates?: boolean },
  create: vi.fn(),
  offered: true,
  discover: vi.fn(),
}));
vi.mock("@jeswr/storage-client", async (original) => ({
  ...(await original<object>()),
  createPodClient: mocks.discover,
}));
vi.mock("@jeswr/suite-sdk/react", () => ({
  deriveSuiteCaps: (features: { liveUpdates: boolean }) => features,
}));
vi.mock("../../src/apps/tasks/state/tasks-context", () => ({ useTasks: () => mocks.tasks }));
vi.mock("@/shell/environment", () => ({
  useSuiteEnvironment: () => ({ SUITE_TEST_CAPS: mocks.caps }),
}));
vi.mock("../../src/apps/tasks/lib/share/live", async (original) => ({
  ...(await original<typeof import("../../src/apps/tasks/lib/share/live")>()),
  createLiveWatcher: mocks.create,
}));

const { OPEN_POLL_MS, useLiveUpdates } = await import("../../src/apps/tasks/state/live-updates");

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
  mocks.discover.mockReset();
  mocks.discover.mockImplementation(async () => ({ features: { liveUpdates: mocks.offered } }));
  const pollOpen = vi.fn(async () => true);
  const invalidate = vi.fn(async () => {});
  const loadTasks = vi.fn(async () => {});
  const session = { mode, storageUrl, webId, fetch: vi.fn(), active: () => active };
  mocks.tasks = {
    groupSession: session,
    projects: [project],
    tasks: {},
    cache: { invalidate, loadTasks, pollOpen },
  };
  return { invalidate, loadTasks, pollOpen, session };
}
afterEach(() => {
  mocks.create.mockReset();
  mocks.caps = {};
  mocks.offered = true;
  vi.useRealTimers();
  document.body.replaceChildren();
});
const roots: ReturnType<typeof createRoot>[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => root.unmount());
});
async function render(open?: string) {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(createElement(Probe, open ? { open } : {})));
  roots.push(root);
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

  it("is on when the server offers it, unless turned off, and never for the demo pod", async () => {
    mocks.caps = { liveUpdates: false };
    setup("solid");
    await render(project.url);
    mocks.caps = {};
    mocks.offered = false;
    await render(project.url);
    mocks.discover.mockRejectedValue(new TypeError("Offline"));
    await render(project.url);
    mocks.offered = true;
    setup("demo");
    await render(project.url);
    mocks.tasks = { ...(mocks.tasks as object), groupSession: undefined };
    await render(project.url);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("asks again once the connection is back", async () => {
    watcher();
    setup("solid");
    mocks.discover.mockRejectedValueOnce(new TypeError("Offline"));
    await render(project.url);
    expect(mocks.create).not.toHaveBeenCalled();
    await act(async () => void dispatchEvent(new Event("online")));
    expect(mocks.create).toHaveBeenCalledOnce();
  });

  it("reads the open project every few seconds, less often while that fails", async () => {
    vi.useFakeTimers();
    watcher();
    const { pollOpen } = setup("solid");
    const root = await render(project.url);
    await act(() => vi.advanceTimersByTimeAsync(OPEN_POLL_MS));
    expect(pollOpen).toHaveBeenCalledExactlyOnceWith(project.url);
    pollOpen.mockResolvedValueOnce(false);
    await act(() => vi.advanceTimersByTimeAsync(OPEN_POLL_MS));
    await act(() => vi.advanceTimersByTimeAsync(OPEN_POLL_MS));
    expect(pollOpen).toHaveBeenCalledTimes(2);
    await act(() => vi.advanceTimersByTimeAsync(OPEN_POLL_MS));
    expect(pollOpen).toHaveBeenCalledTimes(3);
    // Coming back to the tab reads at once.
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(pollOpen).toHaveBeenCalledTimes(4);
    await act(async () => root.unmount());
    await vi.advanceTimersByTimeAsync(OPEN_POLL_MS * 4);
    expect(pollOpen).toHaveBeenCalledTimes(4);
  });

  it("watches nothing when no project qualifies", async () => {
    const live = watcher();
    setup("solid");
    await render();
    expect(live.update).toHaveBeenLastCalledWith([]);
  });
});
