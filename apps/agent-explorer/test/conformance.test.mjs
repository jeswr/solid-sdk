// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Fable 5.2 (Brief 60-45)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const markdown = read('../../../docs/specs/agent/40-conformance.md');
const model = JSON.parse(read('../data/model.json'));
const doc = '40-conformance';
const trace = (scenario, config, layers, core = 'scripted') => ({
  scenario: { id: scenario },
  configuration: { id: config, layers },
  generated: { core },
});

function site(conformance, specs) {
  const context = createContext({
    location: { hash: '' },
    window: {
      AGENT_EXPLORER_DATA: {
        model,
        specs: specs ?? [{ id: doc, title: 'Conformance', markdown }],
        traces: [
          trace('mortgage-core', 'baseline', {}),
          { ...trace('mortgage-over-ask', 'baseline', {}), path: { index: 1 } },
          trace('mortgage-main', 'transport-mcp', { transport: 'mcp' }),
          trace('mortgage-main', 'different-layers', { transport: 'a2a', authenticity: 'data-integrity' }),
          trace('mortgage-stale-evidence', 'baseline', {}, 'fixture'),
          trace('mortgage-deposit', 'wrong-suite', {}),
        ],
        conformance,
      },
    },
  });
  for (const script of ['util', 'highlight', 'markdown', 'specs', 'conformance']) {
    runInContext(read(`../js/${script}.js`), context, { filename: `${script}.js` });
  }
  return context.window.AX;
}

test('Conformance lists the baseline scenarios from the spec with or without real traces', () => {
  const AX = site();
  const root = {};
  AX.render.conformance(root);
  const html = root.innerHTML;
  const required = markdown.split('### Required scenarios')[1].split('### Scenarios for other profiles')[0];
  const ids = Array.from(required.matchAll(/^\| `([a-z-]+)` \|/gm), (match) => match[1]);
  assert.equal(ids.length, 9);
  for (const id of ids) assert.ok(html.includes(`<code>${id}</code>`), id);
  assert.match(html, /<a href="#\/explore\?scenario=mortgage-core&amp;config=baseline">See mortgage-core/);
  assert.match(html, /href="#\/explore\?scenario=mortgage-over-ask&amp;config=baseline"/);
  assert.match(html, /mortgage-stale-evidence<\/code>[^]*?no trace yet/i);
  assert.doesNotMatch(html, /scenario=mortgage-stale-evidence/);
  assert.doesNotMatch(html, /scenario=mortgage-main&amp;config=baseline/);
  // The spec's own reading of this evidence: partial, and no claim at level 1.
  assert.match(markdown, /They do not support a claim at level 1/);
  assert.match(html, /claim is at level 0\.[^<]*partial evidence for the engine[^<]*both sides of every exchange are run by the same code base/i);
  assert.doesNotMatch(html, /close to level 1/);
  // Every reason the spec gives, and no page text without one.
  const intro = markdown.split('## 1. ')[0].replace(/\s+/g, ' ');
  const gaps = Array.from(html.split('<ul class="plain gaps">')[1].split('</ul>')[0].matchAll(/<li>(.*?)<\/li>/g), ([, gap]) => gap.replace(/<[^>]+>/g, ''));
  const reasons = [
    [/no expected projection has been published and the traces lack some of what it needs/, /Answerable Core, cannot be tested yet.*not been published.*lack some of what it needs/],
    [/have not been reviewed apart from the runs that produced them/, /reviewed the expected results apart from the runs/],
    [/now applies CORE-C-1c.*15 published traces are older recordings that break them.*No test applies the whole outcome table/, /CORE-C-1c.*15 published runs.*No test applies the whole table of outcomes/],
    [/no claim binds that commit to their trace and expectation digests/, /no claim ties that commit/],
  ];
  assert.equal(gaps.length, reasons.length);
  reasons.forEach(([said, shown], i) => {
    assert.match(intro, said);
    assert.match(gaps[i], shown);
  });
});

test('Conformance reports each profile scenario under the configuration the spec calls for', () => {
  const root = {};
  site().render.conformance(root);
  const html = root.innerHTML.split('Scenarios for other profiles')[1];
  for (const suite of ['email', 'mcp', 'a2a', 'by-reference-solid', 'aggregate-mpc', 'regulator-claim', 'by-query', 'zk-query-proof']) {
    assert.ok(html.includes(`<code>${suite}</code>`), suite);
  }
  for (const scenario of ['mortgage-deposit', 'mortgage-deposit-missing-attestation', 'mortgage-claim', 'mortgage-income-answer', 'mortgage-deposit-proved', 'mortgage-deposit-omitted']) {
    assert.ok(html.includes(`<code>${scenario}</code>`), scenario);
  }
  assert.match(html, /href="#\/explore\?scenario=mortgage-main&amp;config=transport-mcp"/);
  assert.doesNotMatch(html, /config=different-layers|config=wrong-suite/);
});

test('Conformance counts matrix statuses and links outstanding rows to actual Specs anchors', () => {
  const AX = site([{
    schema: 'agent-conformance/0.1',
    document: '40-conformance.md',
    requirements: [
      { id: 'CF-1', status: 'met', note: 'Satisfied example.' },
      { id: 'CF-8', status: 'partly', note: 'A fictional stop still needs a check.' },
      { id: 'CF-10', status: 'not-met', note: 'A sample <claim> is missing.' },
      { id: 'CF-11', status: 'not-met', note: 'A sample signature is missing.' },
    ],
  }]);
  const root = {};
  AX.render.conformance(root);
  assert.match(root.innerHTML, /40-conformance/);
  assert.match(root.innerHTML, /\b1 met\b/);
  assert.match(root.innerHTML, /\b1 partly met\b/);
  assert.match(root.innerHTML, /\b2 not met\b/);
  assert.match(root.innerHTML, /href="#\/specs\?doc=40-conformance&amp;at=cf-8"[^>]*>CF-8<\/a>.*?Partly met<\/span><\/td><td>A fictional stop still needs a check/);
  assert.match(root.innerHTML, /A sample &lt;claim&gt; is missing\./);
  assert.doesNotMatch(root.innerHTML, /CF-1<\/a>|Satisfied example/);
  AX.render.specs(root, { doc });
  assert.match(root.innerHTML, /id="cf-8"[^]*?CF-8\./);
});

test('a saved 01-core link to a clause that moved opens the document that defines it now', () => {
  const ids = ['01-core', '02-reference-architecture', '06-decision-semantics'];
  const specs = ids.map((id) => ({ id, title: id, markdown: read(`../../../docs/specs/agent/${id}.md`) }));
  const AX = site(undefined, specs);
  const shown = (at) => {
    const root = {};
    AX.render.specs(root, { doc: '01-core', at });
    assert.ok(root.innerHTML.includes(` id="${at}"`), at);
    return /href="#\/specs\?doc=([\w-]+)" aria-current="page"/.exec(root.innerHTML)[1];
  };
  assert.equal(shown('core-in-4'), '06-decision-semantics');
  assert.equal(shown('core-out-2a'), '06-decision-semantics');
  assert.equal(shown('core-c-5'), '06-decision-semantics');
  assert.equal(shown('core-c-6'), '02-reference-architecture');
  assert.equal(shown('core-k-5'), '02-reference-architecture');
  assert.equal(shown('core-k-4'), '01-core');
  assert.equal(shown('core-e-4'), '01-core');
  // Without the target document in the bundle, the link still opens what was asked for.
  const root = {};
  site(undefined, specs.slice(0, 1)).render.specs(root, { doc: '01-core', at: 'core-in-4' });
  assert.match(root.innerHTML, /href="#\/specs\?doc=01-core" aria-current="page"/);
});

test('the Conformance script, navigation and Home guide point to the view', () => {
  assert.match(read('../index.html'), /js\/conformance\.js[^]*js\/app\.js/);
  assert.match(read('../js/app.js'), /id: 'specs', label: 'Specs'[^]*?id: 'conformance', label: 'Conformance'/);
  assert.match(read('../js/home.js'), /view: 'conformance', title: 'Conformance'/);
});
