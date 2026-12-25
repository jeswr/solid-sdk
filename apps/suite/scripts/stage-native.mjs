// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
import { createHash } from "node:crypto";
import { lstat, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, sep } from "node:path";
import { pathToFileURL } from "node:url";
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
 * Leaves Chat out: its addresses stay, because links and notifications can name a conversation,
 * but every one shows a page that opens the web suite, and Chat's screens are not in the bundle.
 */
export async function stageWithoutChat(sourceRoot) {
  const chat = join(sourceRoot, "app/(suite)/chat");
  await writeFile(
    join(chat, "layout.tsx"),
    `// AUTHORED-BY Claude Opus 5.6
import { ChatOnTheWeb } from "@/shell/phone/chat-on-the-web";
export const metadata = { title: "Chat · Solid Suite" };
export default function ChatLayout() {
  return <ChatOnTheWeb />;
}
`,
  );
  for (const page of ["page.tsx", "new/page.tsx", "search/page.tsx", "starred/page.tsx"])
    await writeFile(join(chat, page), "export default function Page() {\n  return null;\n}\n");
  await rm(join(chat, "r/[ref]/layout.tsx"));
  // These keep what they say about their addresses.
  for (const page of ["r/[ref]/page.tsx", "r/[ref]/t/[msgRef]/page.tsx"]) {
    const source = await readFile(join(chat, page), "utf8");
    await writeFile(
      join(chat, page),
      source
        .replace('import { ChatPage } from "@/apps/chat/components/chat-page";\n', "")
        .replace("<ChatPage />", "null"),
    );
  }
  for (const path of await filesUnder(chat))
    if ((await readFile(path, "utf8")).includes("@/apps/chat/"))
      throw new Error(`A Chat route would still bring Chat's screens: ${path}`);
}

const inlineBoot = "const LOCALE_BOOT = { __html: LOCALE_BOOT_SCRIPT };";
const inlineBootElement = "<script dangerouslySetInnerHTML={LOCALE_BOOT} />";

/**
 * The root layout's pre-hydration language script, evaluated from the staged source. Node runs
 * the TypeScript module directly once its one relative import names its file; the copy that does
 * so is removed again before Next type-checks the stage.
 */
export async function nativeLocaleBootScript(sourceRoot) {
  const lib = join(sourceRoot, "shell/lib");
  const source = await readFile(join(lib, "locale-boot.ts"), "utf8");
  const relative = 'from "./storage-keys";';
  if (!source.includes(relative)) throw new Error("locale-boot.ts changed its storage-keys import");
  const copy = join(lib, "locale-boot.native-eval.ts");
  await writeFile(copy, source.replace(relative, 'from "./storage-keys.ts";'));
  try {
    const { LOCALE_BOOT_SCRIPT } = await import(pathToFileURL(copy).href);
    if (typeof LOCALE_BOOT_SCRIPT !== "string" || !LOCALE_BOOT_SCRIPT)
      throw new Error("locale-boot.ts exported no script");
    return LOCALE_BOOT_SCRIPT;
  } finally {
    await rm(copy, { force: true });
  }
}

/**
 * Every exported page carries the root layout's language script three times (inline in the HTML,
 * in the HTML's RSC payload and in index.txt), about 0.6 MB across the native export. Native
 * staging serves it instead as one static file from `/_next/static/`, which the native CSP's
 * script-src already allows. A parser-inserted script without async or defer still runs before
 * anything after it, so the first paint keeps its language. Returns the file's export path.
 */
export async function stageLocaleBoot(sourceRoot, script) {
  const name = `locale-boot-${createHash("sha256").update(script).digest("hex").slice(0, 16)}.js`;
  const path = join(sourceRoot, "app/layout.tsx");
  const layout = await readFile(path, "utf8");
  if (!layout.includes(inlineBoot) || !layout.includes(inlineBootElement))
    throw new Error("The root layout no longer renders the inline language script");
  await writeFile(
    path,
    layout
      .replace(inlineBoot, `const LOCALE_BOOT_SRC = "/_next/static/${name}";`)
      .replace(inlineBootElement, "<script src={LOCALE_BOOT_SRC} />")
      .replace(/^import \{ LOCALE_BOOT_SCRIPT \} from "@\/shell\/lib\/locale-boot";\n/m, ""),
  );
  return join("_next/static", name);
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
