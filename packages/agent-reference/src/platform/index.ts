// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-09-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-09-c)
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { readFileSync } from "fs";

// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
export { AsyncLocalStorage } from "async_hooks";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
export { Buffer } from "buffer";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
export { spawnSync } from "child_process";
export {
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  randomBytes,
  randomUUID,
  sign,
  timingSafeEqual,
  // biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
} from "crypto";
export {
  appendFileSync,
  chmodSync,
  closeSync,
  existsSync,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  renameSync,
  rmSync,
  truncateSync,
  unlinkSync,
  writeFileSync,
  writeSync,
  // biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
} from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
export { open } from "fs/promises";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
export { createServer, type IncomingMessage, type ServerResponse } from "http";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
export { registerHooks } from "module";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
export { hostname } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
export { basename, dirname, join, resolve, sep } from "path";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
export { default as process } from "process";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
export { fileURLToPath, pathToFileURL } from "url";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
export { isDeepStrictEqual } from "util";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
export { gunzipSync, gzipSync } from "zlib";

export { readFileSync };

const packageRoot = new URL("../../", import.meta.url);

export function packageFile(name: string): Buffer {
  return readFileSync(new URL(name, packageRoot));
}

export function packageText(name: string): string {
  return readFileSync(new URL(name, packageRoot), "utf8");
}
