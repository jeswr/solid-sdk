// AUTHORED-BY Codex GPT-6
import { reportItem } from "@jeswr/pod-access";

const root = "https://alice.solidcommunity.net/";

// Deterministic, inert screenshot engine; never included in production builds.
export function createPodHttp({ root }: { root: string }) {
  return { root };
}

export async function planMigration({ onProgress }: { onProgress?: (progress: unknown) => void }) {
  onProgress?.({ phase: "plan", done: 128, total: 128 });
  return {
    sourceSystem: "wac",
    targetSystem: "acp",
    resources: [],
    stats: { containers: 12, resources: 116, bytes: 2841024, aclDocuments: 24 },
    // The engine's own wording and quantities, so the screens show what a real plan looks like.
    report: [
      reportItem(
        "protected-target",
        root,
        "The target root and target WebID document are protected. Root merging preserves existing member controls and requires a safety proof.",
        ["skip", "merge", "abort"],
      ),
      ...["contacts/", "profile/", "settings/"].map((path) =>
        reportItem("target-exists", root + path, "This target path already exists.", [
          "per-resource",
          "skip",
          "abort",
        ]),
      ),
      {
        ...reportItem(
          "group-unsupported",
          `${root}shared/`,
          "ACP has no WAC groups. Publicly readable current members: https://bob.example/#me.",
          ["skip", "expand", "abort"],
          "0",
          "@prefix acl: <http://www.w3.org/ns/auth/acl#>. <#friends> acl:mode acl:Read.",
        ),
        group: { url: `${root}groups#friends`, members: ["https://bob.example/#me"] },
      },
      ...Array.from({ length: 128 }, (_, index) =>
        reportItem(
          "source-owner-kept",
          `${root}documents/note-${index}.ttl`,
          "The source owner's WebID is kept verbatim.",
          ["acknowledge"],
        ),
      ),
    ],
  };
}

export function finalizePlan(plan: unknown, resolutions: unknown) {
  return { plan, resolutions };
}

export async function executeMigration(
  _plan: unknown,
  { onProgress, signal }: { onProgress?: (progress: unknown) => void; signal?: AbortSignal },
) {
  onProgress?.({
    phase: "copy",
    done: 42,
    total: 116,
    current: "https://storage.example/pods/alice/documents/notes.ttl",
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
  return {
    copied: ["https://storage.example/pods/alice/documents/notes.ttl"],
    skipped: [
      {
        url: "https://alice.solidcommunity.net/profile/card",
        reason: "Destination profile protected",
      },
    ],
    failed: [],
    aclWritten: ["https://storage.example/pods/alice/documents/notes.ttl.acr"],
    verified: !signal?.aborted,
    cancelled: signal?.aborted ?? false,
    log: [{ at: "2026-10-27T12:00:00Z", level: "info", message: "Completed screenshot fixture." }],
  };
}
