// AUTHORED-BY GPT-6.3 Astra
import { StorageError } from "@jeswr/storage-client";

/** Two writes met. The document is no longer what the writer took it for. */
export const clash = (error: unknown) =>
  error instanceof StorageError &&
  (error.code === "precondition-failed" || error.code === "conflict");
export const missing = (error: unknown) =>
  error instanceof StorageError && error.code === "not-found";
export const strongVersion = (etag: string | null): etag is string =>
  !!etag && /^"[^"\r\n]*"$/.test(etag);

export async function stamp(parts: unknown[]) {
  const bytes = new TextEncoder().encode(JSON.stringify(parts));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
