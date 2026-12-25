// AUTHORED-BY Claude Opus 5.6
"use client";
import { tokens } from "@jeswr/suite-ui";
import { type CSSProperties, memo, useId } from "react";
import type { PrintCell, Run, TextLook } from "../lib/print/cell";
import type { PrintedChart, PrintJob } from "../lib/print/job";
import { fontFamily } from "../lib/print/measure";
import { CHIP, type Content, ICON, type Painted } from "../lib/print/paint";
import { ChartSvg, chartSourceValues } from "./chart-svg";

/** Paper is white and its ink dark, whatever the theme. */
const PAPER = Object.fromEntries(
  tokens.filter(({ category }) => category === "colour").map(({ name, light }) => [name, light]),
);

const JUSTIFY = { top: "flex-start", middle: "center", bottom: "flex-end" } as const;
const ALIGN = { left: "flex-start", center: "center", right: "flex-end" } as const;

const lookStyle = (look: TextLook): CSSProperties => ({
  fontFamily: fontFamily(look.font),
  fontSize: `${look.raised ? look.size * 0.65 : look.size}pt`,
  color: look.colour,
  ...(look.bold && { fontWeight: 700 }),
  ...(look.italic && { fontStyle: "italic" }),
  ...((look.underline || look.strike) && {
    textDecorationLine: `${look.underline ? "underline " : ""}${look.strike ? "line-through" : ""}`,
  }),
  ...(look.raised && { verticalAlign: look.raised }),
});

function Pieces({ runs }: { runs: Run[] }) {
  return runs.map(({ text, look, link }, index) => {
    // Pieces are worked out again as a whole, and hold nothing.
    const key = index;
    return link ? (
      <a key={key} href={link} target="_blank" rel="noopener noreferrer" style={lookStyle(look)}>
        {text}
      </a>
    ) : (
      <span key={key} style={lookStyle(look)}>
        {text}
      </span>
    );
  });
}

function Checkbox({ cell, box }: { cell: PrintCell; box: { width: number; height: number } }) {
  const size = cell.look.size * 1.6;
  const room = { across: box.width - size, down: box.height - size };
  const left =
    cell.align === "left" ? 6 : cell.align === "right" ? room.across - 6 : room.across / 2;
  const top = cell.valign === "top" ? 0 : cell.valign === "bottom" ? room.down : room.down / 2;
  return (
    <svg
      viewBox="0 0 16 16"
      role="img"
      aria-label={cell.checkbox ? "Ticked" : "Not ticked"}
      style={{ position: "absolute", left, top, width: size, height: size }}
    >
      <rect
        x="1.5"
        y="1.5"
        width="13"
        height="13"
        rx="2"
        fill={cell.checkbox ? "var(--primary)" : "none"}
        stroke="var(--primary)"
      />
      {cell.checkbox && (
        <path
          d="M4.5 8.2l2.4 2.4 4.6-5"
          fill="none"
          stroke="var(--primary-foreground)"
          strokeWidth="1.6"
        />
      )}
    </svg>
  );
}

/** Text at an angle: turned about its middle, which is put where its cell has it. */
function Turned({ content }: { content: Content }) {
  const { cell, box, turned } = content;
  const { width, height } = turned as NonNullable<Content["turned"]>;
  const angle = (Math.abs(cell.angle) * Math.PI) / 180;
  const across = width * Math.cos(angle) + height * Math.sin(angle);
  const down = width * Math.sin(angle) + height * Math.cos(angle);
  const { l, r, t, b } = cell.padding;
  const x =
    cell.align === "right"
      ? box.width - r - across / 2
      : cell.align === "center"
        ? box.width / 2
        : l + across / 2;
  const y =
    down > box.height
      ? // Too long for its cell: its start stays in sight.
        cell.angle < 0
        ? box.height - b - down / 2
        : t + down / 2
      : cell.valign === "top"
        ? t + down / 2
        : cell.valign === "middle"
          ? box.height / 2
          : box.height - b - down / 2;
  return (
    <span
      className="sht-print-turned"
      style={{
        left: x,
        top: y,
        transform: `translate(-50%, -50%) rotate(${cell.angle}deg)`,
        ...(cell.wrap === "wrap" && { width, whiteSpace: "pre-wrap" }),
      }}
    >
      <Pieces runs={cell.runs} />
    </span>
  );
}

function CellContent({ content }: { content: Content }) {
  const { cell, clip, box } = content;
  const [only] = cell.runs;
  const { t, r, b, l } = cell.padding;
  const icon = cell.icon ? ICON.size + ICON.gap : 0;
  const wraps = cell.wrap === "wrap" || cell.align === "justify";
  const inner: CSSProperties = {
    left: box.left - clip.left,
    top: box.top - clip.top,
    width: box.width,
    height: box.height,
    padding: `${t}px ${r}px ${b}px ${l + icon}px`,
    justifyContent: JUSTIFY[cell.valign],
    ...(wraps
      ? { textAlign: cell.align, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }
      : { alignItems: ALIGN[cell.align as keyof typeof ALIGN], textAlign: cell.align }),
  };
  const place = { left: clip.left, top: clip.top, width: clip.width, height: clip.height };
  // Most cells are one text in its own cell, and big sheets have very many of them.
  if (
    only &&
    cell.runs.length === 1 &&
    !only.link &&
    !only.look.raised &&
    !cell.angle &&
    !cell.stacked &&
    !cell.icon &&
    !cell.chip &&
    !cell.pictures.length &&
    box.left === clip.left &&
    box.top === clip.top &&
    box.width === clip.width &&
    box.height === clip.height
  )
    return (
      <div className="sht-print-text" style={{ ...inner, ...lookStyle(only.look), ...place }}>
        {only.text}
      </div>
    );
  return (
    <div className="sht-print-clip" style={place}>
      {cell.angle && content.turned ? (
        <div className="sht-print-text" style={{ ...inner, padding: 0 }}>
          <Turned content={content} />
        </div>
      ) : (
        <div className="sht-print-text" style={inner}>
          {cell.icon && (
            // biome-ignore lint/performance/noImgElement: a small drawing that the engine holds
            <img
              src={cell.icon}
              alt=""
              style={{
                position: "absolute",
                left: ICON.gap,
                top: (box.height - ICON.size) / 2,
                width: ICON.size,
                height: ICON.size,
              }}
            />
          )}
          {cell.checkbox !== undefined && <Checkbox cell={cell} box={box} />}
          {cell.pictures.map(({ source, width, height }, index) => (
            // biome-ignore lint/performance/noImgElement: a picture held in the workbook itself
            <img
              // biome-ignore lint/suspicious/noArrayIndexKey: a cell's pictures have no name
              key={index}
              src={source}
              alt=""
              style={{ width, height, flex: "none" }}
            />
          ))}
          {cell.runs.length > 0 && (
            <div
              {...(cell.chip && { className: "sht-print-chip" })}
              style={{
                // Its own look holds the lines apart where the pieces are smaller than the page's.
                ...lookStyle({ ...cell.look, underline: false, strike: false }),
                ...(cell.chip && {
                  backgroundColor: cell.chip,
                  margin: `0 ${CHIP.side - r}px 0 ${CHIP.side - l}px`,
                  padding: `1px ${CHIP.inside}px`,
                  alignSelf: "stretch",
                  textAlign: "left",
                }),
                ...(cell.stacked && { writingMode: "vertical-rl" }),
              }}
            >
              <Pieces runs={cell.runs} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Drawing({ painted }: { painted: Painted<PrintedChart> }) {
  const id = useId();
  const { size, fills, bars, grid, lines } = painted;
  return (
    <svg className="sht-print-lines" width={size.width} height={size.height} aria-hidden="true">
      {grid && <path d={grid} fill="none" stroke="var(--border-strong)" strokeWidth={1} />}
      {fills.map((fill) => (
        <rect
          key={`${fill.left} ${fill.top}`}
          x={fill.left}
          y={fill.top}
          width={fill.width}
          height={fill.height}
          fill={fill.colour}
        />
      ))}
      {bars.map((bar, index) => {
        const name = `${id}${index}`;
        const [from, to] = bar.fades === "left" ? ["white", bar.colour] : [bar.colour, "white"];
        return (
          <g key={`${bar.left} ${bar.top}`}>
            {bar.fades && (
              <linearGradient id={name}>
                <stop offset="0" stopColor={from} />
                <stop offset="1" stopColor={to} />
              </linearGradient>
            )}
            <rect
              x={bar.left}
              y={bar.top}
              width={bar.width}
              height={bar.height}
              rx={1}
              fill={bar.fades ? `url(#${name})` : bar.colour}
              {...(bar.fades && { stroke: bar.colour })}
            />
          </g>
        );
      })}
      {lines.map(({ width, colour, dash, ...ends }, index) => (
        <line
          // biome-ignore lint/suspicious/noArrayIndexKey: two borders can lie on one line
          key={index}
          {...ends}
          stroke={colour}
          strokeWidth={width}
          {...(dash && { strokeDasharray: dash })}
        />
      ))}
    </svg>
  );
}

export interface PageWords {
  title: string;
  /** In the reader's own order. */
  date: string;
}

/** One sheet of paper, at the size of its paper. */
export const PrintedPage = memo(function PrintedPage({
  job,
  index,
  words,
}: {
  job: PrintJob;
  index: number;
  words: PageWords;
}) {
  const { plan, options, source } = job;
  const page = plan.pages[index];
  if (!page) return null;
  const painted = job.paint(index);
  const { paper, body } = plan;
  const edges = { left: body.left, width: body.width };
  return (
    <div
      className="sht-paper"
      style={{ ...PAPER, width: paper.width, height: paper.height } as CSSProperties}
    >
      {(options.workbookName || options.sheetName) && (
        <p className="sht-paper-line" data-at="top" style={{ ...edges, height: body.top }}>
          <span>{options.workbookName && words.title}</span>
          <span>{options.sheetName && page.sheet.sheet.name}</span>
        </p>
      )}
      <div
        className="sht-paper-cells"
        style={{ left: body.left, top: body.top, transform: `scale(${page.sheet.scale})` }}
      >
        <Drawing painted={painted} />
        {painted.contents.map((content) => (
          <CellContent key={content.key} content={content} />
        ))}
        {painted.charts.map(({ chart, clip, box }) => {
          const { values, error } = chartSourceValues(source.snapshot, chart);
          return (
            <div
              key={`${chart.id} ${clip.left} ${clip.top}`}
              className="sht-print-clip"
              style={{ left: clip.left, top: clip.top, width: clip.width, height: clip.height }}
            >
              <div
                className="sht-chart-box"
                data-fixed=""
                style={{
                  left: box.left - clip.left,
                  top: box.top - clip.top,
                  width: box.width,
                  height: box.height,
                }}
              >
                {chart.title && <p className="sht-chart-title">{chart.title}</p>}
                {error ? <p>{error}</p> : <ChartSvg spec={chart} values={values} />}
              </div>
            </div>
          );
        })}
      </div>
      {(options.date || options.pageNumbers) && (
        <p
          className="sht-paper-line"
          data-at="bottom"
          style={{ ...edges, height: paper.height - body.top - body.height }}
        >
          <span>{options.date && words.date}</span>
          <span>{options.pageNumbers && `Page ${index + 1} of ${plan.pages.length}`}</span>
        </p>
      )}
    </div>
  );
});
