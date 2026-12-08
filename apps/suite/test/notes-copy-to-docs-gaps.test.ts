// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DocsStore } from "../src/apps/docs/lib/model/store";
import {
  CopyToDocsPrivacyError,
  createNoteDocsConverter,
} from "../src/apps/notes/lib/copy-to-docs";
import { readCappedBlob, UnreadableBodyError } from "../src/apps/notes/lib/images";
import type { StoredNote } from "../src/apps/notes/lib/model/store";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import "./drive-ui-dom";

const ROOT = "https://pod.example/";
const SOURCE = `${ROOT}notes/media/bird.png`;
const SECOND = `${ROOT}notes/media/cat.png`;
const FOREIGN = "https://foreign.example/notes/media/bird.png";
const note: StoredNote = {
  url: `${ROOT}notes/original.ttl`,
  title: "Birds",
  body: `<p>Body</p><img src="${SOURCE}" alt="Bird" title="Robin" width="24" height="32"><img src="${SOURCE}" alt="Again"><img src="${SECOND}" alt="Cat"><img src="${FOREIGN}" alt="Remote"><img alt="No source"><img src="${ROOT}docs/other/assets/pasted.png" alt="Pasted">`,
  labels: ["Wildlife"],
  location: "active",
  format: "text/html",
  revisions: [],
  etag: '"v1"',
};
beforeEach(() => {
  vi.spyOn(DocsStore.prototype, "ensureRegistered").mockResolvedValue();
});
afterEach(() => vi.restoreAllMocks());
async function fixture() {
  const pod = createDemoPod({ root: ROOT });
  for (const source of [SOURCE, SECOND])
    await pod.fetch(source, {
      method: "PUT",
      body: "pixels",
      headers: { "content-type": "image/png" },
    });
  const http = vi.fn<typeof fetch>((...args) => pod.fetch(...args));
  const dependencies = {
    fetchImpl: http,
    podRoot: ROOT,
    webId: `${ROOT}profile/card#me`,
    assertMovable: vi.fn(async () => {}),
    trash: vi.fn(async () => {}),
    destinationIsOwnerOnly: vi.fn<(url: string) => Promise<boolean>>(async () => true),
    noteTreatedAsPrivate: vi.fn<(url: string) => Promise<boolean>>(async () => true),
  };
  const convert = createNoteDocsConverter();
  const documents = () =>
    pod.snapshot().resources.filter(([url]) => /\/docs\/[^/]+\.ttl$/.test(url));
  const images = () =>
    pod.snapshot().resources.filter(([url]) => url.includes("/assets/") && url.endsWith(".png"));
  return { pod, http, dependencies, convert, documents, images };
}

it("verifies the stored Docs document on the update path too (N2)", async () => {
  const f = await fixture();
  let lost = false;
  f.http.mockImplementation(async (url, init) => {
    const response = await f.pod.fetch(url, init);
    if (!lost && response.ok && init?.method === "PUT" && String(url).endsWith(".ttl")) {
      lost = true;
      throw new Error("Lost publication");
    }
    return response;
  });
  await expect(f.convert(note, "move", f.dependencies)).rejects.toThrow("Lost publication");
  const edited = { ...note, body: `${note.body}<p>More</p>` };
  const result = await f.convert(edited, "move", f.dependencies);
  const checked = f.dependencies.destinationIsOwnerOnly.mock.calls.map(([url]) => url);
  expect(checked).toContain(result.url);
});

it("refuses the update when the stored document is no longer owner-only (N2)", async () => {
  const f = await fixture();
  let lost = false;
  f.http.mockImplementation(async (url, init) => {
    const response = await f.pod.fetch(url, init);
    if (!lost && response.ok && init?.method === "PUT" && String(url).endsWith(".ttl")) {
      lost = true;
      throw new Error("Lost publication");
    }
    return response;
  });
  await expect(f.convert(note, "move", f.dependencies)).rejects.toThrow("Lost publication");
  const documentUrl = f.documents()[0]?.[0] as string;
  // The folder passes, but the stored document now carries its own wider policy.
  f.dependencies.destinationIsOwnerOnly.mockImplementation(async (url) => url !== documentUrl);
  const edited = { ...note, body: `${note.body}<p>More</p>` };
  await expect(f.convert(edited, "move", f.dependencies)).rejects.toBeInstanceOf(
    CopyToDocsPrivacyError,
  );
  // Nothing wrote the edit into the stored document.
  const stored = await (await f.pod.fetch(documentUrl)).text();
  expect(stored).not.toContain("More");
  expect(f.dependencies.trash).not.toHaveBeenCalled();
});

it("never buffers an unstreamed body past the cap (N6)", async () => {
  const unstreamed = (headers: Record<string, string>, status = 200) => {
    const response = new Response(status === 204 ? null : "x", { headers, status });
    Object.defineProperty(response, "body", { value: null });
    const blob = vi.spyOn(response, "blob");
    return { response, blob };
  };
  const big = unstreamed({ "content-length": "100" });
  await expect(readCappedBlob(big.response, 10)).rejects.toThrow("exceeds");
  expect(big.blob).not.toHaveBeenCalled();
  // A declared length under the cap with no stream is unreadable, not "too large".
  const small = unstreamed({ "content-length": "1" });
  await expect(readCappedBlob(small.response, 10)).rejects.toThrow(UnreadableBodyError);
  expect(small.blob).not.toHaveBeenCalled();
  // A body with no stream and no length is unreadable, not an empty file (E1).
  const chunked = unstreamed({ "content-type": "image/png" });
  await expect(readCappedBlob(chunked.response, 10)).rejects.toThrow(UnreadableBodyError);
  expect(chunked.blob).not.toHaveBeenCalled();
  for (const empty of [
    unstreamed({ "content-type": "image/png" }, 204),
    unstreamed({ "content-type": "image/png", "content-length": "0" }),
  ]) {
    const blob = await readCappedBlob(empty.response, 10);
    expect(blob.size).toBe(0);
    expect(blob.type).toBe("image/png");
    expect(empty.blob).not.toHaveBeenCalled();
  }
});

// pr539 D2: a copy that will not be retried removes what it reserved in Docs.
const reserved = (f: Awaited<ReturnType<typeof fixture>>) => {
  const { resources, containers } = f.pod.snapshot();
  return [...resources, ...containers]
    .map(([url]) => url)
    .filter((url) => url.startsWith(`${ROOT}docs/birds`));
};
/** Fail every read of the second source image until told otherwise. */
function breakSecondImage(f: Awaited<ReturnType<typeof fixture>>) {
  const state = { broken: true };
  f.http.mockImplementation(async (url, init) =>
    state.broken && String(url) === SECOND && !init?.method
      ? new Response(null, { status: 500 })
      : f.pod.fetch(url, init),
  );
  return state;
}

it("removes the reserved folders when the new document's assets folder is refused (D2)", async () => {
  const f = await fixture();
  f.dependencies.destinationIsOwnerOnly.mockImplementation(
    async (url) => !url.includes("/assets/"),
  );
  await expect(f.convert(note, "copy", f.dependencies)).rejects.toBeInstanceOf(
    CopyToDocsPrivacyError,
  );
  expect(reserved(f)).toEqual([]);
  // Nothing is burned: a later copy takes the same readable address.
  f.dependencies.destinationIsOwnerOnly.mockResolvedValue(true);
  expect((await f.convert(note, "copy", f.dependencies)).url).toBe(`${ROOT}docs/birds.ttl`);
});

it("keeps a failed copy retryable, and removes its images and folders once abandoned (D2)", async () => {
  const f = await fixture();
  breakSecondImage(f);
  await expect(f.convert(note, "copy", f.dependencies)).rejects.toThrow("Image unavailable");
  expect(f.images()).toHaveLength(1);
  expect(reserved(f).length).toBeGreaterThan(1);
  await f.convert.abandon();
  expect(reserved(f)).toEqual([]);
  const deletes = f.http.mock.calls.filter(([, init]) => init?.method === "DELETE");
  expect(deletes).toHaveLength(5);
  expect(deletes.every(([, init]) => new Headers(init?.headers).get("if-match"))).toBe(true);
  // The source images are never touched.
  expect((await f.pod.fetch(SOURCE)).status).toBe(200);
  // Abandoning again, with nothing left to clean, does nothing.
  f.http.mockClear();
  await f.convert.abandon();
  expect(f.http).not.toHaveBeenCalled();
});

it("leaves a copy that is still running alone, and cleans it up only if it then fails (D2)", async () => {
  for (const outcome of ["fails", "succeeds"] as const) {
    const f = await fixture();
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const reached = new Promise<void>((resolve) => {
      f.http.mockImplementation(async (url, init) => {
        if (String(url) !== SECOND || init?.method) return f.pod.fetch(url, init);
        resolve();
        await held;
        return outcome === "fails" ? new Response(null, { status: 500 }) : f.pod.fetch(url, init);
      });
    });
    const running = f.convert(note, "copy", f.dependencies);
    await reached;
    await f.convert.abandon();
    expect(f.images()).toHaveLength(1);
    release?.();
    if (outcome === "fails") {
      await expect(running).rejects.toThrow("Image unavailable");
      expect(reserved(f)).toEqual([]);
    } else {
      const document = await running;
      expect(f.images()).toHaveLength(2);
      expect((await f.pod.fetch(document.url)).status).toBe(200);
    }
  }
});

it("never cleans up a document whose publication only lost its acknowledgement (D2)", async () => {
  const f = await fixture();
  f.http.mockImplementation(async (url, init) => {
    const response = await f.pod.fetch(url, init);
    if (response.ok && init?.method === "PUT" && String(url).endsWith("birds.ttl"))
      throw new Error("Lost publication");
    return response;
  });
  await expect(f.convert(note, "copy", f.dependencies)).rejects.toThrow("Lost publication");
  const before = reserved(f);
  await f.convert.abandon();
  expect(reserved(f)).toEqual(before);
  expect(f.documents()).toHaveLength(1);
  expect(f.images()).toHaveLength(2);
});

it("keeps an image it only adopted, one that changed, and any folder that is not empty (D2)", async () => {
  // Adopted: the first run's upload was stored but its response was lost.
  const adopted = await fixture();
  const state = breakSecondImage(adopted);
  let lost = false;
  const broken = adopted.http.getMockImplementation() as typeof fetch;
  adopted.http.mockImplementation(async (url, init) => {
    const response = await broken(url, init);
    if (!lost && response.ok && init?.method === "PUT" && String(url).endsWith(".png")) {
      lost = true;
      throw new Error("Lost upload");
    }
    return response;
  });
  await expect(adopted.convert(note, "copy", adopted.dependencies)).rejects.toThrow("Lost upload");
  await expect(adopted.convert(note, "copy", adopted.dependencies)).rejects.toThrow(
    "Image unavailable",
  );
  await adopted.convert.abandon();
  expect(adopted.images()).toHaveLength(1);
  expect(reserved(adopted)).toContain(`${ROOT}docs/birds/assets/`);
  // The empty sibling folders went; the one holding the adopted image and its parent stayed.
  expect(reserved(adopted)).not.toContain(`${ROOT}docs/birds/comments/`);
  expect(state.broken).toBe(true);

  // Changed since this run created it: the conditional delete refuses and clean-up stops.
  const changed = await fixture();
  breakSecondImage(changed);
  await expect(changed.convert(note, "copy", changed.dependencies)).rejects.toThrow(
    "Image unavailable",
  );
  const [image] = changed.images()[0] as [string, unknown];
  await changed.pod.fetch(image, {
    method: "PUT",
    body: "someone else's pixels",
    headers: { "content-type": "image/png" },
  });
  const before = reserved(changed);
  await changed.convert.abandon();
  expect(reserved(changed)).toEqual(before);
});

it("removes the folders of a reservation that failed part-way, so the retry keeps its address (D2)", async () => {
  const f = await fixture();
  const state = { broken: true };
  f.http.mockImplementation(async (url, init) =>
    state.broken && init?.method === "PUT" && String(url) === `${ROOT}docs/birds/assets/`
      ? new Response(null, { status: 503 })
      : f.pod.fetch(url, init),
  );
  await expect(f.convert(note, "copy", f.dependencies)).rejects.toThrow();
  // The two folders made before the failure are gone, each removed conditionally.
  expect(reserved(f)).toEqual([]);
  const deletes = f.http.mock.calls.filter(([, init]) => init?.method === "DELETE");
  expect(deletes.map(([url]) => String(url))).toEqual([
    `${ROOT}docs/birds/updates/`,
    `${ROOT}docs/birds/`,
  ]);
  expect(deletes.every(([, init]) => new Headers(init?.headers).get("if-match"))).toBe(true);
  state.broken = false;
  expect((await f.convert(note, "copy", f.dependencies)).url).toBe(`${ROOT}docs/birds.ttl`);
  // A finished copy leaves its own folders alone.
  expect(reserved(f)).toContain(`${ROOT}docs/birds/assets/`);
});

it("keeps a part-made folder that is no longer empty or cannot be read (D2)", async () => {
  const f = await fixture();
  f.http.mockImplementation(async (url, init) => {
    if (init?.method === "PUT" && String(url) === `${ROOT}docs/birds/updates/`) {
      // Something else lands in the folder made just before this one fails.
      await f.pod.fetch(`${ROOT}docs/birds/other.txt`, { method: "PUT", body: "theirs" });
      return new Response(null, { status: 503 });
    }
    return f.pod.fetch(url, init);
  });
  await expect(f.convert(note, "copy", f.dependencies)).rejects.toThrow();
  expect(reserved(f).sort()).toEqual([`${ROOT}docs/birds/`, `${ROOT}docs/birds/other.txt`]);
  expect(f.http.mock.calls.filter(([, init]) => init?.method === "DELETE")).toEqual([]);

  const g = await fixture();
  g.http.mockImplementation(async (url, init) => {
    if (init?.method === "PUT" && String(url) === `${ROOT}docs/birds/updates/`)
      return new Response(null, { status: 503 });
    // The clean-up's own read of the folder fails.
    if (!init?.method && String(url) === `${ROOT}docs/birds/`)
      return new Response(null, { status: 500 });
    return g.pod.fetch(url, init);
  });
  await expect(g.convert(note, "copy", g.dependencies)).rejects.toThrow();
  expect(reserved(g)).toEqual([`${ROOT}docs/birds/`]);
});

it("removes the folder made at an address that then collided, and keeps the copy's own (D2)", async () => {
  const f = await fixture();
  f.http.mockImplementation(async (url, init) =>
    init?.method === "PUT" && String(url) === `${ROOT}docs/birds/updates/`
      ? new Response(null, { status: 412 })
      : f.pod.fetch(url, init),
  );
  // The store moves on to the next address; the folder it made at the first one is removed.
  expect((await f.convert(note, "copy", f.dependencies)).url).toBe(`${ROOT}docs/birds-2.ttl`);
  const left = reserved(f);
  expect(left).not.toContain(`${ROOT}docs/birds/`);
  expect(left).toContain(`${ROOT}docs/birds-2/`);
  expect(left).toContain(`${ROOT}docs/birds-2/assets/`);
  expect(left).toContain(`${ROOT}docs/birds-2.ttl`);
});
