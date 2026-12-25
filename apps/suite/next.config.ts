// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6.2-Sol
// AUTHORED-BY Claude Opus 5.5
import { resolve } from "node:path";
import type { NextConfig } from "next";

if (
  process.env.NEXT_PUBLIC_DEV_FIXTURES === "1" &&
  // `vercel build` sets VERCEL=1; the Pages deploy runs in the "pages" workflow.
  (process.env.VERCEL === "1" || process.env.GITHUB_WORKFLOW === "pages")
)
  throw new Error("Demo fixtures must be disabled for deployment builds");

if (
  process.env.NEXT_PUBLIC_SIGN_IN_DIAGNOSTICS === "1" &&
  (process.env.VERCEL === "1" || process.env.GITHUB_WORKFLOW === "pages")
)
  throw new Error("Sign-in diagnostics are for the MOB-07 test build only");

/** pkg-memory (the Health knowledge view) is the only client code that imports these. */
const PKG_MEMORY = /[\\/](?:pkg-memory|@jeswr[\\/]pkg-memory)[\\/]/;
/**
 * Maps pkg-memory's `node:crypto` to the sha1/sha256-only hash shim and its `node:url` to the
 * `url` package. Any other client module that imports either keeps the `node:` request, so the
 * build fails instead of handing it a partial shim (sst-21o7).
 */
export function browserNodeShims(browserCrypto: string) {
  return (resource: { request: string; context?: string }) => {
    if (!PKG_MEMORY.test(resource.context ?? "")) return;
    resource.request = resource.request === "node:crypto" ? browserCrypto : "url";
  };
}

/**
 * Sent with every page of the web build (the native build puts its own policy in each page).
 * No other site frames the Suite, sign-in included, and it uses no plugins. 'self' and not 'none':
 * WebKit applies the rule to a `blob:` page made here too, such as Drive's PDF preview. `script-src` here is the
 * least that every page has; prerendered pages add a stricter one, and both apply: see "Security
 * headers" in README.md. `next dev` needs eval, so it has none. No Cross-Origin-Opener-Policy: the sign-in
 * and connector popups report back through `window.opener`.
 */
export const WEB_HEADERS = [
  {
    key: "Content-Security-Policy",
    value: [
      "frame-ancestors 'self'; object-src 'none'; base-uri 'self'",
      ...(process.env.NODE_ENV === "development"
        ? []
        : ["script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'", "script-src-attr 'none'"]),
    ].join("; "),
  },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Item addresses are in the path; other sites learn the origin only (map tiles require that).
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
];

const config: NextConfig = {
  // The live OIDC harness needs next dev for HTTP loopback. Keep its warmed route
  // entries alive so eviction/recompilation cannot Fast Refresh the opener mid-login.
  ...(process.env.SUITE_E2E === "1" && process.env.NODE_ENV === "development"
    ? {
        // The live harness (e2e/live) serves a development build under this name when asked to.
        allowedDevOrigins: ["suite.test"],
        onDemandEntries: { maxInactiveAge: 30 * 60_000, pagesBufferLength: 8 },
      }
    : {}),
  ...(process.env.NEXT_PUBLIC_SUITE_TARGET === "native"
    ? ({ output: "export", trailingSlash: true, images: { unoptimized: true } } as const)
    : {
        async headers() {
          return [{ source: "/:path*", headers: WEB_HEADERS }];
        },
        // DriveApp's client session gate defers its page's RSC redirect. Replaying
        // that redirect can replace a later search navigation; redirect before render.
        async redirects() {
          return [{ source: "/drive", destination: "/drive/my", permanent: false }];
        },
      }),
  // A web build checks only what ships: `typecheck` covers the tests too, and doing both here
  // needs more than Node's default heap. The native build has its own staged tsconfig, and the
  // live harness's build (e2e/live) skips the check that every other gate already runs, and so
  // does the build that a pull request's browser tests use (.github/workflows/checks.yml).
  typescript: {
    ignoreBuildErrors: process.env.SUITE_LIVE_BUILD === "1" || process.env.SUITE_SKIP_TYPES === "1",
    ...(process.env.NODE_ENV === "production" && process.env.NEXT_PUBLIC_SUITE_TARGET !== "native"
      ? { tsconfigPath: "tsconfig.build.json" }
      : {}),
  },
  transpilePackages: ["@jeswr/suite-ui"],
  devIndicators: false,
  // Yjs must be a singleton across the app, TipTap, IndexedDB and the workspace provider.
  webpack(config, { isServer, webpack }) {
    // Source maps of every page took `next dev` past the memory of the machine that runs the shell
    // scenarios, and nobody steps through that server's code.
    if (process.env.SUITE_E2E === "1" && process.env.NODE_ENV === "development")
      config.plugins = config.plugins.filter(
        (plugin: object) => plugin.constructor.name !== "EvalSourceMapDevToolPlugin",
      );
    // rdf-engine's lazy WASM loader includes a Node-only disk fallback. Browser
    // initialization uses its emitted WASM URL and never enters that branch.
    if (!isServer) {
      config.plugins.push(new webpack.IgnorePlugin({ resourceRegExp: /^node:fs\/promises$/ }));
      // Webpack's scheme reader runs before aliases for Node-prefixed imports.
      config.plugins.push(
        new webpack.NormalModuleReplacementPlugin(
          /^node:(crypto|url)$/,
          browserNodeShims(resolve(config.context, "src/lib/browser-node-crypto.ts")),
        ),
      );
    }
    // Univer lazy-loads one hyphenation pattern chunk per language (134 chunks, 10.8 MB). The
    // Suite never enables auto-hyphenation and Univer bundles en-us inline, so the bundled native
    // export leaves the other languages out to stay inside its size budget.
    if (!isServer && process.env.NEXT_PUBLIC_SUITE_TARGET === "native") {
      // Next copies a small module into every chunk that uses it, to save requests. The phone app
      // reads chunks from the device, so what many of them share is one chunk, stored once.
      config.optimization.splitChunks.cacheGroups.phoneShared = {
        name: "phone-shared",
        chunks: "all",
        minChunks: 12,
        enforce: true,
        priority: 5,
      };
      // The same for small modules that fewer chunks share. Larger ones keep chunks of their own:
      // every screen loads this file, so it must not collect what only some apps need.
      config.optimization.splitChunks.cacheGroups.phoneSmall = {
        name: "phone-small",
        chunks: "all",
        minChunks: 12,
        enforce: true,
        priority: 4,
        type: /^javascript/,
        test: (module: { size(): number }) => module.size() <= 8000,
      };
      config.plugins.push(
        new webpack.IgnorePlugin({
          resourceRegExp: /^\.\/(?!en-us-)[a-z0-9-]+-[A-Za-z0-9_-]{8}\.js$/,
          contextRegExp: /@univerjs[\\/]engine-render[\\/]lib[\\/]es$/,
        }),
      );
    }
    // Imported model files use Node-style .js specifiers for their TypeScript sources.
    config.resolve.extensionAlias = {
      ...config.resolve.extensionAlias,
      ".js": [".ts", ".tsx", ".js"],
    };
    config.resolve.alias = {
      ...config.resolve.alias,
      yjs: resolve(process.cwd(), "node_modules/yjs"),
    };
    return config;
  },
};
export default config;
