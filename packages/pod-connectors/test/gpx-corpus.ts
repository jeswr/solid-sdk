// AUTHORED-BY Claude Fable 5.2
/**
 * TEST-ONLY synthetic GPX files in the shapes real exporters write (Garmin Connect, Strava,
 * GPSBabel, BaseCamp, komoot, Wahoo), plus a generator of well-formed plain GPX. "Plain" means
 * no comment, CDATA section, processing instruction beyond the XML declaration, DOCTYPE or
 * markup character inside an attribute value: the files every earlier version of the Garmin
 * GPX reader read, and which the in-place reader must read identically. No real person's data.
 */

export interface GpxCase {
  readonly name: string;
  readonly text: string;
}

const iso = (minute: number, second = 0) =>
  `2026-06-08T06:${String(30 + minute).padStart(2, "0")}:${String(second).padStart(2, "0")}Z`;

function points(
  count: number,
  body: (i: number) => string,
  attrs: (i: number) => string = (i) =>
    `lat="${(51.5 + i * 0.001).toFixed(6)}" lon="${(-0.12 + i * 0.0007).toFixed(6)}"`,
): string {
  let out = "";
  for (let i = 0; i < count; i++) out += `\n      <trkpt ${attrs(i)}>${body(i)}</trkpt>`;
  return out;
}

const garminConnect = `<?xml version="1.0" encoding="UTF-8"?>
<gpx creator="Garmin Connect" version="1.1"
  xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/11.xsd"
  xmlns:ns3="http://www.garmin.com/xmlschemas/TrackPointExtension/v1"
  xmlns="http://www.topografix.com/GPX/1/1"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:ns2="http://www.garmin.com/xmlschemas/GpxExtensions/v3">
  <metadata>
    <link href="connect.garmin.com">
      <text>Garmin Connect</text>
    </link>
    <time>2026-06-08T06:29:55.000Z</time>
  </metadata>
  <trk>
    <name>Riverside Running</name>
    <type>running</type>
    <trkseg>${points(
      12,
      (i) => `
        <ele>${(12.4 + i * 0.2).toFixed(1)}</ele>
        <time>${iso(i).replace("Z", ".000Z")}</time>
        <extensions>
          <ns3:TrackPointExtension>
            <ns3:atemp>21.0</ns3:atemp>
            <ns3:hr>${140 + i}</ns3:hr>
            <ns3:cad>${84 + (i % 3)}</ns3:cad>
          </ns3:TrackPointExtension>
        </extensions>
      `,
    )}
    </trkseg>
  </trk>
</gpx>
`;

const strava = `<?xml version="1.0" encoding="UTF-8"?>
<gpx creator="StravaGPX" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd http://www.garmin.com/xmlschemas/TrackPointExtension/v1 http://www.garmin.com/xmlschemas/TrackPointExtensionv1.xsd" version="1.1" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1" xmlns:gpxx="http://www.garmin.com/xmlschemas/GpxExtensions/v3">
 <metadata>
  <time>2026-06-08T17:00:00Z</time>
 </metadata>
 <trk>
  <name>Evening Ride &amp; caf&#233; stop</name>
  <type>cycling</type>
  <trkseg>${points(
    9,
    (i) => `
   <ele>${(30 + i).toFixed(1)}</ele>
   <time>${iso(i * 2, 30)}</time>
   <extensions>
    <power>${180 + i * 3}</power>
    <gpxtpx:TrackPointExtension>
     <gpxtpx:atemp>19</gpxtpx:atemp>
     <gpxtpx:hr>${120 + i}</gpxtpx:hr>
     <gpxtpx:cad>${80 + i}</gpxtpx:cad>
    </gpxtpx:TrackPointExtension>
   </extensions>
  `,
  )}
  </trkseg>
 </trk>
</gpx>
`;

const gpsBabel = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.0" creator="GPSBabel - https://www.gpsbabel.org" xmlns="http://www.topografix.com/GPX/1/0">
  <time>2026-06-07T09:00:00.000Z</time>
  <bounds minlat="51.400000000" minlon="-0.200000000" maxlat="51.600000000" maxlon="0.100000000"/>
  <wpt lat="51.501000000" lon="-0.119000000">
    <ele>14.000</ele>
    <time>2026-06-01T08:00:00Z</time>
    <name>Start gate</name>
    <cmt>Meet here</cmt>
    <sym>Flag, Blue</sym>
  </wpt>
  <trk>
    <name>ACTIVE LOG</name>
    <number>1</number>
    <trkseg>${points(
      7,
      (i) => `
        <ele>${(20 + i * 0.5).toFixed(3)}</ele>
        <time>${iso(i * 3)}</time>
        <course>${(i * 12.5).toFixed(1)}</course>
        <speed>${(2.5 + i * 0.1).toFixed(2)}</speed>
        <fix>3d</fix>
        <sat>9</sat>
      `,
    )}
    </trkseg>
  </trk>
</gpx>
`;

const baseCamp = `﻿${`<?xml version="1.0" encoding="utf-8" standalone="no"?>
<gpx xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxx="http://www.garmin.com/xmlschemas/GpxExtensions/v3" xmlns:wptx1="http://www.garmin.com/xmlschemas/WaypointExtension/v1" creator="BaseCamp" version="1.1">
  <metadata>
    <link href="http://www.garmin.com">
      <text>Garmin International</text>
    </link>
    <time>2026-05-30T12:00:00Z</time>
    <bounds maxlat="51.9" maxlon="0.3" minlat="51.1" minlon="-0.6" />
  </metadata>
  <wpt lat="51.2" lon="-0.3">
    <time>2026-05-01T10:00:00Z</time>
    <name>Hut</name>
    <sym>Lodge</sym>
    <extensions>
      <gpxx:WaypointExtension><gpxx:DisplayMode>SymbolAndName</gpxx:DisplayMode></gpxx:WaypointExtension>
    </extensions>
  </wpt>
  <rte>
    <name>Planned loop</name>
    <rtept lat="51.2" lon="-0.3"><name>Hut</name></rtept>
    <rtept lat="51.3" lon="-0.2"><name>Ford</name><time>2026-05-02T10:00:00Z</time></rtept>
  </rte>
  <trk>
    <name>Day 1</name>
    <desc>Out along the ridge</desc>
    <link href="https://example.org/day-1"><text>Day 1</text><type>text/html</type></link>
    <type>hiking</type>
    <extensions>
      <gpxx:TrackExtension><gpxx:DisplayColor>DarkGray</gpxx:DisplayColor></gpxx:TrackExtension>
    </extensions>
    <trkseg>${points(5, (i) => `<ele>${100 + i}</ele><time>${iso(i)}</time>`)}
    </trkseg>
    <trkseg>${points(
      4,
      (i) => `<ele>${120 + i}</ele><time>${iso(20 + i)}</time>`,
      (i) => `lon='${(-0.3 + i * 0.002).toFixed(5)}'  lat='${(51.25 + i * 0.002).toFixed(5)}' `,
    )}
    </trkseg>
  </trk>
  <trk>
    <name>Day 2</name>
    <trkseg>
      <trkpt lat="51.30" lon="-0.20"/>
      <trkpt lat="51.31" lon="-0.21" />
      <trkpt
        lat="51.32"
        lon="-0.22"
      ><ele>90</ele></trkpt>
    </trkseg>
  </trk>
</gpx>
`.replace(/\n/g, "\r\n")}`;

const komoot = `<?xml version='1.0' encoding='UTF-8'?>
<gpx version="1.1" creator="https://www.komoot.de" xmlns="http://www.topografix.com/GPX/1/1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">
  <metadata>
    <name>Morgenrunde um den See</name>
    <author>
      <link href="https://www.komoot.de">
        <text>komoot</text>
        <type>text/html</type>
      </link>
    </author>
  </metadata>
  <trk>
    <name>Morgenrunde um den See</name>
    <trkseg>${points(8, (i) => `\n        <ele>${(455.1 + i * 1.3).toFixed(6)}</ele>\n        <time>${iso(i * 4).replace("Z", ".000Z")}</time>\n      `)}
    </trkseg>
  </trk>
</gpx>`;

const wahoo = `<?xml version="1.0" encoding="UTF-8"?>
<gpx xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1" version="1.1" creator="Wahoo ELEMNT BOLT">
<metadata><time>2026-06-06T07:15:00Z</time></metadata>
<trk><name>Morning Ride</name><type>Biking</type><trkseg>${points(
  10,
  (i) =>
    `<ele>${5 + i}</ele><time>${iso(i * 2)}</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:atemp>17</gpxtpx:atemp><gpxtpx:hr>${130 + i}</gpxtpx:hr><gpxtpx:cad>${88 + i}</gpxtpx:cad></gpxtpx:TrackPointExtension></extensions>`,
)}
</trkseg></trk>
</gpx>`;

const untimedRoute = `<?xml version="1.0"?>
<gpx version="1.1" creator="route-planner">
  <metadata><name>Sunday plan</name><time>2026-06-05T20:00:00Z</time></metadata>
  <rte><name>Sunday plan</name><rtept lat="51.5" lon="-0.1"/><rtept lat="51.6" lon="-0.1"/></rte>
  <trk><name>Sunday plan</name><type>commute</type><trkseg>${points(6, () => "<ele>10</ele>")}</trkseg></trk>
</gpx>`;

const sparse = `<gpx version="1.1" creator="synthetic">
  <trk><name>Empty</name><trkseg></trkseg></trk>
  <trk/>
  <trk><trkseg/></trk>
  <trk><name></name><type/><trkseg><trkpt lat="1" lon="1"><time>2026-01-01T00:00:00Z</time></trkpt></trkseg></trk>
  <trk><name>   Padded
     name  </name><type> running </type><trkseg><trkpt lat="1" lon="1"/><trkpt lat="north" lon="east"><time>yesterday</time></trkpt><trkpt lat="91" lon="0"/><trkpt lat="1.01" lon="181"/><trkpt lat="1.02" lon="1"><time> </time></trkpt></trkseg></trk>
  <trk><cmt>No own name</cmt><trkseg><trkpt lat="2" lon="2"><name>WP1</name><time>2026-01-02T00:00:00Z</time></trkpt><trkpt lat="2.1" lon="2"><time>2026-01-02T01:00:00Z</time></trkpt></trkseg></trk>
  <trk><name>Tom &amp; Jerry &lt;3 &#x1F3C3; &bogus; &#0;</name><trkseg><trkpt lat="3" lon="3"><extensions><time>1999-01-01T00:00:00Z</time></extensions><time>2026-01-03T00:00:00Z</time></trkpt></trkseg></trk>
  <trk><name>Nested <b>markup</b></name><type><x/></type><trkseg><trkpt lat="4" lon="4"><time><when>2026-01-04T00:00:00Z</when></time></trkpt><trkpt lat="4.1" lon="4"><time>2026-01-04T02:00:00Z</time></trkpt></trkseg></trk>
  <trk><name>Repeated attributes</name><trkseg><trkpt lat="5" lat="6" lon="5" extra="1" lon="7"><time>2026-01-05T00:00:00Z</time></trkpt><trkpt lon="7.1" lat="6"/></trkseg></trk>
</gpx>`;

/** Extension elements whose names only start like GPX names: none of them is a GPX element. */
const lookalikes = [
  `<gpx><trk><name>Real</name><trkseg><trkpt lat="1" lon="1"><extensions><trkö>x</trkö></extensions></trkpt><trkpt lat="2" lon="2"/></trkseg></trk><extensions><trké><name>Hidden</name><trkpté lat="5" lon="5"/></trké></extensions></gpx>`,
  `<gpx><trk><extensions><nameé>Shadow</nameé><typeø>walk</typeø></extensions><name>Real</name><type>running</type><trkseg><trkpt lat="1" lon="1"/></trkseg></trk></gpx>`,
  `<gpx><trk><name>Real</name><trkseg><trkpt lat="1" lon="1"><extensions><timeß>1999-01-01T00:00:00Z</timeß></extensions><time>2026-01-01T00:00:00Z</time></trkpt><trkptš lat="9" lon="9"/><trkpt lat="1.5" lon="1"><time>2026-01-01T01:00:00Z</time></trkpt></trkseg></trk></gpx>`,
  `<gpx><trks><trk-x><name>No</name><trkpt lat="1" lon="1"/></trk-x></trks><trk.a/><trk_b/><trk:c/><trk><names>No</names><name.x>No</name.x><name>Yes</name><trkseg><trkpts lat="8" lon="8"/><trkpt lat="1" lon="1"/></trkseg></trk></gpx>`,
  `<gpx><x:trk><name>Extension</name><trkpt lat="1" lon="1"/></x:trk><TRK><name>Upper</name><trkpt lat="1" lon="1"/></TRK><trk><x:name>No</x:name><NAME>No</NAME><name>Lower</name><trkseg><x:trkpt lat="9" lon="9"/><TRKPT lat="9" lon="9"/><trkpt lat="1" lon="1"><x:time>1999-01-01T00:00:00Z</x:time><TIME>1998-01-01T00:00:00Z</TIME></trkpt></trkseg></trk></gpx>`,
];

function manyTracks(count: number): string {
  let out = '<?xml version="1.0"?>\n<gpx version="1.1" creator="synthetic">';
  for (let t = 0; t < count; t++)
    out += `\n  <trk><name>Track ${t}</name><type>${t % 2 ? "running" : "cycling"}</type><trkseg>${points(
      3,
      (i) => `<time>${iso(t % 20, i)}</time>`,
    )}</trkseg></trk>`;
  return `${out}\n</gpx>`;
}

const cut = (text: string, marker: string) => text.slice(0, text.lastIndexOf(marker));

/** Realistic exports. Each is well formed, except the three cut short between two elements. */
export const GPX_EXPORTS: readonly GpxCase[] = [
  { name: "garmin-connect", text: garminConnect },
  { name: "strava", text: strava },
  { name: "gpsbabel-1.0", text: gpsBabel },
  { name: "basecamp-crlf-bom", text: baseCamp },
  { name: "komoot", text: komoot },
  { name: "wahoo", text: wahoo },
  { name: "untimed-route", text: untimedRoute },
  { name: "sparse-tracks", text: sparse },
  ...lookalikes.map((text, i) => ({ name: `lookalike-${i}`, text })),
  { name: "sixty-tracks", text: manyTracks(60) },
  { name: "fifty-tracks", text: manyTracks(50) },
  { name: "waypoints-only", text: cut(gpsBabel, "<trk>") },
  { name: "no-gpx-at-all", text: "Activity Type,Title\nRunning,Morning" },
  { name: "cut-inside-a-track", text: cut(garminConnect, "<trkpt") },
  { name: "cut-inside-a-point", text: cut(strava, "<extensions>") },
  { name: "cut-inside-a-name", text: `${cut(wahoo, "<trk>")}<trk><name>Morning` },
];

function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ELEMENTS = [
  ...["trk", "trk", "trk", "trkseg", "trkseg", "trkpt", "trkpt", "trkpt", "trkpt"],
  ...["name", "name", "type", "time", "time", "time", "metadata", "extensions", "link", "text"],
  ...["desc", "wpt", "rte", "rtept", "ele", "gpxtpx:TrackPointExtension", "gpxtpx:hr", "x:time"],
  ...["x:trk", "x:name", "trkö", "nameé", "timeß", "trkpts", "names", "TRK", "Name", "trk.a"],
];
const TEXTS = [
  ...["2026-06-08T06:30:00Z", "2026-06-08T07:45:10.500Z", "2025-12-31T23:59:59+01:00", "yesterday"],
  ...["Morning Run", " Lunch ride ", "running", "cycling", "9", "12.5", "", "", " ", "\n    "],
  ...["Tom &amp; Jerry", "&lt;fast&gt;", "caf&#233;", "&#x1F3C3; go", "100% &bogus;", "a = 'b'"],
  ...["it's", 'say "hi"', "ünïcödé ✓", "/ slash >", "]] -- ? not markup >"],
];
const SPACES = [" ", " ", "  ", "\n      ", "\t", "\r\n"];

/**
 * Well-formed plain GPX with a random element tree: tracks, segments and points in and out of
 * their usual places, look-alike names, extension prefixes, every attribute quoting and
 * spacing XML allows. `>` appears in text (it is legal there) but never in an attribute value.
 */
export function generatedGpx(seed: number, count: number): GpxCase[] {
  const next = random(seed);
  const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)] as T;
  const number = (span: number) => ((next() - 0.5) * 2 * span).toFixed(Math.floor(next() * 7));
  const attributes = (name: string): string => {
    const quote = next() < 0.8 ? '"' : "'";
    const pairs: string[] = [];
    if (/pt$|^wpt$/.test(name) || next() < 0.1) {
      if (next() < 0.95) pairs.push(`lat=${quote}${number(next() < 0.9 ? 90 : 120)}${quote}`);
      if (next() < 0.95) pairs.push(`lon=${quote}${number(next() < 0.9 ? 180 : 240)}${quote}`);
      if (next() < 0.3) pairs.reverse();
    }
    if (next() < 0.15) pairs.push(`href=${quote}https://example.org/a?b=1&amp;c=2${quote}`);
    if (next() < 0.1)
      pairs.push(`note = ${quote}lat=5 lon=6 / it${quote === '"' ? "'" : '"'}s${quote}`);
    if (next() < 0.05) pairs.push(`xmlns:x${pick(SPACES)}=${pick(SPACES)}${quote}urn:x${quote}`);
    return pairs.map((pair) => pick(SPACES) + pair).join("") + (next() < 0.2 ? pick(SPACES) : "");
  };
  const element = (depth: number): string => {
    const name = pick(ELEMENTS);
    const attrs = attributes(name);
    if (next() < 0.12) return `<${name}${attrs}/>`;
    let inner = "";
    const children = depth >= 6 ? 0 : Math.floor(next() * (depth < 2 ? 6 : 4));
    if (children === 0 || next() < 0.15) inner += pick(TEXTS);
    for (let i = 0; i < children; i++) {
      if (next() < 0.5) inner += pick(SPACES);
      inner += element(depth + 1);
      if (next() < 0.1) inner += pick(TEXTS);
    }
    return `<${name}${attrs}>${inner}</${name}>`;
  };
  const out: GpxCase[] = [];
  for (let i = 0; i < count; i++) {
    let body = "";
    const top = 1 + Math.floor(next() * 5);
    for (let j = 0; j < top; j++) body += pick(SPACES) + element(1);
    const declaration = next() < 0.5 ? '<?xml version="1.0" encoding="UTF-8"?>\n' : "";
    out.push({
      name: `generated-${seed}-${i}`,
      text: `${declaration}<gpx version="1.1" creator="synthetic"${attributes("gpx")}>${body}\n</gpx>\n`,
    });
  }
  return out;
}
