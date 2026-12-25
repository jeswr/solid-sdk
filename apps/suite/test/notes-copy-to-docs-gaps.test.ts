// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DocsStore } from "../src/apps/docs/lib/model/store";
import {
  CopyToDocsPrivacyError,
  createNoteDocsConverter,
  RESERVATION_GRACE_MS,
  sweepAbandonedCopies,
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
  localStorage.clear();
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
    audienceWithin: vi.fn<(source: string, destination: string) => Promise<boolean>>(
      async () => false,
    ),
    confirmPrivateWrite: vi.fn<(url: string, etag?: string) => Promise<boolean>>(async () => true),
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

// pr539 D2 remainder (sst-zblo): a durable record, and folders whose create response was lost.
const WEBID = `${ROOT}profile/card#me`;
const LEDGER = `suite.notes.docs-reservations.${JSON.stringify([WEBID, ROOT])}`;
type LedgerRecord = {
  at: number;
  reservation?: string;
  images: [string, string][];
  folders: string[];
};
const ledger = (): Record<string, LedgerRecord> => JSON.parse(localStorage.getItem(LEDGER) ?? "{}");
/** Re-file every record as if an earlier, closed session had left it a day ago. */
function fromClosedSession() {
  const records = Object.values(ledger());
  localStorage.setItem(
    LEDGER,
    JSON.stringify(
      Object.fromEntries(
        records.map((entry, index) => [`closed-${index}`, { ...entry, at: entry.at - 1 }]),
      ),
    ),
  );
}
const sweep = (f: Awaited<ReturnType<typeof fixture>>, now = Date.now() + RESERVATION_GRACE_MS) =>
  sweepAbandonedCopies({ fetchImpl: f.http, podRoot: ROOT, webId: WEBID, now });

it("records an unfinished copy durably, and a later session removes what it left (sst-zblo)", async () => {
  const f = await fixture();
  breakSecondImage(f);
  await expect(f.convert(note, "copy", f.dependencies)).rejects.toThrow("Image unavailable");
  const [entry] = Object.values(ledger());
  expect(entry?.reservation).toBe(`${ROOT}docs/birds.ttl`);
  expect(entry?.images).toHaveLength(1);
  expect(entry?.folders).toEqual([]);
  // The tab closes without abandoning: the copy's own record is never swept while it is live.
  await sweep(f);
  expect(reserved(f).length).toBeGreaterThan(1);
  fromClosedSession();
  // Too young: a copy in another tab may still be retried.
  await sweep(f, Date.now());
  expect(reserved(f).length).toBeGreaterThan(1);
  await sweep(f);
  expect(reserved(f)).toEqual([]);
  expect(localStorage.getItem(LEDGER)).toBeNull();
  expect((await f.pod.fetch(SOURCE)).status).toBe(200);
});

it("drops the record of a finished copy, and of one abandoned and cleaned up (sst-zblo)", async () => {
  const f = await fixture();
  await f.convert(note, "copy", f.dependencies);
  expect(localStorage.getItem(LEDGER)).toBeNull();
  const g = await fixture();
  breakSecondImage(g);
  await expect(g.convert(note, "copy", g.dependencies)).rejects.toThrow("Image unavailable");
  expect(localStorage.getItem(LEDGER)).not.toBeNull();
  await g.convert.abandon();
  expect(localStorage.getItem(LEDGER)).toBeNull();
});

it("keeps the record when the abandoned copy's clean-up cannot reach the pod (sst-zblo)", async () => {
  const f = await fixture();
  const state = breakSecondImage(f);
  const broken = f.http.getMockImplementation() as typeof fetch;
  let offline = false;
  f.http.mockImplementation(async (url, init) => {
    if (offline) throw new TypeError("Failed to fetch");
    return broken(url, init);
  });
  await expect(f.convert(note, "copy", f.dependencies)).rejects.toThrow("Image unavailable");
  offline = true;
  await f.convert.abandon();
  expect(Object.values(ledger())[0]?.reservation).toBe(`${ROOT}docs/birds.ttl`);
  // Still unreachable in the next session: the record stays.
  await sweep(f);
  expect(Object.values(ledger())).toHaveLength(1);
  offline = false;
  state.broken = false;
  await sweep(f);
  expect(reserved(f)).toEqual([]);
  expect(localStorage.getItem(LEDGER)).toBeNull();
});

it("removes a folder whose create response was lost, and starts the retry at the same address (sst-zblo)", async () => {
  const f = await fixture();
  let lost = true;
  f.http.mockImplementation(async (url, init) => {
    const response = await f.pod.fetch(url, init);
    if (lost && init?.method === "PUT" && String(url) === `${ROOT}docs/birds/updates/`) {
      lost = false;
      throw new TypeError("Lost response");
    }
    return response;
  });
  await expect(f.convert(note, "copy", f.dependencies)).rejects.toThrow("Lost response");
  expect(reserved(f)).toEqual([]);
  expect(localStorage.getItem(LEDGER)).toBeNull();
  expect((await f.convert(note, "copy", f.dependencies)).url).toBe(`${ROOT}docs/birds.ttl`);
});

it("never removes a lost-response folder that belongs to an existing document (sst-zblo)", async () => {
  const f = await fixture();
  await f.pod.fetch(`${ROOT}docs/birds.ttl`, {
    method: "PUT",
    body: "<#it> a <https://schema.org/DigitalDocument> .",
    headers: { "content-type": "text/turtle" },
  });
  await f.pod.fetch(`${ROOT}docs/birds/`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
  });
  f.http.mockImplementation(async (url, init) => {
    // The server refused (the folder exists), but the answer never arrived.
    if (init?.method === "PUT" && String(url) === `${ROOT}docs/birds/`)
      throw new TypeError("Lost response");
    return f.pod.fetch(url, init);
  });
  await expect(f.convert(note, "copy", f.dependencies)).rejects.toThrow("Lost response");
  expect(reserved(f)).toContain(`${ROOT}docs/birds/`);
  expect(f.http.mock.calls.filter(([, init]) => init?.method === "DELETE")).toEqual([]);
});

it.each([
  [400, false],
  [503, true],
] as const)("leaves a lost-response folder whose owner check answers %i (kept for later: %s) (sst-zblo)", async (status, kept) => {
  const f = await fixture();
  f.http.mockImplementation(async (url, init) => {
    if (init?.method === "PUT" && String(url) === `${ROOT}docs/birds/updates/`)
      throw new TypeError("Lost response");
    if (init?.method === "HEAD" && String(url) === `${ROOT}docs/birds.ttl`)
      return new Response(null, { status });
    return f.pod.fetch(url, init);
  });
  await expect(f.convert(note, "copy", f.dependencies)).rejects.toThrow("Lost response");
  // The folder stays in place; only a refusal for now (5xx) keeps it for a later session.
  expect(reserved(f)).toContain(`${ROOT}docs/birds/`);
  expect(Object.values(ledger()).length > 0).toBe(kept);
});

it("keeps a part-made folder it could not reach for a later session, then removes it (sst-zblo)", async () => {
  const f = await fixture();
  let offline = false;
  f.http.mockImplementation(async (url, init) => {
    if (offline) throw new TypeError("Failed to fetch");
    if (init?.method === "PUT" && String(url) === `${ROOT}docs/birds/updates/`) {
      offline = true;
      return new Response(null, { status: 503 });
    }
    return f.pod.fetch(url, init);
  });
  await expect(f.convert(note, "copy", f.dependencies)).rejects.toThrow();
  expect(Object.values(ledger())[0]?.folders).toEqual([`${ROOT}docs/birds/`]);
  await f.convert.abandon();
  expect(Object.values(ledger())[0]?.folders).toEqual([`${ROOT}docs/birds/`]);
  offline = false;
  await sweep(f);
  expect(reserved(f)).toEqual([]);
  expect(localStorage.getItem(LEDGER)).toBeNull();
});

/** A copy that failed part-way and recorded `docs/birds/` from a lost answer, from a closed session. */
async function recordedFolder() {
  const f = await fixture();
  let offline = false;
  f.http.mockImplementation(async (url, init) => {
    if (offline) throw new TypeError("Failed to fetch");
    if (init?.method === "PUT" && String(url) === `${ROOT}docs/birds/updates/`) {
      offline = true;
      return new Response(null, { status: 503 });
    }
    return f.pod.fetch(url, init);
  });
  await expect(f.convert(note, "copy", f.dependencies)).rejects.toThrow();
  expect(Object.values(ledger())[0]?.folders).toEqual([`${ROOT}docs/birds/`]);
  fromClosedSession();
  return f;
}

it("keeps a recorded part-made folder while its owner check is refused for now (sst-zblo)", async () => {
  const f = await recordedFolder();
  f.http.mockImplementation(async (url, init) =>
    init?.method === "HEAD" ? new Response(null, { status: 503 }) : f.pod.fetch(url, init),
  );
  await sweep(f);
  expect(Object.values(ledger())[0]?.folders).toEqual([`${ROOT}docs/birds/`]);
  expect(reserved(f)).toEqual([`${ROOT}docs/birds/`]);
  f.http.mockImplementation((...args) => f.pod.fetch(...args));
  await sweep(f);
  expect(reserved(f)).toEqual([]);
  expect(localStorage.getItem(LEDGER)).toBeNull();
});

it.each([
  ["the owner check is refused for good (405)", "HEAD", 405],
  ["the folder changed before its conditional delete (412)", "DELETE", 412],
])("settles a recorded part-made folder when %s, leaving it in place (sst-zblo)", async (_, method, status) => {
  const f = await recordedFolder();
  f.http.mockImplementation(async (url, init) =>
    init?.method === method && String(url).startsWith(`${ROOT}docs/birds`)
      ? new Response(null, { status })
      : f.pod.fetch(url, init),
  );
  await sweep(f);
  // A final answer settles the folder: it is not retried, and it is never deleted unchecked.
  expect(localStorage.getItem(LEDGER)).toBeNull();
  expect(reserved(f)).toEqual([`${ROOT}docs/birds/`]);
});

it("starts afresh when a retried copy's reservation was swept meanwhile (sst-zblo)", async () => {
  const f = await fixture();
  const state = breakSecondImage(f);
  await expect(f.convert(note, "copy", f.dependencies)).rejects.toThrow("Image unavailable");
  // Another session removed the reservation and its image.
  for (const [url] of [...f.pod.snapshot().resources, ...f.pod.snapshot().containers]
    .filter(([url]) => url.startsWith(`${ROOT}docs/birds`))
    .sort(([a], [b]) => b.length - a.length))
    await f.pod.fetch(url, { method: "DELETE" });
  state.broken = false;
  const document = await f.convert(note, "copy", f.dependencies);
  expect(document.url).toBe(`${ROOT}docs/birds.ttl`);
  expect(f.images()).toHaveLength(2);
  expect(reserved(f)).toContain(`${ROOT}docs/birds/comments/`);
});

it("ignores malformed or out-of-scope records, and copies without storage (sst-zblo)", async () => {
  const f = await fixture();
  const valid = { at: 0, images: [], folders: [] };
  localStorage.setItem(
    LEDGER,
    JSON.stringify({
      a: null,
      b: { ...valid, at: "0" },
      c: { ...valid, folders: [`${ROOT}notes/`] },
      d: { ...valid, folders: [`${ROOT}docs/../notes/`] },
      e: { ...valid, images: [[`${ROOT}notes/media/bird.png`, '"1"']] },
      f: { ...valid, images: [[`${ROOT}docs/x/assets/a.png`, 1]] },
      g: { ...valid, images: ["x"] },
      h: { ...valid, reservation: `${ROOT}docs/x/` },
      i: { ...valid, reservation: `${ROOT}notes/x.ttl` },
      j: { ...valid, folders: "x" },
      k: { ...valid, images: "x" },
      l: { ...valid, reservation: `${ROOT}docs/x.ttl`, replaced: "yes" },
    }),
  );
  await sweep(f);
  expect(f.http).not.toHaveBeenCalled();
  localStorage.setItem(LEDGER, "not json");
  await sweep(f);
  expect(f.http).not.toHaveBeenCalled();
  // Storage that refuses writes never fails a copy.
  vi.spyOn(Object.getPrototypeOf(localStorage), "setItem").mockImplementation(() => {
    throw new Error("QuotaExceededError");
  });
  breakSecondImage(f);
  await expect(f.convert(note, "copy", f.dependencies)).rejects.toThrow("Image unavailable");
  await f.convert.abandon();
  expect(reserved(f)).toEqual([]);
});

// N2 remainder (sst-yavk): confirm after the write.
it("confirms the written document and each image it created, at the versions written (sst-yavk)", async () => {
  const f = await fixture();
  const document = await f.convert(note, "copy", f.dependencies);
  const confirmed = f.dependencies.confirmPrivateWrite.mock.calls;
  expect(confirmed[0]).toEqual([document.url, document.etag]);
  expect(confirmed.slice(1).map(([url]) => url)).toEqual(f.images().map(([url]) => url));
  expect(confirmed.slice(1).every(([, etag]) => typeof etag === "string")).toBe(true);
});

it.each([
  ["the document", (url: string) => url.endsWith(".ttl")],
  ["an image", (url: string) => url.endsWith(".png")],
])("removes the copy and refuses when %s cannot be confirmed private after the write (sst-yavk)", async (_, failing) => {
  const f = await fixture();
  f.dependencies.confirmPrivateWrite.mockImplementation(async (url) => {
    if (failing(url)) throw new Error("Policy unreadable");
    return true;
  });
  const error = await f.convert(note, "move", f.dependencies).catch((e) => e);
  expect(error).toBeInstanceOf(CopyToDocsPrivacyError);
  expect(error.left).toBeUndefined();
  expect(f.documents()).toEqual([]);
  expect(f.images()).toEqual([]);
  expect(reserved(f)).toEqual([]);
  expect(f.dependencies.trash).not.toHaveBeenCalled();
  expect(localStorage.getItem(LEDGER)).toBeNull();
});

it("keeps a public note's copy without proof, since its content is already public (sst-yavk)", async () => {
  const f = await fixture();
  f.dependencies.confirmPrivateWrite.mockResolvedValue(false);
  f.dependencies.noteTreatedAsPrivate.mockResolvedValue(false);
  const document = await f.convert(note, "copy", f.dependencies);
  expect(f.documents().map(([url]) => url)).toEqual([document.url]);
});

it("re-checks after the write whether the note is still public (security L8)", async () => {
  const f = await fixture();
  let madePrivate = false;
  f.dependencies.destinationIsOwnerOnly.mockResolvedValue(false);
  f.dependencies.noteTreatedAsPrivate.mockImplementation(async () => madePrivate);
  f.dependencies.confirmPrivateWrite.mockImplementation(async () => {
    // The note is made private while the copy is in flight.
    madePrivate = true;
    return false;
  });
  await expect(f.convert(note, "copy", f.dependencies)).rejects.toBeInstanceOf(
    CopyToDocsPrivacyError,
  );
  expect(f.documents()).toEqual([]);
});

it("says so when an unconfirmed copy cannot be removed again (sst-yavk)", async () => {
  const f = await fixture();
  f.dependencies.confirmPrivateWrite.mockResolvedValue(false);
  f.http.mockImplementation(async (url, init) =>
    init?.method === "DELETE" && String(url).endsWith(".ttl")
      ? new Response(null, { status: 500 })
      : f.pod.fetch(url, init),
  );
  const error = await f.convert(note, "copy", f.dependencies).catch((e) => e);
  expect(error).toBeInstanceOf(CopyToDocsPrivacyError);
  expect(error.left).toBe(`${ROOT}docs/birds.ttl`);
  expect(error.message).toContain("couldn't be removed");
  // The document is still there, so its folders and images are left with it.
  expect(f.documents()).toHaveLength(1);
});

it("confirms an adopted image and a document stored without an ETag by policy alone (sst-yavk)", async () => {
  const f = await fixture();
  let lost = false;
  f.http.mockImplementation(async (url, init) => {
    const response = await f.pod.fetch(url, init);
    if (!lost && response.ok && init?.method === "PUT" && String(url).endsWith(".png")) {
      lost = true;
      throw new Error("Lost upload");
    }
    // Neither the write nor a read of it names its version.
    if (response.ok && String(url).endsWith("birds.ttl"))
      return new Response(init?.method === "PUT" ? null : response.body, {
        status: response.status,
        headers: { "content-type": "text/turtle" },
      });
    return response;
  });
  await expect(f.convert(note, "copy", f.dependencies)).rejects.toThrow("Lost upload");
  await f.convert(note, "copy", f.dependencies);
  const calls = f.dependencies.confirmPrivateWrite.mock.calls;
  expect(calls[0]).toEqual([`${ROOT}docs/birds.ttl`, undefined]);
  expect(calls.filter(([, etag]) => etag === undefined)).toHaveLength(2);
});

it("confirms only the images of the address finally published (sst-yavk)", async () => {
  const f = await fixture();
  let collided = false;
  f.http.mockImplementation(async (url, init) => {
    if (!collided && init?.method === "PUT" && String(url) === `${ROOT}docs/birds.ttl`) {
      collided = true;
      return new Response(null, { status: 412 });
    }
    return f.pod.fetch(url, init);
  });
  const document = await f.convert(note, "copy", f.dependencies);
  expect(document.url).toBe(`${ROOT}docs/birds-2.ttl`);
  const confirmed = f.dependencies.confirmPrivateWrite.mock.calls.map(([url]) => url);
  expect(confirmed).toHaveLength(3);
  expect(confirmed.every((url) => url.startsWith(`${ROOT}docs/birds-2`))).toBe(true);
});

/** Answer 412 to the first create of `birds.ttl`, as when another document took the address. */
function collideOnce(f: Awaited<ReturnType<typeof fixture>>, after?: () => void) {
  let collided = false;
  f.http.mockImplementation(async (url, init) => {
    if (!collided && init?.method === "PUT" && String(url) === `${ROOT}docs/birds.ttl`) {
      collided = true;
      after?.();
      return new Response(null, { status: 412 });
    }
    return f.pod.fetch(url, init);
  });
}
const birdsOnly = (f: Awaited<ReturnType<typeof fixture>>) =>
  reserved(f).filter(
    (url) => url.startsWith(`${ROOT}docs/birds/`) || url === `${ROOT}docs/birds.ttl`,
  );

it("removes the folders and images of a complete reservation given up after a 412", async () => {
  const f = await fixture();
  collideOnce(f);
  const document = await f.convert(note, "copy", f.dependencies);
  expect(document.url).toBe(`${ROOT}docs/birds-2.ttl`);
  expect(birdsOnly(f)).toEqual([]);
  expect(f.images().every(([url]) => url.startsWith(`${ROOT}docs/birds-2/`))).toBe(true);
  expect(f.images()).toHaveLength(2);
  expect(localStorage.getItem(LEDGER)).toBeNull();
});

// Review r3-b 9: a real 412, another document at the given-up address.
/** Another document takes `birds.ttl` just before this copy publishes there. */
function takenByAnother(f: Awaited<ReturnType<typeof fixture>>) {
  let taken = false;
  f.http.mockImplementation(async (url, init) => {
    if (!taken && init?.method === "PUT" && String(url) === `${ROOT}docs/birds.ttl`) {
      taken = true;
      await f.pod.fetch(url, {
        method: "PUT",
        body: '<> <https://schema.org/name> "Another".',
        headers: { "content-type": "text/turtle" },
      });
    }
    return f.pod.fetch(url, init);
  });
  return f.http.getMockImplementation() as typeof fetch;
}
const birdsImages = (f: Awaited<ReturnType<typeof fixture>>) =>
  f.images().filter(([url]) => url.startsWith(`${ROOT}docs/birds/`));

it("removes only its own images when another document holds the given-up address", async () => {
  const f = await fixture();
  takenByAnother(f);
  const document = await f.convert(note, "copy", f.dependencies);
  expect(document.url).toBe(`${ROOT}docs/birds-2.ttl`);
  // The other document and its folders stay; the copy's images there are removed.
  expect(await (await f.pod.fetch(`${ROOT}docs/birds.ttl`)).text()).toContain("Another");
  expect(reserved(f)).toContain(`${ROOT}docs/birds/assets/`);
  expect(birdsImages(f)).toEqual([]);
  expect(f.images()).toHaveLength(2);
  expect(localStorage.getItem(LEDGER)).toBeNull();
  // Each delete was conditional on the ETag this copy created the image with.
  const deletes = f.http.mock.calls.filter(([, init]) => init?.method === "DELETE");
  expect(deletes).toHaveLength(2);
  for (const [, init] of deletes) expect(new Headers(init?.headers).get("if-match")).toBeTruthy();
});

it.each([
  ["refused", () => new Response(null, { status: 503 })],
  ["unreachable", () => Promise.reject(new TypeError("Failed to fetch"))],
] as const)("keeps the record of its images at another document's address while a delete is %s", async (_case, answer) => {
  const f = await fixture();
  const taken = takenByAnother(f);
  let failing = true;
  f.http.mockImplementation(async (url, init) =>
    failing && init?.method === "DELETE" ? answer() : taken(url, init),
  );
  expect((await f.convert(note, "copy", f.dependencies)).url).toBe(`${ROOT}docs/birds-2.ttl`);
  expect(birdsImages(f)).toHaveLength(2);
  const records = Object.values(ledger());
  expect(records).toHaveLength(1);
  expect(records[0]?.reservation).toBe(`${ROOT}docs/birds.ttl`);
  expect(records[0]?.images).toHaveLength(2);
  // A later session removes the images, and still leaves the other document and its folders.
  fromClosedSession();
  failing = false;
  await sweep(f);
  expect(birdsImages(f)).toEqual([]);
  expect(await (await f.pod.fetch(`${ROOT}docs/birds.ttl`)).text()).toContain("Another");
  expect(reserved(f)).toContain(`${ROOT}docs/birds/assets/`);
  expect(localStorage.getItem(LEDGER)).toBeNull();
});

it("skips an image that changed or went, and still removes the rest, at another document's address", async () => {
  const f = await fixture();
  const taken = takenByAnother(f);
  let first = true;
  f.http.mockImplementation(async (url, init) => {
    if (first && init?.method === "DELETE") {
      first = false;
      return new Response(null, { status: 412 });
    }
    return taken(url, init);
  });
  await f.convert(note, "copy", f.dependencies);
  expect(birdsImages(f)).toHaveLength(1);
  expect(localStorage.getItem(LEDGER)).toBeNull();
});

it("releases the given-up reservation when the next address fails before its images", async () => {
  const f = await fixture();
  let failNext = false;
  collideOnce(f, () => {
    failNext = true;
  });
  const collide = f.http.getMockImplementation();
  f.http.mockImplementation(async (url, init) => {
    if (failNext && init?.method === "PUT" && String(url) === `${ROOT}docs/birds-2/`)
      throw new Error("Offline");
    return collide?.(url, init) as Promise<Response>;
  });
  await expect(f.convert(note, "copy", f.dependencies)).rejects.toThrow("Offline");
  expect(birdsOnly(f)).toEqual([]);
  expect(f.images()).toEqual([]);
});

it("keeps the given-up reservation's durable record while the pod cannot be reached", async () => {
  const f = await fixture();
  let unreachable = false;
  collideOnce(f, () => {
    unreachable = true;
  });
  const collide = f.http.getMockImplementation();
  f.http.mockImplementation(async (url, init) => {
    if (unreachable && init?.method === "HEAD" && String(url) === `${ROOT}docs/birds.ttl`)
      throw new Error("Offline");
    return collide?.(url, init) as Promise<Response>;
  });
  const document = await f.convert(note, "copy", f.dependencies);
  expect(document.url).toBe(`${ROOT}docs/birds-2.ttl`);
  const records = Object.values(ledger());
  expect(records).toHaveLength(1);
  expect(records[0]?.reservation).toBe(`${ROOT}docs/birds.ttl`);
  expect(records[0]?.images).toHaveLength(2);
  // A later session removes them.
  fromClosedSession();
  f.http.mockImplementation((...args) => f.pod.fetch(...args));
  await sweep(f);
  expect(birdsOnly(f)).toEqual([]);
  expect(localStorage.getItem(LEDGER)).toBeNull();
});

// Review r2-A: a sweep keeps its record while the pod refuses for now, and a rollback always
// deletes conditionally.
it.each([
  401, 403, 503,
])("keeps an abandoned copy's record while the pod answers %i, then removes it (sst-zblo)", async (status) => {
  const f = await fixture();
  const state = breakSecondImage(f);
  await expect(f.convert(note, "copy", f.dependencies)).rejects.toThrow("Image unavailable");
  fromClosedSession();
  state.broken = false;
  f.http.mockImplementation(async (url, init) =>
    init?.method === "HEAD" ? new Response(null, { status }) : f.pod.fetch(url, init),
  );
  await sweep(f);
  expect(Object.values(ledger())).toHaveLength(1);
  expect(reserved(f).length).toBeGreaterThan(1);
  // A refused delete keeps it as well.
  f.http.mockImplementation(async (url, init) =>
    init?.method === "DELETE" ? new Response(null, { status }) : f.pod.fetch(url, init),
  );
  await sweep(f);
  expect(Object.values(ledger())).toHaveLength(1);
  f.http.mockImplementation((...args) => f.pod.fetch(...args));
  await sweep(f);
  expect(reserved(f)).toEqual([]);
  expect(localStorage.getItem(LEDGER)).toBeNull();
});

it("drops an abandoned copy's record once its document turns out to be published (sst-zblo)", async () => {
  const f = await fixture();
  breakSecondImage(f);
  await expect(f.convert(note, "copy", f.dependencies)).rejects.toThrow("Image unavailable");
  fromClosedSession();
  f.http.mockImplementation(async (url, init) =>
    init?.method === "HEAD" ? new Response(null, { status: 200 }) : f.pod.fetch(url, init),
  );
  await sweep(f);
  expect(localStorage.getItem(LEDGER)).toBeNull();
  expect(f.http.mock.calls.filter(([, init]) => init?.method === "DELETE")).toEqual([]);
});

const documentDeletes = (f: Awaited<ReturnType<typeof fixture>>) =>
  f.http.mock.calls.filter(
    ([url, init]) => init?.method === "DELETE" && String(url) === `${ROOT}docs/birds.ttl`,
  );

it.each([
  "no",
  "a weak",
])("reports an unconfirmed copy stored with %s ETag as left, without deleting it (sst-yavk)", async (kind) => {
  const f = await fixture();
  f.dependencies.confirmPrivateWrite.mockResolvedValue(false);
  f.http.mockImplementation(async (url, init) => {
    const response = await f.pod.fetch(url, init);
    if (String(url) !== `${ROOT}docs/birds.ttl` || !response.ok) return response;
    if (init?.method === "PUT")
      return new Response(null, {
        status: response.status,
        headers: kind === "no" ? {} : { etag: 'W/"weak"' },
      });
    // Reading it back gives no version either, so nothing says which write a deletion would hit.
    return new Response(response.body, {
      status: response.status,
      headers: { "content-type": "text/turtle" },
    });
  });
  const error = await f.convert(note, "copy", f.dependencies).catch((e) => e);
  expect(error).toBeInstanceOf(CopyToDocsPrivacyError);
  expect(error.left).toBe(`${ROOT}docs/birds.ttl`);
  expect(documentDeletes(f)).toEqual([]);
  expect(f.documents()).toHaveLength(1);
});

it.each([
  ["takes back an unconfirmed copy whose version is only known from reading it", false],
  ["leaves an unconfirmed copy that someone else has written since", true],
])("%s", async (_, replaced) => {
  const f = await fixture();
  f.dependencies.confirmPrivateWrite.mockResolvedValue(false);
  f.http.mockImplementation(async (url, init) => {
    const response = await f.pod.fetch(url, init);
    if (String(url) !== `${ROOT}docs/birds.ttl` || !response.ok) return response;
    if (init?.method === "PUT") return new Response(null, { status: response.status });
    if (!replaced || (init?.method ?? "GET") !== "GET") return response;
    return new Response(`${await response.text()}\n# Someone else's`, {
      status: response.status,
      headers: response.headers,
    });
  });
  const error = await f.convert(note, "copy", f.dependencies).catch((e) => e);
  expect(error).toBeInstanceOf(CopyToDocsPrivacyError);
  expect(error.left).toBe(replaced ? `${ROOT}docs/birds.ttl` : undefined);
  expect(documentDeletes(f)).toHaveLength(replaced ? 0 : 1);
});

// sst-37f3: a note shared with specific people goes where nobody new can read it.
describe("audience comparison for shared notes (sst-37f3)", () => {
  const writes = (f: Awaited<ReturnType<typeof fixture>>) =>
    f.http.mock.calls.filter(([, init]) => ["PUT", "POST", "PATCH"].includes(init?.method ?? ""));

  it("copies into a Docs folder within the audience of the note and every embedded image", async () => {
    const f = await fixture();
    f.dependencies.destinationIsOwnerOnly.mockResolvedValue(false);
    f.dependencies.confirmPrivateWrite.mockResolvedValue(false);
    f.dependencies.audienceWithin.mockResolvedValue(true);
    const document = await f.convert(note, "move", f.dependencies);
    expect(f.documents().map(([url]) => url)).toEqual([document.url]);
    expect(f.dependencies.trash).toHaveBeenCalledTimes(1);
    const calls = f.dependencies.audienceWithin.mock.calls;
    // Before the write: the Docs folder, then the new assets folder, against each source.
    expect(calls.slice(0, 3)).toEqual([
      [note.url, `${ROOT}docs/`],
      [SOURCE, `${ROOT}docs/`],
      [SECOND, `${ROOT}docs/`],
    ]);
    expect(calls[3]).toEqual([note.url, `${ROOT}docs/birds/assets/`]);
    // After the write: each written file and its folder.
    expect(calls).toContainEqual([SECOND, document.url]);
    expect(calls).toContainEqual([SECOND, `${ROOT}docs/`]);
    for (const [image] of f.images()) {
      expect(calls).toContainEqual([note.url, image]);
      expect(calls).toContainEqual([note.url, new URL(".", image).href]);
    }
  });

  it.each([
    ["one image is shared more narrowly", async (source: string) => source !== SECOND],
    ["the comparison cannot be made", async () => Promise.reject(new Error("undecided"))],
  ])("refuses, writing nothing, when %s", async (_name, verdict) => {
    const f = await fixture();
    f.dependencies.destinationIsOwnerOnly.mockResolvedValue(false);
    f.dependencies.audienceWithin.mockImplementation(verdict);
    await expect(f.convert(note, "move", f.dependencies)).rejects.toBeInstanceOf(
      CopyToDocsPrivacyError,
    );
    expect(writes(f)).toEqual([]);
    expect(f.dependencies.trash).not.toHaveBeenCalled();
  });

  it("removes the copy when a written file's folder turns out wider after the write", async () => {
    const f = await fixture();
    f.dependencies.confirmPrivateWrite.mockResolvedValue(false);
    f.dependencies.audienceWithin.mockImplementation(
      async (_source, target) => target !== `${ROOT}docs/`,
    );
    const error = await f.convert(note, "move", f.dependencies).catch((e) => e);
    expect(error).toBeInstanceOf(CopyToDocsPrivacyError);
    expect(f.documents()).toEqual([]);
    expect(f.images()).toEqual([]);
    expect(f.dependencies.trash).not.toHaveBeenCalled();
  });

  it("updates a stored document only while it and its folder stay within the audience", async () => {
    const f = await fixture();
    f.dependencies.destinationIsOwnerOnly.mockResolvedValue(false);
    f.dependencies.audienceWithin.mockResolvedValue(true);
    // The move's trash fails after the document is published: the retry updates it.
    f.dependencies.trash.mockRejectedValueOnce(new Error("Trash failed"));
    await expect(f.convert(note, "move", f.dependencies)).rejects.toThrow("Trash failed");
    const edited = { ...note, body: `${note.body}<p>More</p>` };
    f.dependencies.audienceWithin.mockClear();
    const document = await f.convert(edited, "move", f.dependencies);
    expect(document.data.body).toContain("More");
    expect(f.dependencies.audienceWithin.mock.calls.slice(0, 2)).toEqual([
      [note.url, document.url],
      [SOURCE, document.url],
    ]);
  });
});
