// AUTHORED-BY Claude Opus 5.6
// A stand-in for solidcommunity.net under its own hostnames: Community Solid Server set up as
// @solid/pivot 1.9.2, the software that service runs, sets it up. Each pod has its own hostname,
// rules are Web Access Control, a pod has a size limit, and a page can't read which server it is:
// X-Powered-By is sent but not exposed. As behind Cloudflare, one request carries at most 100 MB.
// solidcommunity-pod/ is what a new pod starts with: pivot's templates (MIT, Copyright 2019-2025
// Solid, CSS, and SolidOS Contributors, Inrupt Inc. and imec), and the inbox, public and private
// folders that SolidOS uses.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { Site } from "./stack.js";

export const COMMUNITY_ORIGIN = "https://solidcommunity.net";
export const communityPod = (name: string) => `https://${name}.${new URL(COMMUNITY_ORIGIN).host}/`;

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** @param bytesPerPod The size limit of a pod. Pivot's own is 70 MB. */
export function solidCommunity(bytesPerPod: number): Site {
  const css = createRequire(import.meta.url).resolve("@solid/community-server/package.json");
  const config = JSON.parse(readFileSync(new URL(`file://${css}/../config/file.json`), "utf8"));
  const swaps: Record<string, string> = {
    // The static page would answer for the top of every pod too.
    "css:config/app/init/static-root.json": "css:config/app/init/default.json",
    "css:config/util/identifiers/suffix.json": "css:config/util/identifiers/subdomain.json",
    "css:config/storage/backend/file.json": "css:config/storage/backend/pod-quota-file.json",
  };
  for (const name of Object.keys(swaps))
    if (!config.import.includes(name)) throw new Error(`file.json no longer imports ${name}`);
  return {
    origin: COMMUNITY_ORIGIN,
    subdomains: true,
    maxBody: 100_000_000,
    css: {
      ...config,
      import: config.import.map((name: string) => swaps[name] ?? name),
      "@graph": [
        {
          "@id": "urn:solid-server:default:QuotaStrategy",
          "@type": "PodQuotaStrategy",
          limit_amount: bytesPerPod,
          limit_unit: "bytes",
        },
        {
          "@id": "urn:solid-server:default:SizeReporter",
          "@type": "FileSizeReporter",
          ignoreFolders: ["^/\\.internal$"],
        },
        {
          "@type": "Override",
          overrideInstance: { "@id": "urn:solid-server:default:PodResourcesGenerator" },
          overrideParameters: {
            "@type": "StaticFolderGenerator",
            templateFolder: here("./solidcommunity-pod"),
          },
        },
      ],
    },
    preload: [here("./pod-quota.cjs")],
    env: { MIGRATOR_POD_HOST: new URL(COMMUNITY_ORIGIN).host },
  };
}
