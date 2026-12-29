// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { openPublishRepository } from "@jeswr/solid-publish";
import { toast } from "@jeswr/suite-ui";
import { lendFirstLoad } from "@/lib/lend-first-load";
import type { PodSession } from "@/lib/session/pod-session";
import { ensureSample } from "../../demo/sample";

export async function connectPublish(
  session: PodSession,
  onWarning: (message: string) => void = (message) => toast.warning(message),
) {
  const opened = await openPublishRepository(session.fetch, session.storageUrl, session.webId, {
    protocol: "solid",
    keepVersions: true,
    onWarning,
  });
  const { store: repository, take } = lendFirstLoad(opened, "listSites");
  await ensureSample(session, repository);
  // The demo's sample check has just listed the sites; the workspace's first load reuses it.
  return { ...opened, listSites: take };
}
