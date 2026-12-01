// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80a)
/** biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers. */

import { fsyncDir } from "@jeswr/agent-reference/store/state";
import { randomUUID } from "crypto";
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  linkSync,
  openSync,
  readSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "fs";
import { dirname, join } from "path";

export const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === "ENOENT";
export const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Who may have written a file that is read: `any` (no check), `private` (owned by this account
 * and closed to group and others, for secrets) or `owned` (owned by this account and writable
 * by nobody else, for a pinned public record that nobody else may replace).
 */
export type Custody = "any" | "private" | "owned";

/** Read a regular local file without following a symlink or blocking on a FIFO. */
export function readLocal(
  path: string,
  max = 128 * 1024,
  privateKey: boolean | Custody = false,
): string {
  const custody: Custody = privateKey === true ? "private" : privateKey || "any";
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.size > max ||
      (custody !== "any" &&
        (stat.uid !== process.getuid?.() ||
          (stat.mode & (custody === "private" ? 0o077 : 0o022)) !== 0))
    )
      throw new Error("Unsafe local file");
    const buffer = Buffer.alloc(max + 1);
    let size = 0;
    while (size <= max) {
      const count = readSync(fd, buffer, size, buffer.length - size, null);
      if (!count) return new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, size));
      size += count;
    }
    throw new Error("Local file exceeds limit");
  } finally {
    closeSync(fd);
  }
}

export function readOptional(path: string, max?: number): string | undefined {
  try {
    return readLocal(path, max);
  } catch (error) {
    if (!missing(error)) throw error;
  }
}

/** Remove a directory entry (a symlink itself, never its target). A missing entry is fine. */
export function removeOptional(path: string) {
  try {
    unlinkSync(path);
  } catch (error) {
    if (!missing(error)) throw error;
  }
}

/** Publish complete files and make the directory update durable. */
export function writeLocal(path: string, value: string, mode = 0o600, replace = true) {
  const dir = dirname(path);
  const temporary = join(dir, `.${randomUUID()}.tmp`);
  const fd = openSync(temporary, "wx", mode);
  try {
    try {
      writeFileSync(fd, value);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    if (replace) renameSync(temporary, path);
    else linkSync(temporary, path);
    fsyncDir(dir);
  } finally {
    rmSync(temporary, { force: true });
  }
}
