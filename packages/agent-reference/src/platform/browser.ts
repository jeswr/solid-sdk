// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-09-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-09-c)
// AUTHORED-BY Claude Opus 5.5 (L1 train 1: gzipped embedded files)
import { Buffer } from "./browser-buffer.js";
import { gunzipSync } from "./browser-gzip.js";
import { packageFiles } from "./package-files.js";

export {
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  randomBytes,
  randomUUID,
  sign,
  timingSafeEqual,
} from "./browser-crypto.js";
export { gunzipSync, gzipSync } from "./browser-gzip.js";
export { Buffer };

export class AsyncLocalStorage<T> {
  #store: T | undefined;

  run<Result>(store: T | undefined, fn: () => Result): Result {
    const previous = this.#store;
    this.#store = store;
    try {
      return fn();
    } finally {
      // The store is visible only during the synchronous part of fn.
      // Asynchronous re-entry is undetected and waits on the runtime's own queue.
      this.#store = previous;
    }
  }

  exit<Result>(fn: () => Result): Result {
    return this.run(undefined, fn);
  }

  getStore(): T | undefined {
    return this.#store;
  }
}

/** Compare acyclic JSON-like values, undefined, sparse arrays and Uint8Array byte views. */
export function isDeepStrictEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const prototype = Object.getPrototypeOf(a);
  if (prototype !== Object.getPrototypeOf(b)) return false;
  if (a instanceof Uint8Array && b instanceof Uint8Array)
    return a.length === b.length && a.every((byte, index) => byte === b[index]);
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
  } else if (prototype !== Object.prototype && prototype !== null) {
    return false;
  }
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  return keys.every((key) => Object.hasOwn(right, key) && isDeepStrictEqual(left[key], right[key]));
}

export const process = { env: {}, pid: 0 };
export const sep = "/";

export function createServer(): never {
  throw new Error("Direct HTTP listening is not available in a browser");
}

function unavailable(..._args: unknown[]): never {
  throw new Error("not available in a browser");
}

export {
  unavailable as appendFileSync,
  unavailable as basename,
  unavailable as chmodSync,
  unavailable as closeSync,
  unavailable as dirname,
  unavailable as existsSync,
  unavailable as fileURLToPath,
  unavailable as fstatSync,
  unavailable as fsyncSync,
  unavailable as hostname,
  unavailable as join,
  unavailable as linkSync,
  unavailable as lstatSync,
  unavailable as mkdirSync,
  unavailable as open,
  unavailable as openSync,
  unavailable as pathToFileURL,
  unavailable as readFileSync,
  unavailable as readdirSync,
  unavailable as readSync,
  unavailable as registerHooks,
  unavailable as renameSync,
  unavailable as resolve,
  unavailable as rmSync,
  unavailable as spawnSync,
  unavailable as truncateSync,
  unavailable as unlinkSync,
  unavailable as writeFileSync,
  unavailable as writeSync,
};

function embeddedFile(name: string): Buffer {
  const encoded = Object.hasOwn(packageFiles, name) ? packageFiles[name] : undefined;
  if (encoded === undefined) throw new Error(`Unknown embedded package file: ${name}`);
  return gunzipSync(Buffer.from(encoded, "base64"));
}

export { embeddedFile as packageFile };

export function packageText(name: string): string {
  return embeddedFile(name).toString("utf8");
}
