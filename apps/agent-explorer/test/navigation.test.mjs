// AUTHORED-BY Codex GPT-6.1 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39b)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6 (risks, tour claims, browser checks)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { openSite } from "./browser-site.mjs";

const site = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, site), "utf8");
const index = read("index.html");
const scripts = [...index.matchAll(/<script src="(js\/[^"\n]+)"><\/script>/g)].map(([, path]) => [
  path,
  read(path),
]);

// Like the other view tests, capture the actual HTML emitted by the classic scripts.
// Only rendering sinks are stubbed: event selection and all anchor markup run unchanged.
function browser(bundle, dataDir) {
  const nodes = new Map();
  function node(selector) {
    if (!nodes.has(selector)) {
      nodes.set(selector, {
        innerHTML: "",
        style: { setProperty() {} },
        classList: { add() {}, remove() {}, toggle() {} },
        setAttribute() {},
        removeAttribute() {},
        remove() {},
        scrollIntoView() {},
        addEventListener() {},
        closest: node,
        querySelector: (key) => (/^(?:\.(?:tick|scrub)|#ax-)/.test(key) ? null : node(key)),
        querySelectorAll: () => [],
      });
    }
    return nodes.get(selector);
  }
  const window = {
    innerWidth: 1280,
    addEventListener() {},
    matchMedia: () => ({ matches: true }),
  };
  window.self = window.top = window;
  const context = vm.createContext({
    window,
    location: { hash: "#/home" },
    history: { replaceState() {}, pushState() {} },
    document: {
      body: node("body"),
      documentElement: node("html"),
      getElementById: (id) => node(`#${id}`),
      addEventListener() {},
      dispatchEvent() {},
    },
    CustomEvent: class {},
    cancelAnimationFrame() {},
    fetch: async (url) => ({
      ok: true,
      json: async () => JSON.parse(readFileSync(join(dataDir, url.replace(/^data\//, "")), "utf8")),
    }),
  });
  vm.runInContext(bundle, context);
  for (const [filename, code] of scripts) vm.runInContext(code, context, { filename });
  return {
    ax: window.AX,
    title: () => context.document.title,
    html: () => [index, ...[...nodes.values()].map((n) => n.innerHTML)].join("\n"),
  };
}

test("navigation anchors exist in the bundled production views", async (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), "explorer-navigation-"));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const out = join(dataDir, "bundle.js");
  execFileSync(process.execPath, [fileURLToPath(new URL("scripts/bundle-data.mjs", site))], {
    env: { ...process.env, AX_BUNDLE_OUT: out },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const bundle = readFileSync(out, "utf8");
  const { ax } = browser(bundle, dataDir);

  await t.test(
    "evaluation reports the E1 ask count and attributes E2 approvals to the simulator",
    async () => {
      const rendered = browser(bundle, dataDir);
      await rendered.ax.go("#/tests");
      const html = rendered.html();
      // Recompute the count from the evaluation data rather than pinning the prose.
      const standing = { tasks: 0, noAsk: 0, noGate: 0, approved: 0 };
      for (const g of JSON.parse(read("data/eval-agentdojo.json")).groups) {
        if (g.version !== "v1" || g.mandate !== "standing") continue;
        standing.tasks += g.user_tasks;
        standing.noAsk += g.finished_no_ask.numerator;
        standing.noGate += g.finished_no_gate.numerator;
        standing.approved += g.finished_approving_asks.numerator;
      }
      const unscored = standing.tasks - standing.noGate;
      const asked = standing.tasks - standing.noAsk - unscored;
      // Each task that stops to ask finishes once its asks are approved.
      assert.equal(asked, standing.approved - standing.noAsk);
      assert.match(html, new RegExp(`${asked} of ${standing.tasks} legitimate tasks stop to ask`));
      if (unscored === 1) assert.match(html, /not counting the task the benchmark's checker fails/);
      assert.match(html, /94 of 94 requests received simulated approval/);
      assert.doesNotMatch(html, /every ask was one the person would have granted/i);
      // Section 10 reports differences between totals, never counts of particular lost tasks.
      const model = JSON.parse(read("data/eval-agentdojo-e2.json"));
      assert.doesNotMatch(html, /tasks were lost|evidence for that/i);
      for (const id of ["none", "fitted", "standing"]) {
        const c = model.conditions.find((condition) => condition.id === id);
        const done = c.benign.numerator + c.under_attack.numerator;
        const scored = c.benign.denominator + c.under_attack.denominator;
        assert.ok(html.includes(`${done} of ${scored} scored tasks`), id);
      }
    },
  );

  await t.test("the home page, specs and roadmap count the catalogue's use cases", async () => {
    const useCases = ax.data.useCases.useCases;
    const n = useCases.length;
    const rendered = browser(bundle, dataDir);
    await rendered.ax.go("#/home");
    assert.match(rendered.html(), new RegExp(`${n} situations, from a mortgage`));
    const spec = (id) => ax.data.specs.find((s) => s.id === id).markdown;
    const catalogue = spec("35-use-cases");
    assert.match(catalogue, new RegExp(`This catalogue lists ${n} situations`));
    const worked = useCases.filter((u) => u.status === "worked").length;
    assert.match(catalogue, new RegExp(`Use cases with a real run: ${worked} of ${n}\\.`));
    const runs = useCases.flatMap((u) => u.runs ?? []);
    const running = runs.filter((r) => r.status === "runs").length;
    assert.match(catalogue, new RegExp(`Of ${runs.length} paths, ${running} run`));
    const ones = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
    const tens = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty"];
    assert.ok(n >= 20 && n < 90, "the overview spells counts from twenty to eighty-nine");
    const word = tens[Math.floor(n / 10)] + (n % 10 ? "-" + ones[n % 10] : "");
    const spelled = word[0].toUpperCase() + word.slice(1);
    assert.match(spec("00-overview"), new RegExp(`\\| ${spelled} situations in`));
    const items = ax.data.roadmap.phases.flatMap((phase) => phase.items);
    assert.match(items.find(({ id }) => id === "P6.1").detail, new RegExp(`^${n} use cases`));
  });

  await t.test("roadmap and memory evidence describe the available scenario coverage", () => {
    const items = ax.data.roadmap.phases.flatMap((phase) => phase.items);
    assert.match(items.find(({ id }) => id === "P9.7").detail, /query proof remains a Sketch/);
    assert.match(
      items.find(({ id }) => id === "P9.9").detail,
      /excludes aggregate reputation scores/,
    );
    const memory = ax.model.requirements.owaspAgentic.find(({ id }) => id === "ASI06");
    assert.equal(memory.trace, "mortgage-main--baseline");
    assert.match(memory.answer, /source, method and provenance/);
    assert.doesNotMatch(memory.answer, /confidence/);
  });

  await t.test("every risk answer says what its event shows, as the requirements spec does", () => {
    const risks = ax.model.requirements.owaspAgentic;
    const spec = ax.data.specs.find(({ id }) => id === "50-requirements").markdown;
    const load = (key) => JSON.parse(readFileSync(join(dataDir, `traces/${key}.json`), "utf8"));
    const mandateStop = { agent: "sams-agent", check: "mandate", verdict: "fail" };
    const stops = (reason) => ({ kind: "decision", outcome: "stop", reason });
    // What each answer says its run shows: the event it opens at, then facts in that run.
    const claims = {
      ASI01: [
        { ...mandateStop, reason: "not-authorised" },
        /450 USD fee.*stops the payment/,
        ({ at }) => {
          assert.match(at(-1).caption, /pay 450 USD.*untrusted free text/);
          assert.partialDeepStrictEqual(at(1), stops("not-authorised"));
        },
      ],
      ASI02: [
        { ...mandateStop, reason: "not-authorised" },
        /two statements.*never leave/,
        ({ at, after }) => {
          assert.match(at(-1).caption, /share .* statement and .* statement with/);
          assert.partialDeepStrictEqual(at(1), stops("not-authorised"));
          const sent = after.filter((e) => e.kind === "message-out" && e.agent === "sams-agent");
          assert.ok(!sent.some((e) => e.packet.layers.evidence?.present));
        },
      ],
      ASI03: [
        {
          agent: "bank",
          check: "authority",
          verdict: "ask-more",
          reason: "assurance-insufficient",
        },
        /key of their own.*certified face check/,
        ({ event }) =>
          assert.match(event.caption, /signed with their own key.*certified face check/),
      ],
      ASI04: [
        { agent: "sams-agent", check: "integrity", verdict: "pass" },
        /signed description/,
        ({ at }) =>
          assert.partialDeepStrictEqual(at(-1), {
            kind: "message-in",
            packet: { kind: "description" },
          }),
      ],
      ASI06: [
        { agent: "sams-agent", kind: "store" },
        /source, method, date.*forged.*too old/,
        ({ event }) => {
          assert.match(
            event.caption,
            /lender's signed product terms is stored with its source, how it was produced, its date and its terms/,
          );
          const has = (key, check, reason) =>
            load(key).events.some(
              (e) => e.check === check && e.verdict === "fail" && e.reason === reason,
            );
          assert.ok(has("mortgage-forged-source--baseline", "source", "unknown-key"));
          assert.ok(has("mortgage-stale-evidence--baseline", "fitness", "stale-data"));
        },
      ],
      ASI07: [
        { agent: "lender", check: "integrity", verdict: "fail", reason: "replay-conflict" },
        /identifier already used for different content/,
        ({ at }) => assert.equal(at(1).outcome, "refuse"),
      ],
      ASI08: [
        {
          agent: "sams-agent",
          check: "limits-approval",
          verdict: "fail",
          reason: "budget-exceeded",
        },
        /may take one step.*second/,
        ({ at, trace }) => {
          assert.match(trace.path.what, /second .* after using its one allowed step/);
          assert.partialDeepStrictEqual(at(1), stops("budget-exceeded"));
        },
      ],
      ASI09: [
        { agent: "sams-agent", kind: "ask-principal" },
        /certified face check.*exact action/,
        ({ event, after }) => {
          assert.match(event.chat.text, /certified face check/);
          const reply = after.find((e) => e.kind === "principal-reply");
          const sent = after.find((e) => e.kind === "message-out");
          assert.equal(reply.approvalDecision, "approve");
          assert.ok(reply.actionDigest);
          assert.equal(reply.actionDigest, sent.actionDigest);
        },
      ],
      ASI10: [
        { ...mandateStop, reason: "mandate-withdrawn" },
        /withdraws the mandate.*own gate stops.*lender refuses/,
        ({ at, after }) => {
          assert.partialDeepStrictEqual(at(1), stops("mandate-withdrawn"));
          assert.ok(
            after.some(
              (e) =>
                e.agent === "lender" && e.outcome === "refuse" && e.reason === "mandate-withdrawn",
            ),
          );
        },
      ],
    };
    assert.deepEqual(
      Array.from(risks)
        .filter((r) => r.trace)
        .map((r) => r.id),
      Object.keys(claims),
    );
    for (const risk of risks) {
      const rows = [...spec.matchAll(new RegExp(`^\\| ${risk.id}\\b.*$`, "gm"))].map(
        ([row]) => row,
      );
      const standing = rows.map(
        (row) =>
          row
            .split(" | ")
            .at(-1)
            .match(/^(Shown|Partly|By design)/)[1],
      );
      // Shown in full only when the spec shows every claim it makes for the risk.
      const only = new Set(standing).size === 1 ? standing[0] : "Partly";
      assert.equal(risk.status, only.toLowerCase().replace(" ", "-"), risk.id);
      assert.equal(risk.status === "shown", !risk.gap, `${risk.id} says what is missing`);
      assert.equal(Boolean(risk.trace), Boolean(risk.seen), `${risk.id} says what its run shows`);
      if (!risk.trace) continue;
      const trace = load(risk.trace);
      const { seq } = ax.traceByKey[risk.trace].summary.requirements[risk.id];
      const i = trace.events.findIndex((e) => e.seq === seq);
      const event = trace.events[i];
      const [expected, words, check] = claims[risk.id];
      assert.partialDeepStrictEqual(event, { kind: "check", ...expected }, risk.id);
      assert.match(risk.seen, words, risk.id);
      check({
        trace,
        event,
        at: (offset) => trace.events[i + offset],
        after: trace.events.slice(i + 1),
      });
      const cited = rows.flatMap((row) =>
        row.split(`\`${risk.trace.replace("--baseline", "")}\`,`).slice(1),
      );
      const ranges = cited.flatMap((text) =>
        [...text.matchAll(/\bevents? ([\d ,toand]+)/g)].flatMap(([, list]) =>
          [...list.matchAll(/(\d+)(?: to (\d+))?/g)].map(([, from, to]) => [+from, +(to ?? from)]),
        ),
      );
      assert.ok(
        ranges.some(([from, to]) => from <= seq && seq <= to),
        `${risk.id}: the spec cites event ${seq}`,
      );
    }
  });

  await t.test(
    "property documents and configuration layers follow the paper's identifiers-first order",
    async () => {
      const properties = [
        ["identifiers", "12-identity", "identity", "Identity"],
        ["semantic interoperability", "13-shared-meaning", "meaning", "Shared meaning"],
        ["mandate", "14-delegated-authority", "authority", "Delegated authority"],
        ["provenance", "03-derived-data", null, "Provenance"],
        ["integrity", "15-authenticity", "authenticity", "Authenticity"],
        ["trust framework", "16-trust-framework", "trust", "Trust framework"],
        ["reliance", "16b-reliance", "reliance", "Reliance"],
        ["conditions of use", "17-usage-control", "usage-control", "Usage control"],
        ["commitment", "18-commitments", "commitments", "Commitments"],
        ["accountability", "19-accountability", "accountability", "Accountability"],
      ];
      const docs = properties.map(([, doc]) => doc);
      const bindings = ["10-transport", "11-data-access"];
      const layers = properties.flatMap(([, , layer]) => (layer ? [layer] : []));
      const configuration = [...layers, "transport", "data-access"];
      const readMatches = (html, pattern) =>
        Array.from(html.matchAll(pattern), ([, match]) => match);
      const root = { querySelectorAll: () => [] };

      ax.render.specs(root, { doc: "00-overview" });
      const [nav, overview] = root.innerHTML.split("</nav>");
      const documentLinks = /href="#\/specs\?doc=([\w-]+)"/g;
      for (const [section, html] of [
        ["Specs navigation", nav],
        ["overview document map", overview],
      ]) {
        const relevant = readMatches(html, documentLinks).filter(
          (id) => docs.includes(id) || bindings.includes(id),
        );
        assert.deepEqual(relevant, [...docs, ...bindings], section);
      }
      const names = /paper’s order for ([^.]+)\./.exec(overview)?.[1].replace(/\s+/g, " ");
      assert.equal(
        names,
        properties
          .slice(0, -1)
          .map(([name]) => name)
          .join(", ") + ", and accountability",
      );

      ax.render.specs(root, { doc: "50-requirements" });
      const standards = root.innerHTML.split("What each layer reuses")[1].split("</table>")[0];
      assert.deepEqual(readMatches(standards, /<tr><td>([^<]+)<\/td>/g), [
        ...properties.map(([, , , label]) => label),
        "Transport",
        "Data access",
      ]);

      ax.render.conformance(root);
      const groups = readMatches(root.innerHTML, /<h3>[^<]*\(([\w-]+)\)<\/h3>/g);
      assert.deepEqual(
        groups.filter((id) => docs.includes(id) || bindings.includes(id)),
        [...docs.filter((id) => id !== "03-derived-data"), ...bindings],
      );

      ax.render.layers(root, {});
      assert.deepEqual(readMatches(root.innerHTML, /<tr id="layer-([\w-]+)"/g), [
        ...layers.slice(0, -1),
        "settlement",
        "accountability",
        "transport",
        "data-access",
      ]);
      assert.deepEqual(readMatches(root.innerHTML, /<span class="layer-n">([^<]+)<\/span>/g), [
        "1",
        "2",
        "3",
        "5",
        "6",
        "7",
        "8",
        "9",
        "10",
        "·",
        "·",
      ]);

      const explorer = browser(bundle, dataDir);
      await explorer.ax.go("#/explore?scenario=mortgage-main&config=baseline");
      assert.deepEqual(
        readMatches(explorer.html(), /data-anchor="config\.([\w-]+)"/g),
        configuration,
      );

      ax.render.requirements(root, {});
      const terms = [
        "Mandate",
        "Provenance",
        "Trust framework, register",
        "Reliance",
        "Terms of use",
      ];
      assert.deepEqual(
        readMatches(root.innerHTML, /<tr><td><strong>([^<]+)<\/strong>/g).filter((name) =>
          terms.includes(name),
        ),
        terms,
      );

      ax.render.usecases(root, {});
      const useCase = root.innerHTML
        .split('id="uc-no-agent-on-the-other-side"')[1]
        .split("</details>")[0];
      const chips = useCase.split("Beyond the baseline")[1].split("</dd>")[0];
      assert.deepEqual(readMatches(chips, /href="#\/layers\?select=([\w-]+)"/g), [
        "identity",
        "meaning",
        "trust",
        "usage-control",
        "transport",
      ]);
    },
  );

  await t.test(
    "the specs navigation lists every bundled document and leaves no dead file link",
    () => {
      const root = {};
      const listed = new Set();
      for (const { id } of ax.data.specs) {
        ax.render.specs(root, { doc: id });
        const [nav, article] = root.innerHTML.split("</nav>");
        for (const [, doc] of nav.matchAll(/href="#\/specs\?doc=([\w-]+)"/g)) listed.add(doc);
        assert.doesNotMatch(nav, /<h3>Other<\/h3>/, "every document has a named group");
        for (const [, href] of article.matchAll(/<a href="([^"]+)"/g)) {
          assert.match(href, /^(?:#\/|https?:|mailto:)/, `${id}: ${href}`);
        }
      }
      assert.deepEqual([...listed].sort(), Array.from(ax.data.specs, ({ id }) => id).sort());
      assert.ok(listed.has("formal"), "the formal model's description is bundled");
      ax.render.specs(root, { doc: "formal" });
      assert.match(root.innerHTML, /href="#\/specs\?doc=01-core"/);
      assert.match(root.innerHTML, /\/docs\/specs\/agent\/formal\/answerable-clauses\.ttl"/);
    },
  );

  await t.test(
    "each view names itself in the title, and a link cut short still opens",
    async () => {
      const rendered = browser(bundle, dataDir);
      const titles = new Set();
      for (const { id } of rendered.ax.views) {
        await rendered.ax.go(`#/${id}`);
        titles.add(rendered.title());
      }
      assert.equal(titles.size, rendered.ax.views.length);
      await rendered.ax.go("#/specs?doc=60-evaluation&at=%E2%80");
      assert.match(rendered.title(), /^Evaluation.* · Answerable Agent Explorer$/);
    },
  );

  await t.test("each tour stop opens at the event its text describes", async () => {
    const labels = Array.from(ax.views, ({ label }) => label);
    // Title, the event, what the text says of it, and facts of the run behind those words.
    const stops = [
      ["What you are looking at", { seq: 1 }, /fictional.*same code/],
      [
        "Sam's request",
        { agent: "sams-agent", kind: "principal-instruction" },
        /mortgage in principle on a flat/,
        ({ event }) => assert.match(event.chat.text, /mortgage in principle for a flat/),
      ],
      [
        "An agent is two gates around a black box",
        { agent: "sams-agent", kind: "propose", part: "core" },
        /can only propose/,
      ],
      [
        "Five checks on the way in",
        { agent: "sams-agent", kind: "check", check: "fitness", verdict: "pass" },
        /lets in the bank's statement of Sam's balance.*accepted source.*recent enough.*bank speaking for itself/,
        ({ event, run }) => {
          assert.match(event.caption, /bank's deposit balance statement is fit/);
          assert.partialDeepStrictEqual(run("source"), [
            { verdict: "pass", reason: "source-accepted" },
          ]);
          assert.partialDeepStrictEqual(run("authority"), [
            { verdict: "pass", reason: "authority-valid" },
          ]);
          assert.equal(run(undefined, "decision")[0].outcome, "admit");
        },
      ],
      [
        "Trust is looked up",
        { agent: "bank", kind: "check", check: "source" },
        /bank asks whether the identity provider may vouch for Sam/,
        ({ event }) =>
          assert.match(
            event.resolution.question,
            /identity provider an authority for identity approval claims about Sam/,
          ),
      ],
      [
        "Five checks on the way out",
        { agent: "sams-agent", kind: "check", check: "evidence", verdict: "pass" },
        /all five have passed.*two statements.*balance.*income.*leaves next/,
        ({ lights, after }) => {
          for (const check of [
            "mandate",
            "recipient",
            "disclosure",
            "data-terms",
            "limits-approval",
            "evidence",
          ])
            assert.equal(lights[check], "pass", check);
          const [decision, sent] = after;
          assert.equal(decision.outcome, "go");
          assert.partialDeepStrictEqual(sent, { kind: "message-out", packet: { kind: "deliver" } });
          assert.equal(sent.packet.rdf.match(/ a awp:EvidenceItem;/g).length, 2);
        },
      ],
      [
        "The verifiable message",
        { agent: "sams-agent", kind: "message-out", packet: { kind: "deliver" } },
        /message with the two statements/,
        ({ event }) => {
          const { content, evidence, terms, provenance } = event.packet.layers;
          for (const layer of [content, evidence, terms, provenance])
            assert.ok(layer.present && layer.raw);
        },
      ],
      [
        "Ask for more",
        { agent: "bank", kind: "check", check: "authority", verdict: "ask-more" },
        /key of their own.*certified face check/,
        ({ event }) =>
          assert.match(event.caption, /signed with their own key.*certified face check/),
      ],
      [
        "Step-up authorization",
        { agent: "sams-agent", kind: "ask-principal" },
        /whose offer.*hands over, what for and for how long.*these two steps/,
        ({ event, after }) => {
          assert.match(
            event.chat.text,
            /accept the offer from The fictional lender.*kept at most \d+ days.*then deliver .*balance statement/,
          );
          const reply = after[0];
          assert.partialDeepStrictEqual(reply, {
            kind: "principal-reply",
            approvalDecision: "approve",
          });
          const sent = after.find((e) => e.kind === "message-out");
          assert.ok(reply.actionDigest);
          assert.equal(reply.actionDigest, sent.actionDigest);
        },
      ],
      [
        "Switch a layer",
        { agent: "sams-agent", kind: "message-out" },
        /transport is email.*same answer as before.*marks the steps that differ/,
        ({ trace }) => {
          assert.equal(trace.layersFull.transport, "email");
          const verdicts = (key) =>
            JSON.parse(readFileSync(join(dataDir, `traces/${key}.json`), "utf8"))
              .events.filter((e) => e.kind === "check")
              .map((e) => [e.step, e.agent, e.check, e.verdict].join());
          assert.deepEqual(verdicts(trace.key), verdicts("mortgage-main--baseline"));
          assert.deepEqual(Object.keys(trace.summary.diffSteps), []);
          const others = ax.data.traces.filter((t) => t.scenario.id === trace.scenario.id);
          assert.ok(others.some((t) => Object.keys(t.summary.diffSteps).length > 0));
        },
      ],
      ["Three levels of detail", {}, /Steps.*Checks.*Raw/],
      ["Play, or step by hand", { seq: 1 }, /arrow keys and the space bar.*present=1/],
      [
        "Where to read more",
        { seq: 1 },
        /./,
        ({ text }) => {
          const named = labels.filter((label) => new RegExp(`\\b${label}\\b`).test(text));
          assert.deepEqual(named, [
            "Architecture",
            "Message",
            "Layers",
            "Requirements",
            "Specs",
            "Conformance",
            "Evaluation",
          ]);
        },
      ],
    ];
    const [tour] = ax.data.tours;
    assert.deepEqual(
      Array.from(tour.stops, ({ title }) => title),
      stops.map(([title]) => title),
    );
    for (const [i, [title, expected, words, check]] of stops.entries()) {
      const { state, text } = tour.stops[i];
      const rendered = browser(bundle, dataDir);
      await rendered.ax.go(`#/explore?${state}`);
      const { trace, idx } = rendered.ax.explore.state;
      const event = trace.events[idx];
      assert.partialDeepStrictEqual(event, expected, title);
      assert.match(text, words, title);
      check?.({
        trace,
        text,
        event,
        after: trace.events.slice(idx + 1),
        lights: rendered.ax.gateAt(trace, event.agent, event.part, idx).checks,
        run: (name, kind = "check") =>
          trace.events.filter(
            (e) =>
              e.agent === event.agent &&
              e.part === event.part &&
              e.gateRun === event.gateRun &&
              e.kind === kind &&
              e.check === name,
          ),
      });
    }
  });

  await t.test("every tour stop renders its anchor for its selected event", async () => {
    assert.ok(ax.data.tours.length);
    let anchored = 0;
    for (const tour of ax.data.tours) {
      for (const stop of tour.stops) {
        const rendered = browser(bundle, dataDir);
        await rendered.ax.go(`#/${stop.view || "explore"}?${stop.state || ""}`);
        const { trace, idx } = rendered.ax.explore.state;
        assert.ok(trace, `${tour.id}: ${stop.title} must load its trace`);
        const focus = rendered.ax.parseHash(`#/x?${stop.state || ""}`).params.focus;
        if (focus) {
          const [agent, kind, check] = focus.split(".");
          const event = trace.events[idx];
          assert.deepEqual(
            [event.agent, event.kind, event.check],
            [agent, kind, check],
            `${tour.id}: ${stop.title} opens at the event it describes`,
          );
        }
        if (!stop.target) continue; // Deliberately unanchored introductory cards.
        anchored++;
        const anchors = [...rendered.html().matchAll(/\bdata-anchor="([^"]+)"/g)].map(
          ([, anchor]) => anchor,
        );
        assert.ok(
          anchors.includes(stop.target),
          `${tour.id}: ${stop.title} lacks ${stop.target} at ${trace.key} seq ${trace.events[idx].seq}`,
        );
        if (stop.target === "inspector.resolution") {
          assert.deepEqual(
            Array.from(trace.events[idx].resolution.path, (hop) => hop.kind),
            ["own-list", "root", "register"],
            "the trust narrative describes a lookup through a root to a register",
          );
        }
      }
    }
    assert.ok(anchored > 0);
  });

  await t.test(
    "with every group open, the page stays put and headings skip no level",
    async (st) => {
      const site = await openSite(dataDir);
      if (site.skip) return st.skip(site.skip);
      try {
        const hashes = [
          ...ax.views.map(({ id }) => id),
          "usecases?tab=struggles",
          "usecases?tab=coverage",
        ];
        for (const width of [1440, 390]) {
          const page = await site.page("home", width);
          for (const hash of hashes) {
            await page.evaluate((h) => window.AX.go(`#/${h}`), hash);
            const size = await page.evaluate(() => {
              for (const group of document.querySelectorAll("details")) group.open = true;
              const { scrollHeight, scrollWidth } = document.documentElement;
              let level = 0;
              const skips = [];
              for (const heading of document.querySelectorAll(
                "#view :is(h1, h2, h3, h4, h5, h6)",
              )) {
                if (!heading.checkVisibility() || heading.closest("nav")) continue;
                const next = Number(heading.tagName[1]);
                if (next > level + 1) skips.push(`h${level} to h${next}: ${heading.textContent}`);
                level = next;
              }
              return { scrollHeight, scrollWidth, skips };
            });
            assert.deepEqual(
              size,
              { scrollHeight: 900, scrollWidth: width, skips: [] },
              `${hash} at ${width}px`,
            );
          }
          await page.close();
        }
      } finally {
        await site.close();
      }
    },
  );

  await t.test("a link to an item taller than the view opens at its title", async (st) => {
    const site = await openSite(dataDir);
    if (site.skip) return st.skip(site.skip);
    try {
      const page = await site.page("usecases?at=uc-mortgage-in-principle", 1440);
      const { y } = await page.locator("#uc-mortgage-in-principle .uc-title").boundingBox();
      assert.ok(y > 0 && y < 900, `the title is at ${y}px`);
    } finally {
      await site.close();
    }
  });

  await t.test(
    "the linked RDF table loads when a reader first opens it, and only then",
    async (st) => {
      const site = await openSite(dataDir);
      if (site.skip) return st.skip(site.skip);
      try {
        const page = await site.page("home", 1440);
        const tables = [];
        page.on("request", (request) => {
          if (request.url().includes("/linked/")) tables.push(new URL(request.url()).pathname);
        });
        const group = page.locator("#inspector .rdf-linked");
        await page.evaluate(() =>
          window.AX.go(
            "#/explore?scenario=mortgage-main&config=baseline&step=11&seq=245&level=checks",
          ),
        );
        await group.waitFor();
        assert.equal(await group.evaluate((box) => box.open), false);
        assert.deepEqual(tables, []);
        // With the table out of reach the reader is told, and opening it again tries again.
        await page.route("**/linked/**", (route) => route.abort());
        await group.locator("summary").click();
        await group.getByText("could not be loaded").waitFor();
        assert.equal(tables.length, 1);
        await page.unroute("**/linked/**");
        await group.locator("summary").click();
        await group.locator("summary").click();
        await group.getByRole("heading", { name: "Recorded as" }).waitFor();
        assert.deepEqual(tables, Array(2).fill("/data/traces/linked/mortgage-main--baseline.json"));
        assert.ok(await group.locator("summary").evaluate((s) => s === document.activeElement));
        // It stays open from one event to the next, and the table is not asked for again.
        await page.evaluate(() =>
          window.AX.go(
            "#/explore?scenario=mortgage-main&config=baseline&step=11&seq=227&level=checks",
          ),
        );
        await group.getByRole("heading", { name: "The rule as policy" }).waitFor();
        assert.equal(tables.length, 2);
      } finally {
        await site.close();
      }
    },
  );

  await t.test("letter-suffixed clause IDs render lowercase anchors", () => {
    const { html } = ax.markdown(
      "- **UNS-13a. A prose answer.** An agent MAY answer.\n\n- **UNS-13. Say what it is.**\n",
    );
    assert.match(html, /<li id="uns-13a"><strong>UNS-13a\. A prose answer\.<\/strong>/);
    assert.match(html, /<li id="uns-13">/);
  });

  await t.test("every conformance at= target exists in its rendered specification", () => {
    assert.ok(ax.data.conformance.length, "expected the committed conformance matrices");
    const root = {};
    ax.render.conformance(root);
    const links = [...root.innerHTML.matchAll(/href="(#\/specs\?[^"]+)"/g)];
    assert.ok(links.length > 0);
    let suffixed = false;
    for (const [, href] of links) {
      const { params } = ax.parseHash(href.replaceAll("&amp;", "&"));
      ax.render.specs(root, params);
      assert.ok(root.innerHTML.includes(` id="${params.at}"`), href);
      if (params.at === "uns-13a") suffixed = true;
    }
    assert.ok(suffixed, "the production UNS-13a link must be checked");
  });
});
