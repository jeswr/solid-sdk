// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// A refusal used to be shown as a lost connection, with a "Try again" that could never help.
import { toast } from "@jeswr/suite-ui";
import { expect, it, vi } from "vitest";
import { PhotosProvider, usePhotos } from "../src/apps/photos/state/photos-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, h, mount } from "./drive-ui-dom";

vi.mock("@jeswr/suite-ui", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));

const ROOT = "https://refused.example/";

it.each([
  [403, "forbidden"],
  [401, "reauth"],
  [500, "unreachable"],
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

it("classifies a refusal before the demo opens, retries and keeps the last view on a later refusal", async () => {
  const pod = createDemoPod({ root: ROOT });
  await pod.fetch(`${ROOT}photos/`, { method: "PUT", headers: { "content-type": "text/turtle" } });
  let denied = true;
  const fetch = vi.fn<typeof globalThis.fetch>((input, init) =>
    denied ? Promise.resolve(new Response(null, { status: 403 })) : pod.fetch(input, init),
  );
  const session: PodSession = {
    mode: "demo",
    webId: `${ROOT}profile#me`,
    storageUrl: ROOT,
    displayName: "Me",
    fetch,
    reset: async () => {},
    subscribe: () => () => {},
  };
  let state!: ReturnType<typeof usePhotos>;
  function Probe() {
    state = usePhotos();
    return null;
  }
  await mount(h(PhotosProvider, { session, keep: false, children: h(Probe) }));
  await act(() => vi.dynamicImportSettled());
  expect(state.status).toBe("error");
  expect(state.failure).toBe("forbidden");
  denied = false;
  await act(() => state.refresh());
  expect(state.status).toBe("empty");
  expect(fetch.mock.calls.filter(([url]) => String(url) === `${ROOT}photos/`)).toHaveLength(2);
  denied = true;
  await act(() => state.refresh());
  expect(state.status).toBe("empty");
  expect(toast.error).toHaveBeenCalledWith(
    "You don't have access to refresh your photos. You're seeing them as they were.",
    expect.objectContaining({ action: expect.objectContaining({ label: "Try again" }) }),
  );
});
