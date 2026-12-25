// AUTHORED-BY Claude Opus 5.5
import { CapabilitiesError } from "./errors.js";
import { deriveFeatures } from "./features.js";
import { probe } from "./probe.js";
import { defaultCache, resolveAnnouncing } from "./resolve.js";
import { inTurn } from "./turns.js";
import type {
  DescriptionCache,
  Features,
  ProbeResult,
  ResolveOptions,
  StorageDescription,
} from "./types.js";

/**
 * Resolve the storage of `url`, probe a Solid root only when the description leaves
 * `accessControl` or `patch` unknown, and derive the features. The probe is cached with the
 * description, so a fresh hit needs no network. LWS storages are never probed.
 * A failed probe is not fatal: the affected features stay `unknown` and the next call retries. So
 * does one that a passing fault (no answer, 408, 429, a 5xx) left without the access-control model.
 * Calls made together for one `url` and cache take turns, so the server is asked once.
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
  return inTurn(cache, `features ${url}`, options.signal, () =>
    derive(url, options, cache, probeEarly),
  );
}

async function derive(
  url: string,
  options: ResolveOptions,
  cache: DescriptionCache,
  probeEarly: boolean,
): Promise<{ description: StorageDescription; features: Features }> {
  const { signal, now } = options;
  let faulty = false;
  const watched: typeof globalThis.fetch = async (input, init) => {
    const asked = options.fetch(input, init);
    // A server without OPTIONS says 501, and always will.
    const { status } = await asked.catch(() => ({ status: 503 }));
    faulty ||= status === 408 || status === 429 || (status >= 500 && status !== 501);
    return asked;
  };
  let early: { root: string; result: Promise<ProbeResult> } | undefined;
  const announced = (root: string, head: Headers | undefined) => {
    early = { root, result: probe(root, watched, { signal, now, head }) };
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
      : probe(description.root, watched, { signal, now }));
  } catch (error) {
    if (signal?.aborted || !(error instanceof CapabilitiesError)) throw error;
    return { description, features };
  }
  const probed = deriveFeatures(description, result);
  // Everyone who shares this cache would be told "unknown" for as long as the record lasts.
  if (faulty && (probed.accessControl.state === "unknown" || result.aclLinkType === "unverified"))
    return { description, features: probed };
  // Only attach the probe to the same cache generation: if the record was deleted (logout,
  // invalidation) or replaced while the probe was in flight, do not resurrect or overwrite it.
  // A cache without the atomic attachProbe() is never written: the probe is simply repeated.
  await cache.attachProbe?.(description.id, description, result);
  return { description, features: probed };
}
