// AUTHORED-BY Claude Opus 5.6
import type { PodSession } from "@/lib/session/pod-session";
import { seedHealth } from "../sources/adapters/health";
import { seedMoney } from "../sources/adapters/money";
import { seedMusic } from "../sources/adapters/music";

/**
 * Insights has no records of its own. In the demo, someone may open it before the apps it reads,
 * so each app's own sample is put in place first. Real sessions are never written to.
 */
export async function ensureSample(session: PodSession, now = new Date()): Promise<void> {
  if (session.mode !== "demo") return;
  await Promise.all([seedHealth(session, now), seedMoney(session, now), seedMusic(session, now)]);
}
