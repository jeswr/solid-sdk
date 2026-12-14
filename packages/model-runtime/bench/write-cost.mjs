// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// Run with Node 24 after building model-runtime, solid-scheduling and solid-listening.
// No Suite app, network, writes to solid-docs or compilation of its sources on disk.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Store as Base, DataFactory, Parser } from "n3";
import { Store as Counted, counts } from "./counted-n3.mjs";

const check = process.argv.includes("--check");
const count = check || process.argv.includes("--counts");
const Store = count ? Counted : Base;
const docs = new URL("../../solid-docs/src/", import.meta.url);
const n3 = import.meta.resolve("n3");
const hooks = registerHooks({
  resolve(id, context, next) {
    // Node strips types. Resolve only Docs' local .js imports backed by .ts
    // sources, leaving its actual generated JS and its own N3 version alone.
    if (context.parentURL?.startsWith(docs.href)) {
      if (id === "@jeswr/suite-vocab") return next("../../suite-vocab/src/index.ts", context);
      if (id.startsWith("./") && id.endsWith(".js") && !id.startsWith("./generated/"))
        return next(id.replace(/\.js$/, ".ts"), context);
    }
    const result = next(id, context);
    if (count && id === "n3" && result.url === n3)
      return { url: new URL("./counted-n3.mjs", import.meta.url).href, shortCircuit: true };
    return result;
  },
});
const { buildDocument, parseDocument } = await import("../../solid-docs/src/document.ts");
const { CalendarEventView, parseCalendarEventFields } = await import(
  "../../solid-scheduling/dist/suite-calendar.js"
);
const { addScrobble, buildScrobble, scrobbleNodeIris } = await import(
  "../../solid-listening/dist/scrobble.js"
);
const { libraryFieldQuads } = await import("../../solid-listening/dist/library.js");
hooks.deregister();

const url = "https://pod.example/data.ttl";
const now = new Date("2026-11-12T10:00:00.000Z");
const parse = (body) => new Parser({ baseIRI: url }).parse(body);
const results = [];
function measure(name, setup, verify, batch = 1, checkCost) {
  const run = setup();
  for (const key of Object.keys(counts)) counts[key] = 0;
  const output = run();
  const ops = { ...counts };
  verify(output);
  if (count) {
    results.push({ name, ...ops });
    if (check) checkCost?.(ops);
    return;
  }
  const samples = [];
  for (let round = 0; round < 12; round++) {
    // Give every edit fresh input. Keep setup, assertions and instrumented
    // Store methods outside the timing pass.
    const cases = Array.from({ length: batch }, setup);
    const start = performance.now();
    for (const write of cases) write();
    if (round >= 3) samples.push((performance.now() - start) / batch);
  }
  samples.sort((a, b) => a - b);
  results.push({ name, medianMs: samples[4].toFixed(4) });
}

function document(revisions, legacy) {
  const input = new Store(
    parse(`
    @prefix pd: <${legacy ? "https://w3id.org/jeswr/pod-docs#" : "https://jeswr.org/ns/pod-docs#"}> .
    @prefix prov: <http://www.w3.org/ns/prov#> .
    @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
    <#it> a pd:Document; <http://purl.org/dc/terms/title> "Plan"; pd:body "current";
      pd:format "text/html"; pd:currentRevision <#rev-0>; pd:assets <assets/> .
    ${Array.from(
      { length: revisions },
      (_, i) => `
      <#rev-${i}> a prov:Entity; pd:body "body ${i}"; pd:format "text/html";
        prov:generatedAtTime "${new Date(+now - i * 600000).toISOString()}"^^xsd:dateTime
        ${i + 1 < revisions ? `; prov:wasRevisionOf <#rev-${i + 1}>` : ""} .`,
    ).join("\n")}
  `),
  );
  const read = () => {
    const data = parseDocument(url, input);
    return { ...data, priorRevisions: data.revisions, now };
  };
  const data = read();
  assert.equal(data.priorRevisions.length, revisions);
  assert.equal(data.priorRevisions.at(-1).body, `body ${revisions - 1}`);
  const verify = (saved) => {
    assert.deepEqual(parseDocument(url, saved).revisions, data.priorRevisions);
    assert.equal(parseDocument(url, saved).body, "current");
    assert.ok(![...saved].some((q) => q.predicate.value.startsWith("https://w3id.org/")));
  };
  const checkCost = (ops) => {
    // A private result for the root and each revision. Each revision is
    // iterated once on merge. Keep an upper bound on re-reading its fields.
    assert.ok(ops.stores > 0 && ops.stores <= 1 + revisions);
    assert.ok(ops.scans <= revisions);
    assert.ok(ops.reads <= 16 * (1 + revisions));
    assert.ok(ops.queries <= 80 + 24 * revisions);
  };
  // buildDocument takes plain data. Legacy input changes the parse cost only.
  if (!legacy)
    measure(
      `buildDocument ${revisions}`,
      () => () => buildDocument(url, data),
      verify,
      revisions === 1 ? 8 : 1,
      checkCost,
    );
  measure(
    `parse+build ${revisions} ${legacy ? "legacy" : "current"}`,
    () => () => buildDocument(url, read()),
    verify,
    revisions === 1 ? 8 : 1,
    checkCost,
  );
}

const song = {
  trackTitle: "Track",
  artistName: "Artist",
  albumTitle: "Album",
  playedAt: now,
  durationSeconds: 0.0000001,
  msPlayed: 1001.9,
  listener: "https://pod.example/#me",
};
const iris = scrobbleNodeIris(url);
const expected = buildScrobble(url, song);
for (const n of [1, 100]) {
  document(n, false);
  document(n, true);
}
for (const size of [0, 2000]) {
  for (const legacy of [false, true]) {
    const variant = `${size} ${legacy ? "legacy" : "current"}`;
    const payload = parse(`
      @prefix s: <${legacy ? "http" : "https"}://schema.org/> .
      ${Array.from({ length: size }, (_, i) => `<#other${i}> s:name "Other ${i}" .`).join("\n")}
    `);
    const event = parse(`
      @prefix s: <${legacy ? "http" : "https"}://schema.org/> .
      <#it> a <https://jeswr.org/ns/sectors/scheduling#CalendarEvent>, <https://schema.org/Event>;
        s:name "Before"; s:location "Home"; s:description "Original" .
    `);
    measure(
      `event edit ${variant}`,
      () => {
        const target = new Store([...payload, ...event]);
        const view = new CalendarEventView(`${url}#it`, target, DataFactory);
        return () => {
          view.name = "After";
          view.location = "Away";
          view.description = undefined;
          return target;
        };
      },
      (target) => {
        assert.deepEqual(parseCalendarEventFields(url, target), {
          name: "After",
          location: "Away",
        });
        assert.equal(target.size, size + 4);
        assert.ok(payload.every((q) => target.has(q)));
      },
      size ? 1 : 10,
    );
    // Scrobbles have no read aliases. Vary only unrelated shard content.
    if (!legacy || size)
      measure(
        `addScrobble ${variant}`,
        () => {
          const target = new Store(payload);
          return () => {
            addScrobble(target, iris, song);
            return target;
          };
        },
        (target) => {
          assert.equal(target.size, size + expected.size);
          assert.ok([...expected].every((q) => target.has(q)));
        },
        size ? 2 : 50,
      );
  }
}
measure(
  "library duration",
  () => () => libraryFieldQuads("LibraryTrack", iris.track, "durationSeconds", 1e-7),
  (quads) => assert.equal(quads[0].object.value, "0.0000001"),
  100,
);
console.table(results);
