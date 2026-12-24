// AUTHORED-BY Claude Opus 5.6
import { type ChangeEvent, type SyntheticEvent, useLayoutEffect, useRef } from "react";

/**
 * Keeps the cursor of a text field where it was when its text changes from outside, by undo or by
 * someone else's edit. A browser would put it at the end, in the middle of what is being typed.
 */
export function useSteadyCaret(value: string) {
  const field = useRef<HTMLTextAreaElement>(null);
  const shown = useRef(value);
  const caret = useRef(0);
  useLayoutEffect(() => {
    const before = shown.current;
    shown.current = value;
    if (before === value || !field.current || document.activeElement !== field.current) return;
    let same = 0;
    while (same < caret.current && before[same] === value[same]) same++;
    const at = same === caret.current ? same : caret.current + value.length - before.length;
    caret.current = Math.max(same, at);
    field.current.setSelectionRange(caret.current, caret.current);
  }, [value]);
  return {
    ref: field,
    onSelect: (event: SyntheticEvent<HTMLTextAreaElement>) => {
      caret.current = event.currentTarget.selectionStart;
    },
    typed: (event: ChangeEvent<HTMLTextAreaElement>) => {
      shown.current = event.target.value;
      caret.current = event.target.selectionStart;
    },
  };
}
