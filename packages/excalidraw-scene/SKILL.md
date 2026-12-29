---
name: excalidraw-scene
description: Use when importing or editing Excalidraw v2 scenes, computing drawing geometry, or embedding drawings through the safe SVG renderer in @jeswr/excalidraw-scene.
---
<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->
<!-- AUTHORED-BY Codex GPT-6 -->

Keep this package pure: no RDF, React, pod I/O or third-party runtime dependencies.
Descriptor operations belong behind solid-drawing's public API in the consumer.

Parse untrusted text with `parseScene` or bounded `parseSceneStream`; persist with
`serializeScene`. Unedited imports retain original bytes, unknown fields and opaque types.
Missing legacy `updated` values default to zero. Unsupported colour strings stay in the
scene but are excluded from rendering, including the canvas background. Use `isColour` for
consumer styles too: the paint allowlist accepts hex, named colours and numeric rgb/rgba,
hsl/hsla or oklch functions. Never admit URLs or CSS variables.

Use `sceneToSvg` or `sceneToSvgContent` for HTML/SVG embeds. These sanitise their inputs;
never bypass them with imported markup. The package is security-critical: preserve escaping,
complexity caps and 100% branch coverage, including adversarial input.

Linear rotation and resizing use point bounds (which may be negative), through
`elementCentre`, `resizeHandle` and `resizeFromHandle`.

Operations are immutable. `Revision.preview` skips full-scene validation for transient,
app-owned pointer previews only. Validate the combined scene once at commit using
`serializeScene`, before saving or placing it in history. SVG sanitisation still applies
to every changed element. `duplicateElements` can receive a separate destination scene
for paste; enforce the destination element cap before editing React state.

Text in a shape is a separate element that names it in `containerId`. Change it with `setLabel`,
call `fitLabels` and then `followArrows` after resizing a shape, and use `withoutLabels` to turn
a hit on a label into its shape. Pictures come only from `imageSource`, which accepts raster data
held in the scene and nothing else.

Frames hold shapes through `frameId`: call `settleFrames` after moving or resizing shapes or sections.
Use `checkEdited` for the limits while editing and `serializeScene` for the file itself. `embedSite` gives
a site name to show; never load an embed's address.

Build with the package build script; typecheck includes tests. Run the package lint,
typecheck and coverage-enabled test scripts after changes. See [README](./README.md) for
format limits and rendering omissions.
