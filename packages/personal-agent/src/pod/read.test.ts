// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { listContainer } from "./read.js";

const FOLDER = "https://pod.example/agent/proposals/";
const contains = "<http://www.w3.org/ns/ldp#contains>";
const answering =
  (body: string | null, url = "") =>
  async () => {
    const response = new Response(body, {
      status: body === null ? 404 : 200,
      headers: { "content-type": "text/turtle" },
    });
    Object.defineProperty(response, "url", { value: url });
    return response;
  };

describe("listContainer", () => {
  it("returns only the members stated of the container itself", async () => {
    const body = `<#note> ${contains} <other>. <> ${contains} <a>, <b/>, <../elsewhere>.`;
    const children = await listContainer(answering(body), FOLDER);
    expect(children.sort()).toEqual([`${FOLDER}a`, `${FOLDER}b/`]);
  });

  it("reads the listing of the address a redirect ended at", async () => {
    const children = await listContainer(
      answering(`<> ${contains} <a>.`, FOLDER),
      FOLDER.slice(0, -1),
    );
    expect(children).toEqual([`${FOLDER}a`]);
  });

  it("lists a container that does not exist yet as empty", async () => {
    expect(await listContainer(answering(null), FOLDER)).toEqual([]);
  });
});
