// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { ensureSample } from "../src/apps/music/demo/sample";
import { loadLibrary, type MusicReadFailure } from "../src/apps/music/lib/data/library";
import { MusicProvider, useMusic } from "../src/apps/music/state/music-context";
import { DEMO_ROOT } from "../src/lib/demo-pod/constants";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, h, mount } from "./drive-ui-dom";
import { openSession, repeatedReads, settled } from "./open-session";

const MUSIC = `${DEMO_ROOT}music/`;

async function open(session: PodSession, counted: Parameters<typeof settled>[0]) {
  let current: ReturnType<typeof useMusic> | undefined;
  function Consumer() {
    current = useMusic();
    return null;
  }
  const view = await mount(h(MusicProvider, { session, children: h(Consumer) }));
  await act(() => settled(counted));
  return { ...view, music: () => current as ReturnType<typeof useMusic> };
}

it("reopens the library in few round trips, reading nothing twice", async () => {
  const { visit } = await openSession();
  await ensureSample(visit().session);
  const { session, counted } = visit();
  const app = await open(session, counted);
  expect(app.music().status).toBe("ready");
  expect(app.music().snapshot?.failures).toEqual([]);
  expect(app.music().snapshot?.library.tracks.length).toBeGreaterThan(0);
  expect(app.music().snapshot?.playlists.length).toBeGreaterThan(0);
  expect(counted.trips.length).toBeLessThanOrEqual(5);
  expect(repeatedReads(counted.trips)).toEqual([]);
  await app.unmount();
});

it("opens a pod with no Music folder", async () => {
  const { visit } = await openSession({ seeded: false });
  const { session, counted } = visit();
  const app = await open({ ...session, mode: "solid", publicFetch: session.fetch }, counted);
  expect(app.music().status).toBe("empty");
  expect(app.music().snapshot?.failures).toEqual([]);
  await app.unmount();
});

it("reads the library in listing order whatever order the answers arrive in", async () => {
  const { visit, hooks } = await openSession();
  const { session } = visit();
  await ensureSample(session);
  const expected = await loadLibrary(session.fetch, DEMO_ROOT);
  let delay = 40;
  const jumbled: typeof fetch = async (input, init) => {
    // Each later request is answered sooner.
    delay = Math.max(0, delay - 4);
    await new Promise((resolve) => setTimeout(resolve, delay));
    return session.fetch(input, init);
  };
  const library = await loadLibrary(jumbled, DEMO_ROOT);
  expect([...library.documents.keys()]).toEqual([...expected.documents.keys()]);
  expect(library.tracks).toEqual(expected.tracks);

  // Failures are reported in listing order too, and without a reporter the first one is thrown.
  hooks.intercept = (method, url) =>
    method === "GET" && (url === `${MUSIC}albums/` || url === `${MUSIC}tracks/`)
      ? new Response(null, { status: url.endsWith("albums/") ? 500 : 503 })
      : undefined;
  const failures: MusicReadFailure[] = [];
  const kept = await loadLibrary(
    jumbled,
    DEMO_ROOT,
    (failure) => failures.push(failure),
    expected.documents,
  );
  expect(failures.map(({ url }) => url)).toEqual([`${MUSIC}albums/`, `${MUSIC}tracks/`]);
  expect(kept.tracks.map(({ id }) => id).sort()).toEqual(
    expected.tracks.map(({ id }) => id).sort(),
  );
  await expect(loadLibrary(jumbled, DEMO_ROOT)).rejects.toMatchObject({ status: 500 });
});
