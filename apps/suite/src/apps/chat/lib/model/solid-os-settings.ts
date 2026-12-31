// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import type { DatasetCore } from "@rdfjs/types";
import { LiteralFrom, OptionalAs } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { ChatNode, NS, propertyCount, readRefs, readText, singleRef } from "./rdf";
import { ChatModelError, text } from "./validation";

// chat-pane 4.1.0 longChatPane.ts:181–203. The shared settings live in the index.
// Personal overrides on participation records and in preferences are left alone.
export const SOLID_OS_SWITCHES = [
  "colorizeByAuthor",
  "expandImagesInline",
  "newestFirst",
  "shiftEnterSendsMessage",
  "authorDateOnLeft",
  "showDeletedMessages",
] as const;
type Switch = (typeof SOLID_OS_SWITCHES)[number];
export type SharedSettings = Partial<Record<Switch, boolean>> & { inlineImageHeightEms?: number };
/** Missing means unchanged. Null restores the SolidOS default. */
export type SolidOsChanges = { name?: string } & {
  [K in keyof SharedSettings]?: SharedSettings[K] | null;
};
export const SHARED = "http://www.w3.org/ns/ui#sharedPreferences";
const HEIGHT = "inlineImageHeightEms";

function preferenceNode(data: DatasetCore, channel: string): string | undefined {
  const id = singleRef(data, channel, SHARED);
  if (
    !id?.startsWith(channel.slice(0, channel.indexOf("#") + 1)) ||
    id === channel ||
    readRefs(data, channel, `${NS.WF}participation`).includes(id)
  )
    return undefined;
  return id;
}

function literal(data: DatasetCore, id: string, predicate: string, type: string) {
  const values = data.match(
    DataFactory.namedNode(id),
    DataFactory.namedNode(predicate),
    null,
    DataFactory.defaultGraph(),
  );
  const object = [...values][0]?.object;
  if (values.size === 1 && object?.termType === "Literal" && object.datatype.value === type)
    return readText(data, id, predicate);
  return undefined;
}

export function sharedSettings(data: DatasetCore, channel: string): SharedSettings | undefined {
  const node = preferenceNode(data, channel);
  if (!node) return undefined;
  const settings: SharedSettings = {};
  for (const key of SOLID_OS_SWITCHES) {
    const raw = literal(data, node, NS.SOLID + key, `${NS.XSD}boolean`);
    if (raw === "1" || raw === "true") settings[key] = true;
    if (raw === "0" || raw === "false") settings[key] = false;
  }
  const height = Number(literal(data, node, NS.SOLID + HEIGHT, `${NS.XSD}integer`));
  if (Number.isSafeInteger(height) && height > 0) settings.inlineImageHeightEms = height;
  return settings;
}

/** Exact statements to change. Ambiguous or unrecognised values are never overwritten. */
export function changeSolidOsDetails(
  data: Store,
  channel: string,
  actor: string,
  changes: SolidOsChanges,
) {
  const delta = new Store();
  const remove = new Store();
  for (const claim of [`${NS.DC}author`, `${NS.DCT}creator`])
    if (propertyCount(data, channel, claim) && singleRef(data, channel, claim) !== actor)
      throw new ChatModelError("not-author");
  const replace = (id: string, predicate: string, recognised: boolean) => {
    if (!propertyCount(data, id, predicate)) return;
    if (!recognised) throw new ChatModelError("invalid-input");
    remove.addQuads(data.getQuads(id, predicate, null, DataFactory.defaultGraph()));
  };
  const subject = new ChatNode(channel, delta, DataFactory);
  if (changes.name !== undefined) {
    const name = text(changes.name.trim());
    const titles = [`${NS.DC}title`, `${NS.DCT}title`].filter((p) =>
      propertyCount(data, channel, p),
    );
    if (titles.length > 1 || name.length > 200) throw new ChatModelError("invalid-input");
    const predicate = titles[0] ?? `${NS.DC}title`;
    replace(channel, predicate, literal(data, channel, predicate, `${NS.XSD}string`) !== undefined);
    subject.setText(predicate, name);
  }
  const current = sharedSettings(data, channel);
  let id = preferenceNode(data, channel);
  for (const key of [...SOLID_OS_SWITCHES, HEIGHT] as const) {
    const value = changes[key];
    if (value === undefined) continue;
    if (!id) {
      if (propertyCount(data, channel, SHARED)) throw new ChatModelError("invalid-input");
      if (value === null) continue;
      id = `${channel.slice(0, channel.indexOf("#"))}#SharedPreferences-${crypto.randomUUID()}`;
      subject.setIri(SHARED, id);
    }
    const predicate = NS.SOLID + key;
    replace(id, predicate, current?.[key] !== undefined);
    if (value === null) continue;
    const prefs = new ChatNode(id, delta, DataFactory);
    if (key === HEIGHT) {
      if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1)
        throw new ChatModelError("invalid-input");
      OptionalAs.object(prefs, predicate, value, LiteralFrom.integer);
    } else {
      if (typeof value !== "boolean") throw new ChatModelError("invalid-input");
      // solid-ui 5.1.0 lib/preferences.js:210–212 recognises only "1" as true.
      OptionalAs.object(
        prefs,
        predicate,
        [`${NS.XSD}boolean`, value ? "1" : "0"],
        LiteralFrom.datatypeTuple,
      );
    }
  }
  return { delta, remove };
}
