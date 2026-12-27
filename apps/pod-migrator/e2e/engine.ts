// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { reportItem } from "@jeswr/pod-access";

const root = "https://storage.inrupt.com/5f8a2c1e-0b7d-4e7a-9a35-1f2f0c6d9b10/";
const target = "https://alice.solidcommunity.net/";
const files: [path: string, count: number, size: number][] = [
  ["contacts/person-", 24, 1400],
  ["documents/note-", 58, 3200],
  ["photos/summer/photo-", 12, 2_400_000],
  ["photos/photo-", 21, 1_900_000],
];
const item = (path: string, size?: number) => ({
  sourceUrl: root + path,
  targetUrl: target + path,
  kind: size === undefined ? "container" : "resource",
  ...(size === undefined ? {} : { size }),
});
const resources = [
  ...["", "contacts/", "documents/", "photos/", "photos/summer/", "public/", "settings/"].map(
    (path) => item(path),
  ),
  { ...item("inbox/"), targetUrl: `${target}inbox-from-old-pod/` },
  ...files.flatMap(([path, count, size]) =>
    Array.from({ length: count }, (_, index) => item(`${path}${index + 1}`, size)),
  ),
  item("photos/film.mp4", 38_000_000),
  { ...item("README", 900), besideUrl: `${target}README-from-old-pod` },
];
const moving = resources.filter((entry) => entry.kind === "resource");

// Deterministic, inert screenshot engine; never included in production builds.
export function createPodHttp({ root, fetch }: { root: string; fetch: typeof globalThis.fetch }) {
  return { root, get: (url: string) => fetch(url) };
}

export async function planMigration({ onProgress }: { onProgress?: (progress: unknown) => void }) {
  onProgress?.({ phase: "plan", done: 128, total: 128 });
  return {
    sourceSystem: "acp",
    targetSystem: "wac",
    resources,
    agents: ["https://id.inrupt.com/alice", "https://id.inrupt.com/bob"],
    stats: {
      containers: resources.length - moving.length,
      resources: moving.length,
      bytes: moving.reduce((sum, entry) => sum + (entry.size ?? 0), 0),
      aclDocuments: 24,
    },
    // The engine's own wording and quantities, so the screens show what a real plan looks like.
    report: [
      reportItem(
        "protected-target",
        root,
        "The target root and target WebID document are protected. Root merging preserves existing member controls and requires a safety proof.",
        ["skip", "merge", "abort"],
      ),
      ...["contacts/", "public/", "settings/"].map((path) => ({
        ...reportItem("target-exists", root + path, "This target path already exists.", [
          "per-resource",
          "skip",
          "abort",
        ]),
        ...(path === "public/" ? { widerFolder: true } : {}),
      })),
      reportItem("target-exists", `${root}README`, "A different file is at this path.", [
        "per-resource",
        "skip",
        "overwrite",
        "abort",
      ]),
      reportItem(
        "target-exists",
        `${root}inbox/`,
        `${target}inbox/ would let other people do more with this folder than before.`,
        ["acknowledge"],
        "moved",
      ),
      {
        ...reportItem(
          "condition-unsupported",
          `${root}documents/`,
          "The rule applies only through one app, which Web Access Control cannot express.",
          ["skip", "abort"],
          "0",
          "@prefix acp: <http://www.w3.org/ns/solid/acp#>. <#m> acp:client <https://app.example/id>.",
        ),
      },
      reportItem(
        "source-owner-dropped",
        root,
        "https://id.inrupt.com/alice gets no access of its own.",
        ["acknowledge"],
      ),
    ],
  };
}

export function finalizePlan(plan: unknown, resolutions: unknown) {
  return { plan, resolutions };
}

export const finalizePlanInSteps = finalizePlan;

export async function executeMigration(
  _plan: unknown,
  { onProgress, signal }: { onProgress?: (progress: unknown) => void; signal?: AbortSignal },
) {
  onProgress?.({
    phase: "copy",
    done: 42,
    total: moving.length,
    current: `${target}documents/note-42`,
  });
  await new Promise<void>((resolve) => {
    const finish = () => {
      window.removeEventListener("finish-fixture-migration", finish);
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    window.addEventListener("finish-fixture-migration", finish);
    signal?.addEventListener("abort", finish, { once: true });
    if (signal?.aborted) finish();
  });
  const arrived = moving.map((entry) => entry.targetUrl);
  const full = new URLSearchParams(location.search).has("full");
  return {
    copied: full ? arrived.slice(0, 84) : arrived,
    skipped: full
      ? moving.slice(85).map((entry) => ({
          url: entry.sourceUrl,
          reason: entry.sourceUrl.endsWith(".mp4")
            ? "It is too big for the room that is left, or for the new service"
            : "The new pod is full",
        }))
      : [{ url: `${root}settings/`, reason: "It is already in the new pod" }],
    failed: full ? [{ url: arrived[84], error: "Pod request failed (413)" }] : [],
    ...(full ? { stopped: "quota" } : { oldLinks: [`${target}documents/note-7`] }),
    aclWritten: [`${target}documents/.acl`],
    verified: !full && !signal?.aborted,
    cancelled: signal?.aborted ?? false,
    log: [{ at: "2026-10-27T12:00:00Z", level: "info", message: "Completed screenshot fixture." }],
  };
}
