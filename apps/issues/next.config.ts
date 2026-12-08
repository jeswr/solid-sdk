// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { readFileSync } from "node:fs";
import type { NextConfig } from "next";
import { normaliseOrigin } from "./src/lib/app-origin";

// Static-export deploy (Caddy `file_server` on a subdomain) vs. the default
// server build (Vercel / `next start`, used by the e2e harness).
//
// When `APP_STATIC_EXPORT=1` the build emits a fully static site to `out/`
// (`output: "export"`) — plain HTML + assets + a pre-rendered `clientid.jsonld`,
// servable by any static file server with no Node runtime. The deploy origin is
// baked in at build time via `APP_ORIGIN` (see `src/app/clientid.jsonld/route.ts`
// and `src/lib/app-origin.ts`), since a static file cannot read the request URL.
//
// Without that flag the config is the standard Next.js server build, so
// `next build && next start` (the Playwright e2e webServer) keeps working —
// `output: "export"` is INCOMPATIBLE with `next start`, so it must stay opt-in.
const staticExport = process.env.APP_STATIC_EXPORT === "1";
const suiteOrigin = process.env.SUITE_ORIGIN?.trim();

/**
 * The build version attached to feedback diagnostics (the FeedbackButton's
 * `appVersion`). Resolved at build time, deploy-portable: an explicit
 * `NEXT_PUBLIC_APP_VERSION`, else a CI git SHA (Vercel / GitHub Actions), else
 * the package version. Baked into the client bundle as a NEXT_PUBLIC_ var so a
 * static export can read it with no runtime.
 */
function buildVersion(): string {
  const sha = (
    process.env.NEXT_PUBLIC_APP_VERSION ??
    process.env.VERCEL_GIT_COMMIT_SHA ??
    process.env.GITHUB_SHA ??
    ""
  ).trim();
  if (sha) return sha.slice(0, 12);
  try {
    const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
    return typeof pkg.version === "string" ? `v${pkg.version}` : "dev";
  } catch {
    return "dev";
  }
}

const baseConfig: NextConfig = {
  // Bake the build version into the client bundle so the FeedbackButton can
  // attach it to issue diagnostics without a runtime lookup.
  env: {
    NEXT_PUBLIC_APP_VERSION: buildVersion(),
    NEXT_PUBLIC_SUITE_ORIGIN: suiteOrigin ? normaliseOrigin(suiteOrigin) : "",
  },
};

const nextConfig: NextConfig = staticExport
  ? {
      ...baseConfig,
      output: "export",
      // Served from a sub-path on GitHub Pages (jeswr.github.io/solid-sdk/issues/):
      // scripts/build-pages.mjs sets NEXT_PUBLIC_BASE_PATH. Unset, the app is at the root.
      ...(process.env.NEXT_PUBLIC_BASE_PATH?.replace(/\/+$/, "")
        ? { basePath: process.env.NEXT_PUBLIC_BASE_PATH.replace(/\/+$/, "") }
        : {}),
      // Caddy `file_server` serves `/foo` → `/foo/index.html`; trailing-slash
      // routing makes Next emit that directory layout so links resolve on disk.
      trailingSlash: true,
      // No Next.js image optimisation server in a static export.
      images: { unoptimized: true },
    }
  : {
      ...baseConfig,
      async redirects() {
        const suite = process.env.SUITE_ORIGIN?.trim();
        // Next appends the incoming query to a redirect and cannot filter it, so an OIDC callback
        // (`code`, `state`, `error`, `iss`, ...) must never match: those requests stay served
        // locally. The browser redirect (`SuiteRedirect`, static exports) also forwards the
        // tracker this origin remembered and the hash, which a server redirect cannot see.
        const callback = [
          "code",
          "state",
          "error",
          "iss",
          "session_state",
          "id_token",
          "access_token",
        ].map((key) => ({
          type: "query" as const,
          key,
        }));
        return suite
          ? [
              {
                source: "/",
                missing: callback,
                destination: `${normaliseOrigin(suite)}/tasks/issues`,
                permanent: false,
              },
            ]
          : [];
      },
    };

export default nextConfig;
