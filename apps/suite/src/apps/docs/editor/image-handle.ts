// AUTHORED-BY Claude Opus 5.6

const SMALLEST = 48;
const STEP = 20;

/** The width a drag or key asks for, kept between a thumbnail and the width of the page. */
export function imageWidth(wanted: number, room: number): number {
  return Math.round(Math.min(Math.max(wanted, SMALLEST), Math.max(room, SMALLEST)));
}

/**
 * A corner handle that resizes an image by dragging or with the arrow keys. The picture
 * follows the pointer; `commit` runs once, when the drag ends, so one undo takes it back.
 */
export function imageHandle(
  image: HTMLImageElement,
  wrapper: HTMLElement,
  commit: (width: number) => void,
) {
  const element = document.createElement("span");
  element.className = "docs-image-handle";
  element.contentEditable = "false";
  element.tabIndex = 0;
  element.setAttribute("role", "slider");
  element.setAttribute("aria-label", "Image width");
  const place = () => {
    element.style.left = `${image.offsetLeft + image.offsetWidth}px`;
    element.style.top = `${image.offsetTop + image.offsetHeight}px`;
    const percent = Math.round((image.offsetWidth / (wrapper.clientWidth || 1)) * 100);
    element.setAttribute("aria-valuemin", "0");
    element.setAttribute("aria-valuemax", "100");
    element.setAttribute("aria-valuenow", String(percent));
    element.setAttribute("aria-valuetext", `${percent}% of the page`);
  };
  image.addEventListener("load", place);
  let drag: { x: number; width: number; scale: number; next: number } | undefined;
  element.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const width = image.offsetWidth;
    // A zoomed page is drawn larger than its own measurements.
    const scale = image.getBoundingClientRect().width / (width || 1) || 1;
    drag = { x: event.clientX, width, scale, next: width };
    element.setPointerCapture?.(event.pointerId);
  });
  element.addEventListener("pointermove", (event) => {
    if (!drag) return;
    drag.next = imageWidth(drag.width + (event.clientX - drag.x) / drag.scale, wrapper.clientWidth);
    image.style.width = `${drag.next}px`;
    place();
  });
  const finish = (keep: boolean) => {
    if (!drag) return;
    const { width, next } = drag;
    drag = undefined;
    if (keep && next !== width) commit(next);
    else image.style.width = `${width}px`;
    place();
  };
  element.addEventListener("pointerup", () => finish(true));
  element.addEventListener("pointercancel", () => finish(false));
  element.addEventListener("keydown", (event) => {
    const direction = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key];
    if (!direction) return;
    event.preventDefault();
    commit(imageWidth(image.offsetWidth + direction * STEP, wrapper.clientWidth));
    element.focus();
  });
  return {
    element,
    show() {
      if (!element.isConnected) wrapper.append(element);
      place();
    },
    hide() {
      element.remove();
    },
  };
}
