// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { createPodScopedFetch, podScopedUrl, refuseRedirects } from "@jeswr/guarded-fetch";
import { parseTask } from "@jeswr/solid-task-model";
import type { Sample } from "@jeswr/suite-insights";
import { ProjectFolderError } from "@/apps/tasks/lib/model/errors";
import { documentUrl, NS, node, Store, serialize } from "@/apps/tasks/lib/model/rdf";
import { TaskStore } from "@/apps/tasks/lib/model/store";
import { mapConcurrent } from "@/lib/parallel";
import type { PodSession } from "@/lib/session/pod-session";

function discoveryFetch(session: PodSession, podFetch: typeof fetch): typeof fetch {
  const projects = new URL("tasks/projects/", session.storageUrl).href;
  const profile = documentUrl(session.webId);
  const profileFetch =
    session.mode === "demo" || podScopedUrl(session.storageUrl, profile)
      ? podFetch
      : refuseRedirects((input, init) =>
          session.publicFetch(input, { ...init, credentials: "omit" }),
        );
  let profilePending = true;

  return async (input, init) => {
    const { url } = new Request(input, init);
    const readProfile = profilePending && url === profile;
    if (readProfile) profilePending = false;
    const response = await (readProfile ? profileFetch : podFetch)(input, init);
    if (![404, 410].includes(response.status) || (!readProfile && url !== projects))
      return response;
    // Strict Tasks discovery can continue with an empty default listing or no profile links.
    void response.body?.cancel().catch(() => {});
    const empty = new Store();
    if (!readProfile) node(projects, empty).types.add(`${NS.LDP}BasicContainer`);
    return new Response(await serialize(empty), { headers: { "content-type": "text/turtle" } });
  };
}

export async function readCompletedTasks(session: PodSession): Promise<Sample[]> {
  const podFetch = createPodScopedFetch(session.storageUrl, {
    fetch: refuseRedirects(session.fetch),
  });
  const options = { storage: session.storageUrl, webId: session.webId };
  const discovery = new TaskStore({ ...options, fetch: discoveryFetch(session, podFetch) });
  // A project whose task folder was changed isn't read until it is repaired in Tasks; the others
  // still count. Any other failure stops the source.
  const projects = await discovery.listProjects(
    (_url, error) => {
      if (!(error instanceof ProjectFolderError)) throw error;
    },
    { strict: true },
  );
  const store = new TaskStore({ ...options, fetch: podFetch });
  const points: Sample[] = [];
  const seen = new Set<string>();
  const lists = await mapConcurrent(projects, async (project) => {
    const container = project.tracker.stateStore;
    return container ? store.listTasks(container, { strict: true }) : [];
  });
  for (const list of lists) {
    for (const item of list) {
      if (seen.has(item.url)) continue;
      seen.add(item.url);
      const task = parseTask(item.url, item.dataset);
      if (task?.state === "closed" && task.endedAt) points.push({ at: task.endedAt, value: 1 });
    }
  }
  return points;
}
