// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import page from '../js/get-an-agent.js';

test('the setup page explains both routes and the fictional research preview', () => {
  const html = page.html();
  assert.match(html, /<h2>Route 1\. Connect the assistant you already use\.<\/h2>/);
  assert.match(html, /<h2>Route 2\. Use a hosted agent\.<\/h2>/);
  assert.match(html, /<strong>Research preview\.<\/strong>.*fictional/);
  assert.match(html, /The Errand demo is hosted with the public copy of this site\./);
  assert.doesNotMatch(html, /Step through a run over (MCP|A2A)|Open the Errand demo/);
  assert.match(page.html({ mcp: true }), /Step through a run over MCP/);
  assert.doesNotMatch(page.html({ mcp: true }), /Step through a run over A2A/);
  assert.match(page.html({ a2a: true }), /Step through a run over A2A/);
  assert.doesNotMatch(page.html({ a2a: true }), /Step through a run over MCP/);
});

test('Route 1 describes the source preview and its limits', () => {
  const html = page.html();
  const route = html.split('Route 1.')[1].split('Route 2.')[0];
  assert.match(route, /Preview, source only/);
  assert.match(route, /both gates/);
  assert.match(route, /MCP assistants only/);
  assert.match(route, /no hosted service and no outside security review/);
  assert.doesNotMatch(route, /What is missing|Being built/);
  assert.match(html, /Neither is ready for everyday use yet/);
});

test('the setup page links locally or to the source repository and has no signup controls', () => {
  const html = page.html({ mcp: true, a2a: true, errand: true });
  assert.doesNotMatch(html, /<form|<input|<textarea|mailto:|\b(?:sign up now|join|waitlist|available now)\b/i);
  const links = [...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
  assert.ok(links.length > 0);
  assert.ok(links.every((href) => href.startsWith('#/') || href === 'app/' || href === 'https://github.com/jeswr/solid-sdk'));
  assert.match(html, /href="app\/">Open the Errand demo/);
});

test('the builder quickstart gives compile and replay commands and preserves the research status', () => {
  const html = page.html().split('<h2>For builders. Run the reference agent.</h2>')[1];
  assert.match(html, /href="https:\/\/github\.com\/jeswr\/solid-sdk"/);
  assert.match(html, /cd packages\/agent-reference/);
  assert.match(html, /pnpm exec tsc -p tsconfig\.build\.json/);
  assert.match(html, /node scripts\/run-scenarios\.mjs --scenario=mortgage-core --configuration=baseline --no-linked/);
  assert.match(html, /href="#\/conformance"/);
  assert.match(html, /Source, research grade/);
  assert.match(html, /It has not had an outside security review\./);
});

test('navigation points to setup and the footer explanation links to it', () => {
  const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8');
  assert.match(read('../index.html'), /js\/get-an-agent\.js[^]*js\/home\.js/);
  assert.match(read('../js/app.js'), /id: 'get-an-agent', label: 'Get an agent'/);
  assert.match(read('../js/home.js'), /view: 'get-an-agent'/);
  const start = read('../js/start.js');
  assert.match(start, /href="#\/get-an-agent">See how to get an agent/);
  assert.match(start, /FOOTER_LINK = 'https:\/\/answerableagents\.org\/#\/start'/);
});

test('the rendered footer explanation describes the offline discovery behavior', () => {
  const AX = { esc: (s) => s, model: {}, buildHash: (route) => '#/' + route };
  runInNewContext(readFileSync(new URL('../js/start.js', import.meta.url), 'utf8'), { window: { AX } });
  const root = { innerHTML: '' };
  AX.render.start(root);
  assert.match(root.innerHTML, /Agent-Description.*unverified hint/);
  assert.match(root.innerHTML, /does not fetch the URL or upgrade a conversation from the header/);
  assert.match(root.innerHTML, /signed description exchange.*discovery configuration/);
  assert.match(root.innerHTML, /checks the footer as part of the readable copy/);
});

test('the baseline distinguishes footer parity from missing content and bad signatures', () => {
  const baseline = readFileSync(new URL('../../../docs/specs/agent/20-baseline.md', import.meta.url), 'utf8');
  const clause = /\*\*BL-11\.\*\*([^]*?)\*\*BL-12\.\*\*/.exec(baseline)?.[1] ?? '';
  assert.match(clause, /parity checks the footer.s exact wording/);
  assert.match(clause, /no-structured-content/);
  assert.match(clause, /bad-signature/);
  assert.match(baseline, /unverified hint[^]*never selects or upgrades a configuration/);
});
