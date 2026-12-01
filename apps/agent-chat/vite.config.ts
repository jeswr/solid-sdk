// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.5 (smoke fix)
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const policyMeta = /<meta http-equiv="Content-Security-Policy" content="([^"]+)" \/>/;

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
    // Inline the chunks only after Vite has finished them. Vite rewrites each dynamic import's
    // __VITE_PRELOAD__ marker in its own generateBundle hook, which runs after the HTML
    // transforms. Code inlined from a transformIndexHtml hook kept the raw marker, so a dynamic
    // import that ran in the artifact threw a ReferenceError.
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const page = bundle["index.html"];
        if (page?.type !== "asset") this.error("The artifact build emitted no index.html.");
        const html =
          typeof page.source === "string" ? page.source : new TextDecoder().decode(page.source);
        const local = (url: string) => url.replace(/^\.\//, "");
        const hashes = { script: [] as string[], style: [] as string[] };
        const inline = (tag: keyof typeof hashes, code: string) => {
          // Hash the escaped text as the HTML parser sees it, with LF line endings.
          const body = code.replace(/\r\n?/g, "\n");
          hashes[tag].push(`'sha256-${createHash("sha256").update(body).digest("base64")}'`);
          return `<${tag}${tag === "script" ? ' type="module" data-errand-artifact' : ""}>${body}</${tag}>`;
        };
        const inlined = html
          // The single-file artifact keeps the local font fallbacks.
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
            return inline("script", code);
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
              return inline("style", css.replace(/<\/style/gi, "<\\/style"));
            },
          );
        if (inlined.includes("__VITE_PRELOAD__"))
          this.error("The artifact inlined a chunk before Vite rewrote its preload markers.");
        page.source = inlined.replace(policyMeta, (_meta, source: string) => {
          let policy = source.replace("worker-src 'self'", "worker-src 'self' blob:");
          for (const tag of ["script", "style"] as const) {
            const directive = `${tag}-src 'self'`;
            policy = policy.replace(directive, [directive, ...hashes[tag]].join(" "));
          }
          return `<meta http-equiv="Content-Security-Policy" content="${policy}" />`;
        });
      },
    },
  };
}

const devHtml: Plugin = {
  name: "errand-dev-html",
  // The dev server injects its refresh preamble.
  transformIndexHtml: {
    order: "pre",
    handler: (html) => html.replace(policyMeta, ""),
  },
};

export default defineConfig(async ({ mode, command }) => ({
  base:
    mode === "artifact"
      ? "./"
      : basePath(process.env.CLIENT_BASE_PATH || process.env.APP_BASE_PATH),
  worker: { format: "es" as const },
  plugins: [
    react(),
    ...(command === "serve" ? [devHtml] : []),
    ...(mode === "artifact"
      ? [
          {
            name: "errand-artifact-entry",
            transformIndexHtml: {
              order: "pre" as const,
              handler: (html: string) => html.replace("/src/main.tsx", "/src/artifact.ts"),
            },
          },
          inlineArtifact(),
        ]
      : []),
  ],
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
