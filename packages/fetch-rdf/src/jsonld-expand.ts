// AUTHORED-BY Codex GPT-6.1-Sol
// biome-ignore-all lint/suspicious/noExplicitAny: JSON-LD object shapes depend on their keyword entries.

import type { IJsonLdContextNormalizedRaw, JsonLdContext } from "jsonld-context-parser";
import { ContextParser, JsonLdContextNormalized } from "jsonld-context-parser";
import { boundContextWork, workClock } from "./context-work.js";
import { parseDocumentLoader } from "./document-loader.js";
import type { ParseRdfOptions } from "./types.js";

// Maps have no inherited terms, including when the input names a prototype property.
export type Node = { [key: string]: any };
export const map = (): Node => Object.create(null);
export const array = (value: any): any[] =>
  value === null || value === undefined ? [] : Array.isArray(value) ? value : [value];
export const object = (value: any): value is Node =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const keywords = new Set(
  "@base @container @context @direction @graph @id @import @included @index @json @language @list @nest @none @prefix @propagate @protected @reverse @set @type @value @version @vocab".split(
    " ",
  ),
);
const add = (node: Node, key: string, value: any) => {
  node[key] ??= [];
  const values = node[key];
  for (const item of array(value)) values.push(item);
};
type Context = { raw: Node; previous?: Context };
// The context library assigns into ordinary objects. Escape just prototype names at its boundary.
const encoded = (key: string) =>
  Object.hasOwn(Object.prototype, key) || key.startsWith("\0") ? `\0${key}` : key;
const encode = (value: any): any => {
  if (typeof value === "string") {
    const colon = value.indexOf(":");
    return colon < 0 ? encoded(value) : encoded(value.slice(0, colon)) + value.slice(colon);
  }
  if (Array.isArray(value)) return value.map(encode);
  if (!object(value)) return value;
  const result = map();
  for (const key of Object.keys(value)) result[encoded(key)] = encode(value[key]);
  return result;
};
const decode = (raw: any): any => {
  if (typeof raw === "string") return raw.startsWith("\0") ? raw.slice(1) : raw;
  if (Array.isArray(raw)) return raw.map(decode);
  if (!object(raw)) return raw;
  const result = map();
  for (const key of Object.keys(raw))
    result[key.startsWith("\0") ? key.slice(1) : key] = decode(raw[key]);
  return result;
};

export async function expandJsonLd(
  input: unknown,
  options: ParseRdfOptions,
  signal: AbortSignal,
  tick = workClock(signal),
  terms?: { reserve: (id: string) => unknown; literal: (node: Node) => unknown },
): Promise<Node[]> {
  let failure: unknown;
  const fail = (error: unknown) => {
    failure ??= error;
  };
  const parser = new ContextParser({
    documentLoader: parseDocumentLoader(options, signal, fail),
    redirectSchemaOrgHttps: false,
    remoteContextsDepthLimit: Number.MAX_SAFE_INTEGER,
  });
  // §4.2.2 step 4: the library validates this keyword after converting its container to a hash.
  const expandTerms = parser.expandPrefixedTerms.bind(parser);
  parser.expandPrefixedTerms = (context, option, keys) => {
    const type = context.getContextRaw()["@type"] as Node | undefined;
    const container = type?.["@container"];
    const fix =
      object(container) &&
      Object.keys(container).join() === "@set" &&
      Object.keys(type ?? {}).every((k) => k === "@container" || k === "@protected");
    if (fix) (type as Node)["@container"] = "@set";
    try {
      expandTerms(context, option, keys);
    } finally {
      if (fix) (type as Node)["@container"] = container;
    }
  };
  const validate = parser.validate.bind(parser);
  parser.validate = (raw, settings) => {
    // §4.1.2: these controls do not permit null or other versions.
    if (Object.hasOwn(raw, "@version") && raw["@version"] !== 1.1)
      throw new Error("Invalid @version value");
    if (Object.hasOwn(raw, "@propagate") && typeof raw["@propagate"] !== "boolean")
      throw new Error("Invalid @propagate value");
    validate(raw, settings);
  };
  boundContextWork(parser, options, signal, fail);
  const cache = new WeakMap<Context, Map<string, WeakMap<Context, Promise<Context>>>>();
  const context = async (
    parent: Context,
    local: any,
    propagate = true,
    override = false,
  ): Promise<Context> => {
    // §4.1.2: remember the context before a non-propagating context is applied.
    if (Array.isArray(local))
      await Promise.all(
        local
          .filter((e) => typeof e === "string")
          .map((e) => parser.load(parser.normalizeContextIri(e, options.baseIRI))),
      );
    let result = parent;
    for (const entry of Array.isArray(local) ? local : [local]) {
      const raw = decode(
        (
          await parser.parse(encode(entry) as JsonLdContext, {
            parentContext: encode(result.raw) as IJsonLdContextNormalizedRaw,
            baseIRI: options.baseIRI,
            processingMode: 1.1,
            normalizeLanguageTags: true,
            ignoreProtection: override,
          })
        ).getContextRaw(),
      );
      const propagates =
        object(entry) && Object.hasOwn(entry, "@propagate") ? entry["@propagate"] : propagate;
      result = { raw, previous: !propagates ? (result.previous ?? result) : result.previous };
    }
    return result;
  };
  const scoped = (
    parent: Context,
    term: string,
    source: Context,
    type = false,
  ): Promise<Context> => {
    let entries = cache.get(parent);
    if (!entries) {
      entries = new Map();
      cache.set(parent, entries);
    }
    const key = `${type ? "t" : "p"}${term}`;
    // Reverting can expose two different definitions of the same term under one parent.
    let definitions = entries.get(key);
    if (!definitions) {
      definitions = new WeakMap();
      entries.set(key, definitions);
    }
    let result = definitions.get(source);
    if (!result) {
      result = context(parent, source.raw[term]["@context"], !type, !type);
      definitions.set(source, result);
    }
    return result;
  };
  const take = (iri: any) => {
    if (typeof iri === "string" && !iri.startsWith("@")) terms?.reserve(iri);
    return iri;
  };
  // §5.2.2: use null-prototype term maps for all IRI expansion lookups.
  const iri = (ctx: Context, value: string, vocab = true, relative = false): any => {
    if (keywords.has(value)) return take(value);
    if (/^@[a-z]+$/i.test(value)) return null;
    const def = ctx.raw[value];
    const mapping = object(def) ? def["@id"] : def;
    if (vocab && typeof mapping === "string" && keywords.has(mapping)) return mapping;
    if (vocab && Object.hasOwn(ctx.raw, value) && !(object(def) && !Object.hasOwn(def, "@id")))
      return take(mapping ?? null);
    const colon = value.indexOf(":");
    if (colon > 0) {
      const prefix = value.slice(0, colon),
        suffix = value.slice(colon + 1);
      if (prefix === "_" || suffix.startsWith("//")) return take(value);
      const def = ctx.raw[prefix];
      const base = object(def) ? def["@id"] : def;
      if (base && (object(def) ? def["@prefix"] : /[:/?#[\]@]$/.test(base)))
        return take(base + suffix);
      return take(value);
    }
    if (vocab && ctx.raw["@vocab"] != null) return take(ctx.raw["@vocab"] + value);
    if (relative)
      return take(
        new JsonLdContextNormalized({ "@base": ctx.raw["@base"] }).expandTerm(value, false),
      );
    return take(value);
  };
  const value = (ctx: Context, property: string, val: any): Node => {
    // §5.3.2: scalar coercion precedes the ordinary value object rules.
    const def = ctx.raw[property];
    const type = object(def)
      ? (def["@type"] ?? (def["@container"]?.["@type"] ? "@id" : undefined))
      : undefined;
    if (typeof val === "string" && (type === "@id" || type === "@vocab"))
      return { "@id": iri(ctx, val, type === "@vocab", true) };
    const out: Node = { "@value": val };
    if (type && !["@id", "@vocab", "@none"].includes(type)) out["@type"] = type;
    else if (typeof val === "string") {
      for (const key of ["@language", "@direction"]) {
        const setting = object(def) && Object.hasOwn(def, key) ? def[key] : ctx.raw[key];
        if (setting != null) out[key] = setting;
      }
    }
    terms?.literal(out);
    return out;
  };
  const expand = async (
    ctx: Context,
    property: string | null,
    element: any,
    fromMap = false,
  ): Promise<any> => {
    const pause = tick();
    if (pause) await pause;
    if (element === null) return null;
    const propertyScope =
      property !== null &&
      object(ctx.raw[property]) &&
      Object.hasOwn(ctx.raw[property], "@context");
    const scopeSource = ctx; // Step 3 reads the definition before step 7 can revert it.
    // §5.1.2 steps 4–6: arrays retain the active context and the from-map flag.
    if (Array.isArray(element)) {
      const out: any[] = [];
      for (const item of element) {
        let expanded = await expand(ctx, property, item, fromMap);
        if (ctx.raw[property ?? ""]?.["@container"]?.["@list"] && Array.isArray(expanded))
          expanded = { "@list": expanded };
        for (const member of array(expanded)) out.push(member);
      }
      return out;
    }
    if (!object(element)) {
      if (property === null || property === "@graph") return null;
      if (propertyScope) ctx = await scoped(ctx, property, scopeSource);
      return value(ctx, property, element);
    }
    // §5.1.2 steps 7–12: revert, then property scope, local context, and sorted type scopes.
    if (ctx.previous && !fromMap) {
      const keys = Object.keys(element);
      if (
        !keys.some((k) => iri(ctx, k) === "@value") &&
        !(keys.length === 1 && iri(ctx, keys[0] as string) === "@id")
      ) {
        ctx = ctx.previous;
      }
    }
    if (propertyScope) ctx = await scoped(ctx, property as string, scopeSource);
    if (Object.hasOwn(element, "@context")) ctx = await context(ctx, element["@context"]);
    const typeContext = ctx;
    const typeKeys = Object.keys(element)
      .filter((k) => iri(ctx, k) === "@type")
      .sort();
    for (const key of typeKeys)
      for (const term of array(element[key]).slice().sort()) {
        if (
          typeof term === "string" &&
          object(typeContext.raw[term]) &&
          Object.hasOwn(typeContext.raw[term], "@context")
        )
          ctx = await scoped(ctx, term, typeContext, true);
      }
    const types = array(element[typeKeys[0] ?? ""]);
    const inputType = typeof types.at(-1) === "string" ? iri(typeContext, types.at(-1)) : null;
    const out = map();
    const properties = async (el: Node): Promise<void> => {
      const nests: string[] = [];
      // §5.1.2 step 13: preserve input order when ordered is false.
      for (const key of Object.keys(el)) {
        const pause = tick();
        if (pause) await pause;
        if (key === "@context") continue;
        const val = el[key];
        const prop = iri(ctx, key);
        if (!prop || (!prop.includes(":") && !keywords.has(prop))) continue;
        if (keywords.has(prop)) {
          if (property === "@reverse") throw new Error("Invalid @reverse property map");
          if (Object.hasOwn(out, prop) && prop !== "@type" && prop !== "@included")
            throw new Error("Colliding JSON-LD keywords");
          let ev: any;
          switch (prop) {
            case "@id":
              if (typeof val !== "string") throw new Error("Invalid @id value");
              ev = iri(ctx, val, false, true);
              break;
            case "@type":
              if (!array(val).every((v) => typeof v === "string") || val === null)
                throw new Error("Invalid @type value");
              ev = array(val).map((v) => iri(typeContext, v, true, true));
              if (out[prop]) ev = [...out[prop], ...ev];
              break;
            case "@graph":
              ev = array(await expand(ctx, "@graph", val));
              break;
            case "@included":
              ev = array(await expand(ctx, null, val));
              if (ev.some((v: Node) => "@value" in v || "@list" in v))
                throw new Error("Invalid @included value");
              if (out[prop]) ev = [...out[prop], ...ev];
              break;
            case "@value":
              if (inputType !== "@json" && typeof val === "object" && val !== null)
                throw new Error("Invalid @value value");
              ev = val;
              break;
            case "@language":
            case "@index":
              if (typeof val !== "string") throw new Error(`Invalid ${prop} value`);
              ev = prop === "@language" ? val.toLowerCase() : val;
              break;
            case "@direction":
              if (val !== null && val !== "ltr" && val !== "rtl")
                throw new Error("Invalid @direction value");
              ev = val;
              break;
            case "@list":
              if (property === null || property === "@graph") continue;
              ev = array(await expand(ctx, property, val));
              break;
            case "@set":
              ev = await expand(ctx, property, val);
              break;
            case "@reverse": {
              if (!object(val)) throw new Error("Invalid @reverse value");
              const reversed = await expand(ctx, "@reverse", val);
              for (const p of Object.keys(reversed ?? {})) {
                if (p === "@reverse")
                  for (const k of Object.keys(reversed[p])) add(out, k, reversed[p][k]);
                else {
                  if (reversed[p].some((v: Node) => "@value" in v || "@list" in v))
                    throw new Error("Invalid @reverse property value");
                  out["@reverse"] ??= map();
                  add(out["@reverse"], p, reversed[p]);
                }
              }
              continue;
            }
            case "@nest":
              nests.push(key);
              continue;
            default:
              continue;
          }
          out[prop] = ev;
          continue;
        }
        const def = ctx.raw[key];
        const containers = object(def) ? (def["@container"] ?? map()) : map();
        let ev: any;
        if (def?.["@type"] === "@json") {
          ev = { "@value": val, "@type": "@json" };
          terms?.literal(ev);
        } else if (containers["@language"] && object(val)) {
          ev = [];
          for (const lang of Object.keys(val))
            for (const item of array(val[lang])) {
              if (item === null) continue;
              if (typeof item !== "string") throw new Error("Invalid language map value");
              const v: Node = { "@value": item };
              if (iri(ctx, lang) !== "@none") v["@language"] = lang.toLowerCase();
              // Keep the previous reader's rule: only the term sets a language map's direction.
              const dir = def["@direction"];
              if (dir != null) v["@direction"] = dir;
              terms?.literal(v);
              ev.push(v);
            }
        } else if (
          (containers["@index"] || containers["@id"] || containers["@type"]) &&
          object(val)
        ) {
          ev = [];
          const indexKey = def["@index"] ?? "@index";
          for (const index of Object.keys(val)) {
            let mapContext = containers["@type"] ? (ctx.previous ?? ctx) : ctx;
            if (
              containers["@type"] &&
              object((ctx.previous ?? ctx).raw[index]) &&
              Object.hasOwn((ctx.previous ?? ctx).raw[index], "@context")
            )
              mapContext = await scoped(ctx.previous ?? ctx, index, ctx.previous ?? ctx, true);
            const expandedIndex = iri(mapContext, index);
            for (let item of array(await expand(mapContext, key, array(val[index]), true))) {
              if (
                containers["@graph"] &&
                !(
                  "@graph" in item &&
                  Object.keys(item).every((k) => ["@graph", "@id", "@index"].includes(k))
                )
              )
                item = { "@graph": [item] };
              if (containers["@index"] && indexKey !== "@index" && index !== "@none") {
                const p = iri(ctx, indexKey);
                item[p] = [value(ctx, indexKey, index), ...array(item[p])];
                if ("@value" in item) throw new Error("Invalid value object with property index");
              } else if (containers["@index"] && !("@index" in item) && expandedIndex !== "@none")
                item["@index"] = index;
              else if (containers["@id"] && !("@id" in item) && expandedIndex !== "@none")
                item["@id"] = iri(ctx, index, false, true);
              else if (containers["@type"] && expandedIndex !== "@none")
                item["@type"] = [expandedIndex, ...array(item["@type"])];
              if (
                "@value" in item &&
                Object.keys(item).some(
                  (k) => !["@value", "@type", "@language", "@direction", "@index"].includes(k),
                )
              )
                throw new Error("Invalid value object in map");
              ev.push(item);
            }
          }
        } else ev = await expand(ctx, key, val);
        if (ev === null) continue;
        if (containers["@list"] && !Object.hasOwn(ev, "@list")) ev = { "@list": array(ev) };
        if (containers["@graph"] && !containers["@id"] && !containers["@index"])
          ev = array(ev).map((v) => ({ "@graph": array(v) }));
        if (def?.["@reverse"]) {
          if (array(ev).some((v) => "@value" in v || "@list" in v))
            throw new Error("Invalid @reverse property value");
          out["@reverse"] ??= map();
          add(out["@reverse"], prop, ev);
        } else add(out, prop, ev);
      }
      // §5.1.2 step 14: nests share the result and the active context.
      for (const key of nests)
        for (const nested of array(el[key])) {
          if (!object(nested) || Object.keys(nested).some((k) => iri(ctx, k) === "@value"))
            throw new Error("Invalid @nest value");
          await properties(nested);
        }
    };
    await properties(element);
    // §5.1.2 steps 15–19: validate value, list and set objects before dropping free values.
    if ("@value" in out) {
      if (
        Object.keys(out).some(
          (k) => !["@value", "@type", "@language", "@direction", "@index"].includes(k),
        ) ||
        ("@type" in out && ("@language" in out || "@direction" in out))
      )
        throw new Error("Invalid value object (@type, @language or @direction)");
      if ("@type" in out) {
        if (out["@type"].length !== 1) throw new Error("Invalid typed value");
        out["@type"] = out["@type"][0];
      }
      if (out["@type"] !== "@json") {
        if (out["@value"] === null) return null;
        if (typeof out["@value"] !== "string" && ("@language" in out || "@direction" in out))
          throw new Error("Invalid language or @direction value");
        if (out["@type"] && (!out["@type"].includes(":") || out["@type"].startsWith("_:")))
          throw new Error("Invalid typed value");
      }
    } else if ("@set" in out || "@list" in out) {
      if (
        Object.keys(out).some((k) => !["@set", "@list", "@index"].includes(k)) ||
        ("@set" in out && "@list" in out)
      )
        throw new Error("Invalid set or list object");
      if ("@set" in out) return out["@set"];
    }
    const keys = Object.keys(out);
    if (keys.length === 1 && keys[0] === "@language") return null;
    if (
      (property === null || property === "@graph") &&
      (keys.length === 0 ||
        "@value" in out ||
        "@list" in out ||
        (keys.length === 1 && "@id" in out))
    )
      return null;
    if ("@value" in out) terms?.literal(out);
    return out;
  };
  try {
    const raw = map();
    if (options.baseIRI !== undefined) raw["@base"] = options.baseIRI;
    return array(await expand({ raw }, null, input));
  } catch (cause) {
    throw failure ?? (cause instanceof TypeError ? new Error(cause.message, { cause }) : cause);
  }
}
