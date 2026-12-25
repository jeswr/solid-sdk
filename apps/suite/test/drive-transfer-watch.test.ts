// AUTHORED-BY Claude Opus 5.6
/** Following a folder's copy or move, and stopping it before anything has been removed. */
import { expect, it } from "vitest";
import { createSolidDriveClient } from "../src/apps/drive/lib/client/client";
import { DRIVE, OWNER, PRIVATE, ROOT, wacPod } from "./drive-wac-pod";

const TO = `${DRIVE}moved/`;
async function setup() {
  const f = await wacPod();
  for (const name of ["a", "b"])
    await f.pod.fetch(`${PRIVATE}${name}`, { method: "PUT", body: name });
  const client = createSolidDriveClient({ storageUrl: ROOT, fetch: f.fetch, webId: OWNER });
  const seen: string[] = [];
  const stop = new AbortController();
  const watch = (at?: string) => ({
    signal: stop.signal,
    onProgress: ({ done, total, removing }: Record<string, unknown>) => {
      const step = removing ? "removing" : `${done}/${total}`;
      if (seen.at(-1) !== step) seen.push(step);
      if (step === at) stop.abort();
    },
  });
  return { f, client, seen, watch };
}
const run = {
  copy: { kind: "preserve-source" },
  move: { kind: "confirm-move" },
} as const;

it.each(["copy", "move"] as const)("a folder's %s counts its items", async (method) => {
  const { client, seen, watch, f } = await setup();
  if (method === "copy") await client.copy(PRIVATE, TO, run.copy, { watch: watch() });
  else await client.move(PRIVATE, TO, run.move, { watch: watch() });
  expect(seen).toEqual([
    "0/4",
    "1/4",
    "2/4",
    "3/4",
    "4/4",
    ...(method === "move" ? ["removing"] : []),
  ]);
  expect(f.pod.has(`${TO}secret`)).toBe(true);
});

it.each([
  ["copy", "2/4"],
  ["move", "2/4"],
  ["move", "4/4"],
] as const)("stopping a %s at %s takes away what was copied and keeps every original", async (method, at) => {
  const { client, watch, f } = await setup();
  await expect(
    method === "copy"
      ? client.copy(PRIVATE, TO, run.copy, { watch: watch(at) })
      : client.move(PRIVATE, TO, run.move, { watch: watch(at) }),
  ).rejects.toMatchObject({ name: "AbortError" });
  for (const name of ["", "a", "b", "secret"]) {
    expect(f.pod.has(`${TO}${name}`)).toBe(false);
    expect(f.pod.has(`${PRIVATE}${name}`)).toBe(true);
  }
});

it("is too late to stop once originals are being removed", async () => {
  const { client, watch, f } = await setup();
  await client.move(PRIVATE, TO, run.move, { watch: watch("removing") });
  expect(f.pod.has(`${TO}secret`)).toBe(true);
  expect(f.pod.has(PRIVATE)).toBe(false);
});
