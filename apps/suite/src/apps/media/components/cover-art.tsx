// AUTHORED-BY Claude Opus 5.6
import type { MediaKind } from "@jeswr/solid-media-log";
import { memo, type ReactNode } from "react";
import {
  type CoverDesign,
  coverDesign,
  fitTitle,
  COVER_HEIGHT as H,
  LINE_HEIGHT,
  type Motif,
  seeded,
  shorten,
  type TitleLines,
  COVER_WIDTH as W,
} from "../lib/cover-art";
import { shelfKind } from "../lib/view";

type Draw = (props: {
  w: number;
  h: number;
  art: CoverDesign["palette"]["art"];
  random: () => number;
}) => ReactNode;
const n = (value: number) => Math.round(value * 10) / 10;
const range = (count: number) => Array.from({ length: count }, (_, index) => index);

/** A rolling line across the picture, closed along the bottom. */
function ridge(w: number, h: number, y: number, swing: number, random: () => number) {
  const points = range(5).map((i) => [n((w / 4) * i), n(y + (random() - 0.5) * swing)] as const);
  let path = `M0 ${h}L${points[0]?.join(" ")}`;
  for (const [i, [x, top]] of points.entries()) {
    const before = points[i - 1];
    if (before) path += `C${n(before[0] + w / 8)} ${before[1]} ${n(x - w / 8)} ${top} ${x} ${top}`;
  }
  return `${path}L${w} ${h}Z`;
}
const MOTIFS: Record<Motif, Draw> = {
  hills: ({ w, h, art, random }) => (
    <>
      <circle cx={n(w * (0.25 + random() * 0.5))} cy={n(h * 0.34)} r={n(w * 0.17)} fill={art[1]} />
      <path d={ridge(w, h, h * 0.52, h * 0.26, random)} fill={art[2]} opacity={0.65} />
      <path d={ridge(w, h, h * 0.68, h * 0.2, random)} fill={art[2]} />
      <path d={ridge(w, h, h * 0.86, h * 0.14, random)} fill={art[3]} />
    </>
  ),
  sea: ({ w, h, art, random }) => {
    const x = w * (0.3 + random() * 0.4);
    const horizon = h * 0.52;
    return (
      <>
        <circle cx={n(w * (0.2 + random() * 0.6))} cy={n(horizon)} r={n(w * 0.2)} fill={art[1]} />
        <rect y={n(horizon)} width={w} height={n(h - horizon)} fill={art[2]} />
        <path
          d={`M${n(x)} ${n(horizon - h * 0.2)}V${n(horizon + 5)}H${n(x - w * 0.14)}ZM${n(x + 3)} ${n(horizon - h * 0.16)}L${n(x + w * 0.11)} ${n(horizon + 5)}H${n(x + 3)}Z`}
          fill={art[3]}
        />
        <path
          d={`M${n(x - w * 0.17)} ${n(horizon + 8)}H${n(x + w * 0.16)}L${n(x + w * 0.1)} ${n(horizon + 16)}H${n(x - w * 0.12)}Z`}
          fill={art[3]}
        />
        {range(4).map((i) => {
          const y = horizon + (h - horizon) * (0.38 + i * 0.18);
          const step = w / 6;
          return (
            <path
              key={i}
              d={`M${n(-step * random())} ${n(y)}${`q${n(step / 2)} -7 ${n(step)} 0t${n(step)} 0`.repeat(4)}`}
              fill="none"
              stroke={art[3]}
              strokeWidth={2 + i}
              opacity={0.35 + i * 0.15}
            />
          );
        })}
      </>
    );
  },
  moon: ({ w, h, art, random }) => {
    const x = w * (0.35 + random() * 0.3);
    const r = w * 0.27;
    return (
      <>
        <circle cx={n(x)} cy={n(h * 0.42)} r={n(r * 1.35)} fill={art[1]} opacity={0.18} />
        <circle cx={n(x)} cy={n(h * 0.42)} r={n(r)} fill={art[1]} />
        <circle
          cx={n(x + r * (random() < 0.5 ? 0.42 : -0.42))}
          cy={n(h * 0.38)}
          r={n(r * 0.86)}
          fill={art[0]}
        />
        {range(14).map((i) => (
          <circle
            key={i}
            cx={n(random() * w)}
            cy={n(random() * h * 0.7)}
            r={n(0.8 + random() * 1.4)}
            fill={art[1]}
          />
        ))}
        <path d={ridge(w, h, h * 0.86, h * 0.16, random)} fill={art[3]} />
      </>
    );
  },
  garden: ({ w, h, art, random }) => (
    <>
      <circle cx={n(w * (0.3 + random() * 0.4))} cy={n(h * 0.3)} r={n(w * 0.16)} fill={art[1]} />
      {range(3).map((stem) => {
        const x = w * (0.22 + stem * 0.28) + (random() - 0.5) * 14;
        const top = h * (0.24 + random() * 0.24);
        const colour = stem === 1 ? art[3] : art[2];
        return (
          <g key={stem} fill={colour}>
            <path
              d={`M${n(x)} ${h}Q${n(x + 8)} ${n((h + top) / 2)} ${n(x)} ${n(top)}`}
              fill="none"
              stroke={colour}
              strokeWidth={3}
            />
            {range(5).map((leaf) => {
              const y = top + (h - top) * (0.08 + leaf * 0.19);
              const size = w * (0.09 + leaf * 0.013);
              return (
                <g key={leaf}>
                  <path
                    d={`M${n(x + 3)} ${n(y)}q${n(size)} ${n(-size * 1.1)} ${n(size * 1.6)} ${n(-size * 0.5)}q${n(-size * 0.5)} ${n(size)} ${n(-size * 1.6)} ${n(size * 0.5)}Z`}
                  />
                  <path
                    d={`M${n(x + 2)} ${n(y + 9)}q${n(-size)} ${n(-size * 1.1)} ${n(-size * 1.6)} ${n(-size * 0.5)}q${n(size * 0.5)} ${n(size)} ${n(size * 1.6)} ${n(size * 0.5)}Z`}
                  />
                </g>
              );
            })}
          </g>
        );
      })}
    </>
  ),
  city: ({ w, h, art, random }) => (
    <>
      <circle cx={n(w * (0.25 + random() * 0.5))} cy={n(h * 0.3)} r={n(w * 0.14)} fill={art[1]} />
      {[0, 1].map((row) =>
        range(6).map((i) => {
          const width = w / 6;
          const top = h * (row ? 0.56 : 0.36) + random() * h * 0.22;
          return (
            <g key={`${row}-${i}`}>
              <rect
                x={n(i * width - (row ? 6 : 0))}
                y={n(top)}
                width={n(width + 1)}
                height={n(h - top)}
                fill={row ? art[3] : art[2]}
                opacity={row ? 1 : 0.75}
              />
              {row === 1 &&
                range(3).map((light) => (
                  <rect
                    key={light}
                    x={n(i * width + 2 + (light % 2) * 10)}
                    y={n(top + 10 + light * 14)}
                    width={5}
                    height={7}
                    fill={art[1]}
                    opacity={random() < 0.6 ? 0.9 : 0.15}
                  />
                ))}
            </g>
          );
        }),
      )}
    </>
  ),
  doors: ({ w, h, art, random }) => {
    const x = w * (0.42 + random() * 0.16);
    return (
      <>
        {range(4).map((i) => {
          const width = w * (0.74 - i * 0.17);
          const top = h * (0.12 + i * 0.13);
          return (
            <path
              key={i}
              d={`M${n(x - width / 2)} ${h}V${n(top + width / 2)}a${n(width / 2)} ${n(width / 2)} 0 0 1 ${n(width)} 0V${h}Z`}
              fill={[art[2], art[3], art[1], art[0]][i]}
            />
          );
        })}
        <circle cx={n(x + w * 0.05)} cy={n(h * 0.8)} r={2.6} fill={art[3]} />
      </>
    );
  },
  paths: ({ w, h, art, random }) => {
    const x = w * (0.35 + random() * 0.3);
    const y = h * (0.35 + random() * 0.2);
    return (
      <>
        {range(6).map((i) => (
          <ellipse
            key={i}
            cx={n(x + i * 4)}
            cy={n(y + i * 7)}
            rx={n(w * (0.86 - i * 0.14))}
            ry={n(h * (0.62 - i * 0.1))}
            transform={`rotate(${n(-24 + random() * 14)} ${n(x)} ${n(y)})`}
            fill={i % 2 ? art[1] : art[2]}
            opacity={0.28 + i * 0.08}
          />
        ))}
        <path
          d={`M${n(w * 0.12)} ${h}C${n(w * 0.2)} ${n(h * 0.7)} ${n(w * 0.95)} ${n(h * 0.8)} ${n(w * 0.7)} ${n(h * 0.5)}S${n(w * 0.35)} ${n(h * 0.4)} ${n(x + 12)} ${n(y)}`}
          fill="none"
          stroke={art[3]}
          strokeWidth={4}
          strokeDasharray="2 9"
          strokeLinecap="round"
        />
        <path
          d={`M${n(x + 12)} ${n(y)}q-15 -20 -15 -30a15 15 0 0 1 30 0q0 10 -15 30Z`}
          fill={art[3]}
        />
        <circle cx={n(x + 12)} cy={n(y - 30)} r={5.5} fill={art[0]} />
      </>
    );
  },
  stars: ({ w, h, art, random }) => {
    const points = range(7).map((i) => [n(w * (0.1 + i * 0.13)), n(h * (0.16 + random() * 0.55))]);
    return (
      <>
        <circle cx={n(w * (0.2 + random() * 0.6))} cy={h} r={n(w * 0.5)} fill={art[3]} />
        <circle cx={n(w * (0.2 + random() * 0.6))} cy={n(h * 0.45)} r={n(w * 0.15)} fill={art[2]} />
        {range(24).map((i) => (
          <circle
            key={i}
            cx={n(random() * w)}
            cy={n(random() * h * 0.85)}
            r={n(0.7 + random())}
            fill={art[1]}
            opacity={0.7}
          />
        ))}
        <polyline
          points={points.map((point) => point.join(",")).join(" ")}
          fill="none"
          stroke={art[1]}
          strokeWidth={1.4}
          opacity={0.8}
        />
        {points.map(([x, y]) => (
          <circle key={x} cx={x} cy={y} r={4} fill={art[1]} />
        ))}
      </>
    );
  },
  tiles: ({ w, h, art, random }) => {
    const size = w / 4;
    return range(Math.ceil(h / size)).map((row) =>
      range(4).map((column) => {
        const x = column * size;
        const y = row * size;
        const turn = Math.floor(random() * 4) * 90;
        return (
          <g key={`${row}-${column}`} transform={`translate(${x} ${y})`}>
            <rect width={size + 0.5} height={size + 0.5} fill={art[random() < 0.5 ? 0 : 1]} />
            <g transform={`rotate(${turn} ${size / 2} ${size / 2})`}>
              {random() < 0.72 ? (
                <path
                  d={`M0 0H${size}A${size} ${size} 0 0 1 0 ${size}Z`}
                  fill={art[random() < 0.5 ? 2 : 3]}
                />
              ) : (
                <circle cx={size / 2} cy={size / 2} r={size * 0.3} fill={art[3]} />
              )}
            </g>
          </g>
        );
      }),
    );
  },
  arcs: ({ w, h, art, random }) => {
    const x = random() < 0.5 ? 0 : w;
    return (
      <>
        {range(7).map((i) => (
          <circle
            key={i}
            cx={x}
            cy={h}
            r={n(Math.max(w, h) * (1.06 - i * 0.15))}
            fill={[art[1], art[2], art[3], art[0]][i % 4]}
          />
        ))}
        <circle cx={n(w - x + (x ? 34 : -34))} cy={n(h * 0.2)} r={n(w * 0.1)} fill={art[3]} />
      </>
    );
  },
  bands: ({ w, h, art, random }) => {
    const lean = (random() < 0.5 ? -1 : 1) * (18 + random() * 24);
    return (
      <g transform={`rotate(${n(lean)} ${w / 2} ${h / 2})`}>
        {range(7).map((i) => (
          <rect
            key={i}
            x={n(-w * 0.6 + i * w * 0.32)}
            y={-h}
            width={n(w * (0.12 + random() * 0.16))}
            height={h * 3}
            fill={art[1 + (i % 3)]}
          />
        ))}
      </g>
    );
  },
  letters: ({ w, h, art, random }) =>
    range(4).map((i) => {
      const width = w * 0.62;
      const height = width * 0.66;
      return (
        <g
          key={i}
          transform={`translate(${n(w * (0.06 + random() * 0.26))} ${n(h * (0.02 + i * 0.2))}) rotate(${n((random() - 0.5) * 34)} ${n(width / 2)} ${n(height / 2)})`}
        >
          <rect
            width={n(width)}
            height={n(height)}
            rx={3}
            fill={art[[1, 2, 0, 1][i] as 0 | 1 | 2]}
            stroke={art[3]}
            strokeWidth={2}
          />
          <path
            d={`M1 2L${n(width / 2)} ${n(height * 0.56)}L${n(width - 1)} 2`}
            fill="none"
            stroke={art[3]}
            strokeWidth={2}
          />
          {i === 3 && <circle cx={n(width / 2)} cy={n(height * 0.56)} r={7} fill={art[3]} />}
        </g>
      );
    }),
};

/** The picture, kept inside its own frame. */
function Picture({
  x = 0,
  y = 0,
  w,
  h,
  design,
}: {
  x?: number;
  y?: number;
  w: number;
  h: number;
  design: CoverDesign;
}) {
  const { art } = design.palette;
  return (
    <svg
      x={x}
      y={y}
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      overflow="hidden"
      aria-hidden="true"
    >
      <rect width={w} height={h} fill={art[0]} />
      {MOTIFS[design.motif]({ w, h, art, random: seeded(`${design.seed}:picture`) })}
    </svg>
  );
}
const SANS = "var(--font-ui, system-ui, sans-serif)";
const SERIF = "var(--font-serif, Georgia, serif)";

function Lines({
  text: { lines, size },
  x,
  y,
  fill,
  middle = false,
  family,
  weight = 700,
  spacing,
}: {
  text: TitleLines;
  x: number;
  /** The first line's baseline. */
  y: number;
  fill: string;
  middle?: boolean;
  family: string;
  weight?: number;
  spacing?: number;
}) {
  return (
    <text
      fill={fill}
      fontFamily={family}
      fontSize={size}
      fontWeight={weight}
      textAnchor={middle ? "middle" : "start"}
      letterSpacing={spacing}
    >
      {lines.map((line, index) => (
        // Lines of one title: their place is their identity.
        // biome-ignore lint/suspicious/noArrayIndexKey: fixed list
        <tspan key={index} x={x} y={n(y + index * size * LINE_HEIGHT)}>
          {line}
        </tspan>
      ))}
    </text>
  );
}
interface FaceProps {
  design: CoverDesign;
  title: string;
  creator: string | undefined;
}
const depth = ({ lines, size }: TitleLines) => (lines.length - 1) * size * LINE_HEIGHT;

/** A paper jacket: a picture and a plain panel, with the crease beside the spine. */
function BookFace({ design, title, creator }: FaceProps) {
  const { palette, layout, serif } = design;
  const family = serif ? SERIF : SANS;
  const author = creator && shorten(creator, 14, 168);
  const small = { fill: palette.ink, fontSize: 14, fontFamily: SANS, fontWeight: 500 } as const;
  if (layout === 0) {
    const text = fitTitle(title, { width: 166, height: 118, lines: 4, largest: 34 });
    return (
      <>
        <Picture y={142} w={W} h={H - 142} design={design} />
        <Lines text={text} x={18} y={18 + text.size} fill={palette.ink} family={family} />
        {author && depth(text) + text.size < 98 && (
          <text x={18} y={129} {...small}>
            {author}
          </text>
        )}
      </>
    );
  }
  if (layout === 1) {
    const text = fitTitle(title, { width: 136, height: 120, lines: 4, largest: 28 });
    const height = 34 + depth(text) + text.size * 0.8;
    const top = (H - height) / 2 - 14;
    return (
      <>
        <Picture w={W} h={H} design={design} />
        <rect x={20} y={n(top)} width={160} height={n(height)} fill={palette.paper} />
        <rect
          x={25}
          y={n(top + 5)}
          width={150}
          height={n(height - 10)}
          fill="none"
          stroke={palette.ink}
          strokeWidth={1}
        />
        <Lines
          text={text}
          x={100}
          y={top + 17 + text.size * 0.76}
          fill={palette.ink}
          family={family}
          middle
        />
        {author && (
          <>
            <rect x={0} y={266} width={W} height={34} fill={palette.paper} />
            <text x={100} y={288} textAnchor="middle" {...small}>
              {author}
            </text>
          </>
        )}
      </>
    );
  }
  const text = fitTitle(title, { width: 166, height: 108, lines: 4, largest: 32 });
  return (
    <>
      <Picture w={W} h={168} design={design} />
      <Lines text={text} x={18} y={184 + text.size * 0.86} fill={palette.ink} family={family} />
      {author && depth(text) + text.size < 82 && (
        <text x={18} y={285} {...small}>
          {author}
        </text>
      )}
    </>
  );
}
/** A one-sheet: the picture fills it, the title sits on solid ground, the credits run beneath. */
function FilmFace({ design, title, creator }: FaceProps) {
  const { palette, layout, serif } = design;
  const text = fitTitle(layout === 1 ? title : title.toLocaleUpperCase("en-GB"), {
    width: 172,
    height: 122,
    lines: 3,
    largest: 36,
  });
  const block = 26 + text.size + depth(text) + 26;
  const top = layout === 2 ? 0 : H - block;
  const credit = creator && shorten(`A film by ${creator}`, 12, 176);
  return (
    <>
      <Picture y={layout === 2 ? block : 0} w={W} h={H - block} design={design} />
      <rect y={n(top)} width={W} height={n(block)} fill={palette.paper} />
      <Lines
        text={text}
        x={100}
        y={top + 14 + text.size * 0.86}
        fill={palette.ink}
        family={serif ? SERIF : SANS}
        weight={800}
        middle
      />
      <text
        x={100}
        y={n(top + block - 14)}
        textAnchor="middle"
        fontSize={12}
        fontFamily={SANS}
        fontWeight={500}
        fill={palette.ink}
      >
        {credit}
      </text>
    </>
  );
}
/** A series card: a wide frame like a screen, and the name set across it. */
function TvFace({ design, title, creator }: FaceProps) {
  const { palette, layout, serif } = design;
  const text = fitTitle(title, { width: 164, height: 88, lines: 3, largest: 34 });
  const height = 176;
  const top = layout === 0 ? H - height - 14 : 14;
  const words = layout === 0 ? 0 : height + 14;
  return (
    <>
      <rect x={14} y={top} width={W - 28} height={height} rx={14} fill={palette.art[3]} />
      <Picture x={20} y={top + 6} w={W - 40} h={height - 12} design={design} />
      <Lines
        text={text}
        x={layout === 2 ? 100 : 18}
        y={words + 14 + text.size * 0.86}
        fill={palette.ink}
        family={serif ? SERIF : SANS}
        middle={layout === 2}
      />
      {creator && depth(text) + text.size < 70 && (
        <text
          x={layout === 2 ? 100 : 18}
          y={words + 98}
          textAnchor={layout === 2 ? "middle" : "start"}
          fontSize={13}
          fontFamily={SANS}
          fontWeight={500}
          fill={palette.ink}
        >
          {shorten(creator, 13, 164)}
        </text>
      )}
    </>
  );
}
/** A game box: a bold strip along the top, and the name leaning over the picture. */
function GameFace({ design, title, creator }: FaceProps) {
  const { palette, layout } = design;
  const text = fitTitle(title.toLocaleUpperCase("en-GB"), {
    width: 158,
    height: 112,
    lines: 3,
    largest: 34,
  });
  const height = text.size + depth(text) + 26;
  const top = layout === 0 ? 40 : layout === 1 ? (H - height) / 2 : H - height - 46;
  return (
    <>
      <Picture y={24} w={W} h={H - 24} design={design} />
      <rect width={W} height={24} fill={palette.art[3]} />
      {[0, 1, 2].map((dot) => (
        <rect
          key={dot}
          x={14 + dot * 14}
          y={8}
          width={8}
          height={8}
          rx={dot === 1 ? 4 : 1}
          fill={palette.art[1]}
        />
      ))}
      <g transform={`rotate(-5 100 ${n(top + height / 2)})`}>
        <rect x={-20} y={n(top + 5)} width={W + 40} height={n(height)} fill={palette.art[3]} />
        <rect x={-20} y={n(top)} width={W + 40} height={n(height)} fill={palette.paper} />
        <Lines
          text={text}
          x={100}
          y={top + 12 + text.size * 0.84}
          fill={palette.ink}
          family={SANS}
          weight={900}
          middle
        />
      </g>
      {creator && (
        <>
          <rect y={272} width={W} height={28} fill={palette.art[3]} />
          <text
            x={100}
            y={291}
            textAnchor="middle"
            fontSize={13}
            fontFamily={SANS}
            fontWeight={600}
            fill="white"
          >
            {shorten(creator, 13, 176)}
          </text>
        </>
      )}
    </>
  );
}
const FACES = { book: BookFace, film: FilmFace, tv: TvFace, game: GameFace };

/**
 * A drawn cover, for an item without a picture of its own. The item's name is beside or on it. Drawn
 * once, however often the shelf around it changes.
 */
export const CoverArt = memo(function CoverArt({
  title,
  kind,
  creator,
  ...frame
}: {
  title: string;
  kind: MediaKind;
  creator?: string | undefined;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}) {
  const design = coverDesign(title, kind);
  const shelf = shelfKind(kind);
  const Face = FACES[shelf];
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="media-art"
      aria-hidden="true"
      focusable="false"
      {...frame}
    >
      <rect width={W} height={H} fill={design.palette.paper} />
      <Face design={design} title={title} creator={creator} />
      {shelf === "book" && (
        <>
          <rect width={7} height={H} fill="black" opacity={0.16} />
          <rect x={7} width={2} height={H} fill="white" opacity={0.22} />
        </>
      )}
    </svg>
  );
});
