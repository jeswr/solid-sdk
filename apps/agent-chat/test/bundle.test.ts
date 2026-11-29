// AUTHORED-BY Codex GPT-6.2 Sol
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "vite";
import { expect, it, vi } from "vitest";

const hostMarker = "The shopping session is open in another tab.";
const forbidden = /browser-external|async_hooks|agent-reference test key|test-double/;
const hostBudget = 2_555_000;
const artifactBudget = 2_893_000;

it("keeps the pages engine out of startup and packages the artifact as a single file", async () => {
  const out = mkdtempSync(join(tmpdir(), "errand-bundles-"));
  try {
    const pages = join(out, "pages");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_BASE_PATH", "/solid-sdk/agent-chat/");
    vi.stubEnv("GITHUB_SHA", "bundle-test-commit");
    await build({ logLevel: "error", build: { outDir: pages, manifest: true } });
    const assetDir = join(pages, "assets");
    const chunks = readdirSync(assetDir).filter((file) => file.endsWith(".js"));
    const manifest = JSON.parse(readFileSync(join(pages, ".vite/manifest.json"), "utf8"));
    const entry = manifest["index.html"].file;
    expect(readFileSync(join(pages, entry), "utf8")).not.toContain(hostMarker);
    const hosts = chunks.filter((chunk) =>
      readFileSync(join(assetDir, chunk), "utf8").includes(hostMarker),
    );
    expect(hosts).toHaveLength(1);
    const [host] = hosts;
    if (!host) throw new Error("Expected a separate host chunk");
    const hostBytes = statSync(join(assetDir, host)).size;
    expect(hostBytes).toBeLessThanOrEqual(hostBudget);
    for (const file of readdirSync(assetDir))
      expect(readFileSync(join(assetDir, file), "utf8"), file).not.toMatch(forbidden);

    const artifact = join(out, "artifact");
    await build({ mode: "artifact", logLevel: "error", build: { outDir: artifact } });
    expect(readdirSync(artifact)).toEqual(["index.html"]);
    const html = readFileSync(join(artifact, "index.html"), "utf8");
    expect(html).toContain(hostMarker);
    expect(html).not.toMatch(forbidden);
    const markup = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
    expect(markup).not.toMatch(/<link\b[^>]*\bhref=/i);
    expect(/^\s*<script\b[^>]*\bsrc=/im.test(html)).toBe(false);
    const artifactBytes = Buffer.byteLength(html);
    expect(artifactBytes).toBeLessThanOrEqual(artifactBudget);
    console.table({
      entry: statSync(join(pages, entry)).size,
      host: hostBytes,
      artifact: artifactBytes,
    });
  } finally {
    vi.unstubAllEnvs();
    rmSync(out, { recursive: true, force: true });
  }
});
