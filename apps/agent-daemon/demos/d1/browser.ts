// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Claude Opus 5.5
/**
 * Finds a Playwright Chromium without making Playwright a dependency of this app: the
 * workspace's pinned copy (through apps/suite's @playwright/test) first, then any `playwright`
 * is on NODE_PATH or that Node can resolve from here. The first copy whose
 * Chromium launches wins. When none does, the caller skips run B and logs every reason.
 */
import { createRequire } from "module";
import { delimiter, join } from "path";
import { pathToFileURL } from "url";

/** The structural subset of Playwright's Page that run B uses. */
export interface D1Page {
  goto(url: string): Promise<unknown>;
  url(): string;
  title(): Promise<string>;
  innerText(selector: string): Promise<string>;
  fill(selector: string, value: string): Promise<void>;
  selectOption(selector: string, value: string): Promise<unknown>;
  click(selector: string): Promise<void>;
  waitForLoadState(state: "load"): Promise<void>;
  evaluate<T>(expression: string): Promise<T>;
  route(
    url: string,
    handler: (route: {
      request(): { url(): string };
      continue(): Promise<void>;
      abort(): Promise<void>;
    }) => Promise<void>,
  ): Promise<void>;
}
export interface D1Browser {
  newPage(): Promise<D1Page>;
  close(): Promise<void>;
  version(): string;
}
interface ChromiumLike {
  launch(): Promise<D1Browser>;
}
export type BrowserProbe =
  | { readonly ok: true; readonly browser: D1Browser; readonly source: string }
  | { readonly ok: false; readonly reason: string };

function candidates(): { label: string; resolve: () => string }[] {
  const here = createRequire(import.meta.url);
  const list = [
    {
      label: "workspace playwright (apps/suite @playwright/test)",
      resolve: () =>
        createRequire(
          createRequire(new URL("../../../suite/package.json", import.meta.url)).resolve(
            "@playwright/test",
          ),
        ).resolve("playwright"),
    },
    // Globally installed copies (NODE_PATH), which a test runner's resolver may not search.
    ...(process.env.NODE_PATH ?? "")
      .split(delimiter)
      .filter(Boolean)
      .map((dir) => ({
        label: `NODE_PATH playwright (${dir})`,
        resolve: () => here.resolve(join(dir, "playwright")),
      })),
    { label: "ambient playwright", resolve: () => here.resolve("playwright") },
  ];
  const explicit = process.env.D1_PLAYWRIGHT;
  return explicit ? [{ label: "D1_PLAYWRIGHT", resolve: () => explicit }, ...list] : list;
}

export async function launchChromium(): Promise<BrowserProbe> {
  const failures: string[] = [];
  const tried = new Set<string>();
  for (const candidate of candidates()) {
    let path: string;
    try {
      path = candidate.resolve();
    } catch {
      continue;
    }
    if (tried.has(path)) continue;
    tried.add(path);
    try {
      const mod = (await import(pathToFileURL(path).href)) as {
        chromium?: ChromiumLike;
        default?: { chromium?: ChromiumLike };
      };
      const chromium = mod.chromium ?? mod.default?.chromium;
      if (!chromium) throw new Error("module has no chromium export");
      const browser = await chromium.launch();
      return { ok: true, browser, source: `${candidate.label}, Chromium ${browser.version()}` };
    } catch (error) {
      // Keep the first line only: Playwright's install banner is long and adds nothing.
      failures.push(
        `${candidate.label} [${path}]: ${String((error as Error).message).split("\n")[0]}`,
      );
    }
  }
  return {
    ok: false,
    reason: `no launchable Chromium (${failures.join("; ") || "no playwright module found"})`,
  };
}
