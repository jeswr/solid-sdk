// AUTHORED-BY Claude Opus 5.6
/** A chart as a PNG, drawn from what is on the page so that it has the same colours. */
const SVG = "http://www.w3.org/2000/svg";
const WIDTH = 480;
const PLOT = 280;
const TITLE = 40;
const LINE = 24;
const MARGIN = 16;
/** A letter's width at the legend's size, near enough to know when a line is full. */
const LETTER = 8;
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
  const top = title ? TITLE : MARGIN;
  if (title)
    add("text", { x: MARGIN, y: 27, fill: ink, "font-size": 18, "font-weight": 600 }, title);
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
  for (const { name, colour } of legend) {
    const width = 20 + name.length * LETTER + MARGIN;
    if (x > MARGIN && x + width > WIDTH) {
      x = MARGIN;
      y += LINE;
    }
    add("rect", { x, y: y - 11, width: 12, height: 12, rx: 2, fill: plain(colour) });
    add("text", { x: x + 18, y, fill: ink, "font-size": 14 }, name);
    x += width;
  }
  probe.remove();
  const height = legend.length ? y + MARGIN : top + PLOT;
  background.setAttribute("height", String(height));
  drawing.setAttribute("xmlns", SVG);
  drawing.setAttribute("width", String(WIDTH));
  drawing.setAttribute("height", String(height));
  drawing.setAttribute("font-family", "system-ui, sans-serif");
  return { markup: new XMLSerializer().serializeToString(drawing), width: WIDTH, height };
}

export async function chartPicture(chart: SVGSVGElement, text: PictureText): Promise<Blob> {
  const { markup, width, height } = pictureDrawing(chart, text);
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = width * SHARP;
  canvas.height = height * SHARP;
  canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("No picture"))), "image/png"),
  );
}
