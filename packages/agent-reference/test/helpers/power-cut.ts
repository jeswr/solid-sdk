// AUTHORED-BY Claude Opus 5.6
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { copyFileSync, mkdtempSync, rmSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { testKey } from "../../src/reference/keys.js";
import { PodRecordMirror } from "../../src/standins/pod-mirror.js";
import { FictionalSolidStorage } from "../../src/standins/storage.js";
import { FileLedger, type LedgerEntry } from "../../src/store/ledger.js";
import { FileStateStore, type RuntimeState, readRuntimeStateFile } from "../../src/store/state.js";
import { required } from "./runtime-controls.js";

/**
 * An agent whose record and state are on disk, with the principal's copy of the record in storage
 * that outlives the process. `cut` keeps what the disk held at that instant and fails every later
 * mirror write; the next `open` is a new process reading that disk.
 */
export async function powerCut(now: () => Date) {
  const agentKey = await testKey("power-cut-agent");
  const principalKey = await testKey("power-cut-principal");
  const directory = mkdtempSync(join(tmpdir(), "power-cut-"));
  const origin = "https://power-cut.example";
  const storage = new FictionalSolidStorage(
    origin,
    `${origin}/#provider`,
    await testKey("power-cut-provider"),
    () => now().toISOString(),
  );
  let life = 0;
  let dead = false;
  let cutsBeforeFlush: (() => boolean) | undefined;
  let cutsAfterFlush: (() => boolean) | undefined;
  let cutsBeforeSaving: ((state: RuntimeState) => boolean) | undefined;
  let nextCut: typeof cutsBeforeSaving;
  let ledger: FileLedger | undefined;
  let pod: PodRecordMirror | undefined;
  const path = (kind: string, of = life) => join(directory, `${of}.${kind}`);
  const cut = (): never => {
    if (!dead)
      for (const kind of ["record", "state"]) copyFileSync(path(kind), path(kind, life + 1));
    dead = true;
    throw new Error("The process is gone");
  };
  return {
    open() {
      if (dead) life++;
      dead = false;
      cutsBeforeFlush = undefined;
      cutsAfterFlush = undefined;
      cutsBeforeSaving = nextCut;
      nextCut = undefined;
      const record = new FileLedger(path("record"));
      const state = new FileStateStore(path("state"));
      const first = pod === undefined;
      const mirror = new PodRecordMirror(
        storage,
        "https://operator.example/agent",
        "https://principal.example/#me",
        agentKey,
        principalKey,
        () => record,
      );
      ledger = record;
      pod = mirror;
      const ready = first ? mirror.setup() : Promise.resolve();
      return {
        ledger: record,
        store: {
          load: () => state.load(),
          save: (next: RuntimeState) => {
            if (dead || cutsBeforeSaving?.(next)) cut();
            state.save(next);
          },
          close: () => state.close(),
        },
        recordMirror: {
          flush: async () => {
            await ready;
            if (dead || cutsBeforeFlush?.()) cut();
            const written = await mirror.flush();
            if (cutsAfterFlush?.()) cut();
            return written;
          },
        },
      };
    },
    cutBeforeFlush(count: number) {
      let left = count;
      cutsBeforeFlush = () => --left === 0;
    },
    cutAfterFlushes(count: number) {
      let left = count;
      cutsAfterFlush = () => --left === 0;
    },
    /** Cut after the first mirror write that covers a matching row. */
    cutAfterFlushing(row: (record: LedgerEntry["record"]) => boolean) {
      cutsAfterFlush = () =>
        required(ledger)
          .entries()
          .some(({ record }) => row(record));
    },
    cutBeforeSaving(when: (state: RuntimeState) => boolean) {
      cutsBeforeSaving = when;
    },
    /** Set `cutBeforeSaving` for the next process, which can save while it opens. */
    nextOpen(when: (state: RuntimeState) => boolean) {
      nextCut = when;
    },
    /** Cut now. */
    cut,
    isCut: () => dead,
    rows: () => required(ledger).entries(),
    mirrored: () => required(pod).count,
    /** The state a new process would read now. */
    saved: () => readRuntimeStateFile(path("state", dead ? life + 1 : life)),
    remove: () => rmSync(directory, { recursive: true, force: true }),
  };
}
