// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import { access, readFile, stat } from "node:fs/promises";
import { assertCspHashes } from "./csp-hashes.mjs";
import { filesUnder } from "./route-manifest.mjs";

/**
 * Next's browser fallback for bare `crypto` is crypto-browserify (about 1.4 MB with bn.js and
 * elliptic). The suite maps pkg-memory's `node:crypto` to a hash shim, so the export must never
 * carry it: a new client import of bare `crypto` would otherwise only show up against the size cap.
 * Its export names survive minification; nothing else in the client graph defines this one.
 */
const CRYPTO_BROWSERIFY = /\bcreateDiffieHellmanGroup\b/;

export async function checkNative(exportDir, limit = 40_000_000) {
  for (const name of ["api", "api.html"]) {
    if (
      await access(`${exportDir}/${name}`).then(
        () => true,
        () => false,
      )
    )
      throw new Error("Server API routes must not enter the native export");
  }
  let bytes = 0;
  for (const path of await filesUnder(exportDir)) {
    bytes += (await stat(path)).size;
    const text = (await readFile(path)).toString("utf8");
    if (/DEMO_|dev\/components/.test(text))
      throw new Error(`Fixture marker in native export: ${path}`);
    if (path.endsWith(".js") && CRYPTO_BROWSERIFY.test(text))
      throw new Error(`crypto-browserify in native export: ${path}`);
    if (path.endsWith(".html")) assertCspHashes(text);
  }
  console.log(`Native bundle: ${bytes} bytes (${(bytes / 1_000_000).toFixed(2)} MB / 40 MB)`);
  if (bytes > limit) throw new Error("Native bundle exceeds 40 MB");
  return bytes;
}

if (process.argv[1] === new URL(import.meta.url).pathname) await checkNative(process.argv[2]);
