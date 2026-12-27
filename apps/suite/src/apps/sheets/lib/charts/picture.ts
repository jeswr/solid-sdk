// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
/** A chart as a PNG, drawn from what is on the page so that it has the same colours. */
const SVG = "http://www.w3.org/2000/svg";
const WIDTH = 480;
const PLOT = 280;
const TITLE = 40;
const LINE = 24;
const MARGIN = 16;
// Keep even a pie with thousands of slices within an 8192-pixel canvas.
const MAX_HEIGHT = 4096;
const FONT = "system-ui, sans-serif";
const KEY = 20;

function wrap(
  context: CanvasRenderingContext2D | null,
  text: string,
  available: number,
  title: boolean,
) {
  if (context) context.font = (title ? "600 18px " : "14px ") + FONT;
  const width = (s: string) => context?.measureText(s).width ?? s.length * (title ? 11 : 8);
  const lines: string[] = [];
  let line = "";
  for (const letter of text) {
    if (width(line + letter) > available) {
      const space = line.lastIndexOf(" ");
      if (space > 0) {
        lines.push(line.slice(0, space));
        line = line.slice(space + 1);
      } else {
        lines.push(line);
        line = "";
      }
    }
    line += letter;
  }
  lines.push(line);
  return { lines, width: width(line) };
}
/** Dots for each of the picture's own pixels, so it stays sharp in a document. */
const SHARP = 2;

export interface PictureText {
  title: string;
  legend: readonly { name: string; colour: string }[];
}

/** The drawing with its title and legend, every colour written out. */
export function pictureDrawing(chart: SVGSVGElement, { title, legend }: PictureText) {
  const ink = getComputedStyle(chart).color;
  const paper = getComputedStyle(chart.closest(".sht-chart-box") ?? chart).backgroundColor;
  // A theme colour such as var(--chart-1) means nothing outside the page.
  const probe = document.createElement("span");
  chart.parentElement?.append(probe);
  const plain = (colour: string) => {
    probe.style.color = colour;
    return getComputedStyle(probe).color;
  };
  const drawing = document.createElementNS(SVG, "svg");
  const add = (
    name: string,
    attributes: Record<string, string | number>,
    text?: string,
    parent: Element = drawing,
  ) => {
    const element = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
    if (text !== undefined) element.textContent = text;
    parent.append(element);
    return element;
  };
  const background = add("rect", { width: "100%", height: "100%", fill: paper });
  const context =
    typeof CanvasRenderingContext2D === "undefined"
      ? null
      : document.createElement("canvas").getContext("2d");
  let top = MARGIN;
  if (title) {
    const { lines } = wrap(context, title, WIDTH - 2 * MARGIN, true);
    top = TITLE + LINE * (lines.length - 1);
    for (const [index, line] of lines.entries())
      add(
        "text",
        { x: MARGIN, y: 27 + LINE * index, fill: ink, "font-size": 18, "font-weight": 600 },
        line,
      );
  }
  const plot = add("g", { transform: `translate(0 ${top})` });
  for (const part of chart.querySelectorAll("rect, circle, path, text")) {
    if (part.closest(".sht-chart-tip")) continue;
    const copy = part.cloneNode(true) as Element;
    for (const paint of ["fill", "stroke"]) {
      const colour = copy.getAttribute(paint);
      if (colour && colour !== "none") copy.setAttribute(paint, plain(colour));
    }
    if (part.nodeName === "text") {
      copy.setAttribute("fill", ink);
      copy.setAttribute("font-size", "17");
    }
    plot.append(copy);
  }
  let x = MARGIN;
  let y = top + PLOT + MARGIN;
  for (const [index, { name, colour }] of legend.entries()) {
    const label = name.length > 240 ? `${name.slice(0, 239)}…` : name;
    const { lines, width } = wrap(context, label, WIDTH - 2 * MARGIN - KEY, false);
    if (x > MARGIN && (lines.length > 1 || x + KEY + width + MARGIN > WIDTH)) {
      x = MARGIN;
      y += LINE;
    }
    // Reserve the last row for the count. Labels that share a line have
    // already passed the same height check for that line.
    if (y + (lines.length + 1) * LINE + MARGIN >= MAX_HEIGHT) {
      add(
        "text",
        { x: MARGIN, y, fill: ink, "font-size": 14 },
        `and ${legend.length - index} more`,
      );
      break;
    }
    add("rect", { x, y: y - 11, width: 12, height: 12, rx: 2, fill: plain(colour) });
    for (const [i, line] of lines.entries())
      add("text", { x: x + 18, y: y + LINE * i, fill: ink, "font-size": 14 }, line);
    y += LINE * (lines.length - 1);
    x += KEY + width + MARGIN;
  }
  probe.remove();
  const height = legend.length ? y + MARGIN : top + PLOT;
  background.setAttribute("height", String(height));
  // XMLSerializer writes the root namespace from createElementNS.
  drawing.setAttribute("width", String(WIDTH));
  drawing.setAttribute("height", String(height));
  drawing.setAttribute("font-family", FONT);
  // Imported cell text can include characters that cannot occur in XML or a URI.
  const markup = new XMLSerializer()
    .serializeToString(drawing)
    .replace(/[\t\n\r]/g, " ")
    .replace(/[\p{Cc}\p{Cs}\uFFFE\uFFFF]/gu, "�");
  return { markup, width: WIDTH, height };
}

export async function chartPicture(chart: SVGSVGElement, text: PictureText): Promise<Blob> {
  const { markup, width, height } = pictureDrawing(chart, text);
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = width * SHARP;
  canvas.height = height * SHARP;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No picture");
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("No picture"))), "image/png"),
  );
}
