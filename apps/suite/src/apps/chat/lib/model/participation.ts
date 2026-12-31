// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, type Store } from "n3";
import { ChatNode, NS, readRefs, readText, singleDate, singleRef } from "./rdf";

const PARTICIPATION = `${NS.WF}participation`;
const PERSON = `${NS.WF}participant`;
const START = "http://www.w3.org/2002/12/cal/ical#dtstart";
const COLOUR = "http://www.w3.org/ns/ui#backgroundColor";

/** A record of someone's visit in SolidOS. It says nothing about their access. */
export interface Participation {
  webId: string;
  colour?: string;
  since?: string;
}

/** solid-ui 5.1.0 lib/participation.ts:36–75. Only the first visit per person. */
export function participants(index: string, dataset: DatasetCore): Participation[] {
  const people = new Map<string, Participation>();
  for (const id of readRefs(dataset, `${index}#this`, PARTICIPATION)) {
    if (!id.startsWith(`${index}#`)) continue;
    const webId = singleRef(dataset, id, PERSON);
    if (!webId) continue;
    const since = singleDate(dataset, id, START);
    const colour = readText(dataset, id, COLOUR);
    const previous = people.get(webId);
    if (previous && (!since || (previous.since && previous.since <= since))) continue;
    people.set(webId, {
      webId,
      ...(since && { since }),
      ...(colour && /^#[\da-f]{6}$/i.test(colour) && { colour }),
    });
  }
  return [...people.values()].sort((a, b) => (a.since ?? "9999").localeCompare(b.since ?? "9999"));
}

/** solid-ui 5.1.0 lib/participation.ts:166–178 and lib/pad.ts:49–59. */
export function addParticipation(index: string, delta: Store, webId: string, at: Date): void {
  const id = `${index}#id${crypto.randomUUID()}`;
  new ChatNode(`${index}#this`, delta, DataFactory).refs(PARTICIPATION).add(id);
  const record = new ChatNode(id, delta, DataFactory);
  record.setIri(PERSON, webId);
  record.setDate(START, at);
  let hash = 0;
  for (let i = 0; i < webId.length; i++) hash = (Math.imul(hash, 31) + webId.charCodeAt(i)) | 0;
  record.setText(COLOUR, `#${((hash & 0xffffff) | 0xc0c0c0).toString(16)}`);
}
