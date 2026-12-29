// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
/**
 * Scheme policy for the mail model's IRI fields. Pod data is untrusted: an IRI field
 * may hold `javascript:`, `data:` or `file:` values, which must never reach a link or a
 * fetch. The generated accessors guard IRI syntax only, so the facade adds the scheme
 * check here: values outside the policy read as absent and are refused on write.
 */
import { isSafeAbsoluteIri } from "@jeswr/model-runtime";

/** True when `value` passes one field's scheme policy. */
export type IriPolicy = (value: string) => boolean;

function protocolOf(value: unknown): string | undefined {
  if (!isSafeAbsoluteIri(value)) return undefined;
  const url = new URL(value);
  return url.username || url.password ? undefined : url.protocol;
}

/** A safe absolute http(s) IRI without credentials: the policy for links to resources. */
export function isHttpIri(value: unknown): value is string {
  const protocol = protocolOf(value);
  return protocol === "http:" || protocol === "https:";
}

/** The policy for sender and recipient fields: a `mailto:` address or an http(s) IRI. */
export function isAddressIri(value: unknown): value is string {
  return protocolOf(value) === "mailto:" || isHttpIri(value);
}

/** Throw for a well-formed IRI whose scheme the field does not allow. */
function refuse(name: string, accept: IriPolicy, value: unknown): void {
  // A malformed value keeps the generated behaviour (dropped); only a usable IRI of a
  // disallowed scheme is an error worth reporting. The value is not echoed.
  if (isSafeAbsoluteIri(value) && !accept(value))
    throw new TypeError(`The mail model refuses this IRI scheme for ${name}`);
}

/**
 * A live view of a generated IRI set that hides, and refuses to add, disallowed members.
 * It is a real `Set` (`instanceof Set`, ES2025 set methods). Iteration, `size` and
 * `forEach` read the generated set directly through a private snapshot; the ES2025
 * methods, which read the receiver's own entries natively, first copy the accepted
 * members into those entries (`sync`).
 */
class GuardedSet extends Set<string> {
  readonly #base: Set<string>;
  readonly #name: string;
  readonly #accept: IriPolicy;
  constructor(base: Set<string>, name: string, accept: IriPolicy) {
    super();
    this.#base = base;
    this.#name = name;
    this.#accept = accept;
  }
  /** Refresh the view's own entries from the generated set. */
  sync(): this {
    super.clear();
    for (const value of this.#base) if (this.#accept(value)) super.add(value);
    return this;
  }
  override add(value: string): this {
    refuse(this.#name, this.#accept, value);
    this.#base.add(value);
    return this;
  }
  // Removal is never refused, so a caller can still delete a member it cannot read.
  override delete(value: string): boolean {
    super.delete(value);
    return this.#base.delete(value);
  }
  override has(value: string): boolean {
    return this.#accept(value) && this.#base.has(value);
  }
  override clear(): void {
    super.clear();
    this.#base.clear();
  }
  /**
   * A private copy of the accepted members. Iterators run over this copy, never over the
   * view's own entries, because `sync()` clears and refills those: a native iterator live
   * across that refill would revisit the refilled entries and never finish.
   */
  #snapshot(): Set<string> {
    const accepted = new Set<string>();
    for (const value of this.#base) if (this.#accept(value)) accepted.add(value);
    return accepted;
  }
  override forEach(
    callback: (value: string, key: string, set: Set<string>) => void,
    thisArg?: unknown,
  ): void {
    for (const value of this.#snapshot()) callback.call(thisArg, value, value, this);
  }
  override get size(): number {
    let count = 0;
    for (const value of this.#base) if (this.#accept(value)) count += 1;
    return count;
  }
  override keys() {
    return this.#snapshot().keys();
  }
  override values() {
    return this.#snapshot().values();
  }
  override entries() {
    return this.#snapshot().entries();
  }
  override [Symbol.iterator]() {
    return this.#snapshot()[Symbol.iterator]();
  }
}
// The ES2025 set methods read the receiver's own entries directly, so sync them first.
// Declared by name because this package compiles against an older `lib`.
for (const method of [
  "union",
  "intersection",
  "difference",
  "symmetricDifference",
  "isSubsetOf",
  "isSupersetOf",
  "isDisjointFrom",
]) {
  const native: unknown = Reflect.get(Set.prototype, method);
  if (typeof native !== "function") continue;
  Object.defineProperty(GuardedSet.prototype, method, {
    value(this: GuardedSet, ...args: unknown[]) {
      return Reflect.apply(native, this.sync(), args);
    },
    writable: true,
    configurable: true,
  });
}

function guardedSet(base: Set<string>, name: string, accept: IriPolicy): Set<string> {
  return new GuardedSet(base, name, accept);
}

/**
 * Re-define generated IRI accessors on a facade prototype with a scheme policy. A scalar
 * outside the policy reads as `undefined`; a set hides such members. Writing one throws
 * `TypeError`. Everything else stays the generated accessor's guarded behaviour.
 */
export function guardIriFields(
  facade: object,
  generated: object,
  fields: Readonly<Record<string, IriPolicy>>,
): void {
  for (const [name, accept] of Object.entries(fields)) {
    const { get, set } = Object.getOwnPropertyDescriptor(generated, name) ?? {};
    if (!get) throw new TypeError(`Missing generated mail accessor: ${name}`);
    Object.defineProperty(facade, name, {
      get(this: unknown) {
        const value: unknown = get.call(this);
        if (!set) return guardedSet(value as Set<string>, name, accept);
        return typeof value === "string" && accept(value) ? value : undefined;
      },
      ...(set
        ? {
            set(this: unknown, value: unknown) {
              refuse(name, accept, value);
              set.call(this, value);
            },
          }
        : {}),
      enumerable: false,
      configurable: true,
    });
  }
}
