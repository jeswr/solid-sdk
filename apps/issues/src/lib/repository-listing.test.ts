// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { serialize } from "@jeswr/pod-access";
import { Container, Resource } from "@solid/object";
import { DataFactory, Store } from "n3";
import { expect, it } from "vitest";
import { Repository } from "./repository";

const POD = "http://localhost:3000/alice/";
const TRACKER = `${POD}issue-tracker/tracker.ttl`;
const CONTAINER = `${POD}issue-tracker/issues/`;

it("lists only issues belonging to the requested folder", async () => {
  const dataset = new Store();
  const folder = new Container(CONTAINER, dataset, DataFactory);
  const issue = `${CONTAINER}open.ttl`;
  new Container(POD, dataset, DataFactory).contains.add(
    new Resource(`${CONTAINER}other.ttl`, dataset, DataFactory),
  );
  folder.contains.add(new Resource(issue, dataset, DataFactory));
  folder.contains.add(new Resource(`${POD}outside.ttl`, dataset, DataFactory));
  const repo = new Repository(TRACKER, async () => new Response(await serialize(dataset), {
    headers: { "content-type": "text/turtle" },
  }));
  expect(await repo.memberUrls()).toEqual([issue]);
});
