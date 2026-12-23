// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
import { spawn } from "node:child_process";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkNative } from "./check-native.mjs";
import { writeCsp } from "./csp-hashes.mjs";
import { nativeSettings } from "./native-settings.mjs";
import { checkServerFeatures, filesUnder, writeManifest } from "./route-manifest.mjs";
import {
  clearStage,
  includeNativeSource,
  nativeLocaleBootScript,
  pruneFullPayloads,
  stageCalendarRoutes,
  stageLocaleBoot,
} from "./stage-native.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
// Browser instrumentation and its in-memory session never enter the distributable export.
const browserTest = process.argv.includes("--browser-test");
const stage = join(root, ".native-stage", ...(browserTest ? ["browser"] : []));
const www = browserTest ? join(stage, "www") : join(root, "www");
const info = nativeSettings(process.env);
const adaptations = [
  "api/ route handlers excluded; feedback uses the deployed suite or a local download",
  "public/media excluded; the welcome videos are watched on the web suite",
  "public/samples folders excluded; only the web demo pod reads those photos, songs and files",
  "dev/ routes excluded from the native build graph",
  ".well-known/ route handlers excluded (the Client ID Document is served by the deployed suite)",
  "native / entry redirects to /drive/my (the web / chooses by session)",
  "app sessions follow the native shell account, with signed-out fallback outside the shell",
  "shell demo account disabled; demo-pod and Health knowledge sample modules replaced by inert stand-ins",
  "the root layout's language script is one static file in _next/static, not inline in every page",
  "Drive preview interception uses the plain /drive/p/[ref] route on native",
  "Univer hyphenation patterns for languages other than en-us are excluded (auto-hyphenation is never enabled)",
  "__next._full.txt RSC payloads excluded; static-export navigation reads the identical index.txt",
];
// Keeps Next's upgrade-reminder retry receipt, so a build it stopped once continues on retry.
await clearStage(stage);
await rm(www, { recursive: true, force: true });
await mkdir(stage, { recursive: true });
await cp(join(root, "src"), join(stage, "src"), {
  recursive: true,
  // The Client ID Document is served by the deployed suite (MOB-P3 E7), never by the bundle.
  filter: (path) => includeNativeSource(path, root),
});
await stageCalendarRoutes(join(stage, "src"));
const localeBoot = await nativeLocaleBootScript(join(stage, "src"));
const localeBootFile = await stageLocaleBoot(join(stage, "src"), localeBoot);
// The web deployment has no / route; the local WebView starts at /.
await writeFile(
  join(stage, "src/app/page.tsx"),
  `// AUTHORED-BY Codex GPT-6
import { redirect } from "next/navigation";
export default function NativeEntry() { redirect("/drive/my/"); }
`,
);
// Do not include seed code even in an unreferenced staged module. The shell still imports these
// two modules for its demo account, which the native build turns off (NEXT_PUBLIC_SUITE_DEMO=0),
// so inert stand-ins keep the imports resolving and fail closed if anything calls them.
await rm(join(stage, "src/lib/demo-pod"), { recursive: true });
await mkdir(join(stage, "src/lib/demo-pod"));
await writeFile(
  join(stage, "src/lib/demo-pod/seed.ts"),
  `// AUTHORED-BY Claude Opus 5.5
export async function buildDemoSeed(_now: number): Promise<never> {
  throw new Error("The native app has no demo pod");
}
`,
);
// Shared code asks these whether an address belongs to the demo; on native none does.
await writeFile(
  join(stage, "src/lib/demo-pod/constants.ts"),
  `// AUTHORED-BY Claude Opus 5.6
export const DEMO_ROOT = "https://demo.invalid/";
export const DEMO_WEBID = "https://demo.invalid/profile/card#me";
export const DEMO_PLAIN_KEY = "suite.demo.plain";
export function isDemoAddress(_value: string): boolean {
  return false;
}
export function demoPublicFetch(_session: unknown): typeof globalThis.fetch {
  return (input, init) => globalThis.fetch(input, init);
}
`,
);
await writeFile(
  join(stage, "src/lib/demo-pod/search.ts"),
  `// AUTHORED-BY Claude Opus 5.6
export async function demoSearchSeed(): Promise<never[]> {
  return [];
}
`,
);
// Samples name their assets with this; without a demo pod nothing ever stores or reads one.
await writeFile(
  join(stage, "src/lib/demo-pod/assets.ts"),
  `// AUTHORED-BY Claude Opus 5.6
export interface DemoAsset {
  readonly path: string;
  readonly size: number;
}
export function assetMarker(_asset: DemoAsset): Uint8Array<ArrayBuffer> {
  throw new Error("The native app has no demo pod");
}
export function assetOf(_body: Uint8Array): DemoAsset | undefined {
  return undefined;
}
export function storedSize(body: Uint8Array): number {
  return body.byteLength;
}
export function assetStream(_asset: DemoAsset): ReadableStream<Uint8Array> {
  throw new Error("The native app has no demo pod");
}
`,
);
// Apps import their samples beside their real data code, and those take their dates from here.
await mkdir(join(stage, "src/lib/demo-pod/story"));
await cp(
  join(root, "src/lib/demo-pod/story/facts.ts"),
  join(stage, "src/lib/demo-pod/story/facts.ts"),
);
// The shell's demo account and demo search items, without the seed's names or data.
await writeFile(
  join(stage, "src/shell/session/demo-backend.ts"),
  `// AUTHORED-BY Claude Opus 5.5
import type { SessionBackend, SuiteAccount } from "./types";

export const demoAccount: SuiteAccount = {
  id: "demo",
  webId: "https://demo.invalid/profile/card#me",
  name: "Demo",
  storageUrl: "https://demo.invalid/",
  kind: "demo",
};

const unavailable = () => Promise.reject(new Error("The native app has no demo pod"));

export class DemoBackend implements SessionBackend {
  readonly kind = "demo";
  async restore(): Promise<SuiteAccount | null> {
    return null;
  }
  signIn(): Promise<SuiteAccount> {
    return unavailable();
  }
  async signOut(): Promise<void> {}
  fetchFor(): typeof fetch {
    return unavailable;
  }
  onExpired(): () => void {
    return () => {};
  }
}
`,
);
await writeFile(
  join(stage, "src/shell/search/demo-items.ts"),
  `// AUTHORED-BY Claude Opus 5.5
import type { LocalSearchItem } from "./local-source";
export function demoSearchItems(_seed: readonly unknown[]): LocalSearchItem[] {
  return [];
}
`,
);
// Health's knowledge view loads its fictional sample only in a demo session, which native never has.
await writeFile(
  join(stage, "src/apps/health/lib/knowledge/demo.ts"),
  `// AUTHORED-BY Claude Opus 5.5
export async function createKnowledgeDemo(): Promise<never> {
  throw new Error("The native app has no demo pod");
}
`,
);
await writeFile(
  join(stage, "src/lib/demo-pod/browser.ts"),
  `// AUTHORED-BY Claude Opus 5.5
export class DemoStorageError extends Error {}
interface DemoPodStandIn {
  fetch: typeof globalThis.fetch;
  subscribe(listener: (url: string) => void): () => void;
  snapshot(): { resources: [string, { body: Uint8Array }][] };
}
export async function getDemoPod(): Promise<DemoPodStandIn> {
  throw new Error("The native app has no demo pod");
}
export async function resetDemoPod(): Promise<never> {
  throw new Error("The native app has no demo pod");
}
`,
);
await cp(
  join(root, "src/lib/session/native-session.tsx"),
  join(stage, "src/lib/session/pod-session.tsx"),
);
if (browserTest) {
  for (const name of ["assets.ts", "pod.ts"])
    await cp(join(root, "src/lib/demo-pod", name), join(stage, "src/lib/demo-pod", name));
  await cp(
    join(root, "test/native-browser/session.tsx"),
    join(stage, "src/lib/session/pod-session.tsx"),
  );
  await cp(
    join(root, "test/native-browser/probe.tsx"),
    join(stage, "src/lib/native-browser-probe.tsx"),
  );
  const page = join(stage, "src/app/(suite)/drive/f/[ref]/page.tsx");
  await writeFile(
    page,
    `import { NativeRouteProbe } from "@/lib/native-browser-probe";\n${await readFile(page, "utf8")}`.replace(
      "<FolderRefView />",
      "<NativeRouteProbe><FolderRefView /></NativeRouteProbe>",
    ),
  );
}
for (const file of ["next.config.ts", "postcss.config.mjs", "tsconfig.json", "package.json"])
  await cp(join(root, file), join(stage, file));
// tsconfig paths into the app's node_modules (the Yjs singleton) are relative to the config.
const tsconfig = join(stage, "tsconfig.json");
await writeFile(
  tsconfig,
  (await readFile(tsconfig, "utf8")).replaceAll(
    '"./node_modules/',
    `"${relative(stage, root).split(sep).join("/")}/node_modules/`,
  ),
);
await cp(join(root, "public"), join(stage, "public"), {
  recursive: true,
  // Welcome videos and the demo pod's files stay on the web suite: they would push the bundle
  // past its size budget, and the native app has no demo pod to read them. Mail's sample
  // mailbox, the one file beside those folders, can be added to any account.
  filter: (path) => {
    const samples = join(root, "public/samples");
    if (path.startsWith(samples + sep)) return path === join(samples, "sample-mailbox.mbox");
    return path !== join(root, "public/fixtures") && path !== join(root, "public/media");
  },
});
for (const path of await filesUnder(join(stage, "src/app"))) {
  if (!path.endsWith("/page.tsx")) continue;
  const source = await readFile(path, "utf8");
  // Next statically analyses route config, so native staging writes a literal.
  await writeFile(
    path,
    source.replace(/export const dynamicParams = true;/g, "export const dynamicParams = false;"),
  );
}
const css = join(stage, "src/app/globals.css");
await writeFile(
  css,
  (await readFile(css, "utf8")).replace("../../../../packages/", "../../../../../packages/"),
);
process.env.NEXT_PUBLIC_SUITE_TARGET = info.target;
const { default: config } = await import(pathToFileURL(join(stage, "next.config.ts")).href);
// Check before Next executes server components, and again while generating the manifest.
await checkServerFeatures(join(stage, "src"), config, root);
await new Promise((resolve, reject) => {
  const child = spawn(
    process.execPath,
    [join(root, "node_modules/next/dist/bin/next"), "build", stage, "--webpack"],
    {
      cwd: root,
      stdio: "inherit",
      env: {
        ...process.env,
        NEXT_PUBLIC_SUITE_TARGET: info.target,
        NEXT_PUBLIC_APP_BASE_URL: info.appBaseUrl,
        NEXT_PUBLIC_PUBLIC_SUITE_URL: info.publicSuiteUrl,
        NEXT_PUBLIC_CLIENT_ID_URL: info.clientIdUrl,
        NEXT_PUBLIC_PUSH_RELAY_URL: info.pushRelayUrl ?? "",
        // The demo pod is web-only; staging replaces it with inert stand-ins.
        NEXT_PUBLIC_SUITE_DEMO: "0",
        NEXT_TELEMETRY_DISABLED: "1",
      },
    },
  );
  child.once("error", reject);
  child.once("exit", (code) =>
    code === 0 ? resolve() : reject(new Error(`Native Next build exited ${code}`)),
  );
});
await cp(join(stage, "out"), www, { recursive: true });
await writeFile(join(www, localeBootFile), localeBoot);
const pruned = await pruneFullPayloads(www);
console.log(`Native export: ${pruned} bytes of duplicate __next._full.txt payloads removed`);
await writeFile(join(www, "build-info.json"), `${JSON.stringify(info, null, 2)}\n`);
await writeManifest({
  appDir: join(stage, "src/app"),
  sourceRoot: join(stage, "src"),
  projectRoot: root,
  exportDir: www,
  config,
  adaptations,
});
await writeCsp(www);
await checkNative(www);
