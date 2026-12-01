// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, sep } from "node:path";
import { filesUnder } from "./route-manifest.mjs";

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
