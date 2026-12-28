// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { attachmentUrl, type ConversationTurn } from "@jeswr/agent-model";
import { describe, expect, it, vi } from "vitest";
import {
  againFiles,
  type DraftFile,
  draftFile,
  dropFile,
  FileRefused,
  forgetFiles,
  isPicture,
  messageFiles,
  messageWords,
  namedAs,
  readFile,
  storedAt,
  storeFiles,
} from "../src/apps/agent/lib/attachments";
import { createAgentClient } from "../src/apps/agent/lib/client";
import {
  appendOwnerTurn,
  newConversation,
  readConversationList,
  releaseFile,
  tidyConversation,
} from "../src/apps/agent/lib/conversation";
import { deleteConversation, hitIn, readAllTurns } from "../src/apps/agent/lib/conversation-names";
import { loadedRecords } from "../src/apps/agent/lib/readers";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 1, 2]);
const TALK = `${DEMO_ROOT}agent/conversations/talk/`;
const words = (name: string, text = "Milk, eggs", key = "a1b2c3d4"): DraftFile => ({
  key,
  name,
  blob: new Blob([text], { type: "text/plain" }),
});
type Answer = Response | "lost" | undefined;
async function talk(through: (method: string, url: string) => Answer = () => undefined) {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: [] });
  const requests: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const method = init?.method ?? "GET";
    requests.push(`${method} ${url.replace(TALK, "")}`);
    const answer = through(method, url);
    if (answer instanceof Response) return answer;
    const response = await pod.fetch(input, init);
    if (answer === "lost") throw new TypeError("Failed to fetch");
    return response;
  };
  const client = createAgentClient({
    fetch,
    storage: DEMO_ROOT,
    workspace: `${DEMO_ROOT}agent/`,
  });
  await newConversation(client, "talk");
  const send = (text: string, files: DraftFile[], tried = {}) =>
    appendOwnerTurn(client, "talk", DEMO_WEBID, text, undefined, [], tried, files);
  requests.length = 0;
  return { client, send, requests };
}

describe("choosing a file", () => {
  const none = vi.fn(async () => undefined);
  const chosen = (name: string, body: BlobPart, type = "") => new File([body], name, { type });
  it("takes pictures as redrawn, and names each file after what it is", async () => {
    const redraw = vi.fn(async () => new Blob([JPEG]));
    const holiday = await draftFile(chosen("IMG_1.HEIC", "raw", "image/heic"), redraw);
    expect(holiday).toMatchObject({ name: "IMG_1.jpg", blob: { type: "image/jpeg", size: 5 } });
    expect(holiday.key).toMatch(/^[0-9a-f]{32}$/);
    // By its bytes, whatever its name and type say.
    expect(await draftFile(chosen("scan.txt", PNG), redraw)).toMatchObject({ name: "scan.jpg" });
    expect(redraw).toHaveBeenCalledTimes(2);
  });
  it("takes text as older programs save it", async () => {
    const latin = new Uint8Array([0x43, 0x61, 0x66, 0xe9, 0x3b, 0x80, 0x34]);
    const read = async (name: string, body: BlobPart, type = "") =>
      (await draftFile(chosen(name, body, type), none)).blob?.text();
    expect(await read("budget.csv", latin)).toBe("Café;€4");
    expect(await read("budget", latin, "text/csv")).toBe("Café;€4");
    expect(await read("a.txt", new Uint8Array([0xff, 0xfe, 0x48, 0, 0x69, 0]))).toBe("Hi");
    expect(await read("b.txt", new Uint8Array([0xfe, 0xff, 0, 0x48, 0, 0x69]))).toBe("Hi");
  });
  it("leaves a GIF, a PDF and text as they are", async () => {
    const redraw = vi.fn();
    for (const [name, body, type] of [
      ["wave.gif", "GIF89a...", "image/gif"],
      ["plan.PDF", "%PDF-1.7", "application/pdf"],
      ["notes.md", "# Notes", "text/plain"],
    ] as const)
      expect(await draftFile(chosen(name, body), redraw)).toMatchObject({ name, blob: { type } });
    expect(redraw).not.toHaveBeenCalled();
  });
  it("says why a file can't be added", async () => {
    const why = (file: File, redraw = none) =>
      draftFile(file, redraw).then(
        () => "",
        (error) => {
          expect(error).toBeInstanceOf(FileRefused);
          return (error as Error).message;
        },
      );
    expect(await why(chosen("a.txt", ""))).toBe("“a.txt” is empty.");
    expect(await why(chosen("letter.docx", new Uint8Array([0x50, 0x4b, 3, 4])))).toBe(
      "“letter.docx” is a kind of file that your agent can't read. Save it as a PDF and add that.",
    );
    expect(await why(chosen("odd.txt", new Uint8Array([0, 1, 2, 0xff])))).toContain("can't read");
    // A picture that can't be drawn again could say where it was taken, so it is never sent.
    expect(await why(chosen("a.png", PNG))).toBe(
      "“a.png” couldn't be opened. It may be damaged, or too large for this device.",
    );
    expect(await why(chosen("IMG_2.HEIC", "raw", "image/heic"))).toBe(
      "“IMG_2.HEIC” is a kind of picture that can't be opened here. Save it as a JPEG or PNG first.",
    );
    expect(await why(chosen("book.txt", "x".repeat(10 * 1024 * 1024 + 1)))).toBe(
      "“book.txt” is too large. A file can be up to 10 MB.",
    );
    expect(await why(chosen("film.gif", `GIF89a${"x".repeat(3_500_000)}`))).toBe(
      "“film.gif” is too large. A GIF can be up to 3 MB.",
    );
    const large = vi.fn(async () => new Blob([PNG, new Uint8Array(3_500_000)]));
    expect(await why(chosen("huge.png", PNG), large as never)).toBe(
      "“huge.png” is too large for a picture.",
    );
    const folder = chosen("Photos", "x");
    vi.spyOn(folder, "slice").mockImplementation(() => {
      throw new Error("NotReadableError");
    });
    expect(await why(folder)).toBe("“Photos” couldn't be read.");
  });
  it("gives a name the ending of what is in the file", () => {
    expect(namedAs("photo", "image/webp")).toBe("photo.webp");
    expect(namedAs("photo.jpeg", "image/jpeg")).toBe("photo.jpeg");
    expect(namedAs("photo.jpeg", "text/plain")).toBe("photo.jpeg.txt");
    expect(namedAs("a.pdf", "text/plain")).toBe("a.pdf.txt");
    expect(namedAs(".png", "image/gif")).toBe(".png.gif");
    expect([isPicture("a.JPG"), isPicture("a.pdf")]).toEqual([true, false]);
  });
});

describe("sending files", () => {
  it("refuses to send a file with the right name but different contents", async () => {
    const { client, send } = await talk();
    await client.createContainer(`${TALK}files/`);
    await client.create(attachmentUrl(TALK, "a.txt", "a1b2c3d4"), "Other", "text/plain");
    await expect(send("Look", [words("a.txt")])).rejects.toThrow();
    expect((await client.list(TALK)).filter(({ container }) => !container)).toEqual([]);
  });
  it("puts them in the conversation, and then the message that names them", async () => {
    const { client, send, requests } = await talk();
    const turn = await send("", [words("Shopping list.txt"), words("b.txt", "Two", "b1b2c3d4")]);
    expect(turn.attachments).toEqual([
      attachmentUrl(TALK, "Shopping list.txt", "a1b2c3d4"),
      attachmentUrl(TALK, "b.txt", "b1b2c3d4"),
    ]);
    expect(requests.filter((line) => line.startsWith("PUT"))).toEqual([
      "PUT files/",
      "PUT files/a1b2c3d4-Shopping%20list.txt",
      "PUT files/b1b2c3d4-b.txt",
      "PUT 0.ttl",
    ]);
    expect(messageFiles(turn).map(({ name }) => name)).toEqual(["Shopping list.txt", "b.txt"]);
    expect(messageWords(turn)).toBe("Shopping list.txt, b.txt");
    expect(messageWords({ ...turn, text: "Hi" })).toBe("Hi");
    // The conversation is called after them, and is found by them.
    const [row] = loadedRecords(await readConversationList(client));
    expect(row).toMatchObject({
      title: "Shopping list.txt, b.txt",
      preview: "Shopping list.txt, b.txt",
    });
    const { turns } = await readAllTurns(client, [TALK], "now");
    const hit = hitIn(
      { ...(row as NonNullable<typeof row>), title: "x" },
      turns.get(TALK) ?? [],
      "SHOPPING",
    );
    expect(hit?.preview).toContain("Shopping list.txt");
    await expect(send("", [])).rejects.toThrow("Write a message");
  });
  it("sends nothing twice when an answer was lost", async () => {
    let lose = "files/a1b2c3d4";
    const { send, requests } = await talk((method, url) =>
      method === "PUT" && lose && url.includes(lose) ? "lost" : undefined,
    );
    const files = [words("a.txt"), words("b.txt", "Two", "b1b2c3d4")];
    const tried = {};
    await expect(send("Look", files, tried)).rejects.toThrow();
    // It had arrived: the second try finds it there, and goes on to the next.
    lose = "0.ttl";
    await expect(send("Look", files, tried)).rejects.toThrow();
    lose = "";
    requests.length = 0;
    const turn = await send("Look", files, tried);
    expect(turn.attachments).toHaveLength(2);
    expect(requests.filter((line) => line.startsWith("PUT files"))).toEqual([]);
  });
  it("uses the files of a sent message again where they are", async () => {
    const { client, send, requests } = await talk();
    const first = await send("Look", [words("a.txt")]);
    requests.length = 0;
    const again = againFiles(first);
    expect((await send("Look again", again)).attachments).toEqual(first.attachments);
    expect(requests.filter((line) => line.startsWith("PUT"))).toEqual(["PUT 1.ttl"]);
    // They belong to that conversation, and are not there for another one.
    await newConversation(client, "other");
    await expect(
      storeFiles(client, `${DEMO_ROOT}agent/conversations/other/`, again),
    ).rejects.toThrow("no longer here");
  });
  it("leaves nothing behind when the conversation was deleted meanwhile", async () => {
    const { client, send } = await talk();
    await send("Hello", []);
    const create = client.create;
    vi.spyOn(client, "create").mockImplementationOnce(async (url, body, type) => {
      await deleteConversation(client, TALK);
      return create(url, body, type);
    });
    await expect(send("Look", [words("a.txt")], { existing: true })).rejects.toThrow("deleted");
    expect(await client.list(TALK)).toEqual([]);
    expect(await client.list(client.paths.conversations)).toEqual([]);
    // Before anything was sent, there is nothing to take away.
    await expect(send("Look", [words("a.txt")], { existing: true })).rejects.toThrow("deleted");
  });
  it("still says so when what is left can't be deleted", async () => {
    let refuse = false;
    const { client, send } = await talk((method) =>
      refuse && method === "DELETE" ? new Response(null, { status: 500 }) : undefined,
    );
    await send("Hello", []);
    const create = client.create;
    vi.spyOn(client, "create").mockImplementationOnce(async (url, body, type) => {
      await client.discard(`${TALK}0.ttl`);
      refuse = true;
      return create(url, body, type);
    });
    await expect(send("Look", [words("a.txt")], { existing: true })).rejects.toThrow("deleted");
  });
  it("leaves nothing behind when an earlier try put a file in a deleted conversation", async () => {
    let fail = true;
    const { client, send } = await talk((method, url) =>
      fail && method === "PUT" && url.includes("b1b2c3d4")
        ? new Response(null, { status: 500 })
        : undefined,
    );
    const files = [words("a.txt"), words("b.txt", "Two", "b1b2c3d4")];
    await send("Hello", []);
    const create = client.create;
    vi.spyOn(client, "create").mockImplementationOnce(async (url, body, type) => {
      await deleteConversation(client, TALK);
      return create(url, body, type);
    });
    await expect(send("Look", files, { existing: true })).rejects.toThrow("500");
    fail = false;
    await expect(send("Look", files, { existing: true })).rejects.toThrow("deleted");
    expect(await client.list(client.paths.conversations)).toEqual([]);
  });
  it("takes a file away again that was taken out of a message", async () => {
    let fail = true;
    const { client, send } = await talk((method, url) =>
      fail && method === "PUT" && url.endsWith("0.ttl")
        ? new Response(null, { status: 500 })
        : undefined,
    );
    const [kept, taken] = [words("a.txt"), words("b.txt", "Two", "b1b2c3d4")];
    await releaseFile(client, "talk", taken);
    await expect(send("Look", [kept, taken])).rejects.toThrow("500");
    expect(await client.list(`${TALK}files/`)).toHaveLength(2);
    await releaseFile(client, "talk", taken);
    expect(await client.list(`${TALK}files/`)).toHaveLength(1);
    expect(storedAt(taken)).toBeUndefined();
    await dropFile(client, taken);
    // One that a message has after all stays where it is.
    fail = false;
    const turn = await send("Look", [kept]);
    await releaseFile(client, "talk", kept);
    expect((await client.list(`${TALK}files/`)).map(({ url }) => url)).toEqual(turn.attachments);
    // So does everything that belongs to a conversation with messages.
    await tidyConversation(client, TALK);
    expect(await client.list(TALK)).toHaveLength(2);
  });
  it("clears away a first message that never arrived, a day later", async () => {
    let modified = new Date().toISOString();
    let refuse = true;
    const { client, send } = await talk((method, url) => {
      if (method === "DELETE" && refuse) return new Response(null, { status: 500 });
      if (method === "PUT" && url.endsWith("0.ttl")) return new Response(null, { status: 500 });
      if (method !== "GET" || url !== TALK) return undefined;
      const body = `<> a <http://www.w3.org/ns/ldp#Container>; <http://www.w3.org/ns/ldp#contains> <files/>; <http://purl.org/dc/terms/modified> "${modified}"^^<http://www.w3.org/2001/XMLSchema#dateTime>. <files/> a <http://www.w3.org/ns/ldp#Container>.`;
      return new Response(body, { headers: { "content-type": "text/turtle" } });
    });
    await expect(send("Look", [words("a.txt")])).rejects.toThrow("500");
    const left = async () => (await client.list(`${TALK}files/`)).length;
    await readConversationList(client);
    expect(await left()).toBe(1);
    modified = "2026-01-01T00:00:00Z";
    // The list is there to read all the same when that fails.
    expect(loadedRecords(await readConversationList(client))).toEqual([]);
    expect(await left()).toBe(1);
    refuse = false;
    await readConversationList(client);
    expect(await left()).toBe(0);
  });
  it("sends its files again when they were cleared away before another try", async () => {
    let fail = true;
    const { client, send } = await talk((method, url) =>
      fail && method === "PUT" && url.endsWith("0.ttl")
        ? new Response(null, { status: 500 })
        : undefined,
    );
    const files = [words("a.txt")];
    await expect(send("Look", files)).rejects.toThrow("500");
    await tidyConversation(client, TALK);
    expect(await client.list(client.paths.conversations)).toEqual([]);
    fail = false;
    const turn = await send("Look", files);
    expect((await client.list(`${TALK}files/`)).map(({ url }) => url)).toEqual(turn.attachments);
  });
  it("never deletes a message that arrives while the rest is cleared away", async () => {
    const { client, send } = await talk();
    const discard = client.discard;
    vi.spyOn(client, "discard").mockImplementationOnce(async (url) => {
      await send("Just now", []);
      return discard(url);
    });
    await expect(tidyConversation(client, TALK)).rejects.toThrow("delete");
    expect(loadedRecords(await readConversationList(client))[0]?.title).toBe("Just now");
  });
  it.each(["files", "other"])("never removes turns in %s during cleanup", async (name) => {
    const { client, requests } = await talk();
    const folder = `${TALK}${name}/`;
    await client.createContainer(folder);
    await client.create(`${folder}0.ttl`, "");
    await tidyConversation(client, TALK);
    expect(requests.filter((request) => request.startsWith("DELETE"))).toEqual([]);
    expect(await client.list(folder)).toHaveLength(1);
  });
  it("never clears a file under a message that arrived during the file listing", async () => {
    const { client, send, requests } = await talk();
    const draft = words("a.txt");
    await storeFiles(client, TALK, [draft]);
    const list = client.list;
    let late = true;
    client.list = async (folder) => {
      const listed = await list(folder);
      if (late && folder === `${TALK}files/`) {
        late = false;
        await send("Keep this", [draft]);
      }
      return listed;
    };
    await tidyConversation(client, TALK);
    expect(requests.filter((request) => request.startsWith("DELETE"))).toEqual([]);
    expect(await list(`${TALK}files/`)).toHaveLength(1);
  });
  it("stops at a failure that is not about a file being there already", async () => {
    const { send } = await talk((method, url) =>
      method === "PUT" && url.endsWith("files/") ? new Response(null, { status: 507 }) : undefined,
    );
    await expect(send("Look", [words("a.txt")])).rejects.toThrow("507");
  });
});

describe("the files of a message", () => {
  const turn = {
    conversation: TALK,
    text: "",
    refersToProposal: [],
  } as unknown as ConversationTurn;
  it("are only those of its own conversation", () => {
    const own = attachmentUrl(TALK, "a.png", "a1b2c3d4");
    const attachments = [own, `${DEMO_ROOT}private/a1b2c3d4-b.png`, "https://evil.example/c.png"];
    expect(messageFiles({ ...turn, attachments })).toEqual([{ url: own, name: "a.png" }]);
    expect(messageFiles(turn)).toEqual([]);
  });
  it("are read once, as what they are and never as a page", async () => {
    const { client, send, requests } = await talk();
    const page = "<script>alert(1)</script>";
    const [url] = (await send("", [words("page.html", page)])).attachments as [string];
    forgetFiles(client, `${DEMO_ROOT}agent/conversations/other/`);
    expect((await readFile(client, url)).size).toBe(page.length);
    forgetFiles(client, TALK);
    requests.length = 0;
    const [one, two] = await Promise.all([readFile(client, url), readFile(client, url)]);
    expect(one).toBe(two);
    expect([one.type, await one.text()]).toEqual(["text/plain", page]);
    expect(requests).toHaveLength(1);
    // A long conversation doesn't fill the memory of a phone: the first are read again.
    for (let n = 0; n < 24; n++) {
      const next = `${TALK}files/d1b2c3${String(n).padStart(2, "0")}-n.txt`;
      await client.create(next, "n", "text/plain");
      await readFile(client, next);
    }
    requests.length = 0;
    await readFile(client, url);
    expect(requests).toHaveLength(1);
    await client.create(`${TALK}files/c1b2c3d4-odd`, new Blob([new Uint8Array([0])]), "image/png");
    expect((await readFile(client, `${TALK}files/c1b2c3d4-odd`)).type).toBe(
      "application/octet-stream",
    );
  });
  it("are asked for again after a failure, and never larger than they may be", async () => {
    let answer: Response | undefined = new Response(null, { status: 503 });
    const { client } = await talk((method) => (method === "GET" ? answer : undefined));
    const url = attachmentUrl(TALK, "a.txt", "a1b2c3d4");
    await expect(readFile(client, url)).rejects.toThrow("503");
    answer = new Response("x".repeat(10 * 1024 * 1024 + 1));
    await expect(readFile(client, url)).rejects.toThrow("too large");
    answer = new Response("words");
    expect(await (await readFile(client, url)).text()).toBe("words");
  });
});
