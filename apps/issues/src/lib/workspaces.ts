import { fetchRdf } from "@jeswr/fetch-rdf";
import { ContainerDataset } from "@solid/object";
import { DataFactory } from "n3";
import { Repository } from "./repository";
import { trackerDocumentUrl } from "./profile";
import { registerTracker, resolveTrackersFromTypeIndex } from "./type-index";

/**
 * Workspaces: multiple projects per pod (Jira "projects" / Monday "boards").
 * Each project is a self-contained tracker — config, `issues/`, `attachments/`
 * — in its own container under `issue-tracker/<slug>/`, so per-project sharing
 * falls out of the existing container ACLs. The original
 * `issue-tracker/tracker.ttl` remains the default project. Discovery is the
 * public type index: one `wf:Tracker` registration per project.
 */

/** URI-safe kebab slug — never `:` (breaks ACL matching on some servers). */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "") // diacritics left over from NFKD
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Where a named project's tracker config lives under a pod root. */
export function projectTrackerUrl(storageUrl: string, slug: string): string {
  return new URL(`issue-tracker/${slug}/tracker.ttl`, storageUrl).toString();
}

/** Folders of the default tracker itself, which sit beside the projects. */
const TRACKER_FOLDERS = new Set(["issues", "activity", "attachments"]);

/**
 * Projects found by looking in the storage. The type index can miss them: it may belong to
 * another storage of the same person, where this app's sign-in is not sent.
 */
async function projectsInStorage(storageUrl: string, fetchImpl?: typeof fetch): Promise<string[]> {
  const folder = new URL("issue-tracker/", storageUrl).href;
  try {
    const { dataset } = await fetchRdf(folder, {
      headers: { "cache-control": "no-cache" },
      ...(fetchImpl ? { fetch: fetchImpl } : {}),
    });
    const found: string[] = [];
    for (const { id } of new ContainerDataset(dataset, DataFactory).container?.contains ?? []) {
      const slug = id.startsWith(folder) ? id.slice(folder.length, -1) : "";
      if (id.endsWith("/") && slug === slugify(slug) && slug && !TRACKER_FOLDERS.has(slug)) {
        found.push(projectTrackerUrl(storageUrl, slug));
      }
    }
    // A folder without a tracker in it is left over from something else.
    const exists = await Promise.all(
      found.map((url) =>
        new Repository(url, fetchImpl).loadTracker().then(
          (tracker) => tracker.exists,
          () => true,
        ),
      ),
    );
    return found.filter((_, index) => exists[index]).sort();
  } catch {
    return [];
  }
}

/**
 * The user's own projects: the default tracker first, then every type-index
 * registration under this storage and every project folder in it (deduped).
 * Registrations elsewhere are other people's trackers, not projects of this pod.
 */
export async function listProjects(
  webId: string,
  storageUrl: string,
  fetchImpl?: typeof fetch,
): Promise<string[]> {
  const [registered, stored] = await Promise.all([
    resolveTrackersFromTypeIndex(webId, fetchImpl),
    projectsInStorage(storageUrl, fetchImpl),
  ]);
  const own = registered.filter((u) => u.startsWith(storageUrl));
  return [...new Set([trackerDocumentUrl(storageUrl), ...own, ...stored])];
}

/**
 * Create a project named `name`: write its tracker config and register it in
 * the public type index. Throws when the slug is taken or empty; registration
 * is best-effort (discovery is a convenience), creation is not.
 */
export async function createProject(
  webId: string,
  storageUrl: string,
  name: string,
  fetchImpl?: typeof fetch,
): Promise<string> {
  const title = name.trim();
  const slug = slugify(title);
  if (!slug) throw new Error("Please give the project a name.");
  const trackerUrl = projectTrackerUrl(storageUrl, slug);

  const repo = new Repository(trackerUrl, fetchImpl);
  const { exists } = await repo.loadTracker();
  if (exists) throw new Error(`A project named "${title}" already exists.`);
  await repo.ensureTracker(title);

  await registerTracker(webId, storageUrl, trackerUrl, fetchImpl);
  return trackerUrl;
}
