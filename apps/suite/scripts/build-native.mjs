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
  stageWithoutChat,
} from "./stage-native.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
// Browser instrumentation never enters the distributable export.
const browserTest = process.argv.includes("--browser-test");
const stage = join(root, ".native-stage", ...(browserTest ? ["browser"] : []));
const www = browserTest ? join(stage, "www") : join(root, "www");
const info = nativeSettings(process.env);
const adaptations = [
  "api/ route handlers excluded; feedback uses the deployed suite or a local download",
  "public/media excluded; the welcome videos are watched on the web suite",
  "dev/ routes excluded from the native build graph",
  ".well-known/ route handlers excluded (the Client ID Document is served by the deployed suite)",
  "native / entry opens the account's start page, or sign-in (the web / chooses on the server)",
  "app sessions follow the native shell account, with signed-out fallback outside the shell",
  "the root layout's language script is one static file in _next/static, not inline in every page",
  ...(info.without === "chat" ? ["/chat routes show a page that opens the web suite"] : []),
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
if (info.without === "chat") await stageWithoutChat(join(stage, "src"));
const localeBoot = await nativeLocaleBootScript(join(stage, "src"));
const localeBootFile = await stageLocaleBoot(join(stage, "src"), localeBoot);
// The web deployment has no / route; the local WebView starts at /.
await writeFile(
  join(stage, "src/app/page.tsx"),
  `// AUTHORED-BY Codex GPT-6
import { PhoneEntry } from "@/shell/phone/entry";
export default PhoneEntry;
`,
);
await cp(
  join(root, "src/lib/session/native-session.tsx"),
  join(stage, "src/lib/session/pod-session.tsx"),
);
if (browserTest) {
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
  // Welcome videos stay on the web suite: they would push the bundle past its size budget.
  filter: (path) => path !== join(root, "public/fixtures") && path !== join(root, "public/media"),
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
        // Checking the types takes more than Node's default heap, as in the web build.
        NODE_OPTIONS: `--max-old-space-size=6144 ${process.env.NODE_OPTIONS ?? ""}`.trim(),
        NEXT_PUBLIC_SUITE_TARGET: info.target,
        NEXT_PUBLIC_SUITE_WITHOUT: info.without,
        NEXT_PUBLIC_APP_BASE_URL: info.appBaseUrl,
        NEXT_PUBLIC_PUBLIC_SUITE_URL: info.publicSuiteUrl,
        NEXT_PUBLIC_CLIENT_ID_URL: info.clientIdUrl,
        NEXT_PUBLIC_PUSH_RELAY_URL: info.pushRelayUrl ?? "",
        // The demo lives on the device, so the app can be tried before having a pod (store
        // reviewers need that too).
        NEXT_PUBLIC_SUITE_DEMO: process.env.NEXT_PUBLIC_SUITE_DEMO ?? "1",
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
