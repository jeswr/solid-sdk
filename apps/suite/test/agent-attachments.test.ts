// AUTHORED-BY Claude Opus 5.6
import { attachmentUrl, type ConversationTurn } from "@jeswr/agent-model";
import { describe, expect, it, vi } from "vitest";
import {
  againFiles,
  type DraftFile,
  draftFile,
  FileRefused,
  forgetFiles,
  isPicture,
  messageFiles,
  messageWords,
  namedAs,
  readFile,
  storeFiles,
} from "../src/apps/agent/lib/attachments";
import { createAgentClient } from "../src/apps/agent/lib/client";
import {
  appendOwnerTurn,
  newConversation,
  readConversationList,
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
    // One that can't be drawn here is sent as it is, if the agent can read it.
    expect(await draftFile(chosen("a.png", PNG), none)).toMatchObject({
      name: "a.png",
      blob: { type: "image/png" },
    });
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
      "Your agent can't read “letter.docx”. It can read pictures, PDFs and text files, so save it as a PDF first.",
    );
    expect(await why(chosen("book.txt", "x".repeat(10 * 1024 * 1024 + 1)))).toBe(
      "“book.txt” is too large. A file can be up to 10 MB.",
    );
    expect(await why(chosen("film.gif", `GIF89a${"x".repeat(3_500_000)}`))).toBe(
      "“film.gif” is too large. A GIF can be up to 3 MB.",
    );
    const large = new Blob([PNG, new Uint8Array(3_500_000)]);
    expect(await why(chosen("huge.png", large))).toBe("“huge.png” is too large for a picture.");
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
