// AUTHORED-BY Claude Opus 5.6
import {
  type Bounds,
  elementBounds,
  frameName,
  isRenderable,
  type Scene,
  sceneBounds,
  withMembers,
} from "@jeswr/excalidraw-scene";

/** One page of a board, for showing or printing. */
export interface Page {
  id: string;
  title: string;
  box: Bounds;
}
/** The board's sections in reading order: rows from the top, each from the left. */
export function pagesOf(scene: Scene): Page[] {
  const frames = scene.elements
    .filter((e) => e.type === "frame" && isRenderable(e))
    .map((e) => ({ id: e.id, title: frameName(e), box: elementBounds(e) }))
    .sort((a, b) => a.box.y - b.box.y);
  const rows: Page[][] = [];
  for (const page of frames) {
    const top = rows.at(-1)?.[0]?.box;
    if (top && page.box.y < top.y + top.height / 2) rows.at(-1)?.push(page);
    else rows.push([page]);
  }
  return rows.flatMap((row) => row.sort((a, b) => a.box.x - b.box.x));
}
/** The pages to show: each section, or the whole board when it has none. */
export function pagesToShow(scene: Scene, title: string): Page[] {
  const pages = pagesOf(scene);
  if (pages.length) return pages;
  const box = sceneBounds(scene);
  return [
    {
      id: "",
      title,
      box: { x: box.x - 24, y: box.y - 24, width: box.width + 48, height: box.height + 48 },
    },
  ];
}
/** What a page shows: a section's own shapes and whatever else lies over it, without its edge. */
export function pageScene(scene: Scene, page: Page): Scene {
  const mine = new Set(withMembers(scene, [page.id]));
  const { x, y, width, height } = page.box;
  return {
    ...scene,
    elements: scene.elements.filter((e) => {
      if (e.id === page.id || !isRenderable(e)) return false;
      const b = elementBounds(e);
      return (
        mine.has(e.id) ||
        (b.x < x + width && b.y < y + height && b.x + b.width > x && b.y + b.height > y)
      );
    }),
  };
}
