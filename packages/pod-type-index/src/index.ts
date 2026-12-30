// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import {
  classIri,
  error,
  locations,
  registration,
  selectSources,
  throwIfAborted,
} from "./common.js";
import { lwsIndex } from "./lws.js";
import { solidIndex } from "./solid.js";
import type { FoundRegistration, TypeIndex, TypeIndexOptions } from "./types.js";

export { solidOsInstances } from "./rdf.js";

export {
  findTolerant,
  isIndexDegraded,
  isIndexUnusable,
  type TolerantLookup,
} from "./tolerant.js";

export type {
  FindOptions,
  FoundRegistration,
  RegistrationOptions,
  TypeHint,
  TypeIndex,
  TypeIndexOptions,
  TypeIndexReadOptions,
  TypeLocation,
  TypeSource,
} from "./types.js";

/** The answer from the access documents, for a pod that reports nobody's access. */
function ownerOnlyCheck(
  storage: TypeIndexOptions["storage"],
  ownerWebId: string,
): NonNullable<TypeIndexOptions["ownerOnlyInside"]> {
  return async (container, signal, document) => {
    // Few pods need it, so it is loaded only for them.
    const { checkOwnerOnlyAuto, checkPresetAccess } = await import("@jeswr/pod-access");
    const check = { storage, ownerWebId, signal };
    const folder = await checkOwnerOnlyAuto({ ...check, url: container, forNewMember: true });
    if (!folder.private) return false;
    return (
      document === undefined || checkPresetAccess({ ...check, url: document, acpDialect: "detect" })
    );
  };
}

/**
 * Create a storage-scoped Solid Type Index or LWS service client without I/O.
 * On Solid, a profile outside the selected storage throws StorageError with code "scope".
 */
export function createTypeIndex(options: TypeIndexOptions): TypeIndex {
  const { storage, features, profile } = options;
  if (storage.protocol !== features.protocol)
    throw new TypeError("Storage and features protocols differ");
  const solid =
    storage.protocol === "solid"
      ? solidIndex(storage, profile, {
          ...options,
          ownerOnlyInside: options.ownerOnlyInside ?? ownerOnlyCheck(storage, profile),
        })
      : undefined;
  const lws = lwsIndex(options);

  const findAllRegistrations: TypeIndex["findAllRegistrations"] = async (classes, opts) => {
    for (const iri of classes) classIri(iri);
    const sources = selectSources(opts);
    const signal = opts?.signal;
    throwIfAborted(signal, storage.root);
    return solid ? solid.findAll(classes, sources, signal) : lws.findAll(classes, sources, signal);
  };
  const findAll: TypeIndex["findAll"] = async (classes, opts) =>
    new Map(
      [...(await findAllRegistrations(classes, opts))].map(([iri, found]) => [
        iri,
        locations(found),
      ]),
    );
  return {
    find: async (iri, opts) => (await findAll([iri], opts)).get(iri) as string[],
    findAll,
    findRegistrations: async (iri, opts) =>
      (await findAllRegistrations([iri], opts)).get(iri) as FoundRegistration[],
    findAllRegistrations,
    async register(iri, location, opts = {}) {
      const args = registration(storage, iri, location, opts);
      if (!solid) return { links: [{ rel: "type", target: args.canonical }] };
      await solid.mutate(
        args.canonical,
        args.target,
        args.container,
        args.index,
        false,
        opts.signal,
      );
      return undefined;
    },
    async unregister(iri, location, opts = {}) {
      const args = registration(storage, iri, location, opts);
      if (solid) {
        await solid.mutate(
          args.canonical,
          args.target,
          args.container,
          args.index,
          true,
          opts.signal,
        );
      }
    },
    async listClasses(opts = {}) {
      if (solid) throw error("unsupported", storage.root);
      throwIfAborted(opts.signal, storage.root);
      return lws.listClasses(opts.signal);
    },
  };
}
