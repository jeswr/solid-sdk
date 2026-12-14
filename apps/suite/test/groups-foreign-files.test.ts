// AUTHORED-BY Claude Opus 5.5

import { expect, it } from "vitest";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { foreignFiles, isForeignEntry, removeForeignFile } from "../src/shell/groups/foreign-files";

const folder = `${DEMO_ROOT}groups/`;

it("tells files others left in the groups folder from group, access and nested documents", () => {
  expect(isForeignEntry(folder, `${folder}photo.png`)).toBe(true);
  expect(isForeignEntry(folder, `${folder}stuff/`)).toBe(true);
  expect(isForeignEntry(folder, `${folder}a.ttl`)).toBe(false);
  expect(isForeignEntry(folder, `${folder}.acl`)).toBe(false);
  expect(isForeignEntry(folder, `${folder}photo.png.meta`)).toBe(false);
  expect(isForeignEntry(folder, `${folder}x.acr`)).toBe(false);
  expect(isForeignEntry(folder, `${folder}stuff/inner.png`)).toBe(false);
  expect(isForeignEntry(folder, folder)).toBe(false);
  expect(isForeignEntry(folder, `${DEMO_ROOT}drive/photo.png`)).toBe(false);
});

async function fixture() {
  const pod = createDemoPod({ root: DEMO_ROOT });
  const put = (url: string, body: string, type = "text/plain") =>
    pod.fetch(url, { method: "PUT", headers: { "content-type": type }, body });
  await put(`${folder}b-note.txt`, "planted");
  await put(`${folder}a-photo.png`, "png", "image/png");
  await put(`${folder}group.ttl`, "", "text/turtle");
  await put(`${folder}nested/inner.txt`, "nested");
  const session = { storageUrl: DEMO_ROOT, fetch: pod.fetch, webId: DEMO_WEBID };
  return { pod, session };
}

it("lists only the folder's own foreign entries, sorted, and removes one at a time", async () => {
  const { pod, session } = await fixture();
  expect(await foreignFiles(session, folder)).toEqual([
    `${folder}a-photo.png`,
    `${folder}b-note.txt`,
    `${folder}nested/`,
  ]);
  await removeForeignFile(session, folder, `${folder}b-note.txt`);
  expect(pod.has(`${folder}b-note.txt`)).toBe(false);
  expect(pod.has(`${folder}group.ttl`)).toBe(true);
  expect(await foreignFiles(session, folder)).toEqual([`${folder}a-photo.png`, `${folder}nested/`]);
});

it("never removes a group document or anything outside the folder", async () => {
  const { pod, session } = await fixture();
  await expect(removeForeignFile(session, folder, `${folder}group.ttl`)).rejects.toThrow(
    "Only other files in the groups folder",
  );
  await expect(removeForeignFile(session, folder, `${DEMO_ROOT}profile/card`)).rejects.toThrow(
    "Only other files in the groups folder",
  );
  expect(pod.has(`${folder}group.ttl`)).toBe(true);
});

it("refuses to remove an entry without a validator", async () => {
  const { pod, session } = await fixture();
  const noEtag: typeof fetch = async (input, init) => {
    const response = await pod.fetch(input, init);
    if ((init?.method ?? "GET") !== "HEAD") return response;
    const headers = new Headers(response.headers);
    headers.delete("etag");
    return new Response(null, { status: response.status, headers });
  };
  await expect(
    removeForeignFile({ ...session, fetch: noEtag }, folder, `${folder}a-photo.png`),
  ).rejects.toThrow("could not be removed safely");
  expect(pod.has(`${folder}a-photo.png`)).toBe(true);
});
