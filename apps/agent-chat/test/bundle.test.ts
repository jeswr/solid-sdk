// AUTHORED-BY Codex GPT-6.2 Sol
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build, type Plugin } from "vite";
import { expect, it, vi } from "vitest";
import { WorkerHost } from "../src/engine/worker/proxy.js";
import { bundledWorker } from "./helpers/worker.js";
import { timeDemoFlows } from "./helpers/worker-timing.js";

const hostMarker = "The shopping session is open in another tab.";
const forbidden =
  /browser-external|async_hooks|AsyncLocalStorage|agent-reference test key|test-double/;
const hostBudget = 2_555_000;
const artifactBudget = 2_893_000;
const policyMeta = /<meta\b[^>]*http-equiv="Content-Security-Policy"[^>]*content="([^"]+)"/i;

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
    const pageHtml = readFileSync(join(pages, "index.html"), "utf8");
    const policy = pageHtml.match(policyMeta)?.[1];
    expect(policy).toBe(
      "default-src 'self'; script-src 'self'; worker-src 'self'; connect-src 'self'; " +
        "style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; " +
        "base-uri 'none'; object-src 'none'; form-action 'none'",
    );
    const scripts = [...pageHtml.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    expect(scripts.length).toBeGreaterThan(0);
    expect(pageHtml.indexOf("Content-Security-Policy")).toBeLessThan(pageHtml.indexOf("<script"));
    for (const [, attributes, body] of scripts) {
      expect(attributes).toMatch(/\bsrc="\/solid-sdk\/agent-chat\/assets\/[^"]+\.js"/);
      expect(body).toBe("");
    }
    expect(pageHtml).not.toMatch(/\son\w+\s*=|javascript:/i);
    // The only cross-origin links are the Google Fonts stylesheet and its preconnects.
    const externalLinks = [...pageHtml.matchAll(/<link\b[^>]*href="((?:https?:)?\/\/[^"]+)"/gi)];
    expect(externalLinks.length).toBeGreaterThan(0);
    for (const [, href] of externalLinks)
      expect(new URL(href ?? "", "https://errand.invalid").host).toMatch(
        /^fonts\.(?:googleapis|gstatic)\.com$/,
      );
    const vercel = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
    expect(vercel.headers).toContainEqual({
      source: "/(.*)",
      headers: expect.arrayContaining([
        { key: "Content-Security-Policy", value: `${policy}; frame-ancestors 'none'` },
      ]),
    });
    const entrySource = readFileSync(join(pages, entry), "utf8");
    expect(entrySource).not.toContain(hostMarker);
    const hosts = chunks.filter((chunk) =>
      readFileSync(join(assetDir, chunk), "utf8").includes(hostMarker),
    );
    expect(hosts).toHaveLength(2);
    const workerName = entrySource.match(
      /new Worker\(new URL\(["`]\/solid-sdk\/agent-chat\/assets\/([^"`]+\.js)["`]/,
    )?.[1];
    if (!workerName) throw new Error("Expected a base-aware module worker URL");
    expect(entrySource).toMatch(/new Worker\(new URL\([^)]*\),\{type:["`]module["`]\}\)/);
    expect(hosts).toContain(workerName);
    const workerPath = join(assetDir, workerName);
    const workerBytes = statSync(workerPath).size;
    const fallback = hosts.find((name) => name !== workerName);
    if (!fallback) throw new Error("Expected a separate fallback host chunk");
    const hostBytes = statSync(join(assetDir, fallback)).size;
    expect(hostBytes).toBeLessThanOrEqual(hostBudget);
    expect(workerBytes).toBeLessThanOrEqual(hostBudget);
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
    const artifactPolicy = html.match(policyMeta)?.[1];
    const inlineSource = (tag: "script" | "style") => {
      const pattern = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "gi");
      const blocks = [...html.matchAll(pattern)];
      expect(blocks).toHaveLength(1);
      const body = blocks[0]?.[1];
      if (!body) throw new Error(`Expected an inline ${tag}`);
      return `'sha256-${createHash("sha256").update(body).digest("base64")}'`;
    };
    expect(artifactPolicy).toBe(
      policy
        ?.replace("script-src 'self'", `script-src 'self' ${inlineSource("script")}`)
        .replace("style-src 'self'", `style-src 'self' ${inlineSource("style")}`)
        .replace("worker-src 'self'", "worker-src 'self' blob:"),
    );
    expect(html).toContain(hostMarker);
    const artifactScript = html.match(
      /<script type="module" data-errand-artifact>([\s\S]+?)<\/script>/,
    )?.[1];
    if (!artifactScript) throw new Error("Expected the script used as the blob worker source");
    expect(artifactScript).toContain("createObjectURL(new Blob");
    expect(artifactScript).toMatch(/new Worker\([^,]+,\{type:["`]module["`]\}\)/);
    const inlinerProbe = html.match(/errandInlinerTest\s*=\s*["'`][^"'`]+["'`]/)?.[0];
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
      fallback: hostBytes,
      worker: workerBytes,
      artifact: artifactBytes,
    });

    const artifactModule = join(out, "artifact-worker.mjs");
    writeFileSync(artifactModule, artifactScript);
    const artifactHost = await WorkerHost.open(bundledWorker(pathToFileURL(artifactModule).href), {
      commit: "bundle-test-commit",
      demoMode: true,
    });
    try {
      await artifactHost.setMandate(await artifactHost.mandateDraft());
      expect(artifactHost.hasMandate).toBe(true);
      expect(await artifactHost.tools.explainRules()).toEqual([]);
    } finally {
      await artifactHost.close();
    }

    const before = await timeDemoFlows();
    const after = await timeDemoFlows((options) =>
      WorkerHost.open(bundledWorker(pathToFileURL(workerPath).href), options),
    );
    console.table(
      Object.fromEntries(
        Object.entries(before).map(([flow, ms]) => [
          flow,
          { "Main-thread host gap (ms)": ms, "Worker host gap (ms)": after[flow] },
        ]),
      ),
    );
  } finally {
    vi.unstubAllEnvs();
    rmSync(out, { recursive: true, force: true });
  }
});
