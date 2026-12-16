// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  tasks: undefined as unknown,
  caps: {} as { liveUpdates?: boolean },
  watch: vi.fn(),
}));
vi.mock("../../src/apps/tasks/state/tasks-context", () => ({ useTasks: () => mocks.tasks }));
vi.mock("@/shell/environment", () => ({
  useSuiteEnvironment: () => ({ SUITE_TEST_CAPS: mocks.caps }),
}));
vi.mock("../../src/apps/tasks/lib/share/live", async (original) => ({
  ...(await original<typeof import("../../src/apps/tasks/lib/share/live")>()),
  watchLiveProjects: mocks.watch,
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
  const session = { mode, storageUrl, webId, fetch: vi.fn(), active: () => active };
  mocks.tasks = {
    groupSession: session,
    projects: [project],
    tasks: {},
    cache: { invalidate },
  };
  return { invalidate, session };
}
afterEach(() => {
  mocks.watch.mockReset();
  mocks.caps = {};
  document.body.replaceChildren();
});
async function render(open?: string) {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(createElement(Probe, open ? { open } : {})));
  return root;
}

describe("useLiveUpdates", () => {
  it("watches the open own project and reloads changed lists for the live account", async () => {
    const stop = vi.fn();
    mocks.watch.mockReturnValue(stop);
    const { invalidate, session } = setup("solid");
    const root = await render(project.url);
    expect(mocks.watch).toHaveBeenCalledOnce();
    const options = mocks.watch.mock.calls[0]?.[0];
    expect(options).toMatchObject({
      storageUrl,
      fetch: session.fetch,
      allowInsecureLoopback: true,
      projects: [{ url: project.url, topics: [project.url, project.tracker.stateStore] }],
    });
    options.onChange([project.url]);
    expect(invalidate).toHaveBeenCalledWith([project.url]);
    await act(async () => root.unmount());
    expect(stop).toHaveBeenCalledOnce();
  });

  it("ignores changes once the account is no longer active", async () => {
    mocks.watch.mockReturnValue(() => {});
    const { invalidate } = setup("solid", false);
    await render(project.url);
    mocks.watch.mock.calls[0]?.[0].onChange([project.url]);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("stays off without live updates, for the demo pod and with nothing to watch", async () => {
    mocks.caps = { liveUpdates: false };
    setup("solid");
    await render(project.url);
    mocks.caps = {};
    setup("demo");
    await render(project.url);
    setup("solid");
    await render();
    mocks.tasks = { ...(mocks.tasks as object), groupSession: undefined };
    await render(project.url);
    expect(mocks.watch).not.toHaveBeenCalled();
  });
});
