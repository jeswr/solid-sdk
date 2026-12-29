// AUTHORED-BY Codex GPT-6.1-Sol
import { expect, it } from "vitest";
import { useHomeAccess } from "../src/apps/home/state/use-home-access";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/pod-session";
import { h, mount } from "./drive-ui-dom";

it("counts access across the full demo pod including nested Docs CRDT files", async () => {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(Date.now()) });
  const session: PodSession = {
    mode: "demo",
    webId: DEMO_WEBID,
    displayName: "Alice",
    storageUrl: DEMO_ROOT,
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  let access: ReturnType<typeof useHomeAccess>;
  function Probe() {
    access = useHomeAccess(session, 0);
    return null;
  }
  await mount(h(Probe));
  // NoteNest adds an app grant plus its public Client ID document and logo. The Groups &
  // family seed's public-read groups folder counts once with its contents (sst-5zxj).
  await expect.poll(() => access).toEqual({ apps: 2, people: 1, publicItems: 4 });
});

// AUTHORED-BY Claude Opus 5.6
it("keeps the last answer on screen while the same account is checked again", async () => {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(Date.now()) });
  let fetch = pod.fetch;
  const session: PodSession = {
    mode: "demo",
    webId: DEMO_WEBID,
    displayName: "Alice",
    storageUrl: DEMO_ROOT,
    fetch: (input, init) => fetch(input, init),
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  const seen: ReturnType<typeof useHomeAccess>[] = [];
  function Probe({ version }: { version: number }) {
    seen.push(useHomeAccess(session, version));
    return null;
  }
  const view = await mount(h(Probe, { version: 0 }));
  await expect.poll(() => seen.at(-1)).toMatchObject({ apps: 2 });
  const answer = seen.at(-1);
  fetch = () => new Promise(() => {});
  seen.length = 0;
  await view.render(h(Probe, { version: 1 }));
  expect(new Set(seen)).toEqual(new Set([answer]));
  await view.unmount();
});
