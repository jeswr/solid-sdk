// AUTHORED-BY Claude Opus 5.6
// A refusal used to be shown as a lost connection, with a "Try again" that could never help.
import { expect, it, vi } from "vitest";
import { PhotosProvider, usePhotos } from "../src/apps/photos/state/photos-context";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, h, mount } from "./drive-ui-dom";

vi.mock("@jeswr/suite-ui", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));

const ROOT = "https://refused.example/";

it.each([
  [403, "forbidden"],
  [401, "reauth"],
])("says why the library can't be read when the storage answers %i", async (status, failure) => {
  const session: PodSession = {
    mode: "solid",
    webId: `${ROOT}profile#me`,
    storageUrl: ROOT,
    displayName: "Me",
    fetch: async () => new Response(null, { status }),
    publicFetch: async () => new Response(null, { status }),
    subscribe: () => () => {},
  };
  let state!: ReturnType<typeof usePhotos>;
  function Probe() {
    state = usePhotos();
    return null;
  }
  await mount(h(PhotosProvider, { session, keep: false, children: h(Probe) }));
  await act(async () => {
    await vi.waitFor(() => expect(state.status).toBe("error"));
  });
  expect(state.failure).toBe(failure);
});
