// AUTHORED-BY Claude Opus 5.6

// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { randomBytes, randomUUID } from "crypto";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { link, unlink, writeFile } from "fs/promises";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { join } from "path";
import { readRegular } from "./io.js";
import { digest } from "./parsers.js";

const keyPath = (directory: string, webId: string) =>
  join(directory, `.identity-key-${digest(["identity-key-v1", webId])}`);

/** The owner's key if this device has made one. An unsafe or damaged key file throws. */
export async function storedIdentityKey(
  directory: string,
  webId: string,
  signal: AbortSignal,
): Promise<Uint8Array | undefined> {
  let text: string;
  try {
    text = await readRegular(keyPath(directory, webId), signal, true);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  if (!/^[a-f0-9]{64}$/.test(text)) throw new Error("Invalid capture identity key");
  return Uint8Array.from(Buffer.from(text, "hex"));
}

/**
 * The secret that keys fingerprints of unredacted content, one per owner WebID. It is made on
 * first use, kept in the private capture directory and never queued or uploaded.
 */
export async function ownerIdentityKey(
  directory: string,
  webId: string,
  signal: AbortSignal,
): Promise<Uint8Array> {
  const stored = await storedIdentityKey(directory, webId, signal);
  if (stored) return stored;
  const key = randomBytes(32);
  const temp = join(directory, `.tmp-${randomUUID()}`);
  try {
    await writeFile(temp, key.toString("hex"), { flag: "wx", mode: 0o600, signal });
    // Linking never replaces a key: when two hooks start together, both use the first one.
    await link(temp, keyPath(directory, webId)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    });
  } finally {
    await unlink(temp).catch(() => {});
  }
  return (await storedIdentityKey(directory, webId, signal)) ?? Uint8Array.from(key);
}
