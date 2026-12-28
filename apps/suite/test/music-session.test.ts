// AUTHORED-BY Codex GPT-6
// biome-ignore-all assist/source/organizeImports: Set up the browser before importing the shell.
import { act, h, mount } from "./drive-ui-dom";
import { useContext, useEffect, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { MusicPlayback } from "../src/apps/music/playback/music-playback";
import { PlaybackContext, type PlaybackStore } from "../src/apps/music/playback/store";
import { AccountsContext } from "../src/shell/session/accounts-context";
import type { AccountsContextValue } from "../src/shell/session/accounts-provider";
import type { SuiteAccount } from "../src/shell/session/types";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  create: vi.fn(),
  dispose: vi.fn(),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/music" }));
vi.mock("../src/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
  usePodSessionState: mocks.session,
}));
vi.mock("../src/apps/music/playback/now-playing-bar", () => ({ NowPlayingBar: () => null }));
vi.mock("../src/apps/music/playback/player", () => ({ createPlayer: mocks.create }));
vi.mock("../src/apps/music/playback/resume", () => ({ syncQueue: vi.fn() }));

const me: SuiteAccount = {
  id: "solid:user",
  kind: "solid",
  webId: "https://pod.example/profile#me",
  name: "Me",
  storageUrl: "https://pod.example/one/",
};
let current: PlaybackStore;
function OpenMusic() {
  const store = useContext(PlaybackContext);
  if (!store) throw new Error("No player");
  current = store;
  useEffect(() => {
    store.want();
    return store.release;
  }, [store]);
  return null;
}
const app = (active = me, status: "expired" | "ready" = "ready", sessionVersion = 1) =>
  h(
    AccountsContext,
    { value: { active, status, sessionVersion } as AccountsContextValue },
    h(MusicPlayback, null, h(OpenMusic)),
  );
beforeEach(async () => {
  await import("../src/apps/music/playback/playback-host");
  vi.clearAllMocks();
  mocks.session.mockReturnValue({ status: "ready", session: me });
  mocks.create.mockImplementation(() => ({
    session: mocks.session().session,
    getState: () => ({ started: true }),
    dispose: mocks.dispose,
  }));
});
it("stops the player while the shell keeps an expired session around for unsaved work", async () => {
  const view = await mount(app());
  await vi.waitFor(() => expect(current.player).toBeDefined());
  await view.render(app({ ...me }));
  expect(mocks.dispose).not.toHaveBeenCalled();
  await view.render(app(me, "expired"));
  expect(mocks.dispose).toHaveBeenCalledOnce();
  expect(current.player).toBeUndefined();
  await view.render(app(me, "ready", 2));
  await vi.waitFor(() => expect(current.player).toBeDefined());
  expect(mocks.create).toHaveBeenCalledTimes(2);
});
it.each([
  { ...me, storageUrl: "https://pod.example/two/" },
  { ...me, id: "solid:another", webId: "https://pod.example/profile#another" },
])("keeps delayed Play requests with the account and pod that asked for them ($storageUrl)", async (next) => {
  mocks.session.mockReturnValue({ status: "loading" });
  const view = await mount(app());
  const play = vi.fn();
  current.run(play);
  mocks.session.mockReturnValue({ status: "ready", session: next });
  await view.render(app(next));
  await vi.waitFor(() => expect(current.player).toBeDefined());
  expect(play).not.toHaveBeenCalled();
  current.run(play);
  expect(play).toHaveBeenCalledExactlyOnceWith(current.player);
});
it("keeps file names and late results out of a later session, even on returning to the same pod", async () => {
  const view = await mount(app());
  await vi.waitFor(() => expect(current.player).toBeDefined());
  const adding = current.adding;
  const finished = Promise.withResolvers<void>();
  let cancelled: AbortSignal | undefined;
  const outcome = adding.start([], ["Personal.opus"], async ({ signal, onProgress }) => {
    cancelled = signal;
    onProgress(1, "Private.wav");
    await finished.promise;
    return { added: ["one"], existing: [], failed: [], left: [] };
  });
  expect(current.adding.getState().adding?.name).toBe("Private.wav");
  await view.render(app(me, "ready", 3));
  const visible = current.adding.getState();
  finished.resolve();
  await act(() => outcome);
  expect(visible).toEqual({});
  expect(current.adding.getState()).toEqual({});
  expect(cancelled?.aborted).toBe(true);
});
