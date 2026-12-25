// AUTHORED-BY Claude Opus 5.6
/**
 * Three-way merge of one note edited in two places: `base` is what both started from, `mine` what
 * was typed here and `theirs` what the pod holds now. Paragraphs and list items are the units, and
 * an item's words, its tick and its level are separate, so ticks from two phones both survive.
 * Undefined when both changed the same words: only a person can choose between those. Once they
 * chose their own (`mineWins`), it takes theirs there and still keeps the rest of both.
 */
export interface MergeableNote {
  readonly title: string;
  readonly body: string;
  readonly labels: readonly string[];
}

interface Unit {
  /** The words with their formatting, without tick, level or nested lists. */
  readonly key: string;
  readonly text: string;
  /** The list's opening tag for an item; empty for any other block. */
  readonly list: string;
  readonly node: Node;
  readonly checked: string | null;
  readonly depth: number;
}

/** Comparing larger changes than this would hold up the page; they are left to the person. */
const MAX_CELLS = 4_000_000;

const isList = (node: Node): node is Element => /^(?:UL|OL)$/.test(node.nodeName);

/**
 * The same markup spelled one way: the editor and the capture box write an item's attributes in
 * another order, which must not make every item of a list look changed.
 */
function spelled(node: Element, deep = true): string {
  const copy = node.cloneNode(deep) as Element;
  for (const element of [copy, ...copy.querySelectorAll("*")]) {
    const attributes = [...element.attributes].sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const { name } of attributes) element.removeAttribute(name);
    for (const { name, value } of attributes) element.setAttribute(name, value);
  }
  return copy.outerHTML;
}

/** Items hold their own blocks first and nested lists last; anything else is kept whole. */
const plainList = (list: Element): boolean =>
  [...list.children].every((item) => {
    const kinds = [...item.childNodes].map(isList);
    return (
      item.nodeName === "LI" &&
      kinds.lastIndexOf(false) < (kinds.indexOf(true) + 1 || kinds.length + 1) &&
      [...item.children].filter(isList).every(plainList)
    );
  });

function block(node: Node): Unit {
  const key = node instanceof Element ? spelled(node) : (node.textContent as string);
  return { key, text: node.textContent as string, list: "", node, checked: null, depth: 0 };
}

function items(list: Element, depth: number): Unit[] {
  const tag = spelled(list, false);
  return [...list.children].flatMap((item) => {
    const own = item.cloneNode(true) as Element;
    for (const nested of [...own.children].filter(isList)) nested.remove();
    const checked = own.getAttribute("data-checked");
    // Emptied, not removed: the attribute keeps its place, and the merged note its spelling.
    if (checked !== null) own.setAttribute("data-checked", "");
    own.querySelector(":scope > label > input")?.removeAttribute("checked");
    return [
      {
        key: tag + spelled(own),
        text: own.textContent as string,
        list: tag,
        node: own,
        checked,
        depth,
      },
      ...[...item.children].filter(isList).flatMap((nested) => items(nested, depth + 1)),
    ];
  });
}

function units(html: string): Unit[] {
  const { body } = new window.DOMParser().parseFromString(html, "text/html");
  return [...body.childNodes].flatMap((node) =>
    isList(node) && plainList(node) ? items(node, 0) : [block(node)],
  );
}

function build(list: readonly Unit[]): string {
  const root = document.implementation.createHTMLDocument("").body;
  /** The open lists, outermost first, with the item each last received. */
  let open: { list: Element; tag: string; item: Element }[] = [];
  for (const unit of list) {
    const node = root.ownerDocument.importNode(unit.node, true);
    if (!unit.list) {
      open = [];
      root.append(node);
      continue;
    }
    const item = node as Element;
    if (unit.checked !== null) {
      item.setAttribute("data-checked", unit.checked);
      if (unit.checked === "true")
        item.querySelector(":scope > label > input")?.setAttribute("checked", "checked");
    }
    const depth = Math.min(unit.depth, open.length);
    open = open.slice(0, depth + 1);
    let level = open[depth];
    if (level?.tag !== unit.list) {
      const holder = root.ownerDocument.createElement("div");
      holder.innerHTML = unit.list;
      const created = holder.firstElementChild as Element;
      (open[depth - 1]?.item ?? root).append(created);
      level = { list: created, tag: unit.list, item };
      open[depth] = level;
    }
    level.list.append(item);
    level.item = item;
  }
  return root.innerHTML;
}

/** Whether one text looks like an edit of the other rather than something else. */
function similar(a: string, b: string): boolean {
  const longer = Math.max(a.length, b.length);
  const shorter = Math.min(a.length, b.length);
  if (!shorter) return false;
  let start = 0;
  while (start < shorter && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < shorter - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1;
  return start === shorter || (start + end) * 2 >= longer;
}

/** For each unit of `next`, the unit of `base` it came from, or -1 for a new one. */
function origins(base: readonly Unit[], next: readonly Unit[]): number[] | undefined {
  const from = new Array<number>(next.length).fill(-1);
  const same = (a: number, b: number) => (base[a] as Unit).key === (next[b] as Unit).key;
  let start = 0;
  while (start < base.length && start < next.length && same(start, start)) {
    from[start] = start;
    start += 1;
  }
  let endA = base.length;
  let endB = next.length;
  while (endA > start && endB > start && same(endA - 1, endB - 1)) {
    endA -= 1;
    endB -= 1;
    from[endB] = endA;
  }
  const rows = endA - start;
  const columns = endB - start;
  if (rows * columns > MAX_CELLS) return undefined;
  // Longest common subsequence of what is left between the equal ends.
  const width = columns + 1;
  const lengths = new Uint16Array((rows + 1) * width);
  const at = (a: number, b: number) => lengths[a * width + b] as number;
  for (let a = rows - 1; a >= 0; a -= 1)
    for (let b = columns - 1; b >= 0; b -= 1)
      lengths[a * width + b] = same(start + a, start + b)
        ? at(a + 1, b + 1) + 1
        : Math.max(at(a + 1, b), at(a, b + 1));
  for (let a = 0, b = 0; a < rows && b < columns; )
    if (same(start + a, start + b)) {
      from[start + b] = start + a;
      a += 1;
      b += 1;
    } else if (at(a + 1, b) >= at(a, b + 1)) a += 1;
    else b += 1;
  const used = new Set(from);
  // The same words in another place were moved there.
  const moved = new Map<string, number[]>();
  for (let a = start; a < endA; a += 1)
    if (!used.has(a)) {
      const { key } = base[a] as Unit;
      moved.set(key, [...(moved.get(key) ?? []), a]);
    }
  for (let b = start; b < endB; b += 1) {
    const place = from[b] === -1 ? moved.get((next[b] as Unit).key)?.shift() : undefined;
    if (place === undefined) continue;
    from[b] = place;
    used.add(place);
  }
  // What is left between two known neighbours was edited in place.
  for (let b = start; b < endB; ) {
    if (from[b] !== -1) {
      b += 1;
      continue;
    }
    let last = b;
    while (last < endB && from[last] === -1) last += 1;
    const free: number[] = [];
    for (let a = b ? (from[b - 1] as number) + 1 : 0; a < base.length && !used.has(a); a += 1)
      free.push(a);
    const even = free.length === last - b;
    let place = b;
    for (const [index, a] of free.entries()) {
      const old = base[a] as Unit;
      const fits = (candidate: number) => {
        const unit = next[candidate] as Unit;
        return (
          unit.list === old.list && (even ? candidate === b + index : similar(old.text, unit.text))
        );
      };
      let found = place;
      while (found < last && !fits(found)) found += 1;
      if (found >= last) continue;
      from[found] = a;
      used.add(a);
      place = found + 1;
    }
    b = last;
  }
  return from;
}

const choose = <T>(base: T, mine: T, theirs: T): T => (mine === base ? theirs : mine);

function mergeBody(
  base: string,
  mine: string,
  theirs: string,
  mineWins: boolean,
): string | undefined {
  if (mine === theirs || theirs === base) return mine;
  if (mine === base) return theirs;
  if (typeof window === "undefined") return undefined;
  const old = units(base);
  const sides = [mine, theirs].map((html) => {
    const list = units(html);
    const from = origins(old, list);
    const place = new Map(from?.map((origin, index) => [origin, index]));
    const known = from?.filter((origin) => origin >= 0) ?? [];
    return {
      list,
      from,
      place,
      reordered: known.some((origin, index) => index > 0 && origin < (known[index - 1] as number)),
    };
  }) as [Side, Side];
  type Side = {
    list: Unit[];
    from: number[] | undefined;
    place: Map<number, number>;
    reordered: boolean;
  };
  if (!sides[0].from || !sides[1].from) return undefined;
  // The side that moved things gives the order; the other's additions go in after their neighbour.
  const [order, other] = sides[0].reordered ? sides : [sides[1], sides[0]];
  const orderFrom = order.from as number[];
  const otherFrom = other.from as number[];
  const mineWords = (unit: Unit, counterpart: Unit) =>
    (order === sides[0] ? unit : counterpart).key;
  type Row = { unit: Unit; origin: number };
  const rows: Row[] = [];
  /** Where each unit of the other side went in `rows`, for what comes after it there. */
  const placed = new Map<number, Row>();
  const spare = new Map<string, number[]>();
  for (const [index, origin] of otherFrom.entries())
    if (origin === -1) {
      const { key } = other.list[index] as Unit;
      spare.set(key, [...(spare.get(key) ?? []), index]);
    }
  for (const [index, unit] of order.list.entries()) {
    const origin = orderFrom[index] as number;
    if (origin === -1) {
      const row = { unit, origin };
      rows.push(row);
      // Added alike on both sides: once is enough.
      const twin = spare.get(unit.key)?.shift();
      if (twin !== undefined) placed.set(twin, row);
      continue;
    }
    const before = old[origin] as Unit;
    const at = other.place.get(origin);
    if (at === undefined) {
      // Deleted there. Words written here since then are kept.
      if (unit.key !== before.key) rows.push({ unit, origin });
      continue;
    }
    const counterpart = other.list[at] as Unit;
    const clash =
      unit.key !== before.key && counterpart.key !== before.key && unit.key !== counterpart.key;
    if (clash && !mineWins) return undefined;
    const chosen = clash
      ? mineWords(unit, counterpart)
      : choose(before.key, unit.key, counterpart.key);
    const words = chosen === unit.key ? unit : counterpart;
    const row = {
      unit: {
        ...words,
        checked: choose(before.checked, unit.checked, counterpart.checked),
        depth: choose(before.depth, unit.depth, counterpart.depth),
      },
      origin,
    };
    rows.push(row);
    placed.set(at, row);
  }
  for (const [index, origin] of otherFrom.entries()) {
    if (placed.has(index)) continue;
    const unit = other.list[index] as Unit;
    // Deleted on the ordering side, and not rewritten here.
    if (origin !== -1 && unit.key === (old[origin] as Unit).key) continue;
    let before = index - 1;
    while (before >= 0 && !placed.has(before)) before -= 1;
    const row = { unit, origin };
    rows.splice(before < 0 ? 0 : rows.indexOf(placed.get(before) as Row) + 1, 0, row);
    placed.set(index, row);
  }
  return build(rows.map((row) => row.unit));
}

export function mergeNotes(
  base: MergeableNote,
  mine: MergeableNote,
  theirs: MergeableNote,
  mineWins = false,
): { title: string; body: string; labels: string[] } | undefined {
  if (
    !mineWins &&
    mine.title !== base.title &&
    theirs.title !== base.title &&
    mine.title !== theirs.title
  )
    return undefined;
  const body = mergeBody(base.body, mine.body, theirs.body, mineWins);
  if (body === undefined) return undefined;
  const removed = new Set(base.labels.filter((label) => !mine.labels.includes(label)));
  const added = mine.labels.filter((label) => !base.labels.includes(label));
  return {
    title: choose(base.title, mine.title, theirs.title),
    body,
    labels: [...new Set([...theirs.labels.filter((label) => !removed.has(label)), ...added])],
  };
}
