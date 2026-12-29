// AUTHORED-BY Codex GPT-6.1-Sol
import {
  communicationValue,
  countryCode,
  countryName,
  MAX_FORM_FILL_VALUE_LENGTH,
} from '../../shared/formfill-values';
import { detectField, type FormFillElement, fieldRefusalReason } from './detect';
import { prop } from './dom';

export interface WriteOptions {
  readonly overwrite?: boolean;
}

function normalize(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** A write that passed every check, not yet made. */
export interface PendingWrite {
  readonly element: FormFillElement;
  readonly view: Window & typeof globalThis;
  readonly setter: (this: FormFillElement, value: string | number) => void;
  readonly property: 'value' | 'selectedIndex';
  readonly next: string | number;
}

/**
 * Call only after consent + frame policy checks. Returns whether a value was written.
 * Uses the element's own realm, bypassing per-element setters used by controlled inputs.
 * No submission, focus changes or listener installation; only input then change events.
 *
 * For several fields use the three steps separately, each over every field before the
 * next: `prepareWrite`, `applyWrite`, `announceWrite`. Page listeners run only in the
 * last, so none can change what is checked or written.
 */
export function writeValue(
  element: FormFillElement,
  value: string,
  options: WriteOptions = {},
): boolean {
  const write = prepareWrite(element, value, options);
  if (!write || !applyWrite(write)) return false;
  announceWrite(write);
  return true;
}

/** Every check for one write, changing nothing. Null when the field is not to be written. */
export function prepareWrite(
  element: FormFillElement,
  value: string,
  { overwrite = false }: WriteOptions = {},
): PendingWrite | null {
  if (fieldRefusalReason(element)) return null;
  if (value.length > MAX_FORM_FILL_VALUE_LENGTH) return null;
  const kind =
    element.tagName === 'INPUT' && ['email', 'tel'].includes((element as HTMLInputElement).type)
      ? (element as HTMLInputElement).type
      : detectField(element)?.field;
  if (kind === 'email' || kind === 'tel' || kind?.startsWith('tel-')) {
    const validated = communicationValue(value, kind === 'email' ? 'email' : 'tel');
    if (validated === null) return null;
    value = validated;
  }
  // autocomplete="country" means the ISO 3166-1 alpha-2 code. A select is matched by
  // option below; a text control takes the code or nothing, never a country name.
  if (kind === 'country' && element.tagName !== 'SELECT') {
    const code = countryCode(value);
    if (code === null) return null;
    value = code;
  }
  // Programmatic setters do not enforce maxlength. Skip rather than corrupt a value.
  if (element.tagName !== 'SELECT') {
    const { maxLength } = element as HTMLInputElement | HTMLTextAreaElement;
    if (maxLength >= 0 && value.length > maxLength) return null;
  }
  const hasValue =
    element.tagName === 'SELECT'
      ? Array.from((element as HTMLSelectElement).options).some(
          (option) => option.selected && option.value !== '',
        )
      : element.value !== '';
  if (!overwrite && hasValue) return null;
  const view = prop(prop(element, 'ownerDocument'), 'defaultView');
  if (!view) return null;

  let prototype: object;
  let property: PendingWrite['property'] = 'value';
  let next: string | number = value;
  if (element.tagName === 'SELECT') {
    const options = Array.from((element as HTMLSelectElement).options);
    const eligible = (option: HTMLOptionElement) =>
      !option.disabled && !option.closest('optgroup[disabled]');
    let index = options.findIndex(
      (option) =>
        eligible(option) &&
        (normalize(option.value) === normalize(value) ||
          normalize(option.text) === normalize(value)),
    );
    // Country aliases ("GE", "UK") are only meaningful for country controls; elsewhere
    // they would map region codes such as Genève to unrelated countries.
    if (index === -1 && (kind === 'country' || kind === 'country-name')) {
      index = options.findIndex(
        (option) =>
          eligible(option) &&
          (countryName(option.value) === countryName(value) ||
            countryName(option.text) === countryName(value)),
      );
    }
    if (index === -1) return null;
    prototype = view.HTMLSelectElement.prototype;
    property = 'selectedIndex';
    next = index;
  } else {
    prototype =
      element.tagName === 'TEXTAREA'
        ? view.HTMLTextAreaElement.prototype
        : view.HTMLInputElement.prototype;
  }
  const setter = Object.getOwnPropertyDescriptor(prototype, property)?.set;
  return setter ? { element, view, setter, property, next } : null;
}

/** Sets the value. Dispatches nothing, so no page code runs. False when it did not take. */
export function applyWrite({ element, setter, property, next }: PendingWrite): boolean {
  // A previous native setter can change :valid, :placeholder-shown or :has() and
  // hide this field synchronously, even though we have sent no events yet.
  if (fieldRefusalReason(element)) return false;
  const previousValue = element.value;
  setter.call(element, next);
  // Native setters may sanitize unsupported numbers or line endings. Fail without events.
  if (property === 'value' && element.value !== next) {
    setter.call(element, previousValue);
    return false;
  }
  return true;
}

/** Tells the page about a write that was made. */
export function announceWrite({ element, view }: PendingWrite): void {
  // As for typed input: `input` crosses shadow boundaries (composed), `change` does not.
  element.dispatchEvent(new view.Event('input', { bubbles: true, composed: true }));
  element.dispatchEvent(new view.Event('change', { bubbles: true }));
}
