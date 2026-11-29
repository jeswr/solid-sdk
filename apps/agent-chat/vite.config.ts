// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/** Pages builds pass a base path; the artifact build is one self-contained file. */
export function basePath(value = "/"): string {
  if (!/^\/(?:[a-zA-Z0-9_-]+\/)*$/.test(value))
    throw new Error("APP_BASE_PATH must be an absolute path with a trailing slash.");
  return value;
}

async function buildCommit(): Promise<string> {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA;
  if (process.env.VERCEL_GIT_COMMIT_SHA) return process.env.VERCEL_GIT_COMMIT_SHA;
  try {
    const { stdout } = await promisify(execFile)("git", ["rev-parse", "HEAD"], {
      encoding: "utf8",
    });
    return stdout.trim();
  } catch {
    return "local";
  }
}

function inlineArtifact(): Plugin {
  return {
    name: "errand-inline-artifact",
    transformIndexHtml: {
      order: "post",
      handler(html, { bundle }) {
        if (!bundle) return html;
        const local = (url: string) => url.replace(/^\.\//, "");
        return html
          .replace(
            /^\s*<link [^>]*href="https:\/\/fonts\.(?:googleapis|gstatic)\.com[^"]*"[^>]*>\s*$/gm,
            "",
          )
          .replace(/<script\b[^>]*\bsrc="([^"]+)"[^>]*><\/script>/g, (tag, url: string) => {
            const path = local(url);
            const script = bundle[path];
            if (script?.type !== "chunk") return tag;
            delete bundle[path];
            const code = script.code
              .replace(/<\/script/gi, "<\\/script")
              .replace(/<!--/g, "<\\x21--");
            return `<script type="module">${code}</script>`;
          })
          .replace(
            /<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"[^>]*>/g,
            (tag, url: string) => {
              const path = local(url);
              const style = bundle[path];
              if (style?.type !== "asset") return tag;
              delete bundle[path];
              const css =
                typeof style.source === "string"
                  ? style.source
                  : new TextDecoder().decode(style.source);
              return `<style>${css.replace(/<\/style/gi, "<\\/style")}</style>`;
            },
          );
      },
    },
  };
}

export default defineConfig(async ({ mode, command }) => ({
  base:
    mode === "artifact"
      ? "./"
      : basePath(process.env.CLIENT_BASE_PATH || process.env.APP_BASE_PATH),
  plugins: [react(), ...(mode === "artifact" ? [inlineArtifact()] : [])],
  define: {
    ERRAND_BUILD_COMMIT: JSON.stringify(await buildCommit()),
    ERRAND_EXPLORER_ORIGIN: JSON.stringify(
      process.env.EXPLORER_ORIGIN ??
        (command === "serve" ? "http://localhost:5191" : "https://answerableagents.org"),
    ),
  },
  build:
    mode === "artifact"
      ? {
          outDir: "dist-artifact",
          assetsInlineLimit: 100_000_000,
          cssCodeSplit: false,
          modulePreload: false,
          rollupOptions: { output: { inlineDynamicImports: true } },
        }
      : {},
}));
