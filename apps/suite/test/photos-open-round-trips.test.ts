// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { ensureSample } from "../src/apps/photos/demo/sample";
import { listLibrary } from "../src/apps/photos/lib/data/library";
import { photoDataStorage } from "../src/apps/photos/lib/data/storage";
import { PhotosProvider, usePhotos } from "../src/apps/photos/state/photos-context";
import { DEMO_ROOT } from "../src/lib/demo-pod/constants";
import { act, h, mount } from "./drive-ui-dom";
import { openSession, repeatedReads, settled } from "./open-session";

it("reopens the library in few round trips, reading nothing twice", async () => {
  const { visit } = await openSession();
  await ensureSample(visit().session);
  const { session, counted } = visit();
  let photos: ReturnType<typeof usePhotos> | undefined;
  function Consumer() {
    photos = usePhotos();
    return null;
  }
  const app = await mount(h(PhotosProvider, { session, children: h(Consumer) }));
  await act(() => settled(counted));
  expect(photos?.status).toBe("ready");
  expect(photos?.photos).toHaveLength(13);
  expect(photos?.albums.length).toBeGreaterThan(0);
  expect(counted.trips.length).toBeLessThanOrEqual(4);
  expect(repeatedReads(counted.trips)).toEqual([]);
  await app.unmount();
});

it("shows the user's own folder failure before one in the imported photos", async () => {
  const { visit, hooks } = await openSession();
  const { session } = visit();
  await ensureSample(session);
  const io = photoDataStorage(session.fetch, session.storageUrl, {
    verifyDestination: async () => true,
  });
  hooks.intercept = (_method, url) =>
    url.startsWith(`${DEMO_ROOT}integrations/`) ? new Response(null, { status: 500 }) : undefined;
  const { items, failures } = await listLibrary(io);
  expect(items).toHaveLength(13);
  expect(failures).toEqual([
    expect.objectContaining({ error: expect.objectContaining({ status: 500 }) }),
  ]);
  hooks.intercept = (_method, url) =>
    new Response(null, { status: url.startsWith(`${DEMO_ROOT}integrations/`) ? 500 : 403 });
  await expect(listLibrary(io)).rejects.toMatchObject({ status: 403 });
});
