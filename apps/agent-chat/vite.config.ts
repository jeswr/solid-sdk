// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.5 (smoke fix)
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { promisify } from "node:util";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";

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

const realWorkerPrefix = "assets/errand-worker-";
const realOutDir = ".real-deploy/dist";
const cspHeader = "Content-Security-Policy";

function previewWorkerPolicy(): Plugin {
  return {
    name: "errand-preview-worker-policy",
    configurePreviewServer({ config, middlewares }) {
      const [workerUrl, header] = readFileSync(
        resolve(config.root, config.build.outDir, "_headers"),
        "utf8",
      ).split("\n");
      const prefix = `  ${cspHeader}: `;
      if (!workerUrl?.startsWith(config.base) || !header?.startsWith(prefix))
        throw new Error("The test-real preview is missing its worker policy.");
      middlewares.use((request, response, next) => {
        if (request.url?.split("?", 1)[0] === workerUrl)
          response.setHeader(cspHeader, header.slice(prefix.length));
        next();
      });
    },
  };
}

function testRealHtml(env: Record<string, string>): Plugin {
  let base = "/";
  const loopbackHosts = ["localhost", "127.0.0.1", "[::1]"];
  const app = URL.parse(env.VITE_ERRAND_REAL_ORIGIN ?? "");
  const localBuild = app?.protocol === "http:" && loopbackHosts.includes(app.hostname);
  const origins = new Map<string, string>();
  for (const key of [
    "VITE_ERRAND_MODEL_PROXY",
    "VITE_ERRAND_SHOP_ORIGIN",
    "VITE_ERRAND_RPC_URL",
    "VITE_ERRAND_POD_ORIGIN",
    "VITE_ERRAND_OIDC_ORIGIN",
    "VITE_ERRAND_REAL_ORIGIN",
  ]) {
    const value = env[key];
    if (!value) continue;
    const url = URL.parse(value);
    const validOrigin = /^https?:\/\/(?:[a-z0-9.-]+|\[[a-f0-9:]+\])(?::\d+)?$/;
    if (
      !url ||
      (url.protocol !== "https:" &&
        !(
          localBuild &&
          url.protocol === "http:" &&
          loopbackHosts.includes(url.hostname) &&
          key !== "VITE_ERRAND_RPC_URL"
        )) ||
      !validOrigin.test(url.origin) ||
      url.username ||
      url.password ||
      value.includes("?") ||
      value.includes("#") ||
      (key.endsWith("_ORIGIN") && url.pathname !== "/") ||
      (key === "VITE_ERRAND_SHOP_ORIGIN" && value !== url.origin)
    )
      throw new Error(
        `Invalid ${key}. ${
          key === "VITE_ERRAND_RPC_URL"
            ? "Use a Base Sepolia HTTPS RPC endpoint."
            : "Use a public HTTPS URL or a local HTTP test URL."
        }`,
      );
    origins.set(key, url.origin);
  }
  const origin = origins.get("VITE_ERRAND_REAL_ORIGIN");
  if (!origin) throw new Error("Set VITE_ERRAND_REAL_ORIGIN for the test-real build.");
  const podOrigin = origins.get("VITE_ERRAND_POD_ORIGIN");
  const issuerOrigin = origins.get("VITE_ERRAND_OIDC_ORIGIN");
  const shopOrigin = origins.get("VITE_ERRAND_SHOP_ORIGIN");
  if (!shopOrigin) throw new Error("Set VITE_ERRAND_SHOP_ORIGIN for the test-real build.");
  const rpcOrigin = origins.get("VITE_ERRAND_RPC_URL");
  if (!rpcOrigin) throw new Error("Set VITE_ERRAND_RPC_URL for the test-real build.");
  const pinnedPayTo = env.VITE_ERRAND_SHOP_PAYTO;
  if (pinnedPayTo && !/^0x[0-9a-fA-F]{40}$/.test(pinnedPayTo))
    throw new Error("Invalid VITE_ERRAND_SHOP_PAYTO. Use a 20-byte hex address.");
  const pinnedReceiptKid = env.VITE_ERRAND_SHOP_RECEIPT_KID;
  if (pinnedReceiptKid && !/^[A-Za-z0-9_-]{43}$/.test(pinnedReceiptKid))
    throw new Error("Invalid VITE_ERRAND_SHOP_RECEIPT_KID. Use a SHA-256 JWK thumbprint.");
  const confirmations = env.VITE_ERRAND_MIN_CONFIRMATIONS ?? "1";
  if (!/^(1|3|6|12|32)$/.test(confirmations))
    throw new Error("VITE_ERRAND_MIN_CONFIRMATIONS must be 1, 3, 6, 12 or 32.");
  const workerOrigins = [shopOrigin, rpcOrigin];
  const blockedOrigins = [origin, origins.get("VITE_ERRAND_MODEL_PROXY"), podOrigin, issuerOrigin];
  if (workerOrigins.some((value) => blockedOrigins.includes(value)))
    throw new Error(
      "The test-real worker origins must be separate from Errand, the model proxy, and any pinned Solid origins.",
    );
  const workerConnect = [...new Set(workerOrigins)].join(" ");
  const workerPolicy = `default-src 'none'; script-src 'self'; worker-src 'none'; connect-src ${workerConnect}`;
  origins.delete("VITE_ERRAND_REAL_ORIGIN");
  const pageConnections = new Set(origins.values());
  if (!podOrigin && !issuerOrigin) {
    pageConnections.add("https:");
    if (localBuild) {
      for (const host of loopbackHosts) {
        pageConnections.add(`http://${host}:*`);
      }
    }
  }
  let workerUrl: string;
  return {
    name: "errand-test-real-html",
    configResolved(config) {
      const dir = resolve(config.root, config.build.outDir);
      const staging = dirname(dir);
      if (
        dir !== resolve(config.root, realOutDir) ||
        [staging, dir, resolve(staging, ".vercel")].some((path) =>
          lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink(),
        )
      )
        throw new Error("Build test-real into a dedicated .real-deploy/dist directory.");
      base = basePath(config.base);
    },
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const page = bundle["index.html"];
        if (
          page?.type !== "asset" ||
          typeof page.source !== "string" ||
          !policyMeta.test(page.source)
        )
          this.error("The Errand build emitted no HTML content policy.");
        const worker = Object.keys(bundle).find(
          (file) => file.startsWith(realWorkerPrefix) && file.endsWith(".js"),
        );
        if (!worker) this.error("The Errand build emitted no engine worker.");
        // Only the real entry receives the network policy. The demo uses the shared bundle directly.
        const realEntry = worker.replace(realWorkerPrefix, "assets/errand-real-worker-");
        workerUrl = `${base}${realEntry}`;
        this.emitFile({
          type: "asset",
          fileName: realEntry,
          source: `import ${JSON.stringify(`./${worker.slice("assets/".length)}`)};\n`,
        });
        this.emitFile({
          type: "asset",
          fileName: "_headers",
          source: `${workerUrl}\n  ${cspHeader}: ${workerPolicy}\n`,
        });
        const source = page.source.replace(policyMeta, (_meta, policy: string) => {
          const connect = ["connect-src 'self'", ...pageConnections].join(" ");
          const real = policy.replace("connect-src 'self'", connect);
          return `<meta http-equiv="Content-Security-Policy" content="${real}" />\n    <meta name="errand-worker" content="${workerUrl}" />`;
        });
        this.emitFile({ type: "asset", fileName: "test-real.html", source });
        this.emitFile({
          type: "asset",
          fileName: "errand-auth-callback.html",
          source: readFileSync(new URL("./real/callback.html", import.meta.url), "utf8"),
        });
        const app = new URL(base, origin);
        const client = {
          "@context": "https://www.w3.org/ns/solid/oidc-context.jsonld",
          client_id: new URL("clientid.jsonld", app).href,
          client_name: "Errand test mode",
          client_uri: app.href,
          redirect_uris: [new URL("errand-auth-callback.html", app).href],
          scope: "openid webid offline_access",
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
          dpop_bound_access_tokens: true,
        };
        this.emitFile({
          type: "asset",
          fileName: "clientid.jsonld",
          source: `${JSON.stringify(client, null, 2)}
`,
        });
      },
    },
    writeBundle({ dir }) {
      if (!dir || !workerUrl) this.error("The test-real Vercel output is missing its worker.");
      const output = resolve(dirname(dir), ".vercel/output");
      const config = {
        version: 3,
        routes: [
          {
            src: `^${workerUrl.replaceAll(".", "\\.")}$`,
            headers: { [cspHeader]: workerPolicy },
            continue: true,
          },
          {
            src: `^${base}clientid\\.jsonld$`,
            headers: {
              "Content-Type": "application/ld+json",
              "Access-Control-Allow-Origin": "*",
            },
            continue: true,
          },
          { handle: "filesystem" },
        ],
      };
      rmSync(output, { recursive: true, force: true });
      mkdirSync(output, { recursive: true });
      cpSync(dir, resolve(output, "static", `.${base}`), { recursive: true });
      writeFileSync(resolve(output, "config.json"), `${JSON.stringify(config, null, 2)}\n`);
      writeFileSync(resolve(output, "builds.json"), '{"target":"preview","builds":[]}\n');
    },
  };
}

export default defineConfig(async ({ mode, command, isPreview }) => ({
  base:
    mode === "artifact"
      ? "./"
      : basePath(process.env.CLIENT_BASE_PATH || process.env.APP_BASE_PATH),
  worker: {
    format: "es" as const,
    ...(mode === "real"
      ? { rollupOptions: { output: { entryFileNames: `${realWorkerPrefix}[hash].js` } } }
      : {}),
  },
  plugins: [
    react(),
    ...(command === "serve" ? [devHtml] : []),
    ...(mode === "real" && command === "build"
      ? [testRealHtml(loadEnv(mode, process.cwd(), "VITE_ERRAND_"))]
      : []),
    ...(mode === "real" && isPreview ? [previewWorkerPolicy()] : []),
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
      : mode === "real"
        ? { outDir: realOutDir }
        : {},
}));
