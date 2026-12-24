// AUTHORED-BY Claude Opus 5.5
import { CapabilitiesError } from "./errors.js";
import { deriveFeatures } from "./features.js";
import { probe } from "./probe.js";
import { defaultCache, resolveAnnouncing } from "./resolve.js";
import type { Features, ProbeResult, ResolveOptions, StorageDescription } from "./types.js";

/**
 * Resolve the storage of `url`, probe a Solid root only when the description leaves
 * `accessControl` or `patch` unknown, and derive the features. The probe is cached with the
 * description, so a fresh hit needs no network. LWS storages are never probed.
 * A failed probe is not fatal: the affected features stay `unknown` and the next call retries.
 * @throws {CapabilitiesError} When the description itself cannot be resolved.
 */
export async function capabilities(url: string, options: ResolveOptions): Promise<Features> {
  return (await discover(url, options)).features;
}

/**
 * The storage description of `url` and the features `capabilities()` derives from it. A Solid
 * root discovered afresh is probed while its description is still being read, because nearly
 * every server needs both; the probe is dropped when the description turns out to say it all.
 * @throws {CapabilitiesError} When the description itself cannot be resolved.
 */
export async function discoverStorage(
  url: string,
  options: ResolveOptions,
): Promise<{ description: StorageDescription; features: Features }> {
  return discover(url, options, true);
}

async function discover(
  url: string,
  options: ResolveOptions,
  probeEarly = false,
): Promise<{ description: StorageDescription; features: Features }> {
  const cache = options.cache ?? defaultCache;
  const { fetch, signal, now } = options;
  let early: { root: string; result: Promise<ProbeResult> } | undefined;
  const announced = (root: string, head: Headers | undefined) => {
    early = { root, result: probe(root, fetch, { signal, now, head }) };
    // Awaited below if it is wanted at all.
    early.result.catch(() => {});
  };
  const description = await resolveAnnouncing(
    url,
    { ...options, cache },
    probeEarly ? announced : undefined,
  );
  const known = (await cache.get(description.id))?.probe;
  const features = deriveFeatures(description, known);
  if (
    description.protocol !== "solid" ||
    known !== undefined ||
    (features.accessControl.state !== "unknown" && features.patch.state !== "unknown")
  ) {
    return { description, features };
  }
  let result: ProbeResult;
  try {
    result = await (early?.root === description.root
      ? early.result
      : probe(description.root, fetch, { signal, now }));
  } catch (error) {
    if (signal?.aborted || !(error instanceof CapabilitiesError)) throw error;
    return { description, features };
  }
  // Only attach the probe to the same cache generation: if the record was deleted (logout,
  // invalidation) or replaced while the probe was in flight, do not resurrect or overwrite it.
  // A cache without the atomic attachProbe() is never written: the probe is simply repeated.
  await cache.attachProbe?.(description.id, description, result);
  return { description, features: deriveFeatures(description, result) };
}
