<!-- AUTHORED-BY Codex GPT-5 -->
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

# @jeswr/federation-client

Read, validate, and build Solid app-registration metadata using the `fedapp:` vocabulary.

App registration is self-description, not proof of federation membership. Registry discovery is
available separately through the same client.

> Experimental. Registry and storage discovery use the provided guards. For attacker-controlled
> registration URLs, pass a guarded fetch explicitly to `verify` or `list`.

Readers accept canonical `https://jeswr.org/ns/` and legacy `https://w3id.org/jeswr/`
vocabulary terms. Canonical properties take precedence per field; builders write canonical
terms. Resource identifiers and caller-supplied spec-version IRIs retain their identity.

## Install

```sh
npm install github:jeswr/federation-client#main
```

Requires Node.js 24 or newer.

The bundle inlines `@jeswr/fetch-rdf`. Its `jsonld-context-parser` and
`canonicalize` runtime dependencies stay external and are installed by the package manager.

## Minimal usage

```ts
import { selfDescribe, verify } from "@jeswr/federation-client";

const description = selfDescribe({
  id: "https://app.example/clientid.jsonld",
  sectors: ["https://jeswr.org/ns/sectors/scheduling"],
  access: ["Read", "Write"],
  consumes: ["http://www.w3.org/2005/01/wf/flow#Task"],
});

const turtle = await description.toString();
const result = await verify("https://app.example/clientid.jsonld", {
  body: turtle,
  bodyContentType: "text/turtle",
});
```

## Key API

- Registration: `verify`, `list`, `selfDescribe`, `serialize`.
- Registry and storage: `discoverFromRegistry`, `resolveStorageSpecVersion`.
- Guard errors and types: `SsrfError`, `RedirectRefusedError`, `DnsLookup`, `GuardOptions`,
  `ResolvedAddress`.
- Node hardening: `nodeGuardedFetch`, `createNodeGuardedFetch`, and
  `createPinningDispatcher` from `@jeswr/federation-client/node`.
- Vocabulary: `FEDAPP`, `ACL_MODES`, `accessModeName`, `sectorIri`.

`sectorIri("core")` resolves to `https://jeswr.org/ns/core`. The sector list includes
`health/diet`. An app may declare multiple sectors directly. Each `SectorUse` describes
one sector. Multiple sectors on a single block produce `sector-use-multiple-sectors`.

## Guard helper migration (breaking)

The root entry no longer exports `createGuardedFetch`, `guardedFetch`, `isLoopbackAddress`,
`isPublicAddress`, `classifyIpLiteral`, or `refuseRedirects`. Import these helpers directly
from `@jeswr/guarded-fetch`:

```ts
import { createGuardedFetch } from "@jeswr/guarded-fetch";
import { verify } from "@jeswr/federation-client";

const fetch = createGuardedFetch();
const result = await verify("https://app.example/clientid.jsonld", { fetch });
```

`SsrfError`, `RedirectRefusedError`, and the guard types remain available from this package
for catching and typing errors from its own functions. The `@jeswr/federation-client/node`
entry still provides the DNS-pinning helpers. Both built entries share the same guard error
classes. Existing `github:` commit SHA pins continue to use their original exports.

Registry reads now inherit guarded-fetch's DNS-pinned Node default. An injected `fetch`
for a Node hostname must be DNS-pinned and passed as `guard.pinningFetch`, or explicitly
opt out with `guard.requireDnsPinning: false` to accept the validation/connect rebinding
window. Browser and DNS-less edge policies are unchanged.

## Changelog

### Unreleased

- **Breaking change.** `sectorIri("core")` changed from `https://jeswr.org/ns/sectors/core`
  to `https://jeswr.org/ns/core`. Update stored comparisons and lookup keys when upgrading.
- `SectorSlug` and `KNOWN_SECTOR_SLUGS` now include `bookmarks`, `collectibles`, `drawing`,
  `environment`, `equine`, `futures`, `health/diet` and `social`. Update exhaustive switches
  and preserve the slash in the nested `health/diet` path.

## Links

- [Source](https://github.com/jeswr/federation-client)
- [Issues](https://github.com/jeswr/federation-client/issues)
- [`fedapp:` vocabulary](https://jeswr.org/ns/fed)
- [Solid Client Identifier Documents](https://solidproject.org/TR/oidc#clientids)

## License

[MIT](./LICENSE) © Jesse Wright
