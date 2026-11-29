// AUTHORED-BY Codex GPT-6
/**
 * Durable mode (single host, single writer — the owning runtime's lock):
 *  - COMMIT ORDER: the item file is replaced atomically (write temp, rename) and THEN the
 *    payload-free `data-stored` evidence is appended. An interruption between the two leaves
 *    a committed item without evidence; opening the store REPAIRS that by appending the
 *    evidence (marked `recovered`) before the item can be used. A failed item write rolls the
 *    in-memory state back, so an uncommitted item is never usable. Atomic rename is not a
 *    durability claim across power loss (no fsync of file and directory).
 *  - Persisted items are validated on open (shape, ISO instants); anything else fails closed.
 */
import type { Iri } from "../core/types.js";
import type { PolicyEngine } from "../mechanisms/policy-engine.js";
import { existsSync, readFileSync, renameSync, writeFileSync } from "../platform/index.js";
import { FileLedger } from "../store/ledger.js";
import {
  type InternalRole,
  purposeStoreSnapshotSchema,
  PurposeBoundStore as Store,
  type StoredItem,
  type StoreFaultPoint,
} from "./purpose-store-core.js";

export {
  type AccessDecision,
  type AccessRequest,
  type InternalRole,
  MAX_PURGE_PER_CALL,
  PURPOSE_STORE_RELEASE_CONDITION,
  type PurgeReport,
  purposeStoreReleaseCheck,
  type StoredItem,
  type StoreFaultPoint,
  type Tombstone,
} from "./purpose-store-core.js";

export class PurposeBoundStore extends Store {
  constructor(
    organisation: Iri,
    roles: readonly InternalRole[],
    now: () => Date,
    engine?: PolicyEngine,
    /**
     * Items (with grants) in `path` (0600) and the hash-chained ledger in `ledgerPath`.
     * Omit to keep both in memory.
     */
    persist?: {
      readonly path: string;
      readonly ledgerPath: string;
      /** Tests only: throw at a commit boundary to simulate a crash or a failed write. */
      readonly fault?: (point: StoreFaultPoint) => void;
    },
  ) {
    super(
      organisation,
      roles,
      now,
      engine,
      persist && {
        ledger: new FileLedger(persist.ledgerPath),
        load: () => {
          if (!existsSync(persist.path)) return undefined;
          const parsed = purposeStoreSnapshotSchema.safeParse(
            JSON.parse(readFileSync(persist.path, "utf8")),
          );
          if (!parsed.success)
            throw new Error(
              `purpose store ${persist.path} is malformed; refusing to open: ${parsed.error.issues[0]?.message ?? "invalid"}`,
            );
          // ODRL content is evaluated by the policy module on each decision.
          return {
            items: parsed.data.items as unknown as StoredItem[],
            tombstones: parsed.data.tombstones,
          };
        },
        save: (items, tombstones) => {
          const tmp = `${persist.path}.tmp`;
          writeFileSync(tmp, JSON.stringify({ version: 1, items: [...items], tombstones }), {
            mode: 0o600,
          });
          persist.fault?.("item-write");
          renameSync(tmp, persist.path);
        },
        fault: persist.fault,
      },
    );
  }
}
