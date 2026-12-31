<!-- AUTHORED-BY GPT-6.3-Astra (OpenAI Codex) -->
<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Opus 5.6 -->

<!-- AUTHORED-BY GPT-6.3 Astra -->
# @jeswr/solid-publish

Publish a small static website from a Solid pod. The browser-safe package owns the
generated RDF model, Markdown rendering, RSS and all publishing/storage operations.
No scripts, third-party stylesheet requests or suite runtime are needed to read the output.

`Site` is `https://schema.org/WebSite`; `Page` is `https://schema.org/WebPage`.
The inputs to `pnpm run codegen` are `codegen.config.json` and a release of the Website publishing ontology made in [Concord](https://github.com/standards-concord/standards-concord), copied into `codegen/concord/` and pinned in `codegen/concord.json` through [`@jeswr/concord-models`](../../tools/concord-models/README.md). Every accessor, RDF builder/parser and serializer in
`src/generated/` is generated; `src/model.ts` is a thin validation facade.

The site fields are schema.org `name`, `description`, `author` (display-name string),
`inLanguage`, `url` (the successful public container), Dublin Core `created`/`modified`
and `https://jeswr.org/ns/publish#theme` (paper, journal or garden).
Pages use schema.org `headline`, `text`, `abstract`, `genre` (page or post),
`creativeWorkStatus` (draft or published), `position`, `datePublished`, `dateModified`,
`image` and literal `keywords`, plus `https://jeswr.org/ns/publish#slug`.
All schema.org IRIs use HTTPS. There is no publishing federation sector to narrow.
The model narrows `author` to a display-name string, `creativeWorkStatus` to draft or
published and `genre` to page or post. Dates are `xsd:dateTime` only and `image` is an
HTTP(S) address. The facade checks slug grammar and uniqueness.

`validateSite`, `validatePage`, `serializeSite`, `serializePage`, `parseSite` and
`parsePage` delegate RDF to the generated entities. The facade validates the URL slug
grammar, a language-code grammar and publication dates. Generated `subject()` uses an
absolute document URL plus `#it`. Slugs contain lowercase ASCII letters/digits with
single internal hyphens and at most 80 characters. Slug uniqueness is checked per site.
`slugify` and `uniqueSlug` help create them without changing stable source identifiers.

`renderPage(site, page, pages)`, `renderIndex(site, posts, navigation?)` and
`renderFeed(site, posts)` are pure. Supply `site.publicUrl` as an absolute, slash-ended
public container. Markdown goes through marked 17.0.6 and sanitize-html 2.18.1, the
same versions as app-suite. The explicit tag/attribute/protocol allow-list excludes
scripts, styles, forms, embeds, event handlers and scheme-relative links. External links
get `rel="noopener noreferrer"`. All template text and XML fields are escaped;
XML also removes illegal XML 1.0 code points. An inline stylesheet, semantic landmarks,
skip link, language, canonical/description/Open Graph metadata and script-src 'none'
CSP make each HTML file self-contained. Images permit HTTPS, or the site's own origin; other
sources are stripped, and `img-src` names only the exact origins of the pictures that page
shows. Markdown H1s become H2s below the page title.

A picture's Markdown title becomes a visible caption (`<figure>`), task lists become ☐ and ☑,
and a page without a summary uses its opening words (`excerpt`). Posts carry their date, tags,
cover picture and links to the older and newer post. Pictures in one paragraph stand side by
side, and so do the parts of `<div class="columns">` on a screen with room for them. Tables are
styled, and scroll sideways on narrow screens. A site with pages and no posts opens with the first page in its menu (`homePage`).
Otherwise the front page lists posts newest first
and, once two tags are in use, groups them by topic. The picture for link previews is the cover,
or else the first picture in the text. The feed is RSS 2.0 with full content.
`INITIAL_COLOURS` colours the favicon, an SVG of the site's initial. The three themes (`themes.ts`)
share one base stylesheet, use fonts already on the reader's device, and follow the reader's
light or dark setting.

`openPublishRepository(fetch, storageRoot, owner, options?)` discovers a storage through
the SDK. A caller that already knows the account protocol may supply `{protocol: "solid"}`;
this uses the SDK's public Solid backend without guessing from HTTP errors or hostnames.
The suite uses this explicit path because its PodSession contract is Solid, including
the demo pod, which has no discovery-description link. `publishRepository(storage, fetch,
owner, onWarning?)` accepts an existing SDK storage client for integration and tests.
`onWarning(message)` reports non-fatal Type Index and retained-output warnings (defaults
to `console.warn`); `openPublishRepository` accepts it in `options`. An unreadable Type
Index is reported once per repository instance, not on every `listSites()`. The suite routes
these notices through its global warning toast.

Sources live at `publish/<site>/site.ttl` and `publish/<site>/pages/<id>.ttl`.
`createSite` reserves a fresh private folder and avoids existing public site folders. If a name
is already in use, including by files kept after deletion, it adds a number. Use the returned
site URL for navigation and new pages. The repository uses pod-access roles to install owner-only own permissions on every source
folder and document before writing source bytes. New files start as empty placeholders.
Permissions are sealed only on creation;
listing and ordinary saves preserve any sharing the owner later adds. Publication and
repair use pod-access's `checkOwnerOnly` on source containers, the site and rendered
pages (including a draft selected for publication). Unrelated drafts do not block a
rebuild. Inherited WAC ACLs are accepted; untyped rules, stale ACL reads and all other
uncertainty fail closed, naming the resource and refusal reasons. This privacy check
does not require owner Control; actual permission edits retain the roles API's lockout
protection. The client must be rooted at the pod's real pim:Storage root.
It registers WebSite instances in the private Type Index through pod-type-index; private
index/preferences creation is sealed before RDF is written. It preserves the public
profile's audience. A registration failure returns the saved site with a warning;
failed index discovery falls back to the source folder, while expired authentication
asks the user to reconnect. A WebID outside the pod's storage cannot use this pod's
Type Index (`createTypeIndex` throws a `scope` error): the repository still opens, lists
from the source folder, and `createSite` reports the same registration warning. Only generated entities read/write the website and page RDF.

`listSites()` and `listPages(site)` return `{ items, invalid }`, where each invalid entry
contains its source `url`. Malformed, invalid (including abandoned empty creations) or
unreadable members are omitted from `items` and reported without hiding valid documents.
Missing members are skipped; missing/weak document ETags go into `invalid`.
Authentication failures ask the user to reconnect; container and transient transport
failures still surface.

### Site appearance and links

The optional `publish/<site>/look.ttl` uses Concord's generated `Look` accessors. It has its
own version so that a client saving an older site model leaves these settings alone.
`listSites()` returns the optional record on `site.look`. An unreadable record is `null`
and cannot be replaced by a save or silently dropped from an update. `saveLook` checks
the previous version. Pass `look: site.look?.data` to the pure render functions to include
the appearance.

`ACCENTS` pairs link and button colours for light and dark pages. The header is a decorative
picture in this site's own images folder. The renderer uses a public copy named
`header-<picture name>` at the top of this site's public folder. Footer links are ordered
plain Markdown links, one per line, with text labels and HTTPS, email or telephone addresses.
An email link accepts a single recipient and an optional subject and message.
`footerText` and `footerLinks` encode and check them. A link whose Markdown title is
`{.button}` uses the button style and keeps its ordinary link behaviour.

### Pictures

`addPicture(site, blob)` keeps a PNG, JPEG, GIF or WebP picture (never SVG, which can run
scripts) owner-only at `publish/<site>/images/<uuid>.<ext>` and returns its address for the
page's Markdown or `image`. Publishing copies the pictures a page uses beside its HTML,
`public/sites/<site>/<slug>/<uuid>.<ext>`, and points the HTML at the copies: the originals
stay private, so a draft's pictures are never public. Updating removes copies no longer used,
and unpublishing removes them all. Every rebuild looks for copies no longer used, so one that
could not be removed is tried again. A missing picture is left out with a warning.
Before removing a header or page picture, Publish checks the public copy's type and bytes
against the private original. It reports the address of any copy it cannot verify. Until
the front page confirms an update, deleting an old draft keeps the originals needed for a
retry. Taking down a site checks known picture addresses even when its storage omits them
from the folder listing.

### Edits to a published page

`saveChanges(site, page, data)` keeps edits to a published page privately at
`publish/<site>/changes/<id>.ttl`, as a draft of the same page model. `listPages` returns them
as `page.changes` when newer than the publication. Readers see nothing until `publish`.
`discardChanges` drops the edits. `unpublish` carries the selected writing on as a draft.
Operations on stale edits fail their version check. Publishing a page exactly as it is
(to finish an update) and re-ordering keep its changes.

`latestSite(site)` and `latestPage(site, page)` check just the open documents by
version, including the appearance or the page's private edits. They read changed
documents without scanning the site or updating any files. A missing source gives
`undefined`, a source in Trash has its deletion date, and a network error rejects.
Keep the version the author actually edited as the precondition for a save.

An edit written during deletion or on a device with a slow clock can be absent from the
draft. Restore keeps those words privately in Version history. Before replacing or clearing
unseen edits, Publish also saves any distinct words there, even when ordinary history is
off. If that copy fails, the operation stops with the original edits in place.
Moving the restored draft to Trash again records the recovered changes file with its history.
A later edit stays available on restore. Once permanent deletion has started, Publish leaves
any later edit in storage and reports its address.

### Version history

The Suite passes `keepVersions: true` to `openPublishRepository`. This option is off by
default for SDK callers. Before replacing a draft, discarding changes or replacing published
words, it keeps the previous page using the same generated accessors in
`publish/<site>/versions/<id>-<timestamp>-<digest>.ttl`. Files are private. An identical
retry can reuse a snapshot after a lost reply. If it cannot be stored, the save stops.
Changing only the menu position needs no snapshot.

`listVersions(site, page, before?)` returns up to 20 earlier versions at a time, newest first.
Pass the returned `more` to read the next group. The Suite restores the words as a draft with
the current page address and menu position. Existing links keep working and the published copy
stays as it was. Versions and the pictures they reference are retained until permanent deletion.

### Deleting

`trashPage` and `trashSite` take the thing off the public web first and then mark its source with
`schema:dateDeleted`. `listSites` and `listPages` answer with it under `trash`, apart from `items`,
so nothing that rebuilds or publishes sees it, and every change to it is refused. Its pictures and
its newest words stay: a published page goes into the trash with its unpublished changes as its
words.

- `restorePage` brings a page back as a draft, at another address if its own was taken.
  `restoreSite` brings a site back closed: its pages still say which of them were published, but
  nobody else can open any of it until `refreshPublic(site, true)`. `isDown(site)` tells that state
  from a publish or delete that stopped and may have left something public.
- `undoTrashPage` and `undoTrashSite` take what the delete answered with and put everything back as
  it was, public again if it was public. A site its owner had closed stays closed.
- `expired(record)` checks the 30 days (`TRASH_DAYS`) against the storage clock when Publish
  opens. It reads the original version's save date from GET or HEAD and starts counting at
  the later of that date and the recorded deletion. It never rewrites the item. A missing
  save date or unavailable storage clock postpones automatic deletion.
- `deletePage` and `deleteSite` conditionally claim the entry in Trash before removing its private
  files. The generated document uses a local `#deleting` subject until deletion finishes. A reader
  sees `erasing: true` and can finish the deletion. A stale Restore fails its version check. An
  older client with no support for this state will leave the source alone. The address released
  when the item went into Trash may already have new content, so this step leaves it alone.
  Callers can also delete an active item directly, which takes it off the public site first.
- A private Turtle comment records fingerprints of each dependent file's address and strong
  ETag in the same write that marks the deletion. A retry keeps that record. Publish finds
  candidates within the site independently, compares each version with the record, then
  deletes only with that version's ETag. It keeps new and replaced files and reports their
  addresses. A legacy deletion or a server that strips comments leaves dependent files in
  place. Empty folders can remain when deleting a child changes the folder's own version.

Publish closes the site's public folder before removing the generated HTML, feed and pictures.
It checks the saved sources are still private before listing the site in Trash. A change to
the site in Permissions during an update stays in effect. A first publication or explicit
reopening checks for unrelated files before granting readers access to the folder.

A delete that stops leaves nothing public that is said to be gone. A page stops as a published page
that its front page marks as leaving, so the next opening finishes taking it down and keeps it as a
private draft. A site first stops counting as public, so nothing puts back what was already removed,
and deleting it again finishes the job. A picture stays while any page or change of any site uses
it, in the trash or not, or when one of those can't be read.

### Keeping the public copy current

Each front page carries `<meta name="publish-version">`, a fingerprint of the settings, the
published pages and `RENDER_VERSION`. It is written last, so it is only ever right when
everything before it is in place. `isCurrent(site, listing)` compares it with what is stored.
The app calls `refreshPublic` when it differs, which finishes an update that a closed tab cut
short and brings older sites up to date after a change to the published HTML. A rebuild skips
files that already match. When the public address stays the same, it rechecks the site version
without rewriting the settings while a dialog may be open. Raise `RENDER_VERSION` whenever
the published HTML changes.

### Publishing

Public output is `public/sites/<site>/index.html`, `<slug>/index.html` (with that page's
pictures) and `feed.xml`.
Publishing requires first-time confirmation, saves the owner-only RDF source, rebuilds
published pages/navigation/index/feed, then grants public **Read only** on that site's
container and its members via pod-access. It never grants public access to ancestors or
source RDF. Saving a private draft writes no public bytes. `createPage` always creates a draft
and refuses a `published` status with a `PublicationError`; only `publish` makes a page public. `savePage` refuses a page that
is, or would become, published (a `PublicationError` telling the caller to use `publish`
or `unpublish`), judged against the stored page rather than the caller's copy, so
`refreshPublic` can only ever re-render what an explicit `publish` call published. The one
exception is a position-only change, which the app's re-order uses. Unpublishing removes a page's HTML and pictures and
refreshes all remaining public navigation and RSS; removing the last published page
also removes the index/feed, empty slug folders and the site's public grant, and clears
the public URL. Unpublishing rewrites the front page and the feed without the page before it deletes the page's
own folder, and saves the source as a draft after that. Until it is done the front page's
`publish-version` names the page's source, so the next rebuild finishes an unpublish that stopped,
unless that page is being published again. Rebuild/repair removes stale validated slug folders strictly within the
site's own public container, so interrupted renames and unpublishes can be repaired.
While any page source is in `listPages(site).invalid`, a rebuild deletes no slug folders
(that page may still be live) and warns with the unreadable URLs. Unpublishing requires
a complete listing, so repair the unreadable sources first.
Publish checks the feed link in a generated document and compares picture types and bytes with
the private originals before removing public copies. It keeps independently replaced files.
If a formerly published draft has a partial page at its old address, Publish must take that
page down. It first verifies a private copy of any unrecognised bytes at
`publish/<site>/recovered-<slug>-<digest>.bin` and reports its address. These files stay
in storage after deletion. If extra files prevent deleting
the folder, it leaves them, installs owner-only folder permissions and warns with the
folder URL. Rebuilds continue. Reusing that slug while retained files remain is refused
with `RetainedFilesError` (a `PublicationError` carrying the `directory`): `publish`
checks before saving the source or writing any public byte, and a rebuild checks every
page it will rewrite before the first write (and again just before widening a folder), so
nothing is half-published. Remove the files or choose another URL, then publish again. An
unreadable slug-folder ACL fails as a `PublicationError` naming the folder.
A failed permission change still surfaces rather than claiming the folder is private.
It cannot recall reader copies.

A site that was made public can be made private in another app, by taking the public grant off its
folder. `isClosed(site)` says so. Such a site stays closed: `savePage`, `saveSite`, `unpublish` and
`refreshPublic(site)` still bring its files up to date, but give nobody access, and
`publish(site, page, data, true)` refuses with `SiteClosedError` before anything is written.
`refreshPublic(site, true)` and `publish(site, page, data, "reopen")` let readers back in, to every
published page, also one that was closed by a rule of its own.

Every read, listing and HEAD is revalidated, so a copy kept by the browser never decides what is
deleted or who may read it. All writes/deletes use observed strong ETags; stale saves are refused. Saved source
versions must come from the write response itself: a later HEAD's ETag may belong to
another writer, so an uncertain response requires a reload before another edit. Publication is a
sequence of conditional operations, not a pod transaction. A network/permission failure
can leave some public files updated and others unchanged. The error explicitly reports
that the source may have been saved; reload and repeat the operation to converge.
Concurrent changes after a final version check remain a protocol limitation.

Publish supports Solid storage with WAC or Community Solid Server's ACP dialect.
ACP checks include inherited rules up to the storage root. Unsupported policies,
folder/member scope mismatches and LWS storage with opaque paths are refused.
Only first publication and explicit reopening make a site public. Refreshing public
files preserves the site's access rules, even if the owner closes it during the refresh.

Generator constraints encountered: `language` is a reserved accessor name, so the field
is `inLanguage`; the slug pattern is `\S` in SHACL with its stricter grammar in the facade.
No generator/runtime modifications or hand-written RDF accessors were needed.

Validation: package function/security tests, byte-for-byte codegen drift, app state/data
tests and a demo Playwright spec (run by the lead). No third-party dependencies were added
to the workspace; this package reuses already locked versions.
