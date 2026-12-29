// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { NS } from "@jeswr/suite-vocab";
import { TermAs } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { describe, expect, it, vi } from "vitest";
import {
  capRecords,
  type DomainItem,
  discoverDomainItems,
  documentRecords,
  domainItemKey,
  nameFromUrl,
  sortItems,
} from "../../src/apps/home/lib/model/discovery";
import { DOMAINS } from "../../src/apps/home/lib/model/domains";
import { provenanceOf } from "../../src/apps/home/lib/model/provenance";
import { readTypeIndexes } from "../../src/apps/home/lib/model/type-index";
import { fixtureFetch, rdf, STORAGE, WEB_ID } from "./fixtures";

describe("domain discovery", () => {
  it("keys blank-node primary subjects by document and type rather than parser labels", async () => {
    const url = `${STORAGE}blank.ttl`;
    const options = {
      storage: STORAGE,
      fetch: fixtureFetch({ [url]: '[] a schema:Movie; schema:name "A film".' }),
      typeIndex: [{ forClass: `${NS.SCHEMA}Movie`, instance: url }],
    };
    const first = await discoverDomainItems("media", options);
    const second = await discoverDomainItems("media", options);
    expect(first.items).toHaveLength(1);
    expect(second.items).toHaveLength(1);
    expect(first.items[0]?.subject.value).not.toBe(second.items[0]?.subject.value);
    expect(first.items.map(domainItemKey)).toEqual(second.items.map(domainItemKey));
  });

  it("never reads, shows or counts names that start with a dot", async () => {
    const container = `${STORAGE}integrations/`;
    const state = `${container}.state/`;
    const progress = `${container}.sample-progress.ttl`;
    const file = '<#it> a schema:Movie; schema:name "A film".';
    const fetch = vi.fn(
      fixtureFetch({
        [container]: `<> a ldp:BasicContainer;
          ldp:contains <${progress}>, <${state}>, <${container}film.ttl>.`,
        [`${container}film.ttl`]: file,
        [progress]: '<#it> <x:p> "done".',
        [`${STORAGE}drive/`]: `<> a ldp:BasicContainer;
          ldp:contains <${STORAGE}drive/.keep>, <${STORAGE}drive/plan.pdf>.`,
        [`${STORAGE}.films/registered.ttl`]: file,
        [`${STORAGE}.profile/card`]: '<#me> a foaf:Person; foaf:name "Alice".',
      }),
    );
    const found = await discoverDomainItems("all", {
      storage: STORAGE,
      fetch,
      webId: `${STORAGE}.profile/card#me`,
      typeIndex: [{ forClass: `${NS.SCHEMA}Movie`, instance: `${STORAGE}.films/registered.ttl` }],
    });
    expect(found.failures).toEqual([]);
    // The profile is the one exception: it is shown wherever the person keeps it.
    expect(found.items.map((item) => item.title).sort()).toEqual(["A film", "Alice", "plan.pdf"]);
    const read = fetch.mock.calls.map(([input]) => String(input));
    expect(read).not.toContain(progress);
    expect(read).not.toContain(state);
  });

  it("lists recipes with the app that opens them, not under Other", async () => {
    const url = `${STORAGE}recipes/soup.ttl`;
    const found = await discoverDomainItems("documents", {
      storage: STORAGE,
      fetch: fixtureFetch({ [url]: '<#it> a schema:Recipe; schema:name "Soup".' }),
      typeIndex: [{ forClass: `${NS.SCHEMA}Recipe`, instance: url }],
    });
    expect(found.items.map((item) => [item.title, item.dataType?.app])).toEqual([
      ["Soup", "recipes"],
    ]);
  });

  it("passes over an app's other files in a container without reporting a failure", async () => {
    const container = `${STORAGE}bookmarks/`;
    const listed = `${container}settings.json`;
    const film = `${container}film.ttl`;
    const linked = fixtureFetch({
      [container]: `<> a ldp:BasicContainer; ldp:contains <${listed}>, <${film}>.`,
      [film]: '<#it> a schema:Movie; schema:name "A film".',
    });
    const fetch = (async (input, init) =>
      String(input) === listed
        ? new Response("{}", { headers: { "content-type": "application/json" } })
        : linked(input, init)) as typeof globalThis.fetch;
    const forClass = `${NS.SCHEMA}Movie`;
    const options = { storage: STORAGE, fetch };
    const found = await discoverDomainItems("media", {
      ...options,
      typeIndex: [{ forClass, container }],
    });
    expect(found.failures).toEqual([]);
    expect(found.items.map((item) => item.title)).toEqual(["A film"]);
    const mislabelled = await discoverDomainItems("media", {
      storage: STORAGE,
      fetch: (async (input, init) =>
        String(input) === film
          ? new Response("<#it> a <x:y>.", { headers: { "content-type": "text/plain" } })
          : fetch(input, init)) as typeof globalThis.fetch,
      typeIndex: [{ forClass, container }],
    });
    expect(mislabelled.failures.map((failure) => failure.url)).toEqual([film]);
    // A listed resource that can't be read at all is still a failure.
    const unreadable = await discoverDomainItems("media", {
      storage: STORAGE,
      fetch: fixtureFetch({
        [container]: `<> a ldp:BasicContainer; ldp:contains <${container}film>.`,
        [`${container}film`]: 500,
      }),
      typeIndex: [{ forClass, container }],
    });
    expect(unreadable.failures.map((failure) => failure.url)).toEqual([`${container}film`]);
    // Asked for linked data, Community Solid Server answers 501 for a drawing, others 406. Home
    // used to say that some data couldn't be loaded for as long as someone kept a whiteboard.
    for (const [status, name, failures] of [
      [501, "board.excalidraw", 0],
      [406, "board.excalidraw", 0],
      [501, "film.ttl", 1],
      [501, "film", 1],
    ] as const) {
      const refused = await discoverDomainItems("media", {
        storage: STORAGE,
        fetch: fixtureFetch({
          [container]: `<> a ldp:BasicContainer; ldp:contains <${container}${name}>.`,
          [`${container}${name}`]: status,
        }),
        typeIndex: [{ forClass, container }],
      });
      expect(refused.failures).toHaveLength(failures);
    }
    // A registration that points straight at the file is a broken promise worth reporting.
    const registered = await discoverDomainItems("media", {
      ...options,
      typeIndex: [{ forClass, instance: listed }],
    });
    expect(registered.failures.map((failure) => failure.url)).toEqual([listed]);
  });

  it("caps each document at 200 records and reports how many it holds", async () => {
    const urls = Array.from({ length: 6 }, (_, index) => `${STORAGE}history-${index}.ttl`);
    const fetch = fixtureFetch(
      Object.fromEntries(
        urls.map((url) => [
          url,
          Array.from(
            { length: 201 },
            (_, index) =>
              `<#record-${index}> a schema:WatchAction; schema:name "Film ${index}";
                prov:wasGeneratedBy <runs.ttl#run>.`,
          ).join("\n"),
        ]),
      ),
    );
    const result = await discoverDomainItems("media", {
      storage: STORAGE,
      fetch,
      typeIndex: urls.map((instance) => ({ forClass: `${NS.SCHEMA}WatchAction`, instance })),
    });
    expect(result.failures).toEqual([]);
    expect(result.truncated).toBe(false);
    expect(result.items).toHaveLength(1_200);
    expect([...result.limited.values()]).toEqual(urls.map(() => ({ shown: 200, total: 201 })));
    const capped = capRecords(result.items, result.limited);
    expect(capped.items).toHaveLength(1_000);
    expect(new Set(capped.items.map(domainItemKey)).size).toBe(1_000);
    // A fair share each, remainder in document order, regardless of response order.
    expect(urls.map((url) => capped.items.filter((item) => item.url === url).length)).toEqual([
      167, 167, 167, 167, 166, 166,
    ]);
    expect(capped.cut.size).toBe(6);
    // Cards kept from an earlier read can join a fresh read's: still at most 200 per document.
    const first = urls[0] as string;
    const earlier = result.items
      .filter((item) => item.url === first)
      .map((item) => ({ ...item, subject: DataFactory.namedNode(`${item.subject.value}-old`) }));
    const joined = capRecords([...result.items, ...earlier], result.limited);
    expect(joined.items.filter((item) => item.url === first)).toHaveLength(167);
    expect(joined.limited.get(first)).toEqual({ shown: 167, total: 201 });
    const alone = capRecords(
      result.items.filter((item) => item.url === first).concat(earlier),
      new Map(),
    );
    expect(alone.items).toHaveLength(200);
    expect(alone.limited.get(first)).toEqual({ shown: 200, total: 400 });
    expect(alone.cut.size).toBe(0);
    expect(
      capRecords([...result.items].reverse(), result.limited)
        .items.map(domainItemKey)
        .sort(),
    ).toEqual(capped.items.map(domainItemKey).sort());
  });

  it.each([
    "A Quiet Weekend",
    "The Garden",
  ])("discovers separate imported subjects even when the second title is %s", async (secondTitle) => {
    const url = `${STORAGE}integrations/netflix/media/viewing-history.ttl`;
    const fetch = fixtureFetch({
      [`${STORAGE}integrations/`]: "<> ldp:contains <netflix/> .",
      [`${STORAGE}integrations/netflix/`]: "<> ldp:contains <media/> .",
      [`${STORAGE}integrations/netflix/media/`]: "<> ldp:contains <viewing-history.ttl> .",
      [url]: `<> prov:wasGeneratedBy <../runs.ttl#run> .
          <#first> a schema:WatchAction, schema:Movie ; schema:name "The Garden" ;
            prov:wasGeneratedBy <../runs.ttl#run> .
          <#second> a schema:WatchAction ; schema:name "${secondTitle}" ;
            prov:wasGeneratedBy <../runs.ttl#run>, <../runs.ttl#previous> .
          <#helper> a schema:Movie ; schema:name "Mapped helper" .
          <#source> a prov:Activity ; prov:wasGeneratedBy <../runs.ttl#run> .
          [] a schema:Movie ; prov:wasGeneratedBy <../runs.ttl#run> .
          <https://foreign.example/movie> a schema:Movie ; schema:name "Linked movie" ;
            prov:wasGeneratedBy <../runs.ttl#run> .`,
    });
    const result = await discoverDomainItems("media", {
      storage: STORAGE,
      fetch,
      // Both routes must fetch the document only once and keep both records.
      typeIndex: [{ forClass: `${NS.SCHEMA}WatchAction`, instance: `${url}#second` }],
    });
    expect(result.failures).toEqual([]);
    expect(result.items).toHaveLength(2);
    expect(result.items.map((item) => item.title).sort()).toEqual(
      ["The Garden", secondTitle].sort(),
    );
    expect(new Set(result.items.map((item) => item.subject.value))).toEqual(
      new Set([`${url}#first`, `${url}#second`]),
    );
    expect(result.items.every((item) => item.url === url)).toBe(true);
    expect(fetch.mock.calls.filter(([input]) => String(input) === url)).toHaveLength(1);
  });

  it.each([
    "http",
    "https",
  ])("deduplicates %s URLs across parsed indexes and container listings", async (scheme) => {
    const storage = `${scheme}://pod.example/alice/`;
    const webId = `${storage}profile/card#me`;
    const container = `${storage}integrations/netflix/`;
    const url = `${container}one.ttl`;
    const aliasRoot = `${scheme}://POD.example:${scheme === "https" ? 443 : 80}/alice/`;
    const alias = `${aliasRoot}integrations/netflix/one.ttl`;
    const profile = await rdf(
      "<#me> solid:publicTypeIndex <../public.ttl> ; solid:privateTypeIndex <../private.ttl> .",
      webId,
    );
    const fetch = fixtureFetch({
      [`${storage}public.ttl`]: `<#r> a solid:TypeRegistration ; solid:forClass schema:Movie ; solid:instance <${alias}#it> .`,
      [`${storage}private.ttl`]: `<#r> a solid:TypeRegistration ; solid:forClass schema:Movie ; solid:instance <${url}> ; solid:instanceContainer <${aliasRoot}integrations/netflix/> .`,
      [`${storage}integrations/`]: "<> ldp:contains <netflix/> .",
      [container]: '<> ldp:contains <one.ttl> . <one.ttl> dct:modified "2026-02-01" .',
      [url]: `<${alias}#it> a schema:Movie ; schema:name "A film" .`,
      [alias]: `<${alias}#it> a schema:Movie ; schema:name "A film" .`,
    });
    const indexes = await readTypeIndexes(fetch, webId, profile, storage);
    expect(indexes.failures).toEqual([]);
    expect(indexes.truncated).toBe(false);
    expect(indexes.locations).toContainEqual({
      forClass: `${NS.SCHEMA}Movie`,
      instance: `${alias}#it`,
    });
    const result = await discoverDomainItems("media", {
      storage,
      fetch,
      typeIndex: indexes.locations,
    });
    expect(result.failures).toEqual([]);
    expect(result.truncated).toBe(false);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      url,
      containerUrl: container,
      title: "A film",
      subject: { value: `${alias}#it` },
      modified: "2026-02-01",
      etag: '"/alice/integrations/netflix/one.ttl"',
    });
    expect(result.etags.get(url)).toBe('"/alice/integrations/netflix/one.ttl"');
    expect(result.etags.has(alias)).toBe(false);
    for (const resource of [url, container])
      expect(fetch.mock.calls.filter(([input]) => String(input) === resource)).toHaveLength(1);
    expect(fetch.mock.calls.some(([input]) => String(input).includes("POD.example"))).toBe(false);
  });

  it.each([
    "http",
    "https",
  ])("deduplicates equivalent %s resource URLs while preserving RDF subjects", async (scheme) => {
    const storage = `${scheme}://pod.example/alice/`;
    const container = `${storage}integrations/netflix/`;
    const url = `${container}one.ttl`;
    const alias = `${scheme}://POD.example:${scheme === "https" ? 443 : 80}/alice/integrations/netflix/one.ttl`;
    const fetch = fixtureFetch({
      [url]: `<${alias}#it> a schema:Movie ; schema:name "A film" .`,
      [alias]: `<${alias}#it> a schema:Movie ; schema:name "A film" .`,
      [`${storage}integrations/`]: "<> ldp:contains <netflix/> .",
      [container]: `<> ldp:contains <one.ttl>, <${alias}#it> .
        <${alias}#it> dct:modified "2026-02-01" .`,
    });
    const result = await discoverDomainItems("media", {
      storage,
      fetch,
      typeIndex: [{ forClass: `${NS.SCHEMA}Movie`, instance: `${alias}#it` }],
    });
    expect(result.failures).toEqual([]);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      url,
      containerUrl: container,
      title: "A film",
      subject: { value: `${alias}#it` },
      modified: "2026-02-01",
    });
    expect(result.etags.has(url)).toBe(true);
    expect(fetch.mock.calls.filter(([input]) => String(input) === url)).toHaveLength(1);
    expect(fetch.mock.calls.some(([input]) => String(input).includes("POD.example"))).toBe(false);
  });

  it("rejects malformed resources and encoded path ambiguities before fetching normalized URLs", async () => {
    const fetch = fixtureFetch({});
    const result = await discoverDomainItems("media", {
      storage: STORAGE,
      fetch,
      typeIndex: ["not a URL", `${STORAGE}integrations/%2e%2e/one.ttl`].map((instance) => ({
        forClass: `${NS.SCHEMA}Movie`,
        instance,
      })),
    });
    expect(result.failures).toHaveLength(2);
    expect(result.items).toEqual([]);
    expect(fetch.mock.calls.some(([input]) => String(input).endsWith("one.ttl"))).toBe(false);
    expect(fetch.mock.calls.some(([input]) => String(input) === "not a URL")).toBe(false);
  });

  it("deduplicates equivalent binary file URLs without changing listing subjects", async () => {
    const url = `${STORAGE}drive/file.pdf`;
    const alias = "https://POD.example:443/alice/drive/file.pdf#file";
    const fetch = fixtureFetch({
      [`${STORAGE}drive/`]: `<> ldp:contains <file.pdf>, <${alias}> .
        <${alias}> schema:name "File" .`,
    });
    const result = await discoverDomainItems("documents", { storage: STORAGE, fetch });
    expect(result.failures).toEqual([]);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ url, title: "File", subject: { value: alias } });
    expect(fetch.mock.calls.some(([input]) => String(input).endsWith("file.pdf"))).toBe(false);
  });

  it("retains the containing folder of direct instances after integration URL deduplication", async () => {
    const url = `${STORAGE}integrations/netflix/watched.ttl`;
    const containerUrl = `${STORAGE}integrations/netflix/`;
    const fetch = fixtureFetch({
      [url]: '<#it> a schema:Movie ; schema:name "A film" .',
      [`${STORAGE}integrations/`]: "<> ldp:contains <netflix/> .",
      [containerUrl]: "<> ldp:contains <watched.ttl> .",
    });
    const result = await discoverDomainItems("media", {
      storage: STORAGE,
      fetch,
      typeIndex: [{ forClass: `${NS.SCHEMA}Movie`, instance: `${url}#it` }],
    });
    expect(result.failures).toEqual([]);
    expect(result.items).toHaveLength(1);
    const item = result.items[0] as DomainItem;
    expect(item.containerUrl).toBe(containerUrl);
    expect(
      provenanceOf(item.dataset, item.subject, item.containerUrl, { storage: STORAGE }),
    ).toEqual({
      kind: "source",
      label: "Netflix",
      logoId: "netflix",
    });
    expect(fetch.mock.calls.filter(([input]) => String(input) === url)).toHaveLength(1);
  });

  it.each([
    NS.CAL,
    "http://www.w3.org/2002/12/cal/icaltzd#",
  ])("reads task titles from %ssummary, including Pod Manager task output", async (ical) => {
    const url = `${STORAGE}tasks/generated-id.ttl`;
    // Pod Manager buildTask writes #it, Vtodo, summary and NEEDS-ACTION status.
    const fetch = fixtureFetch({
      [url]: `<#it> a <${ical}Vtodo> ; <${ical}summary> "Buy groceries" ; <${ical}status> "NEEDS-ACTION" .`,
    });
    const result = await discoverDomainItems("calendar", {
      storage: STORAGE,
      fetch,
      typeIndex: [{ forClass: `${ical}Vtodo`, instance: url }],
    });
    expect(result.failures).toEqual([]);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ title: "Buy groceries", dataType: { id: "tasks" } });
  });

  it("merges public/private locations and known folders, deduplicating and classifying actual primary subjects", async () => {
    const fetch = fixtureFetch({
      [`${STORAGE}registered/`]:
        '<> ldp:contains <one.ttl>, <two.ttl>, <ignored-folder/> . <ignored-folder/> a ldp:BasicContainer . <one.ttl> dct:modified "2025-01-01" .',
      [`${STORAGE}registered/one.ttl`]:
        '<#it> a schema:Book ; schema:name "Registered" ; dct:modified "2026-01-02" . <#another> a schema:Event .',
      [`${STORAGE}registered/two.ttl`]: '<#this> a schema:Book ; schema:name "Earlier" .',
      [`${STORAGE}integrations/`]:
        "<> a ldp:BasicContainer ; ldp:contains <spotify/>, <self/> . <spotify/> a ldp:Container .",
      [`${STORAGE}integrations/spotify/`]:
        '<> ldp:contains <songs.ttl>, <nested/> . <songs.ttl> dct:modified "2026-01-01" .',
      [`${STORAGE}integrations/spotify/nested/`]:
        "<> a ldp:Container ; ldp:contains <../>, <more.ttl> .",
      [`${STORAGE}integrations/spotify/songs.ttl`]:
        '<#it> a old:MusicRecording ; old:name "Song" .',
      [`${STORAGE}integrations/spotify/nested/more.ttl`]: "<#this> a schema:MusicPlaylist .",
      [`${STORAGE}media/books/`]: "<> ldp:contains <one.ttl> .",
      [`${STORAGE}media/books/one.ttl`]:
        '<#it> a schema:Book ; schema:name "Known" ; dct:modified "2026-02-01" .',
      [`${STORAGE}not-media.ttl`]: "<#it> a schema:Event .",
    });
    const result = await discoverDomainItems("media", {
      storage: STORAGE,
      fetch,
      typeIndex: [
        { forClass: `${NS.SCHEMA}Book`, container: `${STORAGE}registered/` },
        { forClass: `${NS.SCHEMA}MusicRecording`, container: `${STORAGE}registered/` },
        { forClass: `${NS.SCHEMA}Book`, instance: `${STORAGE}registered/one.ttl#it` },
        { forClass: `${NS.SCHEMA}Book`, instance: `${STORAGE}not-media.ttl` },
        { forClass: `${NS.SCHEMA}Event`, instance: `${STORAGE}unrelated.ttl` },
      ],
    });
    expect(result.items.map((item) => item.title)).toEqual([
      "Known",
      "Registered",
      "Song",
      "Earlier",
      "more.ttl",
    ]);
    expect(result.items.map((item) => item.dataType?.id)).toEqual([
      "books",
      "books",
      "music",
      "books",
      "music",
    ]);
    expect(result.items[1]?.subject.value).toBe(`${STORAGE}registered/one.ttl#it`);
    expect(result.failures).toEqual([]);
    expect(result.truncated).toBe(false);
    expect(result.etags.get(`${STORAGE}registered/`)).toBe('"/alice/registered/"');
    expect(result.items[0]?.etag).toBe('"/alice/media/books/one.ttl"');
    expect(
      fetch.mock.calls.filter(([input]) => String(input) === `${STORAGE}registered/one.ttl`),
    ).toHaveLength(1);
    expect(fetch.mock.calls.some(([input]) => String(input).includes("ignored-folder"))).toBe(
      false,
    );
    expect(fetch.mock.calls.some(([input]) => String(input).includes("unrelated"))).toBe(false);
  });

  // An imported reference inside a note used to hide the note's own card.
  it("keeps a document's primary record when it also holds imported records", async () => {
    const url = `${STORAGE}notes/reading.ttl`;
    const result = await discoverDomainItems("all", {
      storage: STORAGE,
      fetch: fixtureFetch({
        [url]: `<#it> a schema:NoteDigitalDocument; schema:name "Reading notes".
          <#book> a schema:Book; schema:name "A book"; prov:wasGeneratedBy <runs.ttl#run>.`,
      }),
      typeIndex: [{ forClass: `${NS.SCHEMA}NoteDigitalDocument`, instance: url }],
    });
    expect(result.items.map((item) => item.title).sort()).toEqual(["A book", "Reading notes"]);
  });

  // #551 F5: records stamped only with prov:wasAttributedTo showed one undeletable card.
  it("shows a card per record stamped only with prov:wasAttributedTo, not one for the agent", async () => {
    const url = `${STORAGE}integrations/goodreads/books.ttl`;
    const result = await discoverDomainItems("all", {
      storage: STORAGE,
      fetch: fixtureFetch({
        [url]: `<#agent> a prov:SoftwareAgent; schema:name "Importer"; schema:url <https://importer.example/>; schema:description "Imports books".
          <#one> a schema:Book; schema:name "First book"; prov:wasAttributedTo <#agent>.
          <#two> a schema:Book; schema:name "Second book"; prov:wasAttributedTo <#agent>.`,
      }),
      typeIndex: [{ forClass: `${NS.SCHEMA}Book`, instance: url }],
    });
    expect(result.items.map((item) => item.title).sort()).toEqual(["First book", "Second book"]);
  });

  // An untyped primary note used to vanish from Other once an imported record was found.
  it("keeps an uncategorised primary record beside imported records, but not provenance runs", async () => {
    const url = `${STORAGE}misc/reading.ttl`;
    const result = await discoverDomainItems("all", {
      storage: STORAGE,
      fetch: fixtureFetch({
        [url]: `<#it> schema:name "Untitled note"; schema:text "Some thoughts".
          <#book> a schema:Book; schema:name "A book"; prov:wasGeneratedBy <#run>.`,
      }),
      typeIndex: [{ forClass: `${NS.SCHEMA}Book`, instance: url }],
    });
    expect(result.items.map((item) => item.title).sort()).toEqual(["A book", "Untitled note"]);
    const scaffolded = await discoverDomainItems("all", {
      storage: STORAGE,
      fetch: fixtureFetch({
        [url]: `<#run> a prov:Activity; schema:name "Import run"; schema:startTime "2026-11-01T00:00:00Z"; schema:endTime "2026-11-01T00:01:00Z".
          <#book> a schema:Book; schema:name "A book"; prov:wasGeneratedBy <#run>.`,
      }),
      typeIndex: [{ forClass: `${NS.SCHEMA}Book`, instance: url }],
    });
    expect(scaffolded.items.map((item) => item.title)).toEqual(["A book"]);
  });

  it("uses only the primary subject for connector collections independently of the WebID", async () => {
    const fetch = fixtureFetch({
      [`${STORAGE}collection.ttl`]:
        '<#a> a schema:MusicRecording ; schema:name "A" . <#b> a schema:MusicRecording . <#c> a schema:MusicRecording .',
    });
    const result = await discoverDomainItems("media", {
      storage: STORAGE,
      fetch,
      webId: WEB_ID,
      typeIndex: [{ forClass: `${NS.SCHEMA}MusicRecording`, instance: `${STORAGE}collection.ttl` }],
    });
    expect(result.items.map((item) => item.title)).toEqual(["A"]);
  });

  it.each([
    true,
    false,
  ])("merges listing dates into directly registered items (instance first: %s)", async (instanceFirst) => {
    const container = `${STORAGE}registered/`;
    const url = `${container}one.ttl`;
    const fetch = fixtureFetch({
      [container]: `<> ldp:contains <one.ttl#it>, <two.ttl> .
          <one.ttl#it> dct:modified "2026-02-01" .
          <two.ttl> dct:modified "2026-03-01" .`,
      [url]: '<#it> a schema:Book ; schema:name "Z" .',
      [`${container}two.ttl`]:
        '<#it> a schema:Book ; schema:name "A" ; dct:modified "2026-01-01" .',
    });
    const registrations = [
      { forClass: `${NS.SCHEMA}Book`, instance: `${url}#it` },
      { forClass: `${NS.SCHEMA}Book`, container },
    ];
    const result = await discoverDomainItems("media", {
      storage: STORAGE,
      fetch,
      typeIndex: instanceFirst ? registrations : registrations.reverse(),
    });
    expect(result.failures).toEqual([]);
    expect(result.items.map((item) => [item.title, item.modified])).toEqual([
      ["Z", "2026-02-01"],
      ["A", "2026-01-01"],
    ]);
    expect(fetch.mock.calls.filter(([input]) => String(input) === url)).toHaveLength(1);
  });

  it("discovers Other by actual types, including conditionally classified registered classes", async () => {
    const fetch = fixtureFetch({
      [`${STORAGE}custom/`]: "<> ldp:contains <one.ttl>, <empty.ttl>, <untyped.ttl>, <known.ttl> .",
      [`${STORAGE}custom/one.ttl`]: "<#it> a <https://custom.example/Unknown> .",
      [`${STORAGE}custom/empty.ttl`]: "",
      [`${STORAGE}custom/untyped.ttl`]: '<> schema:name "No class" .',
      [`${STORAGE}custom/known.ttl`]: "<> a schema:Book .",
      [`${STORAGE}creative.ttl`]: "<#it> a schema:CreativeWork .",
    });
    const result = await discoverDomainItems("other", {
      storage: STORAGE,
      fetch,
      typeIndex: [
        { forClass: "https://custom.example/Unknown", container: `${STORAGE}custom/` },
        { forClass: `${NS.SCHEMA}CreativeWork`, instance: `${STORAGE}creative.ttl` },
        { forClass: "https://custom.example/Empty" },
      ],
    });
    expect(result.items.map((item) => item.title)).toEqual(["creative.ttl", "No class", "one.ttl"]);
    expect(result.items.every((item) => item.domain.id === "other" && !item.dataType)).toBe(true);
    expect(result.failures).toEqual([]);
  });

  it("returns six recent non-container Drive files without fetching or parsing binaries", async () => {
    const fetch = fixtureFetch({
      [`${STORAGE}drive/`]: `<> a <${NS.POD_DRIVE}DriveRoot> ; ldp:contains <a.pdf>, <b.png>, <c>, <d>, <e>, <f>, <g>, <folder/>, <https://foreign.example/file> .
        <a.pdf> schema:name "A" ; dct:modified "2026-01-01" . <b.png> schema:name "B" ; dct:modified "2026-01-02" . <folder/> a ldp:Container .`,
      [`${STORAGE}docs/`]: "<> a ldp:BasicContainer ; ldp:contains <article.ttl> .",
      [`${STORAGE}docs/article.ttl`]: `<#it> a <${NS.POD_DOCS}Document> ; schema:name "Article" .`,
    });
    const result = await discoverDomainItems("documents", {
      storage: STORAGE,
      fetch,
      typeIndex: [{ forClass: `${NS.POD_DRIVE}DriveRoot`, container: `${STORAGE}drive/` }],
    });
    expect(
      result.items.filter((item) => item.dataType?.id === "files").map((item) => item.title),
    ).toEqual(["B", "A", "c", "d", "e", "f"]);
    expect(result.items.find((item) => item.dataType?.id === "docs")?.title).toBe("Article");
    expect(result.failures.map((failure) => failure.url)).toEqual(["https://foreign.example/file"]);
    expect(fetch.mock.calls.some(([input]) => String(input).endsWith(".pdf"))).toBe(false);
    expect(result.items.some((item) => item.url.endsWith("/"))).toBe(false);
  });

  it("accepts an instance registration pointing to a typed DriveRoot container", async () => {
    const fetch = fixtureFetch({
      [`${STORAGE}custom-drive/`]: `<> a <https://w3id.org/jeswr/pod-drive#DriveRoot> ; ldp:contains <one.bin> .`,
    });
    const result = await discoverDomainItems("documents", {
      storage: STORAGE,
      fetch,
      typeIndex: [{ forClass: `${NS.POD_DRIVE}DriveRoot`, instance: `${STORAGE}custom-drive/` }],
    });
    expect(result.items.map((item) => item.title)).toEqual(["one.bin"]);
  });

  it("selects the six most recent Drive files using POSIX dates and epoch seconds", async () => {
    const fetch = fixtureFetch({
      [`${STORAGE}drive/`]: `<> ldp:contains <a>, <b>, <c>, <d>, <e>, <f>, <g> .
        <a> <${NS.POSIX}mtime> "2026-01-01T00:00:00Z" .
        <g> <${NS.POSIX}mtime> 1767312000 .`,
    });
    const result = await discoverDomainItems("documents", { storage: STORAGE, fetch });
    expect(result.failures).toEqual([]);
    expect(result.items.map((item) => item.title)).toEqual(["g", "a", "b", "c", "d", "e"]);
    expect(result.items.slice(0, 2).map((item) => item.modified)).toEqual([
      "2026-01-02T00:00:00.000Z",
      "2026-01-01T00:00:00.000Z",
    ]);
    expect(fetch.mock.calls.some(([input]) => /drive\/[a-g]$/.test(String(input)))).toBe(false);
  });

  it("adds profile Identity and one aggregate contact-details card, from supplied or fetched RDF", async () => {
    const body =
      '<#me> a vcard:Individual ; vcard:fn "Alice Example" ; vcard:hasEmail [ vcard:hasValue <mailto:alice@example.com> ] ; vcard:hasTelephone <tel:+123> .';
    const fetch = fixtureFetch({ [`${STORAGE}profile/card`]: body });
    const options = { storage: STORAGE, fetch, webId: WEB_ID };
    const fetched = await discoverDomainItems("personal", options);
    expect(fetched.items.map((item) => item.dataType?.id)).toEqual(["identity", "contact-details"]);
    const profile = await rdf(body, WEB_ID);
    const supplied = await discoverDomainItems(DOMAINS[0] as NonNullable<(typeof DOMAINS)[0]>, {
      ...options,
      profile,
      typeIndex: [{ forClass: `${NS.VCARD}Individual`, instance: WEB_ID }],
    });
    expect(supplied.items.map((item) => item.title)).toEqual(["Alice Example", "Contact details"]);
    expect(supplied.items[0]?.etag).toBeNull();
    const elsewhere = "https://identity.example/card#me";
    expect(
      (
        await discoverDomainItems("personal", {
          ...options,
          webId: elsewhere,
          profile: await rdf(body, elsewhere),
        })
      ).items,
    ).toHaveLength(2);
  });

  it("cuts a document to its share of the refresh budget and reports it as cut", async () => {
    const body =
      '<#me> a vcard:Individual ; vcard:fn "Alice Example" ; vcard:hasEmail [ vcard:hasValue <mailto:alice@example.com> ] .';
    const result = await discoverDomainItems("personal", {
      storage: STORAGE,
      fetch: fixtureFetch({ [`${STORAGE}profile/card`]: body }),
      webId: WEB_ID,
    });
    expect(result.truncated).toBe(false);
    const capped = capRecords(result.items, result.limited, 1);
    expect(capped.items).toHaveLength(1);
    expect(capped.cut).toEqual(new Set([`${STORAGE}profile/card`]));
    expect(capped.limited.get(`${STORAGE}profile/card`)).toEqual({ shown: 1, total: 2 });
  });

  it.each([
    true,
    false,
  ])("uses the exact WebID for profile cards despite larger or preferred unrelated subjects (supplied: %s)", async (supplied) => {
    for (const linked of ["_:email", "<#it>"]) {
      const body = `<#me> a vcard:Individual ; vcard:fn "Alice" ; vcard:hasEmail ${linked} .
          ${linked} a vcard:Email ; vcard:hasValue <mailto:alice@example.com> ;
            schema:name "Email" ; schema:description "More statements than the WebID" .`;
      const fetch = fixtureFetch({ [`${STORAGE}profile/card`]: body });
      const result = await discoverDomainItems("personal", {
        storage: STORAGE,
        fetch,
        webId: WEB_ID,
        ...(supplied ? { profile: await rdf(body, WEB_ID) } : {}),
      });
      expect(result.failures).toEqual([]);
      expect(
        result.items.map((item) => [item.dataType?.id, item.title, item.subject.value]),
      ).toEqual([
        ["identity", "Alice", WEB_ID],
        ["contact-details", "Contact details", WEB_ID],
      ]);
      expect(
        fetch.mock.calls.filter(([input]) => String(input) === `${STORAGE}profile/card`),
      ).toHaveLength(supplied ? 0 : 1);
    }
  });

  it("reports partial failures, ignores nonexistent known containers, and rejects unsafe locations", async () => {
    const fetch = fixtureFetch({
      [`${STORAGE}notes/`]: 403,
      [`${STORAGE}docs/`]: new Error("offline"),
      [`${STORAGE}bookmarks/`]: "invalid RDF",
      [`${STORAGE}good.ttl`]: '<#it> a schema:TextDigitalDocument ; schema:name "Saved note" .',
    });
    const result = await discoverDomainItems("documents", {
      storage: STORAGE,
      fetch,
      typeIndex: [
        { forClass: `${NS.SCHEMA}TextDigitalDocument`, instance: `${STORAGE}good.ttl` },
        { forClass: `${NS.SCHEMA}TextDigitalDocument`, instance: "https://foreign.example/a.ttl" },
        { forClass: `${NS.SCHEMA}TextDigitalDocument`, instance: `${STORAGE}%2Fescape.ttl` },
      ],
    });
    expect(result.items.map((item) => item.title)).toEqual(["Saved note"]);
    expect(result.failures).toHaveLength(5);
    expect(fetch.mock.calls.every(([input]) => String(input).startsWith(STORAGE))).toBe(true);
    expect(result.failures.some((failure) => failure.url.includes("drive/"))).toBe(false);
    expect(result.truncated).toBe(false);
  });

  it("bounds recursive discovery and validates the domain, storage and budget", async () => {
    const fetch = fixtureFetch({
      [`${STORAGE}media/books/`]: "<> ldp:contains <one.ttl>, <two.ttl> .",
    });
    const result = await discoverDomainItems("media", { storage: STORAGE, fetch, maxRequests: 1 });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(result.truncated).toBe(true);
    const complete = await discoverDomainItems("financial", {
      storage: STORAGE,
      fetch,
      maxRequests: 1,
    });
    expect(complete.truncated).toBe(false);
    await expect(discoverDomainItems("missing", { storage: STORAGE, fetch })).rejects.toThrow(
      "domain",
    );
    for (const storage of ["bad", STORAGE.slice(0, -1), `${STORAGE}#fragment`])
      await expect(discoverDomainItems("media", { storage, fetch })).rejects.toThrow("root");
    for (const maxRequests of [0, -1, 0.1, Number.NaN])
      await expect(
        discoverDomainItems("media", { storage: STORAGE, fetch, maxRequests }),
      ).rejects.toThrow("budget");
  });

  it("propagates cancellation before and during reads", async () => {
    const controller = new AbortController();
    controller.abort();
    const fetch = fixtureFetch({});
    await expect(
      discoverDomainItems("media", { storage: STORAGE, fetch, signal: controller.signal }),
    ).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
    const during = new AbortController();
    const abortFetch: typeof globalThis.fetch = async () => {
      during.abort();
      throw new Error("cancelled");
    };
    await expect(
      discoverDomainItems("media", { storage: STORAGE, fetch: abortFetch, signal: during.signal }),
    ).rejects.toThrow();
  });

  it("sorts by modified descending then title without mutating input; tolerates missing dates", async () => {
    const items = (
      await discoverDomainItems("media", {
        storage: STORAGE,
        fetch: fixtureFetch({
          [`${STORAGE}media/books/`]:
            '<> ldp:contains <z>, <b>, <a> . <b> dct:modified "invalid" .',
          [`${STORAGE}media/books/z`]:
            '<> a schema:Book ; schema:name "Z" ; dct:modified "2026-01-01" .',
          [`${STORAGE}media/books/b`]: '<> a schema:Book ; schema:name "B" .',
          [`${STORAGE}media/books/a`]: '<> a schema:Book ; schema:name "A" .',
        }),
      })
    ).items;
    expect(items.map((item) => item.title)).toEqual(["Z", "A", "B"]);
    expect(sortItems([...items].reverse())).toEqual(items);
    expect(
      sortItems([
        { ...items[0], modified: "invalid" } as DomainItem,
        { ...items[1] } as DomainItem,
      ]).map((item) => item.title),
    ).toEqual(["A", "Z"]);
    expect(nameFromUrl(`${STORAGE}a%20b.ttl`)).toBe("a b.ttl");
    expect(nameFromUrl("https://pod.example/")).toBe("pod.example");
    expect(nameFromUrl("bad")).toBe("bad");
    expect(nameFromUrl(`${STORAGE}bad%ZZ`)).toBe(`${STORAGE}bad%ZZ`);
  });

  it("stops one record past a document limit so callers can tell it was cut", async () => {
    const url = `${STORAGE}history.ttl`;
    const dataset = await rdf(
      Array.from(
        { length: 4 },
        (_, index) =>
          `<#record-${index}> a schema:WatchAction; schema:name "Film ${index}";
            prov:wasGeneratedBy <runs.ttl#run>.`,
      ).join("\n"),
      url,
    );
    expect(documentRecords(dataset, url)).toHaveLength(4);
    const limited = documentRecords(dataset, url, undefined, 1);
    expect(limited).toHaveLength(2);
    expect(limited.map(({ node }) => TermAs.term(node).value)).toEqual([
      `${url}#record-0`,
      `${url}#record-1`,
    ]);
  });
});
