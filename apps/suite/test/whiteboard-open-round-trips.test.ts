// AUTHORED-BY Claude Opus 5.6
import { StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { expect, it, vi } from "vitest";
import { seedSamples } from "../src/apps/whiteboard/demo/sample";
import { openWhiteboards, prepareWhiteboards } from "../src/apps/whiteboard/lib/repository";
import { lendFirstLoad } from "../src/lib/lend-first-load";
import type { PodSession } from "../src/lib/session/pod-session";
import { countedPod, repeatedReads } from "./open-round-trips";

/** The steps of the Boards effect, up to the listing it shows. */
async function open(session: PodSession) {
  const repository = await openWhiteboards(session);
  const { store, take } = lendFirstLoad(repository, "list");
  if (session.mode === "demo") await seedSamples(store, session.fetch);
  return { repository, boards: await take() };
}

it.each([
  ["demo"],
  ["solid"],
] as const)("reopens %s boards in a few round trips, reading each file once", async (mode) => {
  const { counted, session } = await countedPod();
  const first = await open(session());
  expect(first.boards).toHaveLength(2);
  await first.repository.registered;
  expect(first.repository.registration).toEqual({ state: "registered" });

  counted.reset();
  const { boards, repository } = await open(session(mode));
  const trips = [...counted.trips];
  expect(boards.map(({ title }) => title)).toEqual(["Autumn workshop", "Community garden"]);
  // Storage discovery, four more on a fresh page, is remembered from the first opening.
  expect(trips.length).toBeLessThanOrEqual(7);
  // The seventh already belongs to the registration, which confirms the index afresh.
  expect(repeatedReads(trips.slice(0, 5))).toEqual([]);
  await repository.registered;
  expect(repository.registration).toEqual({ state: "registered" });
});

it("reads boards several at once, and lists the unreadable ones in folder order", async () => {
  const storage = createMemoryStorage({ protocol: "solid", root: "https://pod.example/" });
  const repository = await prepareWhiteboards(storage, undefined);
  for (let index = 0; index < 12; index++) await repository.create(`Board ${10 + index}`);
  const listed: string[] = [];
  for await (const { url } of storage.listAll(repository.container))
    if (url.endsWith(".ttl")) listed.push(url);
  const broken = [listed[1], listed[9]];
  const original = storage.read.bind(storage);
  let active = 0;
  let most = 0;
  vi.spyOn(storage, "read").mockImplementation(async (url, options) => {
    most = Math.max(most, ++active);
    await new Promise((resolve) => setTimeout(resolve, 1));
    active--;
    if (broken.includes(url)) throw new StorageError("server", { url, method: "GET" });
    return original(url, options);
  });
  expect(await repository.list()).toHaveLength(10);
  expect(repository.unreadable).toEqual(broken);
  expect(most).toBe(8);
});

it("reports a registration that fails after the boards have opened", async () => {
  const storage = createMemoryStorage({ protocol: "solid", root: "https://pod.example/" });
  let fail!: (error: Error) => void;
  const index = {
    find: vi.fn(async () => []),
    register: vi.fn(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject;
        }),
    ),
  } as unknown as Parameters<typeof prepareWhiteboards>[1];
  const repository = await prepareWhiteboards(storage, index, { deferRegistration: true });
  expect(repository.registration).toEqual({ state: "pending" });
  expect(await repository.list()).toEqual([]);
  fail(new StorageError("forbidden", { url: storage.root, method: "PUT" }));
  await repository.registered;
  expect(repository.registration).toEqual({ state: "failed", reason: "forbidden" });
});

it("keeps the LWS hint for new boards, which needs no request", async () => {
  const storage = createMemoryStorage({ protocol: "lws", root: "https://pod.example/" });
  const hint = { links: [{ rel: "type", target: "https://example.org/Board" }] };
  const index = {
    find: vi.fn(async () => []),
    register: vi.fn(async () => hint),
  } as unknown as Parameters<typeof prepareWhiteboards>[1];
  const repository = await prepareWhiteboards(storage, index, { deferRegistration: true });
  const create = vi.spyOn(storage, "create");
  await repository.create("Hinted");
  expect(repository.registration).toEqual({ state: "registered" });
  expect(create.mock.calls[1]?.[2]).toMatchObject(hint);
});
