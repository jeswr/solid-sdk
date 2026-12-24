// AUTHORED-BY Claude Opus 5.6
import type { DemoPod } from "./pod";

/**
 * The demo pod, loaded when someone opens it. Its server and everything it holds are about a
 * megabyte of script that nobody signed in to a pod of their own needs, and the session code on
 * every page refers to it: import it from here, never from `./browser` or `./seed`.
 */
const load = () => import("./browser");

export async function getDemoPod(): Promise<DemoPod> {
  return (await load()).getDemoPod();
}
export async function resetDemoPod(): Promise<void> {
  await (await load()).resetDemoPod();
}
