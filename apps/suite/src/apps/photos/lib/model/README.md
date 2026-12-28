<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Codex GPT-6.2-Astra -->
# Photos model (PHO-00)

The RDF model is generated in [`@jeswr/solid-photos`](../../../../../../../packages/solid-photos/README.md).
The local `album`, `duration`, `exif`, `photograph`, `validation` and `vocab` modules only re-export
that shared package. It owns photo/EXIF, album and trash build/parse/serialization;
its minimal typed views preserve blank-node capture points and ListItems.
This directory keeps app I/O, upload preparation, timeline grouping and trash orchestration.
Albums retain legacy `schema:hasPart` reads and write ordered `schema:ListItem` membership. `parsePhotos` also reads the Pod Manager Google Photos connector's
multi-subject `schema:ImageObject` documents. All new photos use `schema:Photograph`.
Videos use `schema:VideoObject` with the same descriptive, dimension, date and location
predicates, and `schema:duration` as a typed `xsd:duration`; both are part of the generated
`@jeswr/solid-photos` model. Bare VideoObject type markers without a content URL are ignored.
This directory adds the MP4/QuickTime metadata reader and location stripping (`mp4.ts`).
Album ListItems and capture points may be named or blank RDF nodes; reads preserve their terms.
Optional technical metadata is converted field by field, dropping invalid values/dates while
retaining valid fields and other photos in the same document.

`index.ts` exports the model, EXIF, album, timeline, upload, I/O, and trash functions.
`photoStorage(authenticatedFetch, storageRoot)` scopes all requests and redirects to `photos/`.
Upload preparation canonicalizes the storage base before minting resource URLs and RDF subjects,
so default ports and hostname casing agree with storage requests, listings, and managed purge paths.
Reads retain ETags; writes require `{ create: true }` or `{ etag }`. A server without ETags can
support create/read, but cannot safely support the model's destructive trash operations.
`ensureContainers` creates intermediate containers with create-only semantics. `list` reads an
LDP container; callers load only the relevant resources and group them with `groupPhotos`.

Owner-only writes: `uploadPhotos` and `uploadPrepared` require both a before-write container
check (`VerifyDestination`) and an after-write confirmation (`ConfirmPrivateWrite`); either
missing is a `TypeError`. Every file re-checks the Photos folder and its three containers (callers
may cache a positive result briefly), passes `{ created: true }` for a container this client has
just created so the check may give it owner-only access (a container whose check refused keeps
that flag for the next attempt, since nothing was written into it), and confirms the stored item, original and thumbnail
against the ETags their writes returned. A refused or unreadable confirmation deletes what the
upload wrote (If-Match on each strong ETag) and throws `PrivateWriteUnconfirmedError`, whose
`removed` says whether that cleanup was confirmed. A retry that reconciles an upload already
stored (a lost response, or an earlier refusal whose cleanup failed) runs the same confirmation
before it reports success. `photoStorage(fetch, storage, { verifyDestination })` requires the
check (a missing one is a `TypeError`) and runs it on the containing container before every RDF
document write (albums, trash records, restores, keyword edits); `preferenceStore` requires it
too, for the Photos folder. A
resource-level confirmation is not used for those writes, because album sharing grants access
on individual items.

`preparePhoto` accepts an explicit identifier, timestamp, and `ImageEncoder`. Its raw dimensions
must precede orientation; `thumbnail` must apply the requested EXIF orientation exactly once,
including mirrored orientations, and emit metadata-free WebP at the requested dimensions.
No browser APIs or real image encoding belong here. When `stripLocation` is enabled,
`stripLocation` must remove location metadata from the original binary while preserving its type,
pixels and orientation; the model removes location from RDF too. It removes location only: the
original filename (`name`), the capture date and time (`dateTimeOriginal`, and a video's
`mvhd`/`tkhd`/`mdhd` times) and a Takeout caption (`description`) are kept, and
`REMOVE_LOCATION_HELP` says so (Photos F12). The Node tests use real minimal
TIFF/EXIF bytes with an encoder double. No EXIF reader is mocked. WebP containers skip EXIF
extraction because the pinned reader does not support them; the encoder still decodes/validates
pixels and supplies dimensions. WebP EXIF fields are omitted, and thumbnail orientation defaults
to 1.

MP4, MOV and WebM share this upload path and use encoder dimensions with orientation 1.
MP4/MOV capture dates, QuickTime `©xyz` coordinates (or, when there are none, a 3GPP `loci`
box as FFmpeg writes) and movie duration come from `mp4.ts`; sidecars fill missing location and
caption, and a sidecar capture time wins over the movie's `mvhd` time, which is often the
encode time and is read as UTC (sst-7elv F10). The encoder fills missing duration; a video
whose browser duration is unknown (MediaRecorder WebM) gets no duration and a first-frame
thumbnail (F7). WebM uses sidecars and encoder metadata directly. The bounded BMFF walker supports ordinary, extended and to-end
box sizes, both movie-header versions and the 1904 epoch, QuickTime and ISO `meta` layouts,
and zero terminators inside containers only when followed entirely by zero padding. Nested
size-0 boxes with nonzero bytes are ambiguous with terminators and are refused; top-level
to-end boxes remain supported. The lazy walker limits total box visits to
100,000 and never descends into `mdat`. Invalid extents or excessive box counts yield no metadata.
Location stripping validates the complete layout and rebuilds it in place using a contextual
allow-list of playback boxes: movie/track headers, audio/video/timecode sample entries, their
known codec configuration children, sample tables, data references and fragment/index boxes.
Every non-allow-listed box is renamed `free` and its entire payload is zero-filled, including
title/comment boxes, XMP, Exif, UUID/vendor boxes, `udta` and both QuickTime and ISO `meta` forms.
Existing `free`, `skip` and `wide` payloads are also zero-filled. Within retained boxes, handler
names, visual sample entries' 32-byte compressor names and trailing payloads of self-contained
`alis`/`url `/`urn ` data references are zero-filled. Non-self-contained data references are
refused. Optional timecode reel-name atoms and `sbgp`/`sgpd` boxes with grouping types other than
`roll`, `prol`, `rap `, `sync`, `tele`, `alst`, `tscl`, `stsa` and `sap ` are neutralised as `free`.

Only `vide`, `soun` and `tmcd` tracks with allow-listed sample formats survive. Timed-metadata tracks,
including iPhone `mebx` orientation tracks and vendor telemetry, are removed together with their
sample bytes in `mdat`. Every `mdat` payload byte outside retained tracks' sample ranges is
zero-filled too, including unreferenced gaps left by editors and entire unused payloads.
Static ranges are resolved from `stsc`, `stsz`/`stz2` and `stco`/`co64`;
fragment ranges use `tfhd`/`trex` defaults and `trun` offsets, including implicit base offsets.
File-backed `iloc` item extents in removed metadata are erased too. Bounds, counts, offsets and
sample aliasing are validated before mutation. Inconsistent or unresolved layouts fail closed
with `VideoLocationError` (the message says what was refused and why, and does not recommend turning the option off); refusal leaves the buffer
untouched. No sizes change, so retained media and chunk offsets stay valid.

Subtitle and chapter tracks (`tx3g`, QuickTime `text`, `wvtt`) are kept when `movie-text.ts` reads
every byte of every sample and finds no position in any text or in all of them together: decimal
pairs, degrees, compass letters, NMEA sentences, map links, plus codes and the like. Any that hold
one, or can't be read in full (other formats, movies in fragments), are removed with the references
to them, like chapter pictures and `chpl` lists. `removeVideoLocation` returns what went and why, and the upload panel
says it. A place named in words ("Lunch in Geneva") is not looked for, as with captions.

Spatial audio (`apac`) is kept unchanged when its entry has one `dapa` configuration and only
boxes that are known; the configuration has no public layout, so it is searched for a position
rather than parsed. AMR (`samr`, `sawb`), `.mp3` and `ima4` are kept too.

A track whose loss would change the video (audio in an unlisted format, unknown handler kinds, a track with no sample description, a metadata-handler
track whose entries are not metadata formats) is refused rather than silently dropped. The
refusal says what to do next (export or convert the video without that track), never to turn the
option off. Timed-metadata tracks (`mebx`, `gpmd`, `djmd`, `rtmd`, `gps `, `camm`, `mett`,
`metx`, `urim`) are removed on purpose. Allow-list changes are out of scope for refusals.

Still pictures are refused: any retained track using `jpeg`/`mjpa`/`mjpb` samples, and any `mp4v`
or `mp4a` entry whose `esds` (read from the descriptor chain, strictly bounded; also inside
`wave`) is missing, unparseable, or has an object type outside the allow-list. Allowed:
MPEG-4 Visual 0x20, MPEG-2 Visual 0x60-0x65, MPEG-1 Visual 0x6A for `mp4v`; MPEG-4 AAC 0x40,
MPEG-2 AAC 0x66-0x68, MPEG-2 audio 0x69, MPEG-1 audio 0x6B and the registered speech, Dolby and
DTS types (`AUDIO_OBJECT_TYPES` in `mp4.ts`) for `mp4a`. JPEG (0x6C), PNG (0x6D),
JPEG 2000 (0x6E) and the rest refuse. A `fLaC` entry is kept only when its `dfLa` holds nothing
but the 34-byte STREAMINFO block (tags and pictures live in other blocks); otherwise it refuses.

Retained leaf boxes keep only the bytes their own fields define; trailing bytes are zero-filled.
Trimmed exactly: `ftyp` and `styp` (to a whole number of 4-byte brands), `mvhd`, `tkhd`, `mdhd`
(versions 0 and 1), `mehd`, `tfdt`, `vmhd`, `smhd`, `mfhd`, `mfro`, `stts`, `ctts`, `stss`,
`stps`, `elst`, `sidx`, `cslg` (versions 0 and 1) and `tfra` (entry sizes from its own
length fields), and `colr` (`nclx` 11 bytes, `nclc` 10, an ICC `prof`/`rICC` profile to the size
it declares; other colour kinds stay whole) (sst-vp5y). Their lengths are checked: a box
shorter than its fields is refused. Already exact elsewhere: `stsc`, `stsz`/`stz2`, `stco`/`co64`,
`trex`, `tfhd`, `trun`, `hdlr` (name zeroed), `dref` entries and visual compressor names.

The boxes that used to stay opaque are now read too (sst-vp5y, round 4):

- Codec configuration records keep exactly their records: `avcC` (SPS and PPS arrays, plus the
  high-profile chroma/bit-depth bytes and SPS extensions when four or more bytes follow; every
  NAL must be of its slot's type), `hvcC` (arrays of VPS, SPS, PPS and prefix/suffix SEI only,
  each NAL of its array's type), `vpcC` (versions 0 and 1, with its declared init data), `dOps`
  (with the channel mapping table its family needs), `dec3` (its substreams plus the two
  optional Dolby Atmos bytes), `chan` (its channel descriptions), the `alac` config inside an
  `alac` entry (28 bytes), and the fixed-size `btrt`, `pasp`, `clap`, `fiel`, `gama`, `mdcv`,
  `clli`, `CoLL`, `SmDm`, `dvcC`/`dvvC`, `dac3`, `frma`, `enda`, `nmhd`, `gmin` and `trep`.
  `av1C` must carry its marker and only sequence-header and metadata config OBUs, which run to
  the end of the box. A record that does not parse, or holds any other kind of unit, refuses.
- Parameter sets, SEI and AV1 metadata OBUs are codec bitstream and are kept as the decoder
  needs them, like the samples: x265, for one, writes its encoder settings as an SEI into
  `hvcC`. This is the same limit as SEI inside frames, which the option text already names.
- Sample groups keep exactly their entries: `sbgp` (versions 0 and 1), and `sgpd` whose entries
  must be the size their grouping type defines (`roll`/`prol` 2 bytes, `rap `/`sync`/`tele`/
  `sap ` 1, `tscl` 20, `stsa` 0, `alst` from its roll count). An `sgpd` with an entry of any
  other size, a version above 2 or a version-0 `alst` is neutralised as `free`, like an unlisted
  grouping type: sample groups are optional hints, so playback does not depend on them.
  `stsh`, `saiz`, `saio` and `subs` are trimmed to their entries as well.
- ICC profiles inside `colr` keep their header, tag table and the data of the tags a colour
  transform reads (`wtpt`, `bkpt`, `rXYZ`/`gXYZ`/`bXYZ`, the TRCs, `chad`, `chrm`, `lumi`,
  `cicp`, `A2B*`/`B2A*`, `gamt`, `meas`, `view`, `tech`). The data of every other tag
  (description, copyright, device and vendor tags such as `dmnd`, `dmdd`, `mmod`) after its
  4-byte type signature, bytes no tag references, the creation date and time, the device
  manufacturer and model, the creator, the profile ID (an MD5 of the old bytes; zero means "not
  computed") and the reserved header bytes 100-127 are zero-filled. A profile shorter than its header, with
  more tags than its table holds, or with a tag outside it refuses.
- `esds` is trimmed after its ES descriptor; the bodies of descriptors other than the decoder
  configuration (0x04) and sync layer (0x06), and the ES descriptor's URL string, are zero-filled.
- `sdtp` keeps its FullBox header and one flags byte per sample (the count `stsz`/`stz2`
  gives); bytes after them are zero-filled. A shorter one is kept as it is.
- The `gmhd`/`tmcd` timecode media information keeps its `tcmi` header and fixed text style
  fields; the display font name and anything after it are zero-filled (an empty name). Any
  other content is zero-filled whole.

Still kept whole: the brand list of `ftyp`/`styp`, 12 bytes of `hdlr`, the 4-byte vendor field of visual entries, and the decoder configuration descriptor
inside `esds` beyond its object type (a second one refuses).

The codec bitstreams of retained audio/video samples are not inspected: embedded metadata such
as SEI user data inside H.264/HEVC frames may remain. The user-facing option text says so
(`REMOVE_LOCATION_HELP`). `readVideoMetadata` still reads legacy
location atoms for display before stripping. Upload preparation reads the MP4/MOV file once
(`readMovie`), extracts metadata, then scrubs the same buffer without another full-buffer copy;
the browser encoder runs this in a dedicated worker (`lib/browser/movie.ts`), so a long video
does not block the page.
The input Blob remains immutable.
WebM/Matroska location stripping is refused.

`uploadPhotos` writes each original, thumbnail, then metadata with create-only preconditions.
An error stops the batch; earlier writes remain, and errors propagate with their HTTP status.
Callers must retain the input identifiers and reconcile partially uploaded binaries before retrying.
No metadata is published for a photo whose thumbnail upload failed.

`trashPhoto` copies the supported metadata and a PROV record into `.trash/` before conditionally
replacing the original description with a receipt-bearing tombstone. Original subject identity is
retained. Each trash cycle assigns a fresh `prov:wasGeneratedBy` activity shared with its tombstone.
Restore and purge claim the trash record with an ETag-conditional state write before changing photo
resources, and delete the trash copy using the claim's ETag. State is stored as
`schema:creativeWorkStatus` on the PROV record; legacy records without it remain readable.

Restore creates an absent legacy description or conditionally replaces only its own generation's
tombstone using that tombstone's ETag. Live descriptions carry the same activity. A retry recognizes
the receipt and retries conditional trash cleanup, including after a lost creation response.
`savePhoto` retains the receipt through ordinary edits using the matching revision. An unrelated live
description (even an identical photo without the receipt) preserves the copy in `restoring` state,
which forbids purge. Legacy restoring records without a receipt retain create-only collision
protection.

Purge removes matching app-owned original/thumbnail binaries, then the trash copy; it retains the
item tombstone permanently. Readers see no photo at that URL, while stale restore writes remain
fenced across subsequent trash/purge cycles. The item URL therefore stays occupied and cannot be
reused by a create-only upload. Imported binary paths, existing live descriptions, and tombstones
from a different generation are refused. A `purging` record can only retry purge, including after
partial binary deletion; it permanently forbids restore. Failed moves may leave a live description
and a recovery copy, so callers can reconcile without losing metadata. Existing album memberships
and favourite values are not rewritten by trash; they reference the stable original subject.

`setFavourite` returns a new preference value; preference persistence and account isolation belong
to PHO-01's SDK adapter. Day/month groups use UTC keys; fixed item URLs stay as specified in
07-parity-backlog. See repository `QUESTIONS.md` for conservative interpretations.

Run `pnpm --filter @jeswr/app-suite test:coverage` for a per-file 100% statement, branch,
function, and line coverage gate over the remaining app orchestration. Model oracle,
compatibility and byte-for-byte generation tests also run in the shared package.
