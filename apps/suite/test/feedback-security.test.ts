// AUTHORED-BY Codex GPT-6.1-Sol
import { describe, expect, it } from "vitest";
import { sniffAudio, validateAudio } from "../src/feedback/audio";
import {
  allowedOrigin,
  createGithubBackoff,
  createLimiter,
  readBody,
  visitorKey,
} from "../src/feedback/security";
import { box, bytes, m4a, ogg, webm } from "./feedback-audio-fixtures";

it("normalises IPv6 /64s including compressed and mapped addresses", () => {
  expect(visitorKey("2001:0db8:0000:0001::1234")).toBe(visitorKey("2001:db8:0:1:ffff::1"));
  expect(visitorKey("2001:db8:0:2::1")).not.toBe(visitorKey("2001:db8:0:1::1"));
  expect(visitorKey("::ffff:192.0.2.3")).toBe("192.0.2.3");
  expect(visitorKey("127.0.0.1")).toBe("127.0.0.1");
  expect(visitorKey("fake")).toBe("unknown");
});
it("limits turns by ten minutes and rolling day, submits by hour, and instance totals across visitors", () => {
  let now = 0;
  const limit = createLimiter(() => now, { turn: 9999, submit: 9999 });
  for (let i = 0; i < 30; i++) expect(limit("a", "turn")).toBeUndefined();
  expect(limit("a", "turn")).toBe(600_000);
  expect(limit("b", "turn")).toBeUndefined();
  for (let round = 1; round < 4; round++) {
    now += 600_000;
    for (let i = 0; i < 30; i++) expect(limit("a", "turn")).toBeUndefined();
  }
  now += 600_000;
  expect(limit("a", "turn")).toBeGreaterThan(0);
  for (let i = 0; i < 5; i++) expect(limit("a", "submit")).toBeUndefined();
  expect(limit("a", "submit")).toBe(3_600_000);
  now += 3_600_000;
  expect(limit("a", "submit")).toBeUndefined();
  now += 86_400_000;
  expect(limit("a", "turn")).toBeUndefined();
  const instance = createLimiter(() => now, { turn: 1, submit: 1 });
  expect(instance("x", "turn")).toBeUndefined();
  expect(instance("y", "turn")).toBeGreaterThan(0);
  expect(instance("x", "submit")).toBeUndefined();
  expect(instance("y", "submit")).toBeGreaterThan(0);
});
it("allows deployment and localhost origins exactly, or an explicit native allowlist", () => {
  const req = (origin: string) =>
    new Request("https://solid-suite.vercel.app/api", { headers: { Origin: origin } });
  expect(allowedOrigin(req("https://solid-suite.vercel.app"), {})).toBeDefined();
  expect(allowedOrigin(req("http://localhost:3210"), {})).toBeDefined();
  expect(allowedOrigin(req("https://solid-suite.vercel.app.evil.test"), {})).toBeUndefined();
  expect(allowedOrigin(req("http://localhost.evil.test"), {})).toBeUndefined();
  expect(allowedOrigin(new Request("https://solid-suite.vercel.app"), {})).toBeUndefined();
  expect(
    allowedOrigin(req("capacitor://localhost"), {
      FEEDBACK_ALLOWED_ORIGINS: "capacitor://localhost,https://localhost",
    }),
  ).toBe("capacitor://localhost");
  expect(
    allowedOrigin(req("http://localhost:3210"), {
      FEEDBACK_ALLOWED_ORIGINS: "https://example.com",
    }),
  ).toBeUndefined();
});
it("caps bodies using actual bytes even with missing or dishonest content-length", async () => {
  expect(await readBody(new Request("https://a.test", { method: "POST", body: "ok" }), 2)).toEqual(
    new TextEncoder().encode("ok"),
  );
  await expect(
    readBody(
      new Request("https://a.test", {
        method: "POST",
        body: "1234",
        headers: { "content-length": "1" },
      }),
      3,
    ),
  ).rejects.toMatchObject({ status: 413 });
  await expect(
    readBody(
      new Request("https://a.test", {
        method: "POST",
        body: "1",
        headers: { "content-length": "100" },
      }),
      3,
    ),
  ).rejects.toMatchObject({ status: 413 });
});
describe("audio admission", () => {
  const sniff = (...parts: (number[] | string)[]) => sniffAudio(bytes(...parts));
  it("sniffs supported containers and checks declared MIME", async () => {
    expect(sniffAudio(webm)).toBe("webm");
    expect(sniffAudio(ogg)).toBe("ogg");
    expect(sniffAudio(m4a)).toBe("m4a");
    expect(sniffAudio(new TextEncoder().encode("<script>bad</script>"))).toBeUndefined();
    expect(sniffAudio(webm.slice(0, 11))).toBeUndefined();
    expect(
      (await validateAudio(new File([webm], "a", { type: "audio/webm;codecs=opus" }))).ext,
    ).toBe("webm");
    expect((await validateAudio(new File([m4a], "a", { type: "audio/x-m4a" }))).ext).toBe("m4a");
    expect((await validateAudio(new File([ogg], "a", { type: "audio/ogg" }))).ext).toBe("ogg");
    await expect(validateAudio(new File([webm], "a", { type: "audio/mp4" }))).rejects.toThrow();
    await expect(validateAudio(new File([webm], "a", { type: "image/png" }))).rejects.toThrow();
    await expect(
      validateAudio(new File([new Uint8Array(3 * 1024 * 1024 + 1)], "a", { type: "audio/webm" })),
    ).rejects.toThrow();
    await expect(validateAudio(new File([], "a", { type: "audio/webm" }))).rejects.toThrow();
  });

  it("rejects payloads that only start like a recording", async () => {
    // Magic bytes alone no longer pass: each container's header must be well formed.
    const magic = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(sniffAudio(magic)).toBeUndefined();
    await expect(validateAudio(new File([magic], "a", { type: "audio/webm" }))).rejects.toThrow(
      "Use a WebM",
    );
    expect(sniffAudio(new TextEncoder().encode("OggS12345678"))).toBeUndefined();
    expect(sniffAudio(new TextEncoder().encode("0000ftypM4A 0000"))).toBeUndefined();
  });

  it("checks the WebM EBML header", () => {
    const head = [0x1a, 0x45, 0xdf, 0xa3];
    const segment = [0x18, 0x53, 0x80, 0x67, 0x81, 0];
    // A two-byte size, another header element before DocType, and a known Segment size.
    expect(sniff(head, [0x40, 0x0b, 0x42, 0x86, 0x81, 1, 0x42, 0x82, 0x84], "webm", segment)).toBe(
      "webm",
    );
    // Unknown header size, a zero length byte, and sizes that run past the end.
    expect(sniff(head, [0xff, 0x42, 0x82, 0x84], "webm", segment)).toBeUndefined();
    expect(sniff(head, [0x00], "webm", segment, segment)).toBeUndefined();
    expect(sniff(head, [0x01, 0, 0, 0, 0, 0, 0], "webm", segment)).toBeUndefined();
    expect(sniff(head, [0x87, 0x42, 0x82, 0x85], "webm", segment)).toBeUndefined();
    expect(sniff(head, [0x87, 0x42, 0x82, 0xff], "webm", segment)).toBeUndefined();
    expect(sniff(head, [0x87, 0x42, 0x00, 0x84], "webm", segment)).toBeUndefined();
    expect(sniff(head, [0x86, 0x42, 0x82, 0x84], "webm", segment)).toBeUndefined();
    // Another DocType, an oversized DocType, and no Segment after the header.
    expect(sniff(head, [0x8b, 0x42, 0x82, 0x88], "matroska", segment)).toBeUndefined();
    expect(sniff(head, [0x8c, 0x42, 0x82, 0x89], "webmwebmw", segment)).toBeUndefined();
    expect(sniff(head, [0x87, 0x42, 0x82, 0x84], "webm", [0x1f, 0x43, 0xb6, 0x75, 0x80, 0])).toBe(
      undefined,
    );
    expect(sniff(head, [0x87, 0x42, 0x82, 0x84], "webm", [0x81])).toBeUndefined();
    // A Segment ID cut off by the end of the file.
    expect(sniff(head, [0x87, 0x42, 0x82, 0x84], "webm", [0x18])).toBeUndefined();
  });

  it("checks the first Ogg page", () => {
    const page = (type: number, segments: number[]): [string, number[]] => [
      "OggS",
      [0, type, ...new Array(20).fill(0), segments.length, ...segments],
    ];
    expect(sniff(...page(2, [30]), "\x01vorbis", new Array(23).fill(0))).toBe("ogg");
    // Not the stream's first page, a version other than 0, no segments, a truncated page.
    expect(sniff(...page(0, [19]), "OpusHead", new Array(11).fill(0))).toBeUndefined();
    expect(
      sniff("OggS", [1, 2, ...new Array(20).fill(0), 1, 19], "OpusHead", new Array(11).fill(0)),
    ).toBe(undefined);
    expect(sniff(...page(2, []), new Array(20).fill(0))).toBeUndefined();
    expect(sniff(...page(2, [255]), "OpusHead", new Array(11).fill(0))).toBeUndefined();
    expect(sniff("OggS", [0, 2, ...new Array(6).fill(0)])).toBeUndefined();
    expect(sniff("OggS", [0, 2, ...new Array(20).fill(0), 9, 19])).toBeUndefined();
    // A page that holds something other than an Opus or Vorbis identification header.
    expect(sniff(...page(2, [19]), "OpusTags", new Array(11).fill(0))).toBeUndefined();
  });

  it("checks the MP4 box layout", () => {
    const ftyp = (brand: string) => box("ftyp", [...bytes(brand), 0, 0, 0, 0]);
    expect(sniff(ftyp("isom"), box("moov"))).toBe("m4a");
    // A 64-bit box size, and a final box that runs to the end of the file.
    const large = [0, 0, 0, 1, ...bytes("mdat"), 0, 0, 0, 0, 0, 0, 0, 17, 1];
    expect(sniff(ftyp("mp42"), box("moov"), large)).toBe("m4a");
    expect(sniff(ftyp("M4A "), box("moov"), [0, 0, 0, 0, ...bytes("mdat"), 1, 2])).toBe("m4a");
    // Wrong brand, no moov, and boxes that do not tile the file.
    expect(sniff(ftyp("avif"), box("moov"))).toBeUndefined();
    expect(sniff(ftyp("isom"), box("mdat"))).toBeUndefined();
    expect(sniff([0, 0, 0, 8], "ftypM4A ", box("moov"))).toBeUndefined();
    expect(sniff(ftyp("isom"), box("moov"), [0, 0])).toBeUndefined();
    expect(sniff(ftyp("isom"), box("moov"), [0, 0, 0, 1, ...bytes("mdat"), 0, 0])).toBeUndefined();
    expect(
      sniff(ftyp("isom"), box("moov"), [0, 0, 0, 1, ...bytes("mdat"), 0, 0, 0, 0, 0, 0, 0, 8]),
    ).toBe(undefined);
    expect(sniff(ftyp("isom"), [0, 0, 0, 4, ...bytes("moov")])).toBeUndefined();
    expect(sniff(ftyp("isom"), [0, 0, 0, 9, ...bytes("moov")])).toBeUndefined();
    expect(sniff(ftyp("isom"), [0, 0, 0, 8, 0, 1, 2, 3])).toBeUndefined();
  });
});

it("limits audio uploads to twenty per visitor per hour and applies an instance cap", () => {
  let now = 0;
  const limit = createLimiter(() => now);
  for (let i = 0; i < 20; i++) expect(limit("a", "audio")).toBeUndefined();
  expect(limit("a", "audio")).toBe(3_600_000);
  expect(limit("b", "audio")).toBeUndefined();
  now += 3_600_000;
  expect(limit("a", "audio")).toBeUndefined();
  const instance = createLimiter(() => now, { turn: 1, submit: 1, audio: 1 });
  expect(instance("a", "audio")).toBeUndefined();
  expect(instance("b", "audio")).toBeGreaterThan(0);
});

it("preserves a healthy budget and distinguishes GitHub permission failures from throttling", async () => {
  const backoff = createGithubBackoff(() => 1_800_000_000_000);
  for (const response of [
    Response.json({}, { headers: { "x-ratelimit-remaining": "50" } }),
    Response.json({ message: "Resource not accessible by integration" }, { status: 403 }),
    new Response("Forbidden", { status: 403 }),
  ])
    await expect(backoff.observe(response)).resolves.toBeUndefined();
  expect(() => backoff.check()).not.toThrow();
});
it("records a low-budget cooldown without discarding a successful response", async () => {
  let now = 1_800_000_000_000;
  const backoff = createGithubBackoff(() => now);
  await expect(
    backoff.observe(
      Response.json(
        { number: 123 },
        {
          status: 201,
          headers: { "x-ratelimit-remaining": "49", "x-ratelimit-reset": String(now / 1000 + 120) },
        },
      ),
    ),
  ).resolves.toBeUndefined();
  expect(() => backoff.check()).toThrow(expect.objectContaining({ status: 503, retryAfter: 120 }));
  now += 120_000;
  expect(() => backoff.check()).not.toThrow();
});
it.each([
  { reset: 180, retry: 90 },
  { reset: 90, retry: 180 },
])("honours the later primary reset ($reset) and retry HTTP date ($retry)", async ({
  reset,
  retry,
}) => {
  let now = 1_800_000_000_000;
  const backoff = createGithubBackoff(() => now);
  await expect(
    backoff.observe(
      Response.json(
        {},
        {
          status: 429,
          headers: {
            "x-ratelimit-remaining": "0",
            "x-ratelimit-reset": String(now / 1000 + reset),
            "retry-after": new Date(now + retry * 1000).toUTCString(),
          },
        },
      ),
    ),
  ).rejects.toMatchObject({ status: 503, retryAfter: 180 });
  now += 90_000;
  expect(() => backoff.check()).toThrow();
  now += 90_000;
  expect(() => backoff.check()).not.toThrow();
});
it("a secondary limit pauses uploads and new submissions alike", async () => {
  let now = 1_800_000_000_000;
  const backoff = createGithubBackoff(() => now);
  await expect(
    backoff.observe(
      Response.json(
        { message: "You have exceeded a secondary rate limit." },
        {
          status: 403,
          headers: {
            "x-ratelimit-remaining": "20",
            "retry-after": "90",
          },
        },
      ),
    ),
  ).rejects.toMatchObject({ status: 503, retryAfter: 90 });
  // Secondary limits can span endpoints, so uploads and submissions wait as well.
  expect(() => backoff.check()).toThrow(expect.objectContaining({ status: 503, retryAfter: 90 }));
  now += 90_000;
  expect(() => backoff.check()).not.toThrow();
});
