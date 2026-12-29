// AUTHORED-BY Claude Fable 5.2
/**
 * A layout for engines that have none. jsdom reports every box as 0 by 0, which the
 * visibility rule rightly refuses; this gives every element an ordinary visible box and
 * lets a test place the ones it is about. Installed for every unit test by
 * `test/setup-layout.ts`. The real rule is checked in Chromium by `e2e/formfill-visibility`.
 */
import {
  type Box,
  type Layout,
  layout,
  type ScrollState,
} from '../../src/content/formfill/visibility';

export interface Placement {
  /** [left, top, width, height] in viewport pixels. Default: 10, 10, 200, 20. */
  box?: readonly [number, number, number, number];
  /** [scrollLeft, scrollTop, scrollWidth, scrollHeight]. Default: unscrolled, own size. */
  scroll?: readonly [number, number, number, number];
  scale?: { x: number; y: number };
  rendered?: boolean;
}

export interface FakeViewport {
  width: number;
  height: number;
  scroll: readonly [number, number, number, number];
}

let placed = new WeakMap<Element, Placement>();
export const fakeViewport: FakeViewport = { width: 1024, height: 768, scroll: [0, 0, 1024, 768] };

export function place<T extends Element>(element: T, placement: Placement): T {
  placed.set(element, { ...placed.get(element), ...placement });
  return element;
}

const boxOf = (element: Element): Box => {
  const [left, top, width, height] = placed.get(element)?.box ?? [10, 10, 200, 20];
  return { left, top, right: left + width, bottom: top + height };
};
const state = ([left, top, width, height]: readonly number[]): ScrollState => ({
  left,
  top,
  width,
  height,
});

export const fakeLayout: Layout = {
  rendered: (element) => placed.get(element)?.rendered,
  box: boxOf,
  scale: (element) => placed.get(element)?.scale ?? { x: 1, y: 1 },
  scroll(element) {
    const box = boxOf(element);
    return state(placed.get(element)?.scroll ?? [0, 0, box.right - box.left, box.bottom - box.top]);
  },
  viewport: () => ({
    box: { left: 0, top: 0, right: fakeViewport.width, bottom: fakeViewport.height },
    ...state(fakeViewport.scroll),
  }),
};

/** Install the fake and forget every placement. */
export function resetLayout(): void {
  placed = new WeakMap();
  Object.assign(fakeViewport, { width: 1024, height: 768, scroll: [0, 0, 1024, 768] });
  layout.current = fakeLayout;
}
