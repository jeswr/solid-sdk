// AUTHORED-BY Claude Fable 5.2
/**
 * The in-place GPX reader: its scanner token by token, the track reader's rules and caps, and
 * a comparison with the block reader it replaced over realistic exports and generated
 * well-formed plain GPX (`test/gpx-corpus.ts`, `test/gpx-main.ts`).
 */
import { describe, expect, it } from "vitest";
import { GPX_EXPORTS, generatedGpx } from "../../test/gpx-corpus.js";
import { readGpxTracksMain } from "../../test/gpx-main.js";
import {
  GpxScanner,
  GpxToken,
  type GpxTrackVisitor,
  gpxHeaderTime,
  MAX_GPX_TRACKS,
  readGpxTracks,
} from "./gpx.js";

const KIND = Object.fromEntries(Object.entries(GpxToken).map(([name, kind]) => [kind, name]));

/** Every token of `xml`, as `Kind:text` (tags add their GPX name and `/` when self-closing). */
function tokens(xml: string): string[] {
  const scan = new GpxScanner(xml);
  const out: string[] = [];
  for (;;) {
    const kind = scan.next();
    const text = xml.slice(scan.start, scan.end);
    if (kind === GpxToken.Start)
      out.push(
        `Start:${scan.name}${scan.selfClosing ? "/" : ""}:${xml.slice(scan.attrs, scan.end)}`,
      );
    else if (kind === GpxToken.Close) out.push(`Close:${scan.name}:${scan.raw}`);
    else if (kind === GpxToken.Cdata) out.push(`Cdata:${scan.cdata()}`);
    else out.push(`${KIND[kind]}:${text}`);
    if (kind === GpxToken.End || kind === GpxToken.Broken) return out;
  }
}

interface Read {
  tracks: { name?: string; type?: string; points: [string?, string?, string?][] }[];
  complete?: boolean;
}

function collect(read: (visitor: GpxTrackVisitor) => boolean | undefined): Read {
  const tracks: Read["tracks"] = [];
  let points: [string?, string?, string?][] = [];
  const complete = read({
    point: (attrs, time) => points.push([attrs.lat, attrs.lon, time]),
    track(name, type, count) {
      expect(count).toBe(points.length);
      tracks.push({ name, type, points });
      points = [];
    },
  });
  expect(points).toEqual([]);
  return { tracks, complete };
}
const read = (xml: string, maxPoints = 100_000) =>
  collect((visitor) => readGpxTracks(xml, maxPoints, visitor));
const readMain = (xml: string, maxPoints = 100_000) =>
  collect((visitor) => {
    readGpxTracksMain(xml, maxPoints, visitor);
    return undefined;
  }).tracks;
/** The tracks of a file that is read to its end. */
const whole = (xml: string, maxPoints?: number) => {
  const result = read(xml, maxPoints);
  expect(result.complete).toBe(true);
  return result.tracks;
};

describe("GpxScanner", () => {
  it("reports each piece of markup with its bounds", () => {
    expect(
      tokens(
        `<?xml version="1.0"?><!DOCTYPE gpx><gpx a="1">t<!-- c --><![CDATA[<x> ]] ]]><trk/></gpx>tail`,
      ),
    ).toEqual([
      `Hidden:<?xml version="1.0"?>`,
      "Hidden:<!DOCTYPE gpx>",
      `Start:gpx: a="1">`,
      "Hidden:<!-- c -->",
      "Cdata:<x> ]] ",
      "Start:trk/:/>",
      "Close:gpx:gpx",
      "End:",
    ]);
    expect(tokens("")).toEqual(["End:"]);
    expect(tokens("no markup")).toEqual(["End:"]);
  });

  it("reads a name whole: it ends at white space, / or >", () => {
    expect(tokens("<trkö><Trk_1.a-b\t><_x\n/><:y\r></trkö ><名前>")).toEqual([
      "Start:trkö:>",
      "Start:Trk_1.a-b:\t>",
      "Start:_x/:\n/>",
      "Start::y:\r>",
      "Close:trkö:trkö",
      "Start:名前:>",
      "End:",
    ]);
  });

  it("treats a < that starts no name as text", () => {
    for (const text of [
      "1 < 2",
      "a <3 b",
      "<>",
      "</>",
      "< trk>",
      "</ trk>",
      "<-a>",
      "<.a>",
      "<{a>",
      "<[a>",
      "<@a>",
      "x<",
    ])
      expect(tokens(text)).toEqual(["Stray:<", "End:"]);
    expect(tokens("<<<a>")).toEqual(["Stray:<", "Stray:<", "Start:a:>", "End:"]);
  });

  it("ends a tag at the first > outside a quoted attribute value", () => {
    expect(tokens(`<a b="x>y" c='"z">'>`)).toEqual([`Start:a: b="x>y" c='"z">'>`, "End:"]);
    expect(tokens(`<a b='it"s' /></a c="'>'">`)).toEqual([
      `Start:a/: b='it"s' />`,
      "Close:a:a",
      "End:",
    ]);
    // A tag that is closed by "/" alone, and one whose "/" is not at its end.
    expect(tokens("<a/><b/ >")).toEqual(["Start:a/:/>", "Start:b:/ >", "End:"]);
  });

  it("binds the GPX prefix at the first start tag only, and only for <prefix:gpx>", () => {
    expect(tokens("</g:a><g:gpx><g:trk></g:trk><x:trk/><trk/><g:g:trk/>")).toEqual([
      "Close:g:a:g:a",
      "Start:gpx:>",
      "Start:trk:>",
      "Close:trk:g:trk",
      "Start:x:trk/:/>",
      "Start:trk/:/>",
      "Start:g:trk/:/>",
      "End:",
    ]);
    expect(tokens("<a><g:gpx><g:trk/>")).toEqual([
      "Start:a:>",
      "Start:g:gpx:>",
      "Start:g:trk/:/>",
      "End:",
    ]);
    expect(tokens("<gpx><gpx:trk/>")).toEqual(["Start:gpx:>", "Start:gpx:trk/:/>", "End:"]);
    expect(tokens("<a:b:gpx><a:b:trk/>")).toEqual(["Start:a:b:gpx:>", "Start:a:b:trk/:/>", "End:"]);
  });

  it("scans a DOCTYPE with its quotes, comments, processing instructions and subset", () => {
    for (const declaration of [
      "<!DOCTYPE gpx>",
      `<!DOCTYPE gpx SYSTEM "a>b.dtd">`,
      "<!DOCTYPE gpx PUBLIC 'it\">' \"it's>\">",
      "<!DOCTYPE gpx [ <!ENTITY a \"]>\"> <!ENTITY b ']>'> ]>",
      "<!DOCTYPE gpx [ <!-- ]> it's --> ]>",
      "<!DOCTYPE gpx [ <?p ]> don't ?> <??> ]>",
      "<!DOCTYPE gpx [ <![INCLUDE[ <!ELEMENT a (b)> ]]> ]>",
      "<!DOCTYPE gpx [ <!ELEMENT a (b)> <x ]>",
      "<!ELEMENT a>",
      "<!>",
    ])
      expect(tokens(`${declaration}<trk>`)).toEqual([
        `Hidden:${declaration}`,
        "Start:trk:>",
        "End:",
      ]);
  });

  it("reports markup that never ends", () => {
    for (const open of [
      "<!--",
      "<!-->",
      "<!--->",
      "<![CDATA[",
      "<![CDATA[ ]]",
      "<?pi",
      "<?>",
      "<!DOCTYPE gpx",
      "<!DOCTYPE gpx [",
      "<!DOCTYPE gpx [ ]",
      '<!DOCTYPE gpx "',
      "<!DOCTYPE gpx '>",
      "<!DOCTYPE gpx [ <!-- ]>",
      "<!DOCTYPE gpx [ <?p ]>",
      "<!",
      "<trk",
      "<trk ",
      "</trk",
      '<trk a="',
      "<trk a='>",
      "<trk a",
      "<trk <b>",
      "<trk<b>",
      "</trk<b>",
      '<trk a="1" <b>',
    ]) {
      const xml = `<gpx>kept${open}`;
      expect(tokens(xml)).toEqual(["Start:gpx:>", `Broken:${open}`]);
      // The broken token starts at its "<": everything before it is still text.
      const scan = new GpxScanner(xml);
      scan.next();
      expect(scan.next()).toBe(GpxToken.Broken);
      expect([scan.start, scan.end]).toEqual([9, xml.length]);
    }
  });
});

describe("GpxScanner.swallowed", () => {
  const swallowed = (xml: string) => {
    const scan = new GpxScanner(xml);
    for (;;) {
      const kind = scan.next();
      if (kind === GpxToken.End || kind === GpxToken.Broken) return scan.swallowed;
    }
  };
  it("is set by a track or point start or end inside a quoted value", () => {
    for (const value of [
      "<trk>",
      "<trk ",
      "<trk/>",
      "<trkpt\n",
      "</trk>",
      "</trkpt\t>",
      "a < b <trk>",
    ])
      for (const quote of ['"', "'"]) {
        expect(swallowed(`<gpx><a b=${quote}${value}${quote}/></gpx>`)).toBe(true);
        expect(swallowed(`<gpx></a b=${quote}${value}${quote}></gpx>`)).toBe(true);
      }
    expect(swallowed(`<g:gpx><a b="<g:trk>"/>`)).toBe(true);
    expect(swallowed(`<g:gpx><a b="</g:trkpt>"/>`)).toBe(true);
    expect(swallowed(`<g:gpx><a b="<trk>"/>`)).toBe(true);
    expect(swallowed(`<g:gpx b="<g:trk>">`)).toBe(true);
    // It stays set, and later values are not looked at again.
    expect(swallowed(`<gpx><a b="<trk>"/><a b="x" c="<name>"/>`)).toBe(true);
  });
  it("is not set by any other value, or outside a value", () => {
    for (const value of ["", "a<b", "<", "</", "<trkö>", "<trks>", "<trkp>", "<trkpts>", "<x:trk>"])
      expect(swallowed(`<gpx><a b="${value}" c='${value}'/></gpx>`)).toBe(false);
    for (const value of ["<trk", "<trkpt", "</trk", "<g:trk"])
      expect(swallowed(`<gpx><a b="${value}"/></gpx>`)).toBe(false);
    expect(swallowed(`<gpx><a b="<g:trk>"/>`)).toBe(false);
    expect(swallowed(`<x:doc><a b="<x:trk>"/>`)).toBe(false);
    expect(swallowed(`<g:gpx b="<x:trk>">`)).toBe(false);
    expect(swallowed(`<gpx><trk><trkpt lat="1" lon='1'/></trk><!-- "<trk>" --></gpx>`)).toBe(false);
    // A value whose quote never closes is unfinished markup, not a swallowed track.
    expect(swallowed(`<gpx><a b="<trk>`)).toBe(false);
  });
});

describe("gpxHeaderTime on the shared scanner", () => {
  const time = "2021-03-04T05:06:07Z";
  it("reads past a look-alike element instead of ending the header at it", () => {
    expect(gpxHeaderTime(`<gpx><trkö/><wpté></wpté><metadata><time>${time}</time>`)).toBe(time);
    expect(gpxHeaderTime(`<gpx><timeß>1999</timeß><time>${time}</time>`)).toBe(time);
    expect(gpxHeaderTime(`<gpx><g:rteñ/><time>${time}</time>`)).toBe(time);
    // An element is an element whatever its name starts with: a time inside one is not the
    // file's own.
    expect(gpxHeaderTime(`<gpx><é><time>${time}</time></é>`)).toBeUndefined();
  });
  it("reads past a DOCTYPE whose subset holds a quote in a processing instruction", () => {
    expect(
      gpxHeaderTime(`<!DOCTYPE gpx [ <?p don't ?> ]><gpx><metadata><time>${time}</time>`),
    ).toBe(time);
    expect(
      gpxHeaderTime(`<!DOCTYPE gpx [ <?p ]> <time>1999</time> ?> ]><gpx><time>${time}</time>`),
    ).toBe(time);
  });
  it("takes no time from a header with an unfinished tag", () => {
    expect(gpxHeaderTime(`<gpx><link <time>${time}</time>`)).toBeUndefined();
  });
  it("reads a time whose end tag holds white space", () => {
    expect(gpxHeaderTime(`<gpx><metadata><time>${time}</time ></metadata>`)).toBe(time);
    expect(gpxHeaderTime(`<gpx><time\n>\n ${time} </time\r\n\t></gpx>`)).toBe(time);
    expect(gpxHeaderTime(`<g:gpx><g:metadata><g:time >${time}</g:time ></g:metadata>`)).toBe(time);
  });
  it("reads a time given as CDATA, or cut by comments and processing instructions", () => {
    expect(gpxHeaderTime(`<gpx><metadata><time><![CDATA[${time}]]></time>`)).toBe(time);
    expect(gpxHeaderTime(`<gpx><time> <![CDATA[2021-03-04]]>T05:06:07Z\n</time>`)).toBe(time);
    expect(gpxHeaderTime(`<gpx><metadata><time>${time}<!-- c --></time>`)).toBe(time);
    expect(gpxHeaderTime(`<gpx><time><!-- a -->2021-03-04<?p x?>T05:06:07Z</time>`)).toBe(time);
    // References are decoded in text and stay literal in CDATA.
    expect(gpxHeaderTime("<gpx><time>&#50;021<![CDATA[&#50;]]></time>")).toBe("2021&#50;");
    // More pieces than one batch holds.
    expect(gpxHeaderTime(`<gpx><time>${"1<!---->".repeat(2500)}</time>`)).toBe("1".repeat(2500));
  });
  it("never takes the time from hidden content", () => {
    expect(gpxHeaderTime("<gpx><time><!-- 1999-01-01T00:00:00Z --></time>")).toBeUndefined();
    expect(gpxHeaderTime("<gpx><time><?t 1999-01-01T00:00:00Z ?></time>")).toBeUndefined();
    expect(gpxHeaderTime(`<gpx><time><!-- 1999 -->${time}<?t 1999 ?></time>`)).toBe(time);
    expect(gpxHeaderTime(`<gpx><time a="1999-01-01T00:00:00Z">${time}</time>`)).toBe(time);
    // A time closed only inside a comment, CDATA section or attribute value is not closed.
    expect(gpxHeaderTime(`<gpx><time>${time}<!-- </time> -->`)).toBeUndefined();
    expect(gpxHeaderTime(`<gpx><time>${time}<![CDATA[</time>]]>`)).toBeUndefined();
    expect(gpxHeaderTime(`<gpx><time><![CDATA[${time}]]`)).toBeUndefined();
    expect(gpxHeaderTime(`<gpx><time>${time}<!-- never ends </time>`)).toBeUndefined();
    // An empty time, and one that holds an element or a stray "<", give nothing.
    expect(gpxHeaderTime("<gpx><time> <!-- c --> </time>")).toBeUndefined();
    expect(gpxHeaderTime("<gpx><time><![CDATA[]]></time>")).toBeUndefined();
    expect(gpxHeaderTime(`<gpx><time><b>${time}</b></time>`)).toBeUndefined();
    expect(gpxHeaderTime(`<gpx><time>${time}<b/></time>`)).toBeUndefined();
    expect(gpxHeaderTime(`<gpx><time>${time} < 5</time>`)).toBeUndefined();
    expect(gpxHeaderTime(`<gpx><time>${time}</tim></time>`)).toBeUndefined();
    expect(gpxHeaderTime(`<gpx><time>${time}`)).toBeUndefined();
    // The end tag is the start tag's own name, prefix included.
    expect(gpxHeaderTime(`<g:gpx><g:time>${time}</time >`)).toBeUndefined();
    expect(gpxHeaderTime(`<g:gpx><time>${time}</g:time>`)).toBeUndefined();
  });
});

describe("readGpxTracks", () => {
  const pt = (lat: number, time?: string) =>
    `<trkpt lat="${lat}" lon="1">${time ? `<time>${time}</time>` : ""}</trkpt>`;

  it("reads names, types, points and times, in order", () => {
    expect(
      whole(
        `<gpx><trk><name> A </name><type>run</type><trkseg>${pt(1, "t1")}${pt(2)}</trkseg><trkseg><trkpt lon='4' lat='3'/></trkseg></trk><trk/><trk><trkpt/></trk></gpx>`,
      ),
    ).toEqual([
      {
        name: "A",
        type: "run",
        points: [
          ["1", "1", "t1"],
          ["2", "1", undefined],
          ["3", "4", undefined],
        ],
      },
      { name: undefined, type: undefined, points: [] },
      { name: undefined, type: undefined, points: [[undefined, undefined, undefined]] },
    ]);
    expect(whole("")).toEqual([]);
    expect(whole("<gpx><wpt/></gpx>")).toEqual([]);
  });

  it("keeps only a point's lat and lon, the last of each", () => {
    const seen: object[] = [];
    readGpxTracks(`<trk><trkpt lat="1" lon="2" lat='3' ele="4" __proto__="5"/></trk>`, 9, {
      point: (attrs) => seen.push(attrs),
      track: () => {},
    });
    expect(seen).toEqual([{ lat: "3", lon: "2" }]);
  });

  it("takes the first element of a name at any depth, and only when it is a leaf", () => {
    const named = (inner: string) => whole(`<trk>${inner}<trkpt/></trk>`)[0]?.name;
    expect(named("<name>A</name><name>B</name>")).toBe("A");
    expect(named("<extensions><name>Deep</name></extensions><name>B</name>")).toBe("Deep");
    expect(named("<name/><name>B</name>")).toBeUndefined();
    expect(named("<name></name><name>B</name>")).toBeUndefined();
    expect(named("<name>  </name>")).toBeUndefined();
    expect(named("<name>A<b/></name><name>B</name>")).toBeUndefined();
    expect(named("<name>A</b></name>")).toBeUndefined();
    expect(named("<name><name>A</name></name>")).toBeUndefined();
    // A bare "<" is not text the earlier reader accepted either.
    expect(named("<name>1 < 2</name>")).toBeUndefined();
    expect(named("<name>A &amp; B &#x41;&#0;</name>")).toBe("A & B A&#0;");
    // Left open: it ends with the track.
    expect(whole("<trk><trkpt/><name> open </trk>")[0]?.name).toBe("open");
    expect(whole("<trk><name>open")).toEqual([{ name: "open", type: undefined, points: [] }]);
    // A point's own name is the first one when the track has none before it.
    expect(whole("<trk><trkpt><name>P</name></trkpt></trk>")[0]?.name).toBe("P");
    const timed = (inner: string) => whole(`<trk><trkpt>${inner}</trkpt></trk>`)[0]?.points[0]?.[2];
    expect(timed("<x><time>deep</time></x><time>later</time>")).toBe("deep");
    expect(timed("<x:time>no</x:time><time>yes</time>")).toBe("yes");
    expect(timed("<time>open")).toBe("open");
    expect(whole("<trk><trkpt><time>open</trk>")[0]?.points).toEqual([
      [undefined, undefined, "open"],
    ]);
  });

  it("drops comments and processing instructions from a leaf and keeps CDATA as text", () => {
    const named = (inner: string) => whole(`<trk><name>${inner}</name><trkpt/></trk>`)[0]?.name;
    expect(named("A<!-- <b/> -->B<?p <c/> ?>C")).toBe("ABC");
    expect(named("<![CDATA[<trk> &amp; ]]>&amp;<![CDATA[]]>")).toBe("<trk> &amp; &");
    expect(named("<!-- only -->")).toBeUndefined();
    expect(named(" <![CDATA[ x ]]> ")).toBe("x");
    // A leaf cut into more pieces than one batch holds is still joined in order.
    const pieces = Array.from({ length: 3000 }, (_, i) => `${i % 10}<!---->`).join("");
    expect(named(pieces)).toBe(Array.from({ length: 3000 }, (_, i) => i % 10).join(""));
    expect(named(`${pieces}<b/>`)).toBeUndefined();
  });

  it("never reads an element out of hidden markup", () => {
    const real = `<trk><name>Real</name>${pt(1)}</trk>`;
    for (const hidden of [
      `<!-- ${real} -->`,
      `<![CDATA[${real}]]>`,
      `<?p ${real} ?>`,
      `<!DOCTYPE gpx [ <!ENTITY t '${real}'> <?p ]> ${real} ?> ]>`,
    ]) {
      expect(whole(`${hidden}<gpx>${real}</gpx>`)).toEqual([
        { name: "Real", type: undefined, points: [["1", "1", undefined]] },
      ]);
      // Inside a track the hidden points and names are not the track's.
      expect(whole(`<trk>${hidden}<name>Outer</name>${pt(2)}</trk>`)).toEqual([
        { name: "Outer", type: undefined, points: [["2", "1", undefined]] },
      ]);
    }
    // A track in an attribute value is hidden like the others, and the result says that a
    // value held one: no well-formed file has a "<" there.
    for (const hidden of [
      `<link href='${real}'/>`,
      `<link href="${real.replaceAll('"', "'")}"></link>`,
    ]) {
      expect(read(`${hidden}<gpx>${real}</gpx>`)).toEqual({
        tracks: [{ name: "Real", type: undefined, points: [["1", "1", undefined]] }],
        complete: false,
      });
      expect(read(`<trk>${hidden}<name>Outer</name>${pt(2)}</trk>`)).toEqual({
        tracks: [{ name: "Outer", type: undefined, points: [["2", "1", undefined]] }],
        complete: false,
      });
    }
  });

  it("says when a quoted value held a track, also when the track cap ends the reading", () => {
    const tracks = `<trk>${pt(1)}</trk>`.repeat(MAX_GPX_TRACKS);
    expect(read(`<gpx><x y'><trk>${pt(9)}</trk><z a='>'/>${tracks}<trk>`).complete).toBe(false);
    expect(read(`<gpx>${tracks}<x y'><trk>${pt(9)}</trk><z a='>'/>`).complete).toBe(true);
    expect(read(`<gpx><x y'><trk>${pt(9)}</trk><z a='>'/>${tracks}`).tracks).toHaveLength(
      MAX_GPX_TRACKS,
    );
  });

  it("reads white space inside tags, which the block reader could not", () => {
    const xml = `<trk\n><name\r\n>A</name\t><trkpt lat="1" lon="1" ><time >t</time ></trkpt ><trkpt lat="2" lon="2"/></trk >`;
    expect(whole(xml)).toEqual([
      {
        name: "A",
        type: undefined,
        points: [
          ["1", "1", "t"],
          ["2", "2", undefined],
        ],
      },
    ]);
    expect(readMain(xml)).not.toEqual(whole(xml));
    // A ">" inside an attribute value no longer ends the tag.
    const quoted = `<trk><name a="x>y">A</name><trkpt note=">" lat="1" lon="1"/></trk>`;
    expect(whole(quoted)).toEqual([
      { name: "A", type: undefined, points: [["1", "1", undefined]] },
    ]);
    expect(readMain(quoted)).not.toEqual(whole(quoted));
  });

  it("applies the point cap per track as it reads", () => {
    const xml = `<trk>${pt(1, "a")}${pt(2, "b")}${pt(3, "c")}</trk><trk>${pt(4)}</trk>`;
    expect(whole(xml, 2).map((t) => t.points.map((p) => p[0]))).toEqual([["1", "2"], ["4"]]);
    expect(whole(xml, 0).map((t) => t.points)).toEqual([[], []]);
    // The name is still the track's first, even past the cap.
    expect(whole(`<trk>${pt(1)}${pt(2)}<name>Late</name></trk>`, 1)[0]?.name).toBe("Late");
  });

  it("stops at the track cap without reading further", () => {
    expect(MAX_GPX_TRACKS).toBe(50);
    const one = `<trk>${pt(1)}</trk>`;
    expect(whole(one.repeat(49) + one).length).toBe(50);
    // The 51st track is not read, and neither is the broken markup after the 50th: the
    // reader stopped, so it reports nothing about what follows.
    expect(read(`${one.repeat(50)}${one}<!-- never ends`)).toMatchObject({ complete: true });
    expect(whole(`${one.repeat(50)}${one}`).length).toBe(50);
    expect(whole(`${"<trk/>".repeat(50)}${one}`).every((t) => t.points.length === 0)).toBe(true);
    expect(read(`${one.repeat(49)}<trk>${pt(2)}<!-- never ends`)).toMatchObject({
      complete: false,
    });
  });

  it("reports markup that never ends and keeps what precedes it", () => {
    expect(read(`<trk><name>A</name>${pt(1, "t")}<trkpt lat="2" lon="2"><time>t2<!-- x`)).toEqual({
      complete: false,
      tracks: [
        {
          name: "A",
          type: undefined,
          points: [
            ["1", "1", "t"],
            ["2", "2", "t2"],
          ],
        },
      ],
    });
    expect(read("<gpx><!-- x")).toEqual({ complete: false, tracks: [] });
    expect(read("<trk><name>A<trkpt")).toEqual({
      complete: false,
      tracks: [{ name: "A", type: undefined, points: [] }],
    });
  });
});

describe("in-place GPX reader against the block reader it replaced", () => {
  it("reads realistic exports identically, at every point cap", () => {
    let withTracks = 0;
    for (const { name, text } of GPX_EXPORTS)
      for (const cap of [100_000, 3, 1]) {
        const expected = readMain(text, cap);
        expect(whole(text, cap), `${name} at ${cap}`).toEqual(expected);
        if (expected.some((track) => track.points.length > 0)) withTracks++;
      }
    expect(withTracks).toBeGreaterThanOrEqual(40);
    // The exports are not trivially alike: names, types and times are all read from them.
    const garmin = whole(GPX_EXPORTS[0]?.text ?? "");
    expect(garmin.map((t) => [t.name, t.type, t.points.length])).toEqual([
      ["Riverside Running", "running", 12],
    ]);
    expect(garmin[0]?.points[11]).toEqual(["51.511000", "-0.112300", "2026-06-08T06:41:00.000Z"]);
    const baseCamp = whole(GPX_EXPORTS[3]?.text ?? "");
    // The earlier reader's rule, kept: the first <type> inside the track, here the link's.
    expect(baseCamp.map((t) => [t.name, t.type, t.points.length])).toEqual([
      ["Day 1", "text/html", 9],
      ["Day 2", undefined, 3],
    ]);
    expect(whole(GPX_EXPORTS.find((c) => c.name === "sixty-tracks")?.text ?? "").length).toBe(50);
  });

  it("reads 9,000 generated well-formed plain files identically", { timeout: 120_000 }, () => {
    let tracks = 0;
    let points = 0;
    for (const [seed, cap] of [
      [11, 100_000],
      [12, 100_000],
      [13, 2],
    ] as const)
      for (const { name, text } of generatedGpx(seed, 3000)) {
        const expected = readMain(text, cap);
        expect(whole(text, cap), name).toEqual(expected);
        tracks += expected.length;
        for (const track of expected) points += track.points.length;
      }
    // The generator does produce tracks with points, so the comparison is not vacuous.
    expect(tracks).toBeGreaterThan(9000);
    expect(points).toBeGreaterThan(9000);
  });
});
