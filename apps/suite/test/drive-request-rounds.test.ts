// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
/**
 * How many times in a row moving one file to Trash waits for the server. Requests that are made
 * together are answered together here, so each round is one wait: the time a deletion takes is
 * about this many times the server's delay, however many requests there are.
 */
import { expect, it } from "vitest";
import { createSolidDriveClient } from "../src/apps/drive/lib/client/client";
import { createFolder, trashItems } from "../src/apps/drive/lib/operations/operations";
import { rdfPod } from "./drive-rdf-pod";
import { aclBody, DRIVE, OWNER, ROOT } from "./drive-wac-pod";

/** Answers requests a round at a time: all that are waiting once nothing new has been asked. */
function inRounds(fetch: typeof globalThis.fetch) {
  const rounds: string[][] = [];
  let waiting: { name: string; answer: () => void }[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const asked: typeof globalThis.fetch = async (input, init) => {
    await new Promise<void>((answer) => {
      const url = input instanceof Request ? input.url : String(input);
      waiting.push({ name: `${init?.method ?? "GET"} ${url}`, answer });
      clearTimeout(timer);
      timer = setTimeout(() => {
        const round = waiting;
        waiting = [];
        rounds.push(round.map(({ name }) => name));
        for (const { answer } of round) answer();
      }, 4);
    });
    return fetch(input, init);
  };
  return { rounds, fetch: asked };
}

it("moving a file to Trash waits for the server a limited number of times", async () => {
  const pod = await rdfPod();
  pod.policies.set(`${ROOT}.policy`, await aclBody(ROOT));
  const paced = inRounds(pod.fetch);
  const client = createSolidDriveClient({ storageUrl: ROOT, fetch: paced.fetch, webId: OWNER });
  const home = `${DRIVE}home/`;
  await createFolder(client, DRIVE, "home");
  for (const name of ["a.txt", "b.txt"])
    await pod.pod.fetch(`${home}${name}`, { method: "PUT", body: name });
  const trash = async (name: string) => {
    const item = await client.stat(`${home}${name}`);
    paced.rounds.length = 0;
    const { failed } = await trashItems(client, DRIVE, [item], { webId: OWNER });
    expect(failed).toEqual([]);
    return [paced.rounds.length, paced.rounds.flat().length] as const;
  };
  // The first deletion also makes the trash.
  const [firstRounds, first] = await trash("a.txt");
  const [nextRounds, next] = await trash("b.txt");
  // Checks that don't depend on each other are made together. One at a time they took 356 and 319
  // rounds, of 389 and 357 requests.
  // Protecting the empty archive and file together, and keeping confirmed private
  // rules, brought those waits to 164 and 136, including the final discovery checks.
  expect(firstRounds, `${first} requests`).toBeLessThanOrEqual(172);
  expect(nextRounds, `${next} requests`).toBeLessThanOrEqual(150);
}, 60_000);
