// AUTHORED-BY Claude Opus 5.6
import type { DemoPod } from "./pod";

/**
 * The demo pod, loaded when someone opens it. Its server and everything it holds are about a
 * megabyte of script that nobody signed in to a pod of their own needs, and the session code on
 * every page refers to it: import it from here, never from `./browser` or `./seed`.
 */
const load = () =>
  import("./browser").catch((cause: unknown) => {
    // As the pod itself answers without a network, so apps show their saved copies.
    throw new TypeError("Demo pod is offline", { cause });
  });

export async function getDemoPod(): Promise<DemoPod> {
  return (await load()).getDemoPod();
}
export async function resetDemoPod(): Promise<void> {
  await (await load()).resetDemoPod();
}
