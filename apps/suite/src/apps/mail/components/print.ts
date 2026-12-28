// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/** Fits between the margins of A4 and Letter, where a frame can't grow with its text. */
const PAPER_WIDTH = "680px";
const WAIT = 3000;

const isReady = (frame: HTMLIFrameElement) => {
  const doc = frame.contentDocument;
  return (
    doc?.URL === "about:srcdoc" &&
    doc.readyState === "complete" &&
    [...doc.images].every((image) => image.complete)
  );
};

/** Prints once the messages that were just opened have loaded, or after three seconds. */
export async function printWhenReady(view: HTMLElement): Promise<void> {
  const until = Date.now() + WAIT;
  do {
    if (!view.isConnected) return;
    // Also lets the menu it was chosen from close first.
    await new Promise((resolve) => setTimeout(resolve, 100));
  } while (Date.now() < until && ![...view.querySelectorAll("iframe")].every(isReady));
  if (view.isConnected) window.print();
}

/** Gives a message's frame its whole height, on white, while the page is printed. */
export function fitFrameToPaper(current: () => HTMLIFrameElement | null): () => void {
  let restore: (() => void) | undefined;
  const before = () => {
    const frame = current();
    const doc = frame?.contentDocument;
    if (!frame || !doc?.body || restore) return;
    const { width, height, colorScheme } = frame.style;
    const scheme = doc.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    const colours = scheme?.content;
    restore = () => {
      Object.assign(frame.style, { width, height, colorScheme });
      if (scheme && colours) scheme.content = colours;
    };
    if (scheme) scheme.content = "light";
    Object.assign(frame.style, { width: PAPER_WIDTH, colorScheme: "light" });
    frame.style.height = `${doc.documentElement.offsetHeight + 4}px`;
  };
  const after = () => {
    restore?.();
    restore = undefined;
  };
  window.addEventListener("beforeprint", before);
  window.addEventListener("afterprint", after);
  return () => {
    window.removeEventListener("beforeprint", before);
    window.removeEventListener("afterprint", after);
    after();
  };
}
