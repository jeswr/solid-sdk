// AUTHORED-BY Codex (GPT-6.1 Sol)
import { elementCentre, isRenderable, sceneBounds } from "./geometry.js";
import { imageSource, pictureView } from "./images.js";
import { isColour, validateScene } from "./parse.js";
import { isClosed } from "./shapes.js";
import { cornerRadius, curve, hatchPath, outline, roughnessOf, sketchPath } from "./sketch.js";
import { inkPath, isInk } from "./stroke.js";
import type { Point, Scene, SceneElement } from "./types.js";
export function escapeXml(value: string): string {
  return Array.from(value, (c) => {
    const code = c.codePointAt(0) as number;
    return (code >= 0xd800 && code <= 0xdfff) || code === 0xfffe || code === 0xffff ? "\ufffd" : c;
  })
    .join("")
    .replace(
      /[&<>"']/g,
      (c) =>
        ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c] as string,
    )
    .split("")
    .filter((c) => {
      const n = c.charCodeAt(0);
      return n >= 32 || n === 9 || n === 10 || n === 13;
    })
    .join("");
}
const MONOSPACE = [3, 8];
function textSvg(e: SceneElement, halo: string | undefined): string {
  const font = e.fontSize as number;
  const lineHeight =
    typeof e.lineHeight === "number" && e.lineHeight > 0 && e.lineHeight < 10 ? e.lineHeight : 1.25;
  const anchor = e.textAlign === "center" ? "middle" : e.textAlign === "right" ? "end" : "start";
  const x = anchor === "middle" ? e.width / 2 : anchor === "end" ? e.width : 0;
  const family = MONOSPACE.includes(e.fontFamily as number) ? "monospace" : "sans-serif";
  const edge =
    halo && isColour(halo)
      ? ` stroke="${escapeXml(halo)}" stroke-width="${font / 3}" stroke-linejoin="round" paint-order="stroke"`
      : "";
  return `<text fill="${escapeXml(e.strokeColor)}" font-family="${family}" font-size="${font}" text-anchor="${anchor}" xml:space="preserve"${edge}>${(
    e.text as string
  )
    .split("\n")
    .map(
      (row, i) => `<tspan x="${x}" y="${font + i * font * lineHeight}">${escapeXml(row)}</tspan>`,
    )
    .join("")}</text>`;
}
/** The mark at one end of a path. Styles this renderer does not know are drawn as a plain arrow. */
function headSvg(style: unknown, tip: Point, from: Point, e: SceneElement, attrs: string): string {
  if (style === null || style === undefined) return "";
  const angle = Math.atan2(tip[1] - from[1], tip[0] - from[0]);
  const length = Math.max(12, e.strokeWidth * 4);
  const back = (spread: number) =>
    `${tip[0] - length * Math.cos(angle - spread)},${tip[1] - length * Math.sin(angle - spread)}`;
  const flat = (way: number) =>
    `${tip[0] - (way * length * Math.sin(angle)) / 2},${tip[1] + (way * length * Math.cos(angle)) / 2}`;
  if (style === "dot" || style === "circle")
    return `<circle cx="${tip[0]}" cy="${tip[1]}" r="${length / 3}" fill="${escapeXml(e.strokeColor)}"/>`;
  if (style === "circle_outline")
    return `<circle cx="${tip[0]}" cy="${tip[1]}" r="${length / 3}" ${attrs} fill="none"/>`;
  if (style === "bar") return `<polyline points="${flat(1)} ${flat(-1)}" ${attrs} fill="none"/>`;
  const fill = typeof style === "string" && style.endsWith("_outline") ? "none" : "";
  const solid = `fill="${fill || escapeXml(e.strokeColor)}"`;
  if (style === "triangle" || style === "triangle_outline")
    return `<polygon points="${back(0.4)} ${tip.join(",")} ${back(-0.4)}" ${attrs} ${solid}/>`;
  if (style === "diamond" || style === "diamond_outline")
    return `<polygon points="${back(0.4)} ${tip.join(",")} ${back(-0.4)} ${tip[0] - length * 1.8 * Math.cos(angle)},${tip[1] - length * 1.8 * Math.sin(angle)}" ${attrs} ${solid}/>`;
  return `<polyline points="${back(0.45)} ${tip.join(",")} ${back(-0.45)}" ${attrs} fill="none"/>`;
}
function pathSvg(e: SceneElement, attrs: string): string {
  const points = e.points as Point[];
  if (isInk(e)) return `<path d="${inkPath(e)}" fill="${escapeXml(e.strokeColor)}"/>`;
  const curved = e.roundness && e.elbowed !== true && points.length > 2;
  let body: string;
  const [first, last] = [points[0] as Point, points.at(-1) as Point];
  const filled = isClosed(e) && e.backgroundColor !== "transparent";
  const lines = filled && !curved && hatchPath(points, e);
  const inside = lines
    ? hatchSvg(e, lines)
    : filled
      ? `<${curved ? `path d="${curve(points)}"` : `polygon points="${points.map((p) => p.join(",")).join(" ")}"`} fill="${escapeXml(e.backgroundColor)}"/>`
      : "";
  if (e.type === "freedraw" || (!curved && !roughnessOf(e)))
    body = `<polyline points="${points.map((p) => p.join(",")).join(" ")}" ${attrs} fill="none"/>`;
  else
    body = `<path d="${curved ? curve(points) : sketchPath(points, e, false)}" ${attrs} fill="none"/>`;
  if (e.type === "arrow" && points.length > 1) {
    const solid = attrs.replace(/ stroke-dasharray="[^"]*"/, "");
    body += headSvg(
      e.endArrowhead === undefined ? "arrow" : e.endArrowhead,
      last,
      points.at(-2) as Point,
      e,
      solid,
    );
    body += headSvg(e.startArrowhead, first, points[1] as Point, e, solid);
  }
  return inside + body;
}
const hatchSvg = (e: SceneElement, lines: string) =>
  `<path d="${lines}" stroke="${escapeXml(e.backgroundColor)}" stroke-width="${Math.max(1, e.strokeWidth / 2)}" fill="none"/>`;
function shapeSvg(e: SceneElement, attrs: string): string {
  const { width: w, height: h } = e;
  const edge = outline(e);
  const lines = hatchPath(edge, e);
  const fill = lines ? "none" : escapeXml(e.backgroundColor);
  const under = lines ? hatchSvg(e, lines) : "";
  if (roughnessOf(e))
    return `${under}<polygon points="${edge.map((p) => p.join(",")).join(" ")}" fill="${fill}"/><path d="${sketchPath(edge, e, true)}" ${attrs} fill="none"/>`;
  if (e.type === "ellipse")
    return `${under}<ellipse cx="${w / 2}" cy="${h / 2}" rx="${w / 2}" ry="${h / 2}" ${attrs} fill="${fill}"/>`;
  if (e.type === "diamond")
    return `${under}<polygon points="${edge.map((p) => p.join(",")).join(" ")}" ${attrs} fill="${fill}"/>`;
  const radius = cornerRadius(e);
  return `${under}<rect width="${w}" height="${h}"${radius ? ` rx="${radius}"` : ""} ${attrs} fill="${fill}"/>`;
}
/** A stand-in for a picture this file does not hold, so its place on the board is still visible. */
const missingImage = ({ width, height }: SceneElement) =>
  `<rect width="${width}" height="${height}" fill="#e9ecef" stroke="#868e96" stroke-dasharray="6 5"/>`;
function pictureSvg(e: SceneElement, source: string): string {
  const { crop, flip } = pictureView(e);
  const image = (width: number, height: number) =>
    `<image href="${source}" width="${width}" height="${height}" preserveAspectRatio="none"/>`;
  const body = crop
    ? `<svg width="${e.width}" height="${e.height}" viewBox="${crop.x} ${crop.y} ${crop.width} ${crop.height}" preserveAspectRatio="none" overflow="hidden">${image(crop.naturalWidth, crop.naturalHeight)}</svg>`
    : image(e.width, e.height);
  return flip ? `<g transform="${flip}">${body}</g>` : body;
}
/** What a section is called: its own name, or what Excalidraw calls one without. */
export const frameName = (e: SceneElement): string =>
  typeof e.name === "string" && e.name.trim() ? e.name : "Section";
/** The site of a web page held on the board. Nothing is fetched from it. */
export function embedSite(e: SceneElement): string {
  try {
    return new URL(e.link as string).host || "Web page";
  } catch {
    return "Web page";
  }
}
function boxSvg(e: SceneElement, named: boolean): string {
  const box = `<rect width="${e.width}" height="${e.height}" rx="8" stroke="${escapeXml(e.strokeColor)}" stroke-width="${e.strokeWidth}"`;
  if (e.type === "frame")
    return `${box} fill="none"/>${named ? `<text x="0" y="-8" font-family="sans-serif" font-size="14" fill="#666">${escapeXml(frameName(e))}</text>` : ""}`;
  return `${box} fill="#f1f3f5"/><text x="${e.width / 2}" y="${e.height / 2 + 5}" font-family="sans-serif" font-size="16" text-anchor="middle" fill="#202124">${escapeXml(embedSite(e))}</text>`;
}
/** One shape as an editor draws it: only `transform` changes when it is moved. */
export interface ElementParts {
  transform: string;
  opacity: number;
  body: string;
}
function partsOf(
  e: SceneElement,
  files: Scene["files"],
  halo: string | undefined,
  named: boolean,
): ElementParts {
  const width = e.strokeWidth;
  const dash =
    e.strokeStyle === "dashed"
      ? ` stroke-dasharray="${width * 4} ${width * 3}"`
      : e.strokeStyle === "dotted"
        ? ` stroke-dasharray="${width} ${width * 2.5}"`
        : "";
  const attrs = `stroke="${escapeXml(e.strokeColor)}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"${dash}`;
  let body: string;
  if (e.type === "text") body = textSvg(e, halo);
  else if (e.type === "image") {
    const source = imageSource(files, e);
    body = source ? pictureSvg(e, source) : missingImage(e);
  } else if (e.type === "frame" || e.type === "embeddable") body = boxSvg(e, named);
  else body = e.points ? pathSvg(e, attrs) : shapeSvg(e, attrs);
  return { opacity: e.opacity / 100, transform: elementTransform(e), body };
}
/** Where a shape is and how it is turned, as an SVG transform. */
export function elementTransform(e: SceneElement): string {
  const centre = elementCentre(e);
  return `translate(${e.x} ${e.y}) rotate(${(e.angle * 180) / Math.PI} ${centre[0] - e.x} ${centre[1] - e.y})`;
}
function elementSvg(e: SceneElement, files: Scene["files"], halo?: string): string {
  const { opacity, transform, body } = partsOf(e, files, halo, true);
  return `<g opacity="${opacity}" transform="${transform}">${body}</g>`;
}
/** Fields that say where a shape is or what it belongs to, and nothing about how it looks. */
const PLACE = new Set([
  "x",
  "y",
  "version",
  "versionNonce",
  "updated",
  "index",
  "groupIds",
  "frameId",
  "boundElements",
  "locked",
  "link",
]);
/** Whether two versions of a shape look the same, wherever they are. */
export function looksSame(a: SceneElement, b: SceneElement): boolean {
  if (a === b) return true;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => PLACE.has(key) || a[key] === b[key])
  );
}
/**
 * One shape's markup apart from its place, for an editor that keeps the markup while the shape
 * moves. A section's name is left out, as an editor writes that at one size at any zoom.
 */
export function elementParts(element: SceneElement, halo?: string): ElementParts | null {
  validateScene({
    type: "excalidraw",
    version: 2,
    elements: [element],
    appState: {},
    files: {},
  });
  return isRenderable(element) ? partsOf(element, {}, halo, false) : null;
}
/** Every shape, with the text on an arrow set off from the line beneath it by `halo`. */
function elementsSvg(scene: Scene, halo?: string): string {
  const arrows = new Set(scene.elements.filter((e) => e.type === "arrow").map((e) => e.id));
  return scene.elements
    .filter(isRenderable)
    .map((e) => elementSvg(e, scene.files, arrows.has(e.containerId as string) ? halo : undefined))
    .join("");
}
export function sceneToSvgContent(scene: Scene): string {
  validateScene(scene);
  return elementsSvg(scene);
}
/**
 * One shape, for an editor that redraws only what changed. `halo` is the board's colour behind the
 * text on an arrow.
 */
export function elementToSvg(element: SceneElement, halo?: string): string {
  validateScene({
    type: "excalidraw",
    version: 2,
    elements: [element],
    appState: {},
    files: {},
  });
  return isRenderable(element) ? elementSvg(element, {}, halo) : "";
}
/**
 * Export contains no addresses, foreignObject, styles or executable markup. The only embedded files
 * are the PNG, JPEG, GIF and WebP pictures of the board's own images.
 */
export function sceneToSvg(
  scene: Scene,
  options: { padding?: number; background?: boolean } = {},
): string {
  validateScene(scene);
  const b = sceneBounds(scene),
    padding = options.padding ?? 24;
  if (!Number.isFinite(padding) || padding < 0 || padding > 10000)
    throw new TypeError("Invalid SVG padding");
  const width = Math.max(1, b.width + padding * 2),
    height = Math.max(1, b.height + padding * 2),
    x = b.x - padding,
    y = b.y - padding;
  const paint = options.background ? scene.appState.viewBackgroundColor : undefined;
  const halo = isColour(paint) ? paint : undefined;
  const background = halo
    ? `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${escapeXml(halo)}"/>`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Drawing">${background}${elementsSvg(scene, halo)}</svg>`;
}
