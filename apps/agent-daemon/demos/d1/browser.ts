// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Claude Opus 5.5
/**
 * Loads Playwright's Chromium from the workspace's pinned copy (`playwright` 1.61.1, a
 * devDependency of this app, the same version as apps/suite's @playwright/test). When the
 * module or its browser is missing, the caller skips run B and logs the reason.
 */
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

export async function launchChromium(): Promise<BrowserProbe> {
  const label = "workspace playwright (apps/agent-daemon devDependency)";
  try {
    // Run B uses only the structural subset above (D1Page), not Playwright's full types.
    const { chromium } = (await import("playwright")) as unknown as { chromium: ChromiumLike };
    const browser = await chromium.launch();
    return { ok: true, browser, source: `${label}, Chromium ${browser.version()}` };
  } catch (error) {
    // Keep the first line only: Playwright's install banner is long and adds nothing.
    return {
      ok: false,
      reason: `no launchable Chromium (${label}: ${String((error as Error).message).split("\n")[0]})`,
    };
  }
}
