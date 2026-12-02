// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
import { lstat, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, sep } from "node:path";
import { filesUnder } from "./route-manifest.mjs";

/**
 * Next stops an agent-run build once to show an upgrade reminder, and lets the retry through only
 * if the receipt it left under the build directory's cache is still there. Staging rebuilds the
 * stage from scratch, so these are the paths it must leave in place for the retry to continue.
 * Next honours a receipt for five minutes from the start of the stopped build, so the retry gets
 * through only when that build and the restaging took less than that; after a slower build the
 * way through is the Next upgrade the reminder asks for.
 */
const retryReceipts = [".next", "cache", "next-agentic-upgrade-retries"];
export const stageKeep = [retryReceipts, ["browser", ...retryReceipts]];

/** Empties a stage directory, leaving only the given paths (each a list of path segments). */
export async function clearStage(stage, keep = stageKeep) {
  let stat;
  try {
    stat = await lstat(stage);
  } catch (error) {
    if (error?.code === "ENOENT") return;
    throw error;
  }
  // A link or file standing as the stage is removed, never followed or emptied in place.
  if (!stat.isDirectory()) return rm(stage, { recursive: true, force: true });
  const entries = await readdir(stage, { withFileTypes: true });
  for (const entry of entries) {
    const path = join(stage, entry.name);
    const kept = keep.filter((segments) => segments[0] === entry.name);
    // A kept path is only ever a real directory; anything else in its place is removed.
    if (kept.length === 0 || !entry.isDirectory()) await rm(path, { recursive: true, force: true });
    else if (kept.every((segments) => segments.length > 1))
      await clearStage(
        path,
        kept.map((segments) => segments.slice(1)),
      );
  }
}

/** Web server routes never enter the static native build graph. */
export function includeNativeSource(path, root) {
  return !["dev", ".well-known", "api"].some((name) => path === join(root, "src/app", name));
}

/** Native client references must enter the build graph only during staging. */
export async function stageCalendarRoutes(sourceRoot) {
  const calendar = join(sourceRoot, "app/(suite)/calendar");
  await writeFile(
    join(calendar, "page.tsx"),
    `// AUTHORED-BY Codex GPT-6.1-Sol
import { Suspense } from "react";
import { NativeCalendarIndex } from "@/apps/calendar/components/native-route";
export default function Page() {
  return <Suspense><NativeCalendarIndex /></Suspense>;
}
`,
  );
  await writeFile(
    join(calendar, "[view]/page.tsx"),
    `// AUTHORED-BY Codex GPT-6.1-Sol
import { LoadingSkeleton } from "@jeswr/suite-ui";
import { Suspense } from "react";
import { NativeCalendarView } from "@/apps/calendar/components/native-route";
export const dynamicParams = false;
export function generateStaticParams() { return [{ view: "__" }]; }
export default function Page() {
  return <Suspense fallback={<LoadingSkeleton preset="grid" />}><NativeCalendarView /></Suspense>;
}
`,
  );
}

/**
 * Next writes every route's full RSC payload twice: `index.txt`, which client navigation fetches
 * in an `output: "export"` build, and an identical `__next._full.txt`, which only a Next server
 * reads. The static-export client never requests the `/_full` segment, so the bundled native
 * export keeps one copy. Refuses to prune if a copy differs or the client starts naming `/_full`.
 */
export async function pruneFullPayloads(exportDir) {
  const files = await filesUnder(exportDir);
  for (const path of files) {
    if (!path.endsWith(".js") || !path.includes(`${sep}_next${sep}`)) continue;
    if ((await readFile(path, "utf8")).includes('"/_full"'))
      throw new Error(`Client requests the /_full segment: ${path}`);
  }
  // Check every copy before deleting any, so a refusal leaves the export untouched.
  const pruned = [];
  for (const path of files) {
    if (basename(path) !== "__next._full.txt") continue;
    const full = await readFile(path);
    const index = await readFile(join(dirname(path), "index.txt")).catch(() => null);
    if (!index?.equals(full)) throw new Error(`Full payload differs from index.txt: ${path}`);
    pruned.push([path, full.length]);
  }
  let bytes = 0;
  for (const [path, size] of pruned) {
    await rm(path);
    bytes += size;
  }
  return bytes;
}
