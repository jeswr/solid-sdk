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
function descriptor(target: object, name: PropertyKey): PropertyDescriptor | undefined {
  for (let proto = Object.getPrototypeOf(target); proto; proto = Object.getPrototypeOf(proto)) {
    const found = Object.getOwnPropertyDescriptor(proto, name);
    if (found) return found;
  }
  return undefined;
}

/** The built-in property `name` of `target`; undefined where its prototypes define none. */
export function prop<T extends object, K extends keyof T>(target: T, name: K): T[K] {
  const found = descriptor(target, name);
  return found?.get ? found.get.call(target) : found?.value;
}

/** Call the built-in method `name` on `target`. Throws where its prototypes define none. */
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
