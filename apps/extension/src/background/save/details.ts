// AUTHORED-BY Claude Opus 5.6
/**
 * Turns what a page says about itself into plain, bounded text and dates. Everything here is
 * hostile input: it is never rendered as HTML, never fetched, and its structure is walked with
 * fixed limits.
 */
import { formatDuration, fromSchemaOrgJsonLd } from '@jeswr/solid-recipe';
import type { PageDraft, PageEvent, PageRecipe } from '../../shared/save';
import type { PageReading } from './extract';

const MAX_BLOCKS = 20;
const MAX_BLOCK = 200_000;
const MAX_NODES = 2_000;
const MAX_LINES = 500;

/** Control characters, and the bidirectional overrides that can make text read as other text. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: removing them is the point.
const UNSAFE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;

/** One line of plain text, or '' for anything that is not a string. */
export function line(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  // Bound before the replacements, then again on whole characters.
  const text = value
    .slice(0, max * 4)
    .replace(UNSAFE, '')
    .replace(/\s+/g, ' ')
    .trim();
  return [...text].slice(0, max).join('');
}

/** Plain text that keeps its line breaks. */
export function paragraphs(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  const text = value
    .slice(0, max * 4)
    .replace(/\r\n?/g, '\n')
    .replace(UNSAFE, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return [...text].slice(0, max).join('');
}

type Row = Record<string, unknown>;
function row(value: unknown): Row | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Row)
    : undefined;
}
function first(value: unknown): unknown {
  return Array.isArray(value) ? value[0] : value;
}
const optional = (value: string): string | undefined => value || undefined;

/** Parsed blocks. A block that is not JSON is skipped; it must not hide a later one. */
function parseBlocks(value: unknown): unknown[] {
  if (!Array.isArray(value)) return [];
  const parsed: unknown[] = [];
  for (const block of value.slice(0, MAX_BLOCKS)) {
    if (typeof block !== 'string' || block.length > MAX_BLOCK) continue;
    try {
      parsed.push(JSON.parse(block));
    } catch {
      // Malformed or too deeply nested.
    }
  }
  return parsed;
}

/** schema.org's Event and its subtypes, with or without the vocabulary prefix. */
const EVENT_TYPE =
  /^(?:https?:\/\/schema\.org\/|schema:)?(?:Event|BusinessEvent|ChildrensEvent|ComedyEvent|ConferenceEvent|CourseInstance|DanceEvent|DeliveryEvent|EducationEvent|EventSeries|ExhibitionEvent|Festival|FoodEvent|Hackathon|LiteraryEvent|MusicEvent|PublicationEvent|SaleEvent|ScreeningEvent|SocialEvent|SportsEvent|TheaterEvent|VisualArtsEvent)$/;

/** Breadth-first and iterative, over the containers search engines also read. */
function* events(json: unknown): Generator<Row> {
  const pending: unknown[] = [json];
  for (let index = 0; index < pending.length && index < MAX_NODES; index++) {
    const value = pending[index];
    if (Array.isArray(value)) {
      pending.push(...value.slice(0, Math.max(0, MAX_NODES - pending.length)));
      continue;
    }
    const node = row(value);
    if (!node) continue;
    const types = Array.isArray(node['@type']) ? node['@type'].slice(0, 20) : [node['@type']];
    if (types.some((type) => typeof type === 'string' && EVENT_TYPE.test(type))) yield node;
    for (const key of ['@graph', 'mainEntity', 'itemListElement', 'item'])
      if (node[key] !== undefined) pending.push(node[key]);
  }
}

/** A civil date that exists, checked by round trip. */
export function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(+date) && date.toISOString().slice(0, 10) === value;
}

const pad = (value: number, width = 2) => String(value).padStart(width, '0');
/** The `datetime-local` spelling of an instant on this computer's clock. */
export function localMinute(date: Date): string {
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * A page's date: a whole day, or a time shown on this computer's clock. A time without an
 * offset names no zone, so it is read as local time; the form shows it before saving.
 */
function when(value: unknown): { day: string } | { minute: string } | undefined {
  const text = line(value, 40);
  if (isDay(text)) return { day: text };
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?$/.test(text) ||
    !isDay(text.slice(0, 10))
  )
    return undefined;
  const date = new Date(text.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isNaN(+date) ? undefined : { minute: localMinute(date) };
}

function place(value: unknown): string {
  const entry = first(value);
  if (typeof entry === 'string') return line(entry, 300);
  const node = row(entry);
  if (!node) return '';
  const name = line(node.name, 200);
  const address = first(node.address);
  const parts = row(address);
  const lines = parts
    ? ['streetAddress', 'addressLocality', 'addressRegion', 'postalCode'].map((key) =>
        line(parts[key], 200),
      )
    : [line(address, 300)];
  return line([...new Set([name, ...lines].filter(Boolean))].join(', '), 300);
}

export function pageEvent(blocks: unknown): PageEvent | undefined {
  for (const block of parseBlocks(blocks)) {
    for (const node of events(block)) {
      const name = line(node.name, 300);
      const start = when(first(node.startDate));
      if (!name || !start) continue;
      const end = when(first(node.endDate));
      const base = {
        name,
        location: optional(place(node.location)),
        description: optional(paragraphs(first(node.description), 2_000)),
      };
      if ('day' in start) {
        const last = end && ('day' in end ? end.day : end.minute.slice(0, 10));
        return {
          ...base,
          allDay: true,
          start: start.day,
          ...(last && last > start.day ? { end: last } : {}),
        };
      }
      // An end that is only a day, or not after the start, is not an end time.
      const until = end && 'minute' in end && end.minute > start.minute ? end.minute : undefined;
      return { ...base, allDay: false, start: start.minute, ...(until ? { end: until } : {}) };
    }
  }
  return undefined;
}

/** The recipe package reads the JSON-LD; this only bounds what it returns. */
export function pageRecipe(blocks: unknown): PageRecipe | undefined {
  for (const block of parseBlocks(blocks)) {
    try {
      return boundedRecipe(fromSchemaOrgJsonLd(block));
    } catch {
      // No recipe here, or not one the package accepts.
    }
  }
  return undefined;
}

/** Copies only known fields as bounded text. Throws when nothing is left to call a recipe. */
export function boundedRecipe(value: unknown): PageRecipe {
  const data = row(value) ?? {};
  const lines = (list: unknown, max: number) =>
    (Array.isArray(list) ? list.slice(0, MAX_LINES) : [])
      .map((entry) => line(entry, max))
      .filter(Boolean);
  const name = line(data.name, 300);
  if (!name) throw new TypeError('The recipe needs a name.');
  return {
    name,
    ingredients: lines(data.ingredients, 500),
    instructions: lines(data.instructions, 4_000),
    description: optional(paragraphs(data.description, 2_000)),
    image: optional(webAddress(data.image)),
    author: optional(line(data.author, 300)),
    recipeYield: optional(line(data.recipeYield, 200)),
    prepTime: optional(line(data.prepTime, 40)),
    cookTime: optional(line(data.cookTime, 40)),
    totalTime: optional(line(data.totalTime, 40)),
    category: optional(line(data.category, 200)),
    cuisine: optional(line(data.cuisine, 200)),
    keywords: lines(data.keywords, 100).slice(0, 30),
    calories: optional(line(data.calories, 100)),
  };
}

/** What a recipe save stores beyond the fields the form edits, for the person to see first. */
function recipeFacts(recipe: PageRecipe): [string, string][] {
  const facts: [string, string | undefined][] = [
    ['By', recipe.author],
    ['Makes', recipe.recipeYield],
    ['Preparation', formatDuration(recipe.prepTime)],
    ['Cooking', formatDuration(recipe.cookTime)],
    ['Total time', formatDuration(recipe.totalTime)],
    ['Course', recipe.category],
    ['Cuisine', recipe.cuisine],
    ['Calories', recipe.calories],
    ['Picture address', recipe.image],
  ];
  return facts.filter((fact): fact is [string, string] => Boolean(fact[1]));
}

function webAddress(value: unknown): string {
  if (typeof value !== 'string' || value.length > 2_048) return '';
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password
      ? url.href
      : '';
  } catch {
    return '';
  }
}

/** Selected text goes in the note, quoted. The Bookmarks app shows notes as plain text. */
export function quotation(value: unknown): string {
  const text = paragraphs(value, 5_000);
  return text ? `“${text}”` : '';
}

/** Build the draft the person will review. `url` has already passed `savableAddress`. */
export function pageDraft(
  url: string,
  title: unknown,
  reading: PageReading | null,
  options: { selection?: unknown; suggest: boolean },
): PageDraft {
  const recipe = options.suggest ? pageRecipe(reading?.blocks) : undefined;
  const event = options.suggest ? pageEvent(reading?.blocks) : undefined;
  return {
    url,
    title: line(title, 300),
    description: paragraphs(reading?.description, 1_000),
    note: quotation(options.selection ?? reading?.selection),
    ...(recipe ? { recipe, recipeFacts: recipeFacts(recipe) } : {}),
    ...(event ? { event } : {}),
    ...(reading ? {} : { limited: true }),
  };
}
