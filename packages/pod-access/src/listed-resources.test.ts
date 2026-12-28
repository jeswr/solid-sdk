// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { Container, Resource } from "@solid/object";
import { DataFactory, Store } from "n3";
import { expect, it } from "vitest";
import { listedResources } from "./index.js";

it("lists named members inside the selected folder, keeping their typed metadata", () => {
  const root = "https://pod.example/files/";
  const dataset = new Store();
  const other = new Container("https://pod.example/", dataset, DataFactory);
  const child = new Resource(`${root}child`, dataset, DataFactory);
  other.contains.add(new Resource(`${root}unrelated`, dataset, DataFactory));
  expect(listedResources(dataset, root)).toEqual([]);
  const folder = new Container(root, dataset, DataFactory);
  folder.contains.add(folder);
  folder.contains.add(other);
  folder.contains.add(new Resource(DataFactory.blankNode(), dataset, DataFactory));
  folder.contains.add(child);
  const members = listedResources(dataset, root);
  expect(members.map((member) => member.id)).toEqual([child.id]);
  expect(members[0]?.name).toBe("child");
});
