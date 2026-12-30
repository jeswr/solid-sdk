// AUTHORED-BY Claude Opus 5.6
/** The shapes that both layouts draw, and the document around them. */
import { ICONS, type IconName } from "./icons.ts";
import type { Path, Point, Rect } from "./route.ts";
import { type TextStyle, textWidth } from "./text.ts";

/** Light and dark value of each color. White, or the dark paper, is readable on every one. */
const PALETTE = {
  blue: ["#1f5fbf", "#7fb0ff"],
  purple: ["#7a3fb0", "#c79bf2"],
  orange: ["#a85a00", "#f0a95a"],
  green: ["#2e7a3c", "#7fce8c"],
  teal: ["#00757a", "#5ccdd0"],
  magenta: ["#b0256a", "#ff8fbd"],
  grey: ["#55616e", "#aab5c0"],
  ink: ["#17202a", "#eef2f5"],
  row: ["#f2f5f8", "#243040"],
  line: ["#c3ccd6", "#465363"],
  paper: ["#ffffff", "#1b2430"],
  ground: ["#ffffff", "#121922"],
} as const;

const SIGNERS = ["blue", "purple", "orange", "green", "teal", "magenta", "grey", "ink"] as const;
export type Color = keyof typeof PALETTE;
export type SignerColor = (typeof SIGNERS)[number];
export const isSignerColor = (name: string): name is SignerColor =>
  (SIGNERS as readonly string[]).includes(name);
export const signerColors: readonly string[] = SIGNERS;

export type Medium = "screen" | "print";

/** One decimal at most, and no "-0", so that the text of a figure is stable. */
export const n = (value: number) => String(Math.round(value * 10) / 10 || 0);

export const escapeXml = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export interface TextOptions extends TextStyle {
  readonly color?: Color;
  readonly anchor?: "start" | "middle" | "end";
  /** Draw the ground around the letters, so that a line behind them stays readable. */
  readonly halo?: boolean;
}

export function text(x: number, y: number, value: string, options: TextOptions): string {
  const { size, bold, mono, color = "ink", anchor = "start", halo } = options;
  const classes = [`f-${color}`, bold && "b", mono && "m", halo && "h"].filter(Boolean).join(" ");
  const place = anchor === "start" ? "" : ` text-anchor="${anchor}"`;
  return `<text x="${n(x)}" y="${n(y)}" class="${classes}" font-size="${n(size)}"${place}>${escapeXml(value)}</text>`;
}

export function icon(name: IconName, at: Point, size: number, color: Color, stroke = 1.8): string {
  const scale = size / 24;
  return `<g transform="translate(${n(at.x - size / 2)} ${n(at.y - size / 2)}) scale(${Math.round(scale * 1000) / 1000})" class="s-${color}" fill="none" stroke-width="${n(size < 20 ? stroke / scale : stroke)}" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</g>`;
}

export function rect(box: Rect, radius: number, fill: Color, stroke?: Color, width = 1): string {
  const line = stroke ? ` s-${stroke}" stroke-width="${n(width)}` : "";
  return `<rect x="${n(box.x)}" y="${n(box.y)}" width="${n(box.w)}" height="${n(box.h)}" rx="${n(radius)}" class="f-${fill}${line}"/>`;
}

export function circle(at: Point, radius: number, fill: Color, stroke: Color, width: number) {
  return `<circle cx="${n(at.x)}" cy="${n(at.y)}" r="${n(radius)}" class="f-${fill} s-${stroke}" stroke-width="${n(width)}"/>`;
}

/** The mark of a signature: a pen on a disc in the signer's color. */
export const seal = (at: Point, color: Color, radius = 12.5) =>
  circle(at, radius, color, "ground", 2.2) + icon("pen-line", at, radius * 1.08, "ground");

export const PAPER_FOLD = 15;

export function paper(box: Rect, color: Color): string {
  const { x, y, w, h } = box;
  const f = PAPER_FOLD;
  return (
    `<path d="M${n(x)} ${n(y + 5)}q0 -5 5 -5H${n(x + w - f)}L${n(x + w)} ${n(y + f)}V${n(y + h - 5)}q0 5 -5 5H${n(x + 5)}q-5 0 -5 -5Z" class="f-paper s-${color}" stroke-width="1.9"/>` +
    `<path d="M${n(x + w - f)} ${n(y)}V${n(y + f)}H${n(x + w)}" class="s-${color}" fill="none" stroke-width="1.9"/>`
  );
}

export type LineKind = "fact" | "alternative" | "outside";
const DASHES: Record<LineKind, string> = {
  fact: "",
  alternative: ' stroke-dasharray="9 5"',
  outside: ' stroke-dasharray="2 5"',
};

/** An arrow with rounded corners. */
export function arrow(path: Path, color: Color, kind: LineKind = "fact", width = 1.9): string {
  const [first, ...rest] = path;
  if (!first) return "";
  let d = `M${n(first.x)} ${n(first.y)}`;
  for (const [index, point] of rest.entries()) {
    const before = path[index] as Point;
    const after = rest[index + 1];
    if (!after) {
      d += `L${n(point.x)} ${n(point.y)}`;
      continue;
    }
    const reach = (other: Point) => Math.hypot(other.x - point.x, other.y - point.y);
    const radius = Math.min(12, reach(before) / 2, reach(after) / 2);
    const toward = (other: Point) => ({
      x: point.x + ((other.x - point.x) / reach(other)) * radius,
      y: point.y + ((other.y - point.y) / reach(other)) * radius,
    });
    const [a, b] = [toward(before), toward(after)];
    d += `L${n(a.x)} ${n(a.y)}Q${n(point.x)} ${n(point.y)} ${n(b.x)} ${n(b.y)}`;
  }
  return `<path d="${d}" class="s-${color}" fill="none" stroke-width="${n(width)}" stroke-linecap="round"${DASHES[kind]} marker-end="url(#to-${color})"/>`;
}

export interface Picture {
  readonly body: string;
  readonly width: number;
  readonly height: number;
  readonly title: string;
  readonly description: string;
}

/** The whole file. The print version has one set of colors, the other follows the reader's theme. */
export function svg({ body, width, height, title, description }: Picture, medium: Medium): string {
  const names = (Object.keys(PALETTE) as Color[]).filter((name) =>
    new RegExp(`[fs]-${name}\\b|to-${name}\\b`).test(body),
  );
  const used = [...new Set<Color>(["ground", ...names])];
  const rules = (mode: 0 | 1) =>
    used
      .map((name) => {
        const value = PALETTE[name][mode];
        return `.f-${name}{fill:${value}}.s-${name}{stroke:${value}}`;
      })
      .join("");
  const halo = (mode: 0 | 1) => `.h{stroke:${PALETTE.ground[mode]}}`;
  const style =
    "text{font-family:Inter,'Helvetica Neue',Arial,sans-serif}.b{font-weight:650}.m{font-family:ui-monospace,Menlo,Consolas,'Liberation Mono',monospace}" +
    ".h{paint-order:stroke;stroke-width:5px;stroke-linejoin:round}" +
    rules(0) +
    halo(0) +
    (medium === "screen" ? `@media(prefers-color-scheme:dark){${rules(1)}${halo(1)}}` : "");
  const markers = used
    .filter((name) => body.includes(`#to-${name})`))
    .map(
      (name) =>
        `<marker id="to-${name}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="12" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" class="f-${name}"/></marker>`,
    )
    .join("");
  return [
    // The icons keep the provenance record (C2PA) of their files, which uses the second prefix.
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:c2pa="http://c2pa.org/manifest" viewBox="0 0 ${n(width)} ${n(height)}" role="img" aria-labelledby="title description">`,
    "<!-- Generated by tools/answerable-spec. Do not edit. -->",
    `<title id="title">${escapeXml(title)}</title>`,
    `<desc id="description">${escapeXml(description)}</desc>`,
    `<style>${style}</style>`,
    `<defs>${markers}</defs>`,
    rect({ x: 0, y: 0, w: width, h: height }, 0, "ground"),
    body,
    "</svg>",
    "",
  ].join("\n");
}

/** The box that a line of text fills, for finding collisions. */
export function textBox(
  x: number,
  y: number,
  value: string,
  style: TextStyle,
  anchor: "start" | "middle" | "end" = "start",
): Rect {
  const w = textWidth(value, style);
  const left = anchor === "start" ? x : anchor === "middle" ? x - w / 2 : x - w;
  return { x: left, y: y - style.size * 0.78, w, h: style.size };
}
