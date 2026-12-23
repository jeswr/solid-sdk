// AUTHORED-BY Claude Fable 5.2
/** ChatGPT export edges: wrapper shapes, malformed nodes and parts, and the row cap. */
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { things } from "../../test/things.js";
import type { FileImportAdapter } from "../core/file-import.js";
import { fileImport, memoryFile, streamedBytesFile, TEST_POD_ROOT } from "../core/testing.js";
import { CLASSES, TextDocument } from "../core/vocab.js";
import { chatgptFileAdapter, parseChatgptExport } from "./file-adapter.js";

const DOC = `${TEST_POD_ROOT}integrations/chatgpt/documents/chatgpt-conversations.ttl`;
const message = (role: unknown, content: unknown, createTime?: unknown) => ({
  message: { author: role === undefined ? undefined : { role }, content, create_time: createTime },
});

describe("chatgpt export parser", () => {
  it("accepts a conversations wrapper and refuses other roots", () => {
    const wrapped = parseChatgptExport(JSON.stringify({ conversations: [{ title: "Wrapped" }] }));
    expect(wrapped.map((c) => c.title)).toEqual(["Wrapped"]);
    for (const root of [{ conversations: "none" }, { chats: [] }, 5, null])
      expect(parseChatgptExport(JSON.stringify(root))).toEqual([]);
    expect(parseChatgptExport("[{")).toEqual([]);
  });

  it("skips non-object entries, names untitled conversations and honours the limit", () => {
    const list = [null, "chat", { title: "  " }, { title: 7, id: "c2" }, { title: "Named" }];
    const parsed = parseChatgptExport(JSON.stringify(list));
    expect(parsed.map((c) => [c.title, c.key])).toEqual([
      ["Untitled conversation", "Untitled conversation|0"],
      ["Untitled conversation", "c2"],
      ["Named", "Named|2"],
    ]);
    expect(parseChatgptExport(JSON.stringify(list), 2)).toHaveLength(2);
  });

  it("keeps only textual parts from well-formed message nodes, in time order", () => {
    const [conversation] = parseChatgptExport(
      JSON.stringify([
        {
          title: "Parts",
          create_time: 1e300,
          mapping: {
            a: null,
            b: { message: "text" },
            c: message("assistant", { parts: ["Second", { text: "from object" }] }, 20),
            d: message(undefined, { parts: ["First", { image: "x" }, { text: 7 }, 4] }, 10),
            e: message("user", "bare string"),
            f: message("user", { parts: "not a list" }),
            g: message("user", { parts: ["", { text: "" }] }),
            h: message("tool", { parts: ["tool output"] }),
            i: message("user", { parts: ["Untimed"] }, "later"),
          },
        },
      ]),
    );
    expect(conversation?.transcript).toBe(
      "You: Untimed\n\nYou: First\n\nChatGPT: Second\nfrom object",
    );
    // A finite but unrepresentable create_time is not a date.
    expect(conversation?.created).toBeUndefined();
    const [unmapped] = parseChatgptExport(JSON.stringify([{ title: "No map", mapping: [] }]));
    expect(unmapped?.transcript).toBe("");
  });
});

describe("chatgpt file import", () => {
  it("skips non-object entries and stops at the row cap", async () => {
    const adapter: FileImportAdapter = {
      ...chatgptFileAdapter,
      importFile: (file, ctx) => chatgptFileAdapter.importFile(file, { ...ctx, maxRows: 2 }),
    };
    const { pod } = await fileImport(
      adapter,
      memoryFile(
        "conversations.json",
        JSON.stringify([7, { title: "One" }, "x", { title: "Two" }, { title: "Three" }]),
      ),
    );
    expect(
      things(pod.dataset(DOC), CLASSES.TextDigitalDocument, TextDocument)
        .map((d) => d.name)
        .sort(),
    ).toEqual(["One", "Two"]);
  });
});

// AUTHORED-BY Claude Opus 5.6
describe("the emailed ChatGPT ZIP", () => {
  const conversation = (id: string) => ({ title: `Chat ${id}`, id, create_time: 1, mapping: {} });
  const zipped = (files: Record<string, unknown>) =>
    streamedBytesFile(
      "export.zip",
      zipSync(
        Object.fromEntries(
          Object.entries(files).map(([name, data]) => [name, strToU8(JSON.stringify(data))]),
        ),
      ),
      4096,
    );

  it("adds the conversations of every numbered file together", async () => {
    const { pod, report } = await fileImport(
      chatgptFileAdapter,
      zipped({
        "conversations-001.json": [conversation("two")],
        "conversations-000.json": [conversation("one")],
        "user.json": { email: "synthetic@example.org" },
        "shared_conversations.json": [conversation("shared")],
      }),
    );
    const names = [...pod.dataset(report.written[0]?.url ?? "")]
      .filter((quad) => quad.predicate.value.endsWith("/name"))
      .map((quad) => quad.object.value);
    expect(names.sort()).toEqual(["Chat one", "Chat two"]);
  });

  it("explains a ZIP without conversations", async () => {
    await expect(fileImport(chatgptFileAdapter, zipped({ "user.json": {} }))).rejects.toThrow(
      "no ChatGPT conversations",
    );
  });
});
