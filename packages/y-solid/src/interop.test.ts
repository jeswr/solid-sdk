// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { encodeLogBody } from "./header.js";
import { SolidPersistence } from "./provider.js";
import { makePod } from "./testPod.js";

const CONTAINER = "https://alice.pod/notes/my-doc/";

describe("v1 SolidPersistence reading a container shared with v2 writers", () => {
  it("strips JYU1/JYS1 headers and still rejects framed garbage", async () => {
    const pod = makePod(CONTAINER);
    const source = new Y.Doc();
    source.getText("t").insert(0, "from v2");
    const framed = encodeLogBody("snapshot", Y.encodeStateAsUpdate(source), 1, new Uint8Array(5));
    pod.store.set(`${CONTAINER}snapshot-0000000000001-aaaaaaaa.ysnap`, {
      body: framed,
      contentType: "application/octet-stream",
      etag: '"1"',
    });
    pod.store.set(`${CONTAINER}0000000000002-aaaaaaaa.yupdate`, {
      body: encodeLogBody("update", new Uint8Array([200, 200, 200]), 2, new Uint8Array(5)),
      contentType: "application/octet-stream",
      etag: '"2"',
    });
    const errors: Error[] = [];
    const provider = new SolidPersistence({
      doc: new Y.Doc(),
      container: CONTAINER,
      fetch: pod.fetchImpl,
    });
    provider.on("error", (error) => errors.push(error));
    await provider.whenSynced;
    expect(provider.doc.getText("t").toString()).toBe("from v2");
    expect(errors).toHaveLength(1);
    provider.destroy();
  });
});
