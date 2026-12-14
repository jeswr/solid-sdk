// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-5.6 Codex
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, sep } from "node:path";
import { validatePredecessorOrigins } from "@jeswr/suite-native";
import { type MobileEnv, suiteMode, suiteOrigin } from "./config.ts";

const escapeXml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Renders the bundled offline page for this build's suite origin (no script, no bridge). */
export function renderOfflinePage(template: string, env: MobileEnv): string {
  const page = template.replaceAll("{{SUITE_URL}}", escapeXml(suiteOrigin(env).href));
  if (page.includes("{{")) throw new Error("offline template has an unknown placeholder");
  return page;
}

const APP_BOUND = /(<key>WKAppBoundDomains<\/key>\s*<array>)[\s\S]*?(<\/array>)/;
const APP_BOUND_ENTRY = /\t<key>WKAppBoundDomains<\/key>\s*<array>[\s\S]*?<\/array>/;
const NO_APP_BOUND = "\t<!-- WKAppBoundDomains: none in bundled mode (MOB-P3 E6) -->";

/**
 * Points the iOS app-bound domain list at this build's suite hostname (DESIGN D2). Bundled mode
 * removes the list (E6), leaving a marker so a later remote build restores it in place.
 */
export function withAppBoundDomain(plist: string, env: MobileEnv): string {
  if (suiteMode(env) === "bundled") {
    if (plist.includes(NO_APP_BOUND)) return plist;
    if (!APP_BOUND_ENTRY.test(plist)) throw new Error("Info.plist has no WKAppBoundDomains array");
    return plist.replace(APP_BOUND_ENTRY, NO_APP_BOUND);
  }
  const host = escapeXml(suiteOrigin(env).hostname);
  if (plist.includes(NO_APP_BOUND)) {
    return plist.replace(
      NO_APP_BOUND,
      `\t<key>WKAppBoundDomains</key>\n\t<array>\n\t\t<string>${host}</string>\n\t</array>`,
    );
  }
  if (!APP_BOUND.test(plist)) throw new Error("Info.plist has no WKAppBoundDomains array");
  return plist.replace(APP_BOUND, `$1\n\t\t<string>${host}</string>\n\t$2`);
}

const LOCAL_ATS_START = "<!-- BEGIN GENERATED DEBUG LOCAL NETWORKING -->";
const LOCAL_ATS_END = "<!-- END GENERATED DEBUG LOCAL NETWORKING -->";
const LOCAL_ATS = new RegExp(`\\n\\t${LOCAL_ATS_START}[\\s\\S]*?${LOCAL_ATS_END}\\n`);

/** Reversible debug loopback ATS; the App build phase rejects it in every non-Debug product. */
export function withLocalNetworking(plist: string, env: MobileEnv): string {
  const clean = plist.replace(LOCAL_ATS, "\n");
  // Bundled builds load nothing from loopback servers.
  if (suiteMode(env) === "bundled") return clean;
  const origin = suiteOrigin(env);
  if (env.MOBILE_DEBUG !== "1" || !["localhost", "127.0.0.1"].includes(origin.hostname)) {
    return clean;
  }
  if (clean.includes("<key>NSAppTransportSecurity</key>")) {
    throw new Error("Info.plist already has an unmanaged NSAppTransportSecurity entry");
  }
  const exception = `\n\t${LOCAL_ATS_START}
\t<key>NSAppTransportSecurity</key>
\t<dict>
\t\t<key>NSAllowsLocalNetworking</key>
\t\t<true/>
\t</dict>
\t${LOCAL_ATS_END}\n`;
  return clean.replace(/\n<\/dict>\s*<\/plist>/, `${exception}</dict>\n</plist>`);
}

/**
 * Refuses a bundle that was not built for the native target or whose Client ID Document is not an
 * https URL (MOB-P3 E11), or that lacks the route manifest or 404 page the native resolvers need.
 */
export function checkBundle(exportDir: URL): void {
  const file = (name: string) => new URL(name, exportDir);
  if (!existsSync(file("build-info.json"))) {
    throw new Error("The suite export has no build-info.json; run build:native in apps/suite");
  }
  const info = JSON.parse(readFileSync(file("build-info.json"), "utf8")) as Record<string, unknown>;
  if (info.target !== "native")
    throw new Error("The suite export was not built for the native target");
  const clientId = typeof info.clientIdUrl === "string" ? URL.parse(info.clientIdUrl) : null;
  if (clientId?.protocol !== "https:" || clientId.username || clientId.password) {
    throw new Error("The suite export's Client ID URL must be https");
  }
  const predecessors = validatePredecessorOrigins(info.predecessorOrigins);
  if (!predecessors.valid) throw new Error("Invalid predecessorOrigins");
  if (new Set(predecessors.origins).size !== predecessors.origins.length)
    throw new Error("Duplicate predecessorOrigins");
  for (const name of ["route-manifest.json", "404.html", "index.html"]) {
    if (!existsSync(file(name))) throw new Error(`The suite export has no ${name}`);
  }
}

/** Stage outside the live tree so a failed copy leaves the last complete export available. */
function replaceBundle(root: URL, exportDir: URL): void {
  const source = realpathSync(exportDir);
  const target = join(realpathSync(root), "www-bundled");
  const destination = existsSync(target) ? realpathSync(target) : target;
  if (
    source === destination ||
    source.startsWith(destination + sep) ||
    destination.startsWith(source + sep)
  ) {
    throw new Error("The suite export and www-bundled must not overlap");
  }
  const staging = mkdtempSync(`${target}-`);
  const next = join(staging, "next");
  const previous = join(staging, "previous");
  // A moved relative symlink may look dangling in staging. Track the rename itself.
  let backedUp = false;
  try {
    cpSync(source, next, { recursive: true });
    if (existsSync(target)) {
      renameSync(target, previous);
      backedUp = true;
    }
    try {
      renameSync(next, target);
    } catch (error) {
      if (backedUp) {
        renameSync(previous, target);
        backedUp = false;
      }
      throw error;
    }
    backedUp = false;
  } finally {
    // If even rollback failed, preserve the only remaining copy of the old export.
    if (!backedUp) rmSync(staging, { recursive: true, force: true });
  }
}

/**
 * Writes the web directory and the iOS build policy; run before `cap sync`. Remote mode renders
 * www/offline.html; bundled mode copies the suite's native export into www-bundled, from
 * `SUITE_EXPORT_DIR` (default apps/suite/www).
 */
export function prepareNative(root: URL, env: MobileEnv & { SUITE_EXPORT_DIR?: string }): void {
  if (suiteMode(env) === "bundled") {
    const exportDir = env.SUITE_EXPORT_DIR
      ? new URL(`${env.SUITE_EXPORT_DIR.replace(/\/?$/, "/")}`, root)
      : new URL("../suite/www/", root);
    checkBundle(exportDir);
    replaceBundle(root, exportDir);
  } else {
    const template = readFileSync(new URL("templates/offline.html", root), "utf8");
    writeFileSync(new URL("www/offline.html", root), renderOfflinePage(template, env));
  }
  const plistPath = new URL("ios/App/App/Info.plist", root);
  writeFileSync(
    plistPath,
    withLocalNetworking(withAppBoundDomain(readFileSync(plistPath, "utf8"), env), env),
  );
}
