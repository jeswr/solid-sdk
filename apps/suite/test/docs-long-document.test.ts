// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { DocsStore } from "../src/apps/docs/lib/model";
import { checkCompanionLinks } from "../src/apps/docs/lib/sharing/document-sharing";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const root = "https://pod.example/";
const webId = `${root}profile/card#me`;

// A document whose text passed 1 MB was saved without a word, then never opened again and left the
// list: reading stopped at the usual limit for one literal.
it("opens, lists, saves and shares a very long document", async () => {
  const pod = createDemoPod({ root });
  const put = (url: string, body: string) =>
    pod.fetch(url, { method: "PUT", headers: { "Content-Type": "text/turtle" }, body });
  await put(webId.split("#")[0] as string, `<${webId}> a <http://xmlns.com/foaf/0.1/Person>.`);
  await put(
    `${root}.acl`,
    `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
     <#owner> a acl:Authorization; acl:agent <${webId}>; acl:accessTo <${root}>;
       acl:default <${root}>; acl:mode acl:Read, acl:Write, acl:Control.`,
  );
  const store = new DocsStore(root, webId, pod.fetch);
  const body = `<p>${"The ferry left the harbour on time. ".repeat(60_000)}</p>`;
  const made = await store.create({ title: "Yearly report", body });
  expect((await store.read(made.url))?.data.body).toBe(body);
  const next = { body: `${body}<p>The end.</p>`, format: made.data.format };
  const saved = await store.save(made, next, { regenerate: () => next });
  expect((await store.read(saved.url))?.data.body).toBe(`${body}<p>The end.</p>`);
  expect((await store.list()).map(({ title }) => title)).toEqual(["Yearly report"]);
  await expect(
    checkCompanionLinks(
      { fetch: pod.fetch, webId, storageUrl: root },
      made.url,
      made.url.replace(/\.ttl$/u, "/"),
    ),
  ).resolves.toBe(true);
});
