<!-- AUTHORED-BY Codex GPT-5 -->

# @jeswr/solid-granary

Import granary ActivityStreams 2.0 posts and feeds into owner-private Solid resources.

The adapter maps granary output to the suite's canonical chat model and preserves source
provenance; it does not reimplement ActivityStreams or hand-build RDF.

> Experimental. Use an existing owner-private container and an authenticated pod fetch.

## Install

```sh
npm install github:jeswr/solid-granary#main @rdfjs/types
```

Requires Node.js 24 or newer.

## Minimal usage

```ts
import { ingestGranary } from "@jeswr/solid-granary";

const report = await ingestGranary(activityStreamsPayload, {
  writeFetch: authenticatedFetch,
  container: "https://alice.example/imports/granary/",
});

console.log(`${report.written}/${report.total} imported`);
```

Pass either one AS2 object or an AS2 Collection. Use `fetchGranary` when the package should retrieve
the remote payload through its SSRF guard. Remote reads require a single object or collection
encoded as UTF-8 within the byte limit.

## Release notes for reimports

Linked posts retain their existing resource names. For posts without a source URL or ID,
the fallback name now includes the author, date, thread, reply target and media type alongside
the content. Reimporting an older unlinked post or changing any of those fields can create
a new resource and leave the old one in place. Compare the URLs in the import report with
earlier imports before resuming periodic sync. To update edited posts in place, provide
a stable source URL or ID, or use a `slug` callback based on a persistent identifier.

## Key API

- `ingestGranary`: transform and write a payload, returning a per-item report.
- `granaryToCanonical`, `granaryObjectToCanonical`: pure transforms without pod I/O.
- `fetchGranary`: bounded, SSRF-guarded remote fetch.
- `iterateObjects`: flatten objects, collections, and activity envelopes.
- `defaultSlug` derives a name from the source URL, ID or fallback fields above.
- `GranaryFetchError`: structured remote-fetch failure.

## Links

- [Source](https://github.com/jeswr/solid-granary)
- [Issues](https://github.com/jeswr/solid-granary/issues)
- [granary](https://github.com/snarfed/granary)
- [ActivityStreams 2.0](https://www.w3.org/TR/activitystreams-core/)

## License

[MIT](./LICENSE) © Jesse Wright
