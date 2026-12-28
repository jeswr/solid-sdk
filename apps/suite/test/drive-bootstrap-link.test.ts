// AUTHORED-BY Claude Opus 5.6
/** Drive's first writes on a server that names an access document only when a file is read. */
import { expect, it } from "vitest";
import { driveBootstrapFetch } from "../src/apps/drive/lib/client/bootstrap";
import { ROOT, wacPod } from "./drive-wac-pod";

const FILE = `${ROOT}drive/public/placeholder`;

/** Community Solid Server's answer to a PUT has no Link to the access document. */
async function server(changesAtOnce = false) {
  const pod = await wacPod();
  pod.after(async (url, method, response) => {
    if (url !== FILE || method !== "PUT" || !response.ok) return response;
    if (changesAtOnce)
      await pod.pod.fetch(FILE, {
        method: "PUT",
        headers: {
          "content-type": "text/plain",
          "if-match": response.headers.get("etag") as string,
        },
        body: "somebody else's",
      });
    const headers = new Headers(response.headers);
    headers.delete("link");
    return new Response(null, { status: response.status, headers });
  });
  const http = driveBootstrapFetch(pod.fetch, ROOT);
  const put = (body: string, etag: string | null) =>
    http(FILE, {
      method: "PUT",
      headers: { "content-type": "text/plain", "if-match": etag as string },
      body,
    });
  const stored = async () => (await pod.pod.fetch(FILE)).text();
  return { http, put, stored };
}

// "Can't open your Drive": the second write was refused, because the answer to the first didn't
// name the access document and that was taken to mean that there is none.
it("writes twice in a row", async () => {
  const { http, put, stored } = await server();
  const second = await put("two", (await http(FILE)).headers.get("etag"));
  expect(second.ok).toBe(true);
  expect((await put("three", second.headers.get("etag"))).ok).toBe(true);
  expect(await stored()).toBe("three");
});

it("writes nothing over a version that somebody else made in between", async () => {
  const { http, put, stored } = await server(true);
  const second = await put("two", (await http(FILE)).headers.get("etag"));
  await expect(put("three", second.headers.get("etag"))).rejects.toThrow();
  expect(await stored()).toBe("somebody else's");
});
