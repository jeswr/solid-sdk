// AUTHORED-BY Claude Opus 5.6
/**
 * Health, Recipes and Music fill their part of the demo pod when they are first opened. Ask and the
 * demo agent answer about it too, so they have it filled first, and then never say that nothing is
 * there.
 */
import type { PodSession } from "../../../lib/session/pod-session";

const SAMPLES: readonly ((session: PodSession) => Promise<void>)[] = [
  async (session) => {
    const { ensureSample } = await import("../../health/demo/sample");
    await ensureSample(session);
  },
  async (session) => {
    const [{ openRecipeStore }, { ensureSample }] = await Promise.all([
      import("@jeswr/solid-recipe"),
      import("../../recipes/demo/sample"),
    ]);
    // As Recipes opens it.
    await ensureSample(
      session,
      await openRecipeStore({ ...session, deferRegistration: true, protocol: "solid" }),
    );
  },
  async (session) => {
    const { ensureSample } = await import("../../music/demo/sample");
    await ensureSample(session);
  },
];

export async function fillDemoSamples(session: PodSession): Promise<void> {
  if (session.mode !== "demo") return;
  // Without one of them, everything else in the pod can still be answered about.
  await Promise.allSettled(SAMPLES.map((fill) => fill(session)));
}
