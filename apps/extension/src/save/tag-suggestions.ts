// AUTHORED-BY Claude Opus 5.6
/** The person's own tags, offered under a comma-separated Tags field. */

const SHOWN = 6;

export function tagList(value: string): string[] {
  return value
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean);
}

/**
 * Up to six tags to offer, and the finished tags that a chosen one joins. The last tag counts as
 * still being typed only while the person types in the field and it leads to another of theirs.
 */
export function suggestTags(
  value: string,
  known: readonly string[],
  typed: boolean,
): { done: string[]; offered: string[] } {
  const done = tagList(value);
  const free = (used: readonly string[]) => {
    const lower = new Set(used.map((tag) => tag.toLowerCase()));
    return known.filter((tag) => !lower.has(tag.toLowerCase()));
  };
  const last = done.at(-1);
  if (typed && last && !/,\s*$/.test(value)) {
    const wanted = last.toLowerCase();
    const others = free(done).filter((tag) => tag.toLowerCase().includes(wanted));
    const starts = others.filter((tag) => tag.toLowerCase().startsWith(wanted));
    const offered = [...starts, ...others.filter((tag) => !starts.includes(tag))];
    const whole = known.some((tag) => tag.toLowerCase() === wanted);
    if (offered.length || !whole)
      return { done: done.slice(0, -1), offered: offered.slice(0, SHOWN) };
  }
  return { done, offered: free(done).slice(0, SHOWN) };
}

export interface TagSuggestions {
  readonly element: HTMLElement;
  /** The tags to offer from. `filled` says that the field was just filled in, not typed in. */
  offer(tags: readonly string[], filled?: boolean): void;
}

/** A row of buttons, so it works the same by keyboard, touch and screen reader. */
export function mountTagSuggestions(input: HTMLInputElement): TagSuggestions {
  const doc = input.ownerDocument;
  const element = doc.createElement('div');
  element.className = 'save-tags';
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', 'Used before');
  let tags: readonly string[] = [];
  let typed = false;
  const draw = () => {
    const { done, offered } = suggestTags(input.value, tags, typed);
    element.replaceChildren(
      ...offered.map((tag) => {
        const button = doc.createElement('button');
        button.type = 'button';
        button.textContent = tag;
        button.disabled = input.disabled;
        button.addEventListener('click', () => {
          input.value = `${[...done, tag].join(', ')}, `;
          input.focus();
          input.dispatchEvent(new Event('input'));
        });
        return button;
      }),
    );
    element.hidden = !element.childElementCount;
  };
  input.addEventListener('input', () => {
    typed = true;
    draw();
  });
  draw();
  return {
    element,
    offer(known, filled) {
      tags = known;
      if (filled) typed = false;
      // Never pull a button out from under the person's focus.
      if (!element.contains(doc.activeElement)) draw();
    },
  };
}
