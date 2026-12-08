// AUTHORED-BY Claude Fable 5.2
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

/** A live view of a generated IRI set that hides, and refuses to add, disallowed members. */
function guardedSet(base: Set<string>, name: string, accept: IriPolicy): Set<string> {
  const members = () => [...base].filter(accept);
  const view = {
    add(value: string) {
      refuse(name, accept, value);
      base.add(value);
      return view;
    },
    // Removal is never refused, so a caller can still delete a member it cannot read.
    delete: (value: string) => base.delete(value),
    has: (value: string) => accept(value) && base.has(value),
    clear: () => base.clear(),
    forEach(callback: (value: string, key: string, set: Set<string>) => void, thisArg?: unknown) {
      for (const value of members()) callback.call(thisArg, value, value, view);
    },
    keys: () => members().values(),
    values: () => members().values(),
    entries: () =>
      members()
        .map((value): [string, string] => [value, value])
        [Symbol.iterator](),
    [Symbol.iterator]: () => members().values(),
    get size() {
      return members().length;
    },
    [Symbol.toStringTag]: "Set",
  } as unknown as Set<string>;
  return view;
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
