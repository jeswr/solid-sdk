// AUTHORED-BY Claude Opus 5.6
/**
 * Gives every page the web build prerendered a policy that runs the Suite's own script files and
 * the inline scripts in that page, matched by hash, and no others. Documents opened from a
 * page's blob: URLs inherit it.
 *
 * Next writes each page's data as an inline script, so the hashes differ per page and one
 * response header cannot hold them. Pages with an item in their address (`/docs/d/[ref]`) are
 * rendered when first requested; opened directly, they carry the response headers of
 * next.config.ts only, with a wider script policy. Opened from another page they stay in that page's document and policy.
 */
import { readFile, writeFile } from "node:fs/promises";
import { assertParseableScripts, hash, inlineBodies } from "./csp-hashes.mjs";
import { filesUnder } from "./route-manifest.mjs";

const MARKER = 'http-equiv="Content-Security-Policy"';

export function addWebCsp(html) {
  if (html.includes(MARKER)) throw new Error("CSP already exists");
  assertParseableScripts(html);
  const hashes = [...new Set(inlineBodies(html, "script").map(hash))];
  // 'wasm-unsafe-eval': the demo pod is WebAssembly. JavaScript eval stays refused.
  const policy = ["script-src 'self' 'wasm-unsafe-eval'", ...hashes].join(" ");
  // Before every script, including the ones Next puts first in <head>.
  const result = html.replace(
    /<head(?:\s[^>]*)?>/i,
    (head) => `${head}<meta ${MARKER} content="${policy}; script-src-attr 'none'"/>`,
  );
  if (result === html) throw new Error("Missing HTML head for CSP");
  return result;
}

export async function writeWebCsp(directory) {
  const pages = (await filesUnder(directory)).filter((path) => path.endsWith(".html"));
  if (!pages.length) throw new Error("No prerendered pages");
  for (const path of pages) await writeFile(path, addWebCsp(await readFile(path, "utf8")));
  console.log(`Web script policy: ${pages.length} pages`);
}

/** Fails when a prerendered page would be served without its script policy. */
export async function checkWebCsp(directory) {
  const pages = (await filesUnder(directory)).filter((path) => path.endsWith(".html"));
  if (!pages.length) throw new Error("No prerendered pages");
  for (const path of pages)
    if (!(await readFile(path, "utf8")).includes(MARKER))
      throw new Error(`Page without a script policy: ${path}`);
}

if (process.argv[1] === new URL(import.meta.url).pathname)
  await writeWebCsp(process.argv[2] ?? ".next/server/app");
