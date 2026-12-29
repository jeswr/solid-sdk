// AUTHORED-BY Claude Opus 5.6
export const UNDO_MS = 8000;

/** Deletions that wait for their Undo. `flush` carries out the waiting ones, as on leaving. */
export function createUndoWindow() {
  const waiting = new Map<ReturnType<typeof setTimeout>, () => void>();
  return {
    /** Commits after the window, which stays open while `held`, as when Undo is hovered.
     * Returns the undo, which does nothing once committed. */
    open(commit: () => void, undo: () => void, held: () => boolean): () => void {
      let timer: ReturnType<typeof setTimeout>;
      const finish = () => {
        waiting.delete(timer);
        commit();
      };
      const wait = (ms: number) => {
        timer = setTimeout(() => {
          if (!held()) return finish();
          waiting.delete(timer);
          wait(1500);
        }, ms);
        waiting.set(timer, finish);
      };
      wait(UNDO_MS);
      return () => {
        if (!waiting.delete(timer)) return;
        clearTimeout(timer);
        undo();
      };
    },
    flush() {
      for (const [timer, finish] of [...waiting]) {
        clearTimeout(timer);
        finish();
      }
    },
  };
}
/** The toasts stay open under the pointer, so Undo has to keep working there too. */
export const undoHovered = () => document.querySelector("[data-sonner-toaster]:hover") !== null;
