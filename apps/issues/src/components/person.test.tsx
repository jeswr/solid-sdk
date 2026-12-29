// @vitest-environment jsdom
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { personSubject, serializePerson } from "@jeswr/solid-task-model/contacts";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { getPerson } from "@/lib/people";
import { PersonChip } from "./person";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function profile(turtle: string) {
  return vi.fn(async () => new Response(turtle, { headers: { "content-type": "text/turtle" } }));
}

it("shows the DAV organization on a contact chip with one shared profile request", async () => {
  const url = "https://pod.example/contacts/ada.ttl";
  const fetchProfile = profile(await serializePerson(url, {
    name: "Ada Lovelace", organization: "Engine Co.", note: "Private note",
  }));
  vi.stubGlobal("fetch", fetchProfile);
  render(<PersonChip webId={personSubject(url)} />);
  expect(await screen.findByText("Ada Lovelace")).toBeTruthy();
  expect(screen.getByText("Engine Co.")).toBeTruthy();
  expect(screen.queryByText("Private note")).toBeNull();
  expect(fetchProfile).toHaveBeenCalledTimes(1);
});

it("uses only the requested WebID and omits missing organizations", async () => {
  const webId = "https://bob.example/card#me";
  vi.stubGlobal("fetch", profile(`
    @prefix v: <http://www.w3.org/2006/vcard/ns#>.
    @prefix foaf: <http://xmlns.com/foaf/0.1/>.
    <#other> a foaf:Person; v:fn "Other"; v:organization-name "Other company".
    <${webId}> a foaf:Person; foaf:name "Bob".`));
  const { container } = render(<PersonChip webId={webId} />);
  expect(await screen.findByText("Bob")).toBeTruthy();
  expect(container.textContent).not.toContain("Other company");
  expect(container.querySelector(".text-muted-foreground")).toBeNull();
  expect((await getPerson(webId)).organization).toBeUndefined();
});

it("keeps the name and photo when a profile has an invalid organization", async () => {
  const webId = "https://grace.example/card#me";
  const person = await getPerson(webId, profile(`
    @prefix v: <http://www.w3.org/2006/vcard/ns#>.
    <${webId}> v:fn "Grace"; v:organization-name <https://invalid.example/>;
      v:hasPhoto <https://grace.example/photo.jpg>.`));
  expect(person).toMatchObject({ name: "Grace", avatarUrl: "https://grace.example/photo.jpg" });
  expect(person.organization).toBeUndefined();
});

it.each([
  ["http://example.org/photo", "http://example.org/photo"],
  ["data:image/png,invalid", undefined],
])("handles a legacy literal photo on a card with a blank organization (%s)", async (value, expected) => {
  const webId = `https://photo.example/${expected ? "old" : "invalid"}#me`;
  const person = await getPerson(webId, profile(`
    @prefix v: <http://www.w3.org/2006/vcard/ns#>.
    <${webId}> v:fn "Ada"; v:organization-name " "; v:hasPhoto "${value}".`));
  expect(person.name).toBe("Ada");
  expect(person.organization).toBeUndefined();
  expect(person.avatarUrl).toBe(expected);
});
