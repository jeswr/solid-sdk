// AUTHORED-BY Claude Fable 5.2
// The provider must hand uploads the owner-only check through the short-lived cache (Photos N12):
// the upload panel uploads each file as its own batch, so without it every file re-walks the
// destination containers.
import { expect, it, vi } from "vitest";
import { VERIFIED_DESTINATION_TTL_MS } from "../src/apps/photos/lib/data/private-destination";
import { PhotosProvider, usePhotos } from "../src/apps/photos/state/photos-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, h, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  /** The session's real check, replaced by a counter. */
  guard: vi.fn(async (_container: string, _options?: { created?: boolean }) => true),
  guards: vi.fn(),
  uploads: vi.fn(),
}));
vi.mock("@jeswr/suite-ui", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock("../src/apps/photos/lib/data/private-destination", async (original) => ({
  ...(await original<typeof import("../src/apps/photos/lib/data/private-destination")>()),
  destinationGuard: (session: unknown) => {
    mocks.guards(session);
    return mocks.guard;
  },
}));
vi.mock("../src/apps/photos/lib/data/upload", async (original) => ({
  ...(await original<typeof import("../src/apps/photos/lib/data/upload")>()),
  // One batch per file, as the real upload: ask for each destination container, write nothing.
  uploadFiles: async (
    io: { root: string },
    files: readonly { name: string }[],
    options: { verifyDestination: (container: string) => Promise<boolean>; id: () => string },
  ) => {
    // The demo sample seeds through the same function: it is not what this test measures.
    if (!files.every((file) => file.name.endsWith(".png")))
      return [{ ok: false, error: new Error("Not seeded in this test"), id: options.id() }];
    mocks.uploads(files.map((file) => file.name));
    for (const folder of ["originals/", "thumbnails/", "metadata/"])
      await options.verifyDestination(`${io.root}${folder}`);
    return [{ ok: false, error: new Error("Stopped by the test"), id: options.id() }];
  },
}));

const ROOT = "https://destination.demo.pod/";

it("checks each destination container once for a run of per-file uploads", async () => {
  const pod = createDemoPod({ root: ROOT });
  const session: PodSession = {
    mode: "demo",
    webId: `${ROOT}profile#me`,
    storageUrl: ROOT,
    displayName: "Me",
    fetch: pod.fetch,
    subscribe: () => () => {},
    reset: async () => {},
  };
  let state!: ReturnType<typeof usePhotos>;
  function Probe() {
    state = usePhotos();
    return null;
  }
  await mount(h(PhotosProvider, { session, children: h(Probe) }));
  await act(async () => {
    await state.refresh();
  });
  const file = (name: string) => new File(["pixels"], name, { type: "image/png" });
  await act(async () => {
    state.upload([file("one.png"), file("two.png"), file("three.png")], false);
    await vi.waitFor(() =>
      expect(state.uploads.items.map(({ status }) => status)).toEqual(Array(3).fill("failed")),
    );
  });
  expect(mocks.uploads.mock.calls).toEqual([[["one.png"]], [["two.png"]], [["three.png"]]]);
  // The check is the session's own guard, and the window is the documented one.
  expect(mocks.guards).toHaveBeenCalledWith(session);
  expect(VERIFIED_DESTINATION_TTL_MS).toBe(30_000);
  // Three files, three containers: nine questions, three walks.
  // The demo sample also asks about the folders that it creates; those are not uploads.
  const walks = mocks.guard.mock.calls.filter(([, options]) => !options?.created);
  expect(walks).toHaveLength(3);
  expect(new Set(walks.map(([container]) => container)).size).toBe(3);
});
