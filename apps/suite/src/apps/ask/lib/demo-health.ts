// AUTHORED-BY Claude Opus 5.6
/**
 * Health fills its part of the demo pod when it is first opened. Ask and the demo agent answer
 * about it too, so they have it filled first, and then never say that nothing is there.
 */
import type { PodSession } from "../../../lib/session/pod-session";

export async function fillDemoHealth(session: PodSession): Promise<void> {
  if (session.mode !== "demo") return;
  try {
    const { ensureSample } = await import("../../health/demo/sample");
    await ensureSample(session);
  } catch {
    // Everything else in the pod can still be answered about.
  }
}
