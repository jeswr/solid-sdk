// AUTHORED-BY Claude Opus 5.6
/** Finding the access rules in force asks for every level at once, but judges as if one by one. */
import { expect, it, vi } from "vitest";
import { hasOwnAccess, ownerAudience } from "../src/context-access.js";
import { everydayPod, OWNER, ROOT, url } from "./everyday-pod.js";

const ITEM = "notes/deep/er/a.ttl";

it("takes a few round trips however deep the item is", async () => {
  const pod = await everydayPod();
  let waiting = 0;
  let rounds = 0;
  const slowly = <A extends unknown[], T>(act: (...args: A) => Promise<T>) =>
    vi.fn(async (...args: A) => {
      if (waiting++ === 0) rounds++;
      await new Promise((resolve) => setTimeout(resolve, 5));
      waiting--;
      return act(...args);
    });
  const port = {
    ...pod.port,
    head: slowly(pod.port.head as NonNullable<typeof pod.port.head>),
    read: slowly(pod.port.read),
  };
  expect(await ownerAudience(port, url(ITEM), OWNER)).toBe("private");
  expect(rounds).toBeLessThanOrEqual(3);
  expect(port.head).toHaveBeenCalledTimes(5);
});

it("the nearest rules win, and a level above them may fail unheard", async () => {
  const pod = await everydayPod();
  await pod.share("notes/deep/", "https://bob.example/card#me");
  const port = {
    ...pod.port,
    head: async (target: string) => {
      if (target === ROOT || target === url("notes/")) throw new Error("HTTP 500");
      return (await pod.port.head?.(target)) ?? {};
    },
  };
  expect(await ownerAudience(port, url(ITEM), OWNER)).toBe("shared");
  expect(await hasOwnAccess(port, url(ITEM))).toBe(false);
});

it("a level below that can't be judged is never skipped for one above", async () => {
  const pod = await everydayPod();
  const answering = (level: string, answer: object) => ({
    ...pod.port,
    head: async (target: string) =>
      target === url(level) ? answer : ((await pod.port.head?.(target)) ?? {}),
  });
  for (const answer of [
    {},
    { aclError: true },
    { acr: [url("notes/.acr")] },
    { acl: "https://evil.example/.acl" },
  ])
    expect(await ownerAudience(answering("notes/", answer), url(ITEM), OWNER)).toBe("unverifiable");
  const reading = {
    ...pod.port,
    read: async (target: string, ...rest: []) => {
      if (target === url("notes/.acl")) throw new Error("HTTP 500");
      return pod.port.read(target, ...rest);
    },
  };
  expect(await ownerAudience(reading, url(ITEM), OWNER)).toBe("unverifiable");
});

it("asks nothing of an address outside the pod", async () => {
  const pod = await everydayPod();
  const read = vi.fn(pod.port.read);
  const head = vi.fn(async (target: string) =>
    target === url("notes/")
      ? { acl: "https://evil.example/.acl", auxiliaryResources: [] }
      : ((await pod.port.head?.(target)) ?? {}),
  );
  await ownerAudience({ ...pod.port, read, head }, url(ITEM), OWNER);
  for (const [target] of [...read.mock.calls, ...head.mock.calls])
    expect(target.startsWith(ROOT)).toBe(true);
});
