// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { Parser, Store } from "n3";
import { describe, expect, it } from "vitest";
import { currentProfileJobs } from "./contacts.js";

const baseIRI = "https://pod.example/alice/profile/card";
const jobs = (text: string) => {
  const body = `@prefix : <#>. @prefix schema: <http://schema.org/>.
    @prefix org: <http://www.w3.org/ns/org#>.
    @prefix solid: <http://www.w3.org/ns/solid/terms#>.
    @prefix vcard: <http://www.w3.org/2006/vcard/ns#>.
    ${text}`;
  return currentProfileJobs(`${baseIRI}#me`, new Store(new Parser({ baseIRI }).parse(body)));
};

describe("Jobs on a SolidOS WebID", () => {
  it("reads a profile-pane 4.1.0 Resume entry on the person it names", () => {
    const result = jobs(`
      :id1798675620882 a solid:CurrentRole; schema:description "Tide surveys.";
        schema:startDate "2023-05-01"^^<http://www.w3.org/2001/XMLSchema#date>;
        vcard:role "Surveyor"; org:member :me; org:organization :id1798675620883.
      :id1798675620883 a schema:Corporation, vcard:Organization;
        schema:name "West Coast Maps"; schema:uri "https://maps.example.invalid/"; org:location "Bath".
      :other a solid:CurrentRole; org:member :bob; vcard:role "Electrician".
    `);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      membership: { value: `${baseIRI}#id1798675620882` },
      organization: { value: `${baseIRI}#id1798675620883` },
      title: "Surveyor",
      role: "Surveyor",
      organizationName: "West Coast Maps",
    });
  });

  it("keeps education, past and future posts, groups and other graphs out of the current job", () => {
    expect(
      jobs(`
      :study a schema:EducationalOccupationalCredential; org:member :me; vcard:role "Student".
      :old org:member :me; vcard:role "Clerk"; schema:endDate "1998-05-02".
      :gone a solid:PastRole; org:member :me; vcard:role "Captain".
      :next a solid:FutureRole; org:member :me; vcard:role "Assistant".
      :friends org:member :me.
      :private { :x a solid:CurrentRole; org:member :me; vcard:role "Director". }
    `),
    ).toEqual([]);
  });

  it("uses an occupation label and the public organisation name when present", () => {
    expect(
      jobs(`
      [] org:member :me; vcard:role "Coastal"; org:role [schema:name "Surveyor"];
         org:organization [ solid:publicId :org; schema:name "Other name" ].
      :org schema:name "Public name".
    `)[0],
    ).toMatchObject({
      title: "Surveyor - Coastal",
      role: "Coastal",
      organizationName: "Public name",
    });
  });

  it("reads more than one current role and ignores unrelated values", () => {
    const results = jobs(`
      :role org:member :me; org:role [ schema:name "Director" ]; org:organization "name".
      :new a solid:CurrentRole; org:member :me; org:organization [schema:name :x, "West Coast Maps"@en].
      :me vcard:role "Other"; vcard:organization-name "Earlier".
    `);
    expect(results).toHaveLength(2);
    expect(results[0]?.title).toBe("Director");
    expect(results[1]?.title).toBeUndefined();
    expect(results[1]?.organizationName).toBe("West Coast Maps");
  });
});

it("only accepts IRI classes and text labels on a job", () => {
  expect(
    jobs(`
    :label org:member :me; vcard:role 35.
    :typo org:member :me; a "http://www.w3.org/ns/solid/terms#CurrentRole".
  `),
  ).toEqual([]);
});
