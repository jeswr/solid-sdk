// AUTHORED-BY Claude Opus 5.6
/**
 * A cover for music that has none: one bold abstract picture per album, drawn from the album's
 * identity so that it never changes and rarely repeats. Large shapes in few colours read at the
 * size of a list row as well as on an album page, on light and dark backgrounds.
 */

/** Ground, then three colours from quiet to bright. */
const PALETTES = [
  ["#1f2a44", "#3f5f8a", "#f2a65a", "#f7e3c5"],
  ["#2d1b36", "#7a3b69", "#ef8a62", "#fbe0c3"],
  ["#0f3d3e", "#2d7d74", "#e8c07d", "#f6efdd"],
  ["#f0dfc8", "#d98c5f", "#a63d40", "#3b2c35"],
  ["#243b2f", "#5c8a5a", "#d7c26a", "#f3efd8"],
  ["#dfe7ea", "#8fb0bd", "#33658a", "#1d2f3f"],
  ["#3a2318", "#a4532f", "#f0b35b", "#f9ead0"],
  ["#21213d", "#5b4b9a", "#c79bd9", "#f6ddeb"],
  ["#f3e3dd", "#e3a7a1", "#a34e6c", "#33253f"],
  ["#13343b", "#1f7a8c", "#f28f6b", "#fbead6"],
  ["#e9e6d3", "#a8b38a", "#5d7352", "#2b3a33"],
  ["#2a1f2d", "#b23a48", "#f4a672", "#fde9d4"],
] as const;
type Palette = (typeof PALETTES)[number];
type Random = () => number;

function hash(text: string): number {
  let value = 0x811c9dc5;
  for (const char of text) value = Math.imul(value ^ (char.codePointAt(0) ?? 0), 0x01000193);
  return value >>> 0;
}
function randomFrom(seed: number): Random {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 0x100000000;
  };
}
const between = (random: Random, low: number, high: number) =>
  Math.round(low + random() * (high - low));
const circle = (x: number, y: number, r: number, fill: string, extra = "") =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"${extra}/>`;
const path = (d: string, fill: string, extra = "") => `<path d="${d}" fill="${fill}"${extra}/>`;

/** Each picture is drawn on a 200 × 200 square whose ground is already painted. */
const PICTURES: readonly ((random: Random, palette: Palette) => string)[] = [
  // A low sun behind hills.
  (random, [, a, b, c]) => {
    const x = between(random, 60, 140);
    const near = between(random, 128, 150);
    const far = near - between(random, 22, 38);
    return [
      circle(x, far - between(random, 4, 26), between(random, 34, 48), b),
      path(`M0 ${far}Q55 ${far - 34} 110 ${far}T200 ${far - 10}V200H0Z`, a),
      path(`M0 ${near + 14}Q60 ${near - 22} 120 ${near + 8}T200 ${near - 4}V200H0Z`, c),
    ].join("");
  },
  // Rings spreading from a corner.
  (random, [ground, a, b, c]) => {
    const [x, y] = [
      [0, 200],
      [200, 200],
      [0, 0],
      [200, 0],
    ][between(random, 0, 3)] as [number, number];
    const step = between(random, 26, 34);
    return [6, 5, 4, 3, 2, 1]
      .map((ring) => circle(x, y, ring * step, [ground, a, c, b][ring % 4] as string))
      .join("");
  },
  // Two discs, and the colour where they meet.
  (random, [, a, b, c]) => {
    const r = between(random, 52, 62);
    const shift = between(random, 26, 38);
    const lean = between(random, -22, 22);
    const [x1, y1, x2, y2] = [100 - shift, 100 - lean, 100 + shift, 100 + lean];
    return `<clipPath id="m">${circle(x1, y1, r, "#000")}</clipPath>${circle(x1, y1, r, a)}${circle(x2, y2, r, b)}${circle(x2, y2, r, c, ' clip-path="url(#m)"')}`;
  },
  // Rolling waves.
  (random, [, a, b, c]) => {
    const height = between(random, 14, 24);
    const top = between(random, 44, 72);
    return [a, b, c, a]
      .map((fill, index) => {
        const y = top + index * 36;
        const turn = index % 2 ? -height : height;
        return path(`M0 ${y}Q50 ${y - turn} 100 ${y}T200 ${y}V200H0Z`, fill);
      })
      .join("");
  },
  // Quarter circles in a grid of four. The squares overlap by a hair, so no seam shows.
  (random, [ground, a, b, c]) =>
    [0, 1, 2, 3]
      .map((cell) => {
        const [x, y] = [(cell % 2) * 100, Math.floor(cell / 2) * 100];
        const fills = [ground, a, b, c];
        const back = fills[(cell + between(random, 0, 1)) % 4] as string;
        const front = fills[(cell + 2) % 4] as string;
        const corner = [
          `M${x} ${y}h100a100 100 0 0 1-100 100Z`,
          `M${x + 100} ${y}v100a100 100 0 0 1-100-100Z`,
          `M${x + 100} ${y + 100}h-100a100 100 0 0 1 100-100Z`,
          `M${x} ${y + 100}v-100a100 100 0 0 1 100 100Z`,
        ][between(random, 0, 3)] as string;
        return `<path d="M${x} ${y}h101v101h-101Z" fill="${back}"/>${path(corner, front)}`;
      })
      .join(""),
  // Rising bars.
  (random, [, a, b, c]) =>
    [0, 1, 2, 3, 4]
      .map((bar) => {
        const height = between(random, 46, 150);
        const fill = [a, b, c][(bar + (height % 2)) % 3] as string;
        return `<rect x="${20 + bar * 34}" y="${178 - height}" width="24" height="${height}" rx="12" fill="${fill}"/>`;
      })
      .join(""),
  // A flower.
  (random, [, a, b, c]) => {
    const petals = between(random, 5, 8);
    const turn = between(random, 0, 60);
    const drawn = Array.from(
      { length: petals },
      (_, index) =>
        `<ellipse cx="100" cy="58" rx="${Math.round(150 / petals)}" ry="42" fill="${index % 2 && petals % 2 === 0 ? a : b}" transform="rotate(${turn + (index * 360) / petals} 100 100)"/>`,
    ).join("");
    return `${drawn}${circle(100, 100, between(random, 18, 26), c)}`;
  },
  // A moon over a striped sea.
  (random, [ground, a, b, c]) => {
    const x = between(random, 62, 138);
    const y = between(random, 58, 74);
    const r = between(random, 28, 38);
    const lines = [0, 1, 2, 3].map((line) => {
      const width = between(random, 60, 150) - line * 12;
      return `<rect x="${x - width / 2}" y="${132 + line * 16}" width="${width}" height="7" rx="3.5" fill="${line % 2 ? b : c}"/>`;
    });
    return `<rect y="118" width="200" height="82" fill="${a}"/>${circle(x, y, r, c)}${random() < 0.5 ? circle(x + r * 0.5, y - r * 0.3, r * 0.9, ground) : ""}${lines.join("")}`;
  },
  // Folded paper.
  (random, [, a, b, c]) => {
    const x = between(random, 70, 130);
    const y = between(random, 70, 130);
    return [
      path(`M0 0H200L${x} ${y}Z`, a),
      path(`M200 0V200L${x} ${y}Z`, b),
      path(`M0 200L${x} ${y}L200 200Z`, c),
    ].join("");
  },
];

const drawn = new Map<string, string>();
/** Enough for any screen; beyond that the oldest drawings are made again when needed. */
const KEEP = 600;

export function coverSvg(identity: string): string {
  const seed = hash(identity);
  const random = randomFrom(seed);
  const palette = PALETTES[Math.floor(random() * PALETTES.length)] as Palette;
  const picture = PICTURES[Math.floor(random() * PICTURES.length)] as (typeof PICTURES)[number];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="512" height="512"><path d="M0 0h200v200H0Z" fill="${palette[0]}"/>${picture(random, palette)}</svg>`;
}
/** The cover as an image address that works without any request. */
export function coverImage(identity: string): string {
  let image = drawn.get(identity);
  if (!image) {
    if (drawn.size >= KEEP) drawn.clear();
    image = `data:image/svg+xml,${encodeURIComponent(coverSvg(identity))}`;
    drawn.set(identity, image);
  }
  return image;
}
