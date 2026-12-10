// AUTHORED-BY Codex GPT-6.1-Sol
/** DOM-only classification. Calling this module never writes values or installs listeners. */
export const FIELD_CATEGORIES = {
  name: 'contact',
  'given-name': 'contact',
  'family-name': 'contact',
  email: 'contact',
  tel: 'contact',
  'tel-country-code': 'contact',
  'tel-national': 'contact',
  organization: 'contact',
  'street-address': 'address',
  'address-line1': 'address',
  'address-line2': 'address',
  'address-line3': 'address',
  'address-level1': 'address',
  'address-level2': 'address',
  'postal-code': 'address',
  country: 'address',
  'country-name': 'address',
} as const;

export type FieldKind = keyof typeof FIELD_CATEGORIES;
export type FieldCategory = 'contact' | 'address';
export type FormFillElement = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

export interface DetectedField {
  readonly element: FormFillElement;
  readonly field: FieldKind;
  readonly category: FieldCategory;
  readonly confidence: 'autocomplete' | 'heuristic';
}

export function autocompleteTokens(element: FormFillElement): string[] {
  return (element.getAttribute('autocomplete') ?? '').toLowerCase().trim().split(/\s+/);
}

const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';
const CONTROLS = 'input, textarea, select';
/** Marks the extension's own (closed) icon host, which detection never enters. */
export const OWN_HOST_ATTRIBUTE = 'data-solid-formfill';
/**
 * Bounds for the open-shadow-root walk: nesting depth, and elements examined per scan
 * (light and shadow together). Past either bound the walk stops and finds nothing more.
 */
export const SHADOW_LIMITS = { depth: 8, nodes: 20_000 } as const;

function isHtml(element: Element, selector: string): boolean {
  return element.namespaceURI === HTML_NAMESPACE && element.matches(selector);
}

function autocompleteOff(element: Element | null | undefined): boolean {
  return element?.getAttribute('autocomplete')?.toLowerCase().trim() === 'off';
}

/**
 * True for a node the flat tree leaves out: a child of an open shadow host that no slot
 * takes, or the fallback content of a slot that has assigned nodes. Closed roots cannot
 * be inspected from here; `checkVisibility` covers them where the browser has it.
 */
function unrendered(element: Element): boolean {
  const parent = element.parentElement;
  if (!parent) return false;
  if (parent.shadowRoot && !element.assignedSlot) return true;
  return isHtml(parent, 'slot') && (parent as HTMLSlotElement).assignedNodes().length > 0;
}

/**
 * Shared by detection, the consent gate and the writer; recheck at the time of writing.
 * Ancestors are walked along the flat (composed) tree: assigned slot, then parent, then
 * shadow host. A control inside a shadow root therefore inherits every refusal of the
 * hosts and light-DOM ancestors around it, and a slotted control those of its slot.
 */
export function fieldRefusalReason(element: FormFillElement): string | null {
  const tokens = autocompleteTokens(element);
  if (
    (element.tagName === 'INPUT' && (element as HTMLInputElement).type === 'password') ||
    tokens.includes('current-password') ||
    tokens.includes('new-password')
  ) {
    return 'password-field';
  }
  if (tokens.some((token) => token.startsWith('cc-'))) return 'payment-field';
  if (tokens.includes('one-time-code')) return 'one-time-code-field';

  const view = element.ownerDocument.defaultView;
  let hidden = false;
  // Form ownership and fieldset disabling stop at a shadow boundary, so the browser does
  // not apply them to a control in a shadow root. Once the walk has left the control's
  // own tree, apply them here instead.
  let outerOff = false;
  let outerUneditable = false;
  let outside = false;
  for (let node: Element | null = element; node; ) {
    if (outside) {
      if (isHtml(node, 'form') && autocompleteOff(node)) outerOff = true;
      if (
        node.matches(':disabled') ||
        node.hasAttribute('disabled') ||
        node.hasAttribute('readonly')
      )
        outerUneditable = true;
    }
    const style = view?.getComputedStyle(node);
    if (
      node.hasAttribute('hidden') ||
      node.hasAttribute('inert') ||
      unrendered(node) ||
      style?.display === 'none' ||
      style?.visibility === 'hidden' ||
      style?.visibility === 'collapse'
    ) {
      hidden = true;
    }
    const inTree: Element | null = node.assignedSlot ?? node.parentElement;
    if (node.assignedSlot || !inTree) outside = true;
    node = inTree ?? (node.parentNode as Partial<ShadowRoot> | null)?.host ?? null;
  }

  if (tokens.includes('off') || autocompleteOff(element.form) || outerOff)
    return 'autocomplete-off';
  if (
    element.tagName === 'INPUT' &&
    !['text', 'email', 'tel', 'number'].includes((element as HTMLInputElement).type)
  ) {
    return 'unsupported-input-type';
  }
  if (element.matches(':disabled') || element.hasAttribute('readonly') || outerUneditable)
    return 'uneditable-field';
  if (hidden) return 'hidden-field';
  // Where the browser can answer for the rendered flat tree, ask it too: this also
  // covers content the checks above cannot see (closed roots, content-visibility).
  if (
    typeof element.checkVisibility === 'function' &&
    !element.checkVisibility({ checkVisibilityCSS: true, visibilityProperty: true })
  ) {
    return 'hidden-field';
  }
  return null;
}

/** A well-formed autocomplete naming a field we do not fill is 'unsupported', not a guess. */
function fromAutocomplete(tokens: string[]): FieldKind | 'unsupported' | null {
  // A trailing webauthn token is valid after any field (WHATWG autofill detail tokens).
  if (tokens.length > 1 && tokens[tokens.length - 1] === 'webauthn') tokens = tokens.slice(0, -1);
  let index = 0;
  if (tokens[index].startsWith('section-')) index++;
  if (tokens[index] === 'shipping' || tokens[index] === 'billing') index++;
  const contactHint = ['home', 'work', 'mobile', 'fax', 'pager'].includes(tokens[index]);
  if (contactHint) index++;
  const field = tokens[index];
  if (index !== tokens.length - 1 || !AUTOFILL_FIELD_NAMES.has(field)) return null;
  if (contactHint && !/^(tel(-.+)?|email|impp)$/.test(field)) return null;
  return Object.hasOwn(FIELD_CATEGORIES, field) ? (field as FieldKind) : 'unsupported';
}

// WHATWG autofill field names. An explicit but unsupported field (tel-extension,
// organization-title, address-level3, additional-name, ...) must not fall through to label
// heuristics. A name joins FIELD_CATEGORIES only when the pod data read today can supply it
// exactly and it fits an existing consent category.
const AUTOFILL_FIELD_NAMES = new Set([
  'name',
  'honorific-prefix',
  'given-name',
  'additional-name',
  'family-name',
  'honorific-suffix',
  'nickname',
  'username',
  'new-password',
  'current-password',
  'one-time-code',
  'organization-title',
  'organization',
  'street-address',
  'address-line1',
  'address-line2',
  'address-line3',
  'address-level4',
  'address-level3',
  'address-level2',
  'address-level1',
  'country',
  'country-name',
  'postal-code',
  'cc-name',
  'cc-given-name',
  'cc-additional-name',
  'cc-family-name',
  'cc-number',
  'cc-exp',
  'cc-exp-month',
  'cc-exp-year',
  'cc-csc',
  'cc-type',
  'transaction-currency',
  'transaction-amount',
  'language',
  'bday',
  'bday-day',
  'bday-month',
  'bday-year',
  'sex',
  'url',
  'photo',
  'tel',
  'tel-country-code',
  'tel-national',
  'tel-area-code',
  'tel-local',
  'tel-local-prefix',
  'tel-local-suffix',
  'tel-extension',
  'email',
  'impp',
]);

const HEURISTICS: readonly [FieldKind, RegExp][] = [
  ['given-name', /\b(first|given|fore)\s*name\b/],
  ['family-name', /\b(last|family)\s*name\b|\bsurname\b/],
  ['email', /\be\s*mail\b/],
  ['tel', /\b(tel|telephone|phone|mobile)\b/],
  ['address-line3', /\baddress\s*(line\s*)?3\b/],
  ['address-line2', /\b(address\s*(line\s*)?2|apartment|apt|suite|unit|extended address)\b/],
  ['address-line1', /\b(address\s*(line\s*)?1|street and house number)\b/],
  ['postal-code', /\b(post\s*code|postal\s*code|zip\s*(code)?)\b/],
  ['country-name', /\bcountry\b/],
  ['address-level2', /\b(city|town|locality|suburb)\b/],
  ['address-level1', /\b(state|province|region|county)\b/],
  ['street-address', /\b(street|address)\b/],
  ['organization', /\b(company|organisation|organization|business)\b/],
  ['name', /^(name|full\s*name|your name|contact name|customer name|billing name|shipping name)$/],
];

function fromHeuristics(element: FormFillElement): FieldKind | null {
  const hints = [
    // Supported controls always have a labels list; hidden inputs were excluded above.
    ...Array.from(element.labels!, (label) => label.textContent!),
    element.getAttribute('aria-label') ?? '',
    element.getAttribute('name') ?? '',
    element.id,
    element.getAttribute('placeholder') ?? '',
  ];
  for (const hint of hints) {
    const normalized = hint
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    for (const [field, pattern] of HEURISTICS) {
      if (pattern.test(normalized)) return field;
    }
  }
  return null;
}

/** Classify one control, also usable by the writer for communication format checks. */
export function detectField(element: FormFillElement): DetectedField | null {
  if (fieldRefusalReason(element)) return null;
  const autocomplete = fromAutocomplete(autocompleteTokens(element));
  if (autocomplete === 'unsupported') return null;
  const field = autocomplete ?? fromHeuristics(element);
  return field
    ? {
        element,
        field,
        category: FIELD_CATEGORIES[field],
        confidence: autocomplete ? 'autocomplete' : 'heuristic',
      }
    : null;
}

export interface ShadowScan {
  /** Supported controls inside open shadow roots, in tree order. */
  readonly controls: FormFillElement[];
  /** Forms inside open shadow roots (never listed in `document.forms`). */
  readonly forms: HTMLFormElement[];
  /** The open roots entered, so a caller can observe them for mutations. */
  readonly roots: ShadowRoot[];
}

/**
 * Walk the open shadow roots at or below `scope`. Closed roots are never entered: the
 * walk reads `element.shadowRoot`, which is null for them, and nothing here tries another
 * way in. The extension's own icon host is skipped by its marker as well. Linear in the
 * elements examined, and bounded by SHADOW_LIMITS; classification and every refusal rule
 * are applied by the caller, per control.
 */
export function scanOpenShadowRoots(
  scope: Document | Element,
  limits: { readonly depth: number; readonly nodes: number } = SHADOW_LIMITS,
): ShadowScan {
  const scan: ShadowScan = { controls: [], forms: [], roots: [] };
  const owner = scope.nodeType === 9 ? (scope as Document) : (scope as Element).ownerDocument;
  let budget = limits.nodes;
  function walk(tree: Node, depth: number): void {
    const walker = owner.createTreeWalker(tree, 1 /* NodeFilter.SHOW_ELEMENT */);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (budget-- <= 0) return;
      const element = node as Element;
      if (depth > 0) {
        if (isHtml(element, CONTROLS)) scan.controls.push(element as FormFillElement);
        else if (isHtml(element, 'form')) scan.forms.push(element as HTMLFormElement);
      }
      const shadow = element.shadowRoot;
      if (shadow && depth < limits.depth && !element.hasAttribute(OWN_HOST_ATTRIBUTE)) {
        scan.roots.push(shadow);
        walk(shadow, depth + 1);
      }
    }
  }
  walk(scope, 0);
  return scan;
}

/**
 * Autocomplete takes priority; labels, name, id and placeholder provide ordered fallbacks.
 * A document yields its light-DOM controls, then those in open shadow roots. A form
 * yields the controls it owns, then the ownerless controls in open shadow roots below it:
 * form ownership does not cross a shadow boundary, so `form.elements` never lists them.
 */
export function detectFields(root: Document | HTMLFormElement): DetectedField[] {
  const fields: DetectedField[] = [];
  const shadow = scanOpenShadowRoots(root).controls;
  const elements =
    root.nodeType === 9
      ? [
          ...Array.from(root.querySelectorAll<FormFillElement>(CONTROLS)).filter((element) =>
            isHtml(element, CONTROLS),
          ),
          ...shadow,
        ]
      : [
          ...Array.from((root as HTMLFormElement).elements).filter(
            (element): element is FormFillElement => element.matches(CONTROLS),
          ),
          ...shadow.filter((element) => element.form === null),
        ];
  for (const element of elements) {
    const field = detectField(element);
    if (field) fields.push(field);
  }
  return fields;
}
