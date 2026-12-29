// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { filesUnder } from "./route-manifest.mjs";

const origins = ["https://localhost", "capacitor://localhost"];
const staticSources = origins.map((origin) => `${origin}/_next/static/`).join(" ");
const unsafeScriptKeywords = new Set(["'unsafe-eval'", "'unsafe-inline'", "'unsafe-hashes'"]);
export const hash = (body) => `'sha256-${createHash("sha256").update(body).digest("base64")}'`;

export function inlineBodies(html, tag) {
  // Consume quoted values as a whole, including any '>' or apparent attributes inside them.
  const attributes = `((?:[^"'<>]|"[^"]*"|'[^']*')*)`;
  return [...html.matchAll(new RegExp(`<${tag}\\b${attributes}>([\\s\\S]*?)<\\/${tag}\\s*>`, "gi"))]
    .filter((match) => {
      const names = [
        ...match[1].matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/g),
      ].map((attribute) => attribute[1].toLowerCase());
      return tag !== "script" || !names.includes("src");
    })
    .map((match) => match[2]);
}

/**
 * The attribute parser must account for every script start tag; anything it cannot parse
 * would otherwise go unhashed and unchecked.
 */
export function assertParseableScripts(html) {
  const starts = html.match(/<script\b/gi)?.length ?? 0;
  const closed =
    html.match(/<script\b((?:[^"'<>]|"[^"]*"|'[^']*')*)>[\s\S]*?<\/script\s*>/gi)?.length ?? 0;
  if (starts !== closed) throw new Error("Unparseable script element");
}

export function assertCspHashes(html) {
  const policy = /<meta http-equiv="Content-Security-Policy" content="([^"]*)"\s*\/?\s*>/i.exec(
    html,
  )?.[1];
  if (!policy) throw new Error("Missing Content-Security-Policy meta");
  const scripts = /(?:^|;)\s*script-src\s+([^;]+)/i.exec(policy)?.[1]?.split(/\s+/) ?? [];
  assertParseableScripts(html);
  // Hashes lock inline script; these keywords would reopen eval or inline script whatever
  // the hashes say. CSP names and keywords are case-insensitive, and every occurrence of a
  // script directive is checked (fail closed, though browsers honour only the first), as is
  // default-src, the fallback whenever a script directive is absent.
  for (const [, directive, value] of policy.matchAll(
    /(?:^|;)\s*(script-src(?:-elem|-attr)?|default-src)\s+([^;]+)/gi,
  )) {
    if (value.split(/\s+/).some((source) => unsafeScriptKeywords.has(source.toLowerCase())))
      throw new Error(`Unsafe script keyword in ${directive.toLowerCase()}`);
  }
  // addCsp emits exactly one script-src; without it scripts fall back to default-src unhashed.
  if (policy.match(/(?:^|;)\s*script-src\s/gi)?.length !== 1)
    throw new Error("Native CSP needs exactly one script-src");
  for (const body of inlineBodies(html, "script")) {
    if (!scripts.includes(hash(body))) throw new Error("Missing inline-script CSP hash");
  }
  if (policy.includes("'self'") || !policy.includes("frame-src 'none'"))
    throw new Error("Unsafe native CSP");
}

export function addCsp(html) {
  if (/http-equiv=["']Content-Security-Policy/i.test(html)) throw new Error("CSP already exists");
  const scriptHashes = [...new Set(inlineBodies(html, "script").map(hash))].join(" ");
  const nativeFiles = origins
    .flatMap((origin) =>
      ["_capacitor_file_", "_capacitor_content_"].map((prefix) => `${origin}/${prefix}/`),
    )
    .join(" ");
  const policy = [
    "default-src 'none'",
    // The only WebAssembly in the build is ZXing, which draws and reads the codes on Wallet's cards
    // (static/media/zxing_*.wasm). Compiling it needs 'wasm-unsafe-eval', which still refuses
    // JavaScript eval and inline code. writeCsp fails if another module arrives, or if these leave
    // and the keyword outlives them.
    `script-src ${staticSources} 'wasm-unsafe-eval' ${scriptHashes}`,
    "script-src-attr 'none'",
    `worker-src ${staticSources}`,
    // Radix's scroll lock (react-style-singleton) and Sonner insert <style> elements at
    // runtime, and the scroll lock's body holds computed pixel values, so no build-time hash
    // can match it. Any hash or nonce would also disable 'unsafe-inline'. Inline styles are
    // therefore allowed; scripts stay hash-locked, and img/connect already allow https:, so
    // CSS gives an injected page nothing script and image loads do not.
    `style-src ${staticSources} 'unsafe-inline'`,
    "style-src-attr 'unsafe-inline'",
    `font-src ${staticSources}`,
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    `connect-src ${origins.join(" ")} https: http: wss: ws:`,
    `img-src ${origins.join(" ")} https: http: data: blob: ${nativeFiles}`,
    `media-src ${origins.join(" ")} https: http: blob: ${nativeFiles}`,
    "form-action 'none'",
  ].join("; ");
  // The policy precedes every script, including next-themes' bootstrap.
  if (!/<head(?:\s[^>]*)?>/i.test(html)) throw new Error("Missing HTML head for CSP");
  const result = html.replace(
    /<head(?:\s[^>]*)?>/i,
    (head) => `${head}<meta http-equiv="Content-Security-Policy" content="${policy}">`,
  );
  assertCspHashes(result);
  return result;
}

const digestOf = async (path) =>
  createHash("sha256")
    .update(await readFile(path))
    .digest("hex");
/** Wallet's two modules, known by what they hold, since any file can take their name. */
const walletWasm = () =>
  Promise.all(
    ["zxing-wasm/writer/zxing_writer.wasm", "zxing-wasm/reader/zxing_reader.wasm"].map((module) =>
      digestOf(fileURLToPath(import.meta.resolve(module))),
    ),
  );

export async function writeCsp(exportDir) {
  const paths = await filesUnder(exportDir);
  const modules = paths.filter((path) => path.endsWith(".wasm"));
  const allowed = await walletWasm();
  for (const path of modules)
    if (!allowed.includes(await digestOf(path)))
      throw new Error(`Unexpected WebAssembly in the export: ${path}`);
  if (!modules.length) throw new Error("No WebAssembly in the export: drop 'wasm-unsafe-eval'");
  for (const path of paths) {
    if (!path.endsWith(".html")) continue;
    await writeFile(path, addCsp(await readFile(path, "utf8")));
  }
}

if (process.argv[1] === new URL(import.meta.url).pathname) await writeCsp(process.argv[2]);
