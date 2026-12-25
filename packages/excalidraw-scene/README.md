<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->
# @jeswr/excalidraw-scene

Pure TypeScript Excalidraw v2 document validation, immutable editing, geometry and portable SVG
export. No runtime dependencies, RDF, React or DOM access. The stream parser uses standard Web Streams.

`parseScene(json)` and `serializeScene(scene)` preserve unknown properties, files and future element
types. An unedited parsed scene serialises to its original bytes, including whitespace; edits preserve
unknown values but use JSON.stringify formatting. Unknown element types are retained but never rendered.
Images are drawn only from PNG, JPEG, GIF or WebP data held in the scene's own `files`; any other image,
including SVG and addresses, is kept and drawn as an empty frame. Cropped and flipped images are drawn that
way (`pictureView`), though the file and an exported SVG still hold the whole picture. Nothing dereferences a
URL. Sketched outlines, line fills and rounded corners approximate Excalidraw's rather than match it pixel for
pixel, and its hand-drawn fonts are drawn in a plain sans-serif.

Imports are limited to 8 MiB UTF-8, 5,000 elements, nesting depth 32, 250,000 JSON values and 20,000
points per path. Coordinates must be finite and within ±10,000,000. Known element geometry, styles,
revisions, flags and point arrays are validated. Unknown element bodies remain opaque JSON.

`validateScene` and `serializeScene` now enforce the same nesting limit as `parseScene`.
The root counts as the first of 32 nested objects or arrays. Earlier versions could save
an empty object or array at level 33. Remove that extra level before saving such a scene.

Constructors: `rectangle`, `ellipse`, `diamond`, `line`, `arrow`, `freedraw`, `text`, `imageReference`
and `createElement`. Edits: `addElement`, `updateElements`, `deleteElements`, `moveElements`,
`shiftElements`, `resizeElement`, `reorderElements`, `groupElements`, `duplicateElements`. Deletion sets
`isDeleted`; `dropDeleted` leaves those shapes out before a file is written, and they do not count towards
the element limit (`isFull`). Edits advance `version`, replace `versionNonce` and stamp `updated`. A
`Revision` can inject the clock and nonce. Array order is drawing order; reorders clear stale fractional
indices. Constructors copy the options they are given.
Duplication remaps selected groups, bindings and bound text references, dropping external bindings.

Labels and attached arrows use Excalidraw's own fields (`containerId`, `boundElements`, `startBinding`,
`endBinding`). `setLabel` writes, rewrites or clears the text in a shape; `fitLabels` re-wraps it after a
resize and grows a shape it no longer fits. Pass a `Measure` for real text widths; the default is an
estimate. `attachArrow` links an arrow's end to a shape and `followArrows` re-routes arrows afterwards.
`moveElements`, `deleteElements`, `duplicateElements`, `groupElements` and `reorderElements` take a shape's
label with it. Moving a shape re-routes its arrows; moving an arrow alone releases it. Deleting a shape
releases its arrows, and deleting the last image that shows a file drops that file.
`alignElements`, `distributeElements`, `scaleElements`, `rotateElements` and `movePoint` arrange shapes, and
`snapGuides` with `snapBox` line a moving box up with others. `tidyElements` lays shapes out in rows and
columns. `insertPoint` adds a corner to a path, and `shapeArrow` makes an arrow straight, curved or
elbowed. An elbow arrow drawn here carries Excalidraw's own fields plus `customData.route`; one that
Excalidraw drew keeps the route it came with.

`polygon(kind, …)` makes the shapes Excalidraw has no element for (`POLYGONS`: triangle, star, speech bubble,
cloud and others). Each is a closed `line`, so Excalidraw draws it the same, with `customData.shape` naming its
kind. `polygonOf` reads that back; such a shape holds a label and takes arrows like a rectangle does. A line
fill follows every edge of a closed line, and a filled one is hit anywhere inside.

Sections are Excalidraw's `frame` elements. `settleFrames` works out which section each shape is in,
`withMembers` adds a section's shapes to a selection, and moving or duplicating a section takes them with
it. Deleting a section leaves its shapes. A frame or `embeddable` whose fields are not valid stays opaque
JSON (`isKnown`). Embeds are drawn as a box naming the site and are never fetched.

Freehand strokes are drawn as ink with Excalidraw's proportions (`inkPath`), from recorded pressure when
there is any. Strokes without roughness or pressure, as this package used to write them, stay plain lines
(`isInk`).

`checkEdited` applies the limits to a scene that is being edited and gives its size in bytes. It remembers
each shape it has checked, so an edit to a large board costs only what changed.

`elementBounds`, `sceneBounds`, `elementsInBox`, `hitTest`, `hitElement` and `rotatePoint` share
geometry between the editor and reusable `sceneToSvg`. `sceneToSvgContent` supplies safe fragments
for an existing SVG viewport. All text and attribute values are escaped, paint colours are checked,
and exports contain no external links, scripts, foreignObject or user-provided SVG markup.

Legacy imports may omit `updated` (read as zero) and start with a UTF-8 BOM. Unsupported
CSS paint strings are preserved losslessly but their elements are not rendered; unsupported
canvas backgrounds are omitted from SVG. `elementToSvg` draws one element for editors that redraw only
what changed; it never includes pictures, which editors show themselves through `imageSource`. Linear rotation uses the points’ bounding-box centre.
`resizeHandle` and `resizeFromHandle` share those anchors with editor controls.
`resizeElement` now scales path points around the first point. Giving a vertical line
positive width makes it diagonal, as does giving a horizontal line positive height.
Keep the zero dimension at zero to preserve the line's orientation.

Transient app-owned operations may set `Revision.preview`; consumers must validate once at
commit with `serializeScene`. SVG emitters always sanitise their inputs. See [SKILL.md](./SKILL.md).
The security-critical package gate enforces 100% branch coverage and typechecks tests.
