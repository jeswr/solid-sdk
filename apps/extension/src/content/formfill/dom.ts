// AUTHORED-BY Claude Fable 5.2
/**
 * DOM reads that a page cannot redirect by naming its elements.
 *
 * A `<form>` and the document expose their named children as properties, and those
 * shadow the built-in ones: with `<input name="parentNode" form="f">`, `f.parentNode` is
 * that input. This holds in an isolated world too. Every read here therefore takes the
 * accessor or method from the object's prototype chain, where no named element can sit,
 * and applies it to the object. Use these for any node that may be a form, an ancestor of
 * a control, or the document.
 */
/** Where each prototype chain keeps each name, so that a read does not walk it again. */
const holders = new WeakMap<object, Map<PropertyKey, object>>();

function descriptor(target: object, name: PropertyKey): PropertyDescriptor | undefined {
  const first = Object.getPrototypeOf(target);
  if (!first) return undefined;
  let known = holders.get(first);
  if (!known) {
    known = new Map();
    holders.set(first, known);
  }
  // The holder is remembered, not the descriptor: the property is read from it each time.
  const holder = known.get(name);
  const held = holder && Object.getOwnPropertyDescriptor(holder, name);
  if (held) return held;
  for (let proto = first; proto; proto = Object.getPrototypeOf(proto)) {
    const found = Object.getOwnPropertyDescriptor(proto, name);
    if (found) {
      known.set(name, proto);
      return found;
    }
  }
  return undefined;
}

/** The built-in property `name` of `target`; undefined where its prototypes define none. */
export function prop<T extends object, K extends keyof T>(target: T, name: K): T[K] {
  const found = descriptor(target, name);
  return found?.get ? found.get.call(target) : found?.value;
}

/**
 * A reader of the built-in property `name` for objects of the same kind as `sample`:
 * the lookup is done once, for a loop that reads the property from many nodes.
 */
export function reader<T extends object, K extends keyof T>(
  sample: T,
  name: K,
): (target: T) => T[K] {
  const found = descriptor(sample, name);
  return (target) => (found?.get ? found.get.call(target) : found?.value);
}

/** Call the built-in method `name` on `target`." Throws where its prototypes define none. */
export function call<T extends object, K extends keyof T>(
  target: T,
  name: K,
  ...args: T[K] extends (...args: infer A) => unknown ? A : never
): T[K] extends (...args: never[]) => infer R ? R : never {
  return (prop(target, name) as (...args: unknown[]) => never).apply(target, args);
}

/**
 * One step up the flat (composed) tree: assigned slot, then parent element, then shadow
 * host. `crossed` is true when the step leaves the node's own tree.
 */
export function flatStep(node: Element): { next: Element | null; crossed: boolean } {
  const slot = prop(node, 'assignedSlot');
  if (slot) return { next: slot, crossed: true };
  const parent = prop(node, 'parentNode');
  if (parent && prop(parent, 'nodeType') === 1) return { next: parent as Element, crossed: false };
  return { next: (parent && prop(parent as ShadowRoot, 'host')) ?? null, crossed: true };
}

/**
 * One synchronous pass over the page: a scan, or the checks before a write. No page code
 * runs inside it and the caller changes nothing in the page, so what is worked out for an
 * element (its style, its box, what its ancestors do to it) holds until the pass ends and
 * is worked out once. Outside a pass nothing is remembered.
 */
let pass: Map<string, WeakMap<object, unknown>> | null = null;

export function scanPass<T>(run: () => T): T {
  if (pass) return run();
  pass = new Map();
  try {
    return run();
  } finally {
    pass = null;
  }
}

/** The current pass's table called `name`; an empty one of its own outside a pass. */
export function remembered<K extends object, V>(name: string): WeakMap<K, V> {
  let table = pass?.get(name);
  if (!table) {
    table = new WeakMap();
    pass?.set(name, table);
  }
  return table as WeakMap<K, V>;
}
