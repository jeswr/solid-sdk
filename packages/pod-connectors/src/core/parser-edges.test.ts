// AUTHORED-BY Claude Fable 5.2
/** Boundary inputs of the shared parsers, validators and small helpers. */
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { describe, expect, it } from "vitest";
import { isbn13 } from "./books.js";
import { readBytes, stricterLimits } from "./budget.js";
import { connectorStateLocation } from "./container.js";
import { parseCsv } from "./csv.js";
import { asStore } from "./dataset.js";
import { IntegrationSyncError } from "./errors.js";
import { cappedText, finiteNumber, httpUrl, MAX_URL_CHARS } from "./export-fields.js";
import { FEDERATION } from "./federation-vocab.js";
import { jsonEntries, MAX_JSON_TOKEN_BYTES } from "./file-json.js";
import {
  BoundedUnit,
  csvRecords,
  csvRows,
  csvRowsFromChunks,
  fileText,
  MAX_CSV_RECORD_BYTES,
  MAX_TEXT_LINE_BYTES,
  MAX_XML_TAG_BYTES,
  textLines,
  xmlTags,
} from "./file-stream.js";
import { createFileVocabMap, SectorThing } from "./file-vocab-map.js";
import { connectorHealth, connectorReenabled } from "./health.js";
import { extractBlocks, extractElements, parseAttrs, xmlEvents } from "./mini-xml.js";
import { connectorState, MAX_CONNECTIONS, mergeAccountState } from "./state.js";
import { memoryFile, TEST_POD_ROOT } from "./testing.js";
import type { ConnectorAccountState, ConnectorRunHealth } from "./types.js";
import { PodThing, WatchAction } from "./vocab.js";

async function collect<T>(source: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of source) out.push(item);
  return out;
}
async function* chunks(...parts: string[]) {
  yield* parts;
}

describe("book and export field bounds", () => {
  it("accepts an ISBN-10 check digit X only in the last position", () => {
    expect(isbn13("080442957X")).toBe("9780804429573");
    expect(isbn13("X804429570")).toBeUndefined();
    expect(isbn13("0804429571")).toBeUndefined();
  });

  it("drops text whose only kept unit would be half a surrogate pair", () => {
    expect(cappedText("😀x", 1)).toBeUndefined();
    expect(cappedText("a😀", 2)).toBe("a");
  });

  it("parses bounded decimals and rejects everything else", () => {
    expect(finiteNumber(" -123456789.5 ")).toBe(-123456789.5);
    for (const raw of ["1e5", "0x10", "Infinity", "1234567890", "1.", undefined])
      expect(finiteNumber(raw)).toBeUndefined();
  });

  it("rejects a link that only exceeds the cap once it is escaped for Turtle", () => {
    const link = `https://example.test/?q=${"|".repeat(MAX_URL_CHARS / 2)}`;
    expect(link.length).toBeLessThan(MAX_URL_CHARS);
    expect(httpUrl(link)).toBeUndefined();
    expect(httpUrl("https://example.test/?q=|")).toBe("https://example.test/?q=%7C");
  });

  it("treats an empty CSV as having no header and no rows", () => {
    expect(parseCsv("")).toEqual({ headers: [], rows: [] });
  });

  it("refuses a connector id that could leave its state container", () => {
    for (const id of ["../spotify", "Spotify", "", "a".repeat(65)])
      expect(() => connectorStateLocation(TEST_POD_ROOT, id)).toThrow("Invalid connector id");
    expect(connectorStateLocation(TEST_POD_ROOT, "spotify").url).toBe(
      `${TEST_POD_ROOT}integrations/spotify/state.json`,
    );
  });
});

describe("streaming text readers", () => {
  it("emits the replacement character for a stream cut inside a UTF-8 sequence", async () => {
    const file = {
      ...memoryFile("cut.txt", ""),
      stream: () =>
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array([0x61, 0xe6, 0x97]));
            controller.close();
          },
        }),
    };
    expect(await collect(fileText(file))).toEqual(["a", "�"]);
  });

  it("retains nothing captured after a unit overflowed", () => {
    const unit = new BoundedUnit(2);
    unit.push("abc", 0, 3);
    expect(unit.oversized).toBe(true);
    unit.capture("late");
    expect(unit.text()).toBe("");
    unit.reset();
    unit.capture("ok");
    expect(unit.text()).toBe("ok");
  });

  it("drops oversized units without a skip callback and keeps their neighbours", async () => {
    const big = (bytes: number) => "x".repeat(bytes + 1);
    expect(
      await collect(csvRecords(chunks(`a,b\n${big(MAX_CSV_RECORD_BYTES)}\n"x\ny",2\n`))),
    ).toEqual(["a,b", '"x\ny",2']);
    expect(await collect(textLines(chunks(`one\r\n${big(MAX_TEXT_LINE_BYTES)}\ntwo`)))).toEqual([
      "one",
      "two",
    ]);
    // A data row with more cells than the header is discarded whole.
    expect(await collect(csvRowsFromChunks(chunks("a,b\n1,2,3\n4,", "5\n")))).toEqual([
      { a: "4", b: "5" },
    ]);
    expect(await collect(csvRows(memoryFile("rows.csv", "a\n1,2\n3\n")))).toEqual([{ a: "3" }]);
    const huge = `<Big a="${big(MAX_XML_TAG_BYTES)}"/>`;
    const tags = await collect(xmlTags(chunks(`<Row a="1"/>${huge}<Row a="2"/>`)));
    expect(tags.map((tag) => parseAttrs(tag).a)).toEqual(["1", "2"]);
  });

  it("selects JSON members with three-byte characters and drops an oversized one silently", async () => {
    const file = memoryFile(
      "data.json",
      `{"games":[{"name":"${"x".repeat(MAX_JSON_TOKEN_BYTES + 1)}"},{"name":"日本語"}]}`,
    );
    expect(await collect(jsonEntries(file, ["games"]))).toEqual([
      { path: "games", value: { name: "日本語" } },
    ]);
  });

  it("fails the file on a bare JSON token that is not a scalar", async () => {
    await expect(collect(jsonEntries(memoryFile("bad.json", "[nope]"), [""]))).rejects.toThrow();
  });
});

describe("mini-XML", () => {
  const events = (text: string) => collect(xmlEvents(chunks(text)));

  it("reads single- and double-quoted attributes of flat elements and blocks", () => {
    expect([...extractElements(`<R a="1" b='two &amp; 2'/><R/>`, "R")]).toEqual([
      { a: "1", b: "two & 2" },
      {},
    ]);
    expect([...extractBlocks(`<B k='v'>in</B><B/>`, "B")]).toEqual([
      { attrs: { k: "v" }, inner: "in" },
      { attrs: {}, inner: "" },
    ]);
  });

  it("rejects attributes that are not separated by whitespace or do not start with a name", async () => {
    await expect(events(`<a b="1"c="2"/>`)).rejects.toThrow("Invalid XML attribute boundary.");
    await expect(events(`<a 1b="x"/>`)).rejects.toThrow("Invalid XML attribute name.");
  });

  it("bounds an unterminated tag", async () => {
    await expect(events(`<a b="${"x".repeat(65_536)}`)).rejects.toThrow("XML tag limit exceeded.");
  });
});

describe("dataset and vocabulary helpers", () => {
  const quad = DataFactory.quad(
    DataFactory.namedNode("https://pod.test/a"),
    DataFactory.namedNode("https://pod.test/p"),
    DataFactory.literal("o"),
  );

  it("returns a new store, the same store, or a copy of a foreign dataset", () => {
    expect(asStore().size).toBe(0);
    const store = new Store([quad]);
    expect(asStore(store)).toBe(store);
    const foreign = [quad] as unknown as DatasetCore;
    const copy = asStore(foreign);
    expect(copy).toBeInstanceOf(Store);
    expect(copy.has(quad)).toBe(true);
  });

  it("clears the rewatch keyword when a watch is no longer a rewatch", () => {
    const watch = new WatchAction("https://pod.test/w#1", new Store(), DataFactory);
    watch.rewatch = true;
    expect(watch.rewatch).toBe(true);
    watch.rewatch = false;
    expect(watch.rewatch).toBe(false);
    expect([...watch.keywords]).toEqual([]);
  });

  it("gives a nameless creative work the required empty sector title", () => {
    const legacy = "https://legacy.test/Film";
    const dataset = new Store();
    const subject = "https://pod.test/films.ttl#f1";
    new PodThing(subject, dataset, DataFactory).types.add(legacy);
    const map = createFileVocabMap({ [legacy]: FEDERATION.CreativeWork });
    const mapped = map({ dataset } as Parameters<typeof map>[0]);
    const item = new SectorThing(subject, mapped.dataset, DataFactory);
    expect(item.types.has(FEDERATION.CreativeWork)).toBe(true);
    expect(item.title).toBe("");
  });
});

describe("run limits and bounded bodies", () => {
  it("rejects negative, fractional and unsafe limits by name", () => {
    for (const value of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, Number.NaN])
      expect(() => stricterLimits({ maxRequests: value, maxItems: 1 })).toThrow(
        "maxRequests must be a non-negative safe integer.",
      );
    expect(
      stricterLimits({ maxRequests: 5, maxItems: 9 }, { maxRequests: 3, maxItems: 10 }),
    ).toEqual({ maxRequests: 3, maxItems: 9 });
  });

  it("stops reading and cancels the body when the signal aborts mid-stream", async () => {
    const controller = new AbortController();
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(stream) {
        stream.enqueue(new Uint8Array([1]));
      },
      cancel() {
        cancelled = true;
      },
    });
    const reading = readBytes(
      new Response(body),
      "spotify",
      "https://api.test/x",
      10,
      undefined,
      controller.signal,
    );
    controller.abort();
    await expect(reading).rejects.toBeInstanceOf(IntegrationSyncError);
    await expect(reading).rejects.toThrow("Source response cancelled or timed out.");
    expect(cancelled).toBe(true);
  });

  it("stops when the response itself aborts the signal before the body is read", async () => {
    const controller = new AbortController();
    let cancelled = false;
    // A body that never yields: only the abort can end the read.
    const response = new Response(
      new ReadableStream<Uint8Array>({
        pull() {},
        cancel() {
          cancelled = true;
        },
      }),
    );
    Object.defineProperty(response, "headers", {
      get() {
        controller.abort();
        return new Headers();
      },
    });
    await expect(
      readBytes(response, "spotify", "https://api.test/x", 10, undefined, controller.signal),
    ).rejects.toThrow("Source response cancelled or timed out.");
    expect(cancelled).toBe(true);
  });

  it("reads a body to its end and detaches from a signal that never fires", async () => {
    const controller = new AbortController();
    const bytes = await readBytes(
      new Response(new Uint8Array([1, 2, 3])),
      "spotify",
      "https://api.test/x",
      10,
      undefined,
      controller.signal,
    );
    expect([...bytes]).toEqual([1, 2, 3]);
    controller.abort();
  });
});

describe("connector state validation", () => {
  const At = "2026-11-01T12:00:00.000Z";
  const Later = "2026-11-01T13:00:00.000Z";
  const base = {
    connectedAt: At,
    lastOutcome: "success",
    counts: { documents: 0, items: 0, skipped: 0 },
  } as const;
  const health = {
    lastRunStartedAt: At,
    lastRunEndedAt: Later,
    outcome: "ok",
    counts: { added: 0, updated: 0, removed: 0, skipped: 0 },
    intervalMinutes: 60,
  };

  it("rejects an unknown health outcome and a run that ends before it starts", () => {
    expect(() => connectorState({ ...base, health: { ...health, outcome: "fine" } })).toThrow(
      "Invalid health outcome",
    );
    expect(() =>
      connectorState({
        ...base,
        health: { ...health, lastRunStartedAt: Later, lastRunEndedAt: At },
      }),
    ).toThrow("Invalid run dates");
  });

  it("rejects a malformed run-claim holder", () => {
    for (const holder of [7, "", "has space", "x".repeat(65)])
      expect(() =>
        connectorState({ ...base, claims: { fixture: { holder, expiresAt: At } } }),
      ).toThrow("Invalid run claim");
  });

  it("keeps the optional two-way counters and validates them", () => {
    const sync = { conflicts: 1, pendingDeletes: 2, unlinkedImports: 3, deferred: 4 };
    expect(connectorState({ ...base, sync }).sync).toEqual(sync);
    expect(() => connectorState({ ...base, sync: { ...sync, deferred: -1 } })).toThrow(
      "Invalid state count",
    );
    expect(() => connectorState({ ...base, sync: { ...sync, unlinkedImports: "3" } })).toThrow(
      "Invalid state count",
    );
  });

  it("bounds the number of claims and accounts", () => {
    const many = (value: unknown) =>
      Object.fromEntries(
        Array.from({ length: MAX_CONNECTIONS + 1 }, (_, i) => [`account-${i}`, value]),
      );
    expect(() => connectorState({ ...base, claims: many({ holder: "h", expiresAt: At }) })).toThrow(
      "Too many connector claims",
    );
    expect(() => connectorState({ ...base, accounts: many(base) })).toThrow(
      "Too many connector accounts",
    );
  });

  it("keeps the earliest connection date when merging, using the current clock by default", () => {
    const previous: ConnectorAccountState = { ...base, connectedAt: At, lastSync: At };
    const next: ConnectorAccountState = { ...base, connectedAt: Later, lastSync: Later };
    expect(mergeAccountState(previous, next)).toMatchObject({ connectedAt: At, lastSync: Later });
    expect(mergeAccountState(next, previous).connectedAt).toBe(At);
  });

  it("classifies health from a bare checkpoint, a settings status and invalid instants", () => {
    const now = Date.parse(Later);
    expect(connectorHealth({ ...base, lastSync: At }, now)).toBe("ok");
    expect(connectorHealth({ state: { ...base, lastSync: At }, status: "needs-reauth" }, now)).toBe(
      "needs-reauth",
    );
    expect(() => connectorHealth(base, Number.NaN)).toThrow(RangeError);
    const latch = { ...health, outcome: "needs-reauth" } as ConnectorRunHealth;
    expect(connectorReenabled("not a date", latch, now)).toBe(false);
  });
});
