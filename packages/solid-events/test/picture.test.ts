// AUTHORED-BY Claude Opus 5.6
// A picture that an event keeps in its own document.
import { createRequire } from "node:module";
import { parseRdf } from "@jeswr/fetch-rdf";
import type { DataFactory } from "@rdfjs/types";
import { beforeEach, expect, it, vi } from "vitest";
import { type EventData, entities, sameEvent } from "../src/index.js";
import { buildEvent, parseEvent } from "../src/picture.js";
import { eventData, open, ROOT } from "./harness.js";

vi.mock("@jeswr/storage-client", async (original) => ({
  ...(await original<typeof import("@jeswr/storage-client")>()),
  createPodClient: vi.fn(),
}));
vi.mock("@jeswr/ldp-container", () => ({ readContainerMembers: vi.fn() }));
vi.mock("@jeswr/pod-type-index", () => ({ createTypeIndex: vi.fn() }));
beforeEach(() => vi.clearAllMocks());

const factory: DataFactory = createRequire(import.meta.resolve("@jeswr/model-runtime"))(
  "n3",
).DataFactory;
const url = `${ROOT}events/supper/index.ttl`;
const PICTURE = "data:image/webp;base64,UklGRg==";
const OTHER = "data:image/jpeg;base64,/9j/4A==";
const data = (patch: Partial<EventData> = {}): EventData => ({ ...eventData(), ...patch });

it("keeps the picture in the event's document, through publishing, edits and stopping", async () => {
  const pod = await open("wac", { factory });
  const made = await pod.repository.create(data({ image: PICTURE }), [], "supper");
  expect(made.image).toBe(PICTURE);
  const body = (await (await pod.storage.read(url)).text()) ?? "";
  expect(body).toContain("ImageObject");
  // Nothing else is stored for it, so there is nothing else to share or to take back.
  expect((await pod.repository.read(url)).image).toBe(PICTURE);
  const { url: _url, etag: _etag, ...details } = made;
  const edited = await pod.repository.update(made, { ...details, name: "Late supper" });
  expect(edited).toMatchObject({ name: "Late supper", image: PICTURE });
  const draft = await pod.repository.unshare(edited);
  expect(draft).toMatchObject({ publication: "draft", image: PICTURE });
  const { image: _image, ...plain } = details;
  const without = await pod.repository.update(draft, { ...plain, publication: "draft" });
  expect(without.image).toBeUndefined();
  expect(await (await pod.storage.read(url)).text()).not.toContain("ImageObject");
});
it("tells two events apart by their pictures", () => {
  expect(sameEvent(data({ image: PICTURE }), data({ image: PICTURE }))).toBe(true);
  expect(sameEvent(data({ image: PICTURE }), data({ image: OTHER }))).toBe(false);
});
it("needs a data factory to write one", () => {
  expect(() => buildEvent(url, data({ image: PICTURE }))).toThrow("RDF data factory");
  expect(parseEvent(url, buildEvent(url, data()))?.image).toBeUndefined();
});
it("leaves out a picture that isn't there, isn't a picture or belongs to something else", async () => {
  const stored = async (extra: string) => {
    const body = await entities.Event.storeToTurtle(
      entities.Event.build(url, data({ image: `${url}#picture` })),
    );
    return parseEvent(url, await parseRdf(`${body}\n${extra}`, "text/turtle", { baseIRI: url }));
  };
  const content = "<https://schema.org/contentUrl>";
  for (const extra of [
    "",
    `<#picture> ${content} "${PICTURE}".`,
    `<#picture> ${content} <data:image/svg+xml;base64,PHN2Zz4=>.`,
    `<#picture> ${content} <https://images.example/seen.gif>.`,
    `<#other> ${content} <${PICTURE}>.`,
    `<#picture> <https://schema.org/url> <${PICTURE}>.`,
  ]) {
    const event = await stored(extra);
    expect(event?.name).toBe(data().name);
    expect(event?.image).toBeUndefined();
  }
  expect((await stored(`<#picture> ${content} <${PICTURE}>.`))?.image).toBe(PICTURE);
});
