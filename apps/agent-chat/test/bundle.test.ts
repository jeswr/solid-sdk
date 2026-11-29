// AUTHORED-BY Codex GPT-6.2 Sol
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, type Plugin } from "vite";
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
    const checkStartupModules: Plugin = {
      name: "check-startup-modules",
      generateBundle(_options, bundle) {
        const chunks = Object.values(bundle).filter((asset) => asset.type === "chunk");
        const pending = chunks.filter(({ isEntry }) => isEntry).map(({ fileName }) => fileName);
        expect(pending).toHaveLength(1);
        const referenceModule =
          /[/\\](?:packages[/\\]agent-reference|@jeswr[/\\]agent-reference)[/\\]/;
        expect(
          chunks
            .flatMap(({ modules }) => Object.keys(modules))
            .some((id) => referenceModule.test(id)),
        ).toBe(true);
        const visited = new Set<string>();
        for (const file of pending) {
          if (visited.has(file)) continue;
          visited.add(file);
          const chunk = bundle[file];
          if (chunk?.type !== "chunk") continue;
          expect(Object.keys(chunk.modules).filter((id) => referenceModule.test(id))).toEqual([]);
          pending.push(...chunk.imports);
        }
      },
    };
    await build({
      logLevel: "error",
      plugins: [checkStartupModules],
      build: { outDir: pages, manifest: true },
    });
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
    await build({
      mode: "artifact",
      logLevel: "error",
      build: { outDir: artifact },
      plugins: [
        {
          name: "exercise-artifact-script-escaping",
          renderChunk(code) {
            return `${code}\nglobalThis.errandInlinerTest = "<!--<script></script>";`;
          },
        },
      ],
    });
    expect(readdirSync(artifact)).toEqual(["index.html"]);
    const html = readFileSync(join(artifact, "index.html"), "utf8");
    expect(html).toContain(hostMarker);
    const inlinerProbe = html.match(/errandInlinerTest\s*=\s*["'][^"']+["']/)?.[0];
    expect(inlinerProbe).toContain("<\\x21--<script><\\/script>");
    expect(inlinerProbe).not.toContain("<!--<script>");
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
