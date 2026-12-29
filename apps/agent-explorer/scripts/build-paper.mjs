// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-16)
// Builds paper/index.html, the public pre-publication page of the paper, from paper/paper.md
// and paper/template.html. Needs pandoc on the PATH; the output is committed, so the public
// build (scripts/build-public.mjs) does not. Usage: node scripts/build-paper.mjs
import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'paper');
const md = readFileSync(join(dir, 'paper.md'), 'utf8');
const draft = /^Draft:[ \t]*([^\r\n]*)\r?\n/.exec(md);
const date = draft?.[1].trim();
if (!date) throw new Error('paper.md needs a Draft: date on its first line');
const conversion = promisify(execFile)('pandoc', ['--from=markdown', '--to=html5', '--wrap=none']);
conversion.child.stdin.end(md.slice(draft[0].length));
let { stdout: html } = await conversion;

// Tables scroll sideways on a phone instead of widening the page; table 1's dots are centred.
html = html.replace(/<table(?: style="width:\s*100%;?")?>/g, '<div class="table-wrap"><table>').replace(/<\/table>/g, '</table></div>');
html = html.replace(/<td>●<\/td>/g, '<td class="mark" aria-label="yes">●</td>');
// Table 1 (the failure-by-property matrix) sets its property headers sideways so that eleven
// columns fit the page width; its cells hold only OWASP risk numbers.
html = html.replace(/<div class="table-wrap"><table>\s*(?:<colgroup>(?:(?!<\/colgroup>)[\s\S])*<\/colgroup>\s*)?(<thead>\s*<tr class="header">\s*<th>Failure<\/th>)([\s\S]*?)<\/thead>/, (_, head, rest) =>
  `<div class="table-wrap"><table class="matrix">${head}${rest.replace(/<th>([^<]*)<\/th>/g, '<th class="rot"><span>$1</span></th>').replace('<span>Semantic interoperability</span>', '<span>Semantic<br>interoperability</span>')}</thead>`);
// Table 1's first body row names each group's concern; it becomes a header row with each
// concern spanning its properties' columns.
html = html.replace(/(<table class="matrix"><thead>)([\s\S]*?<\/thead>\s*<tbody>)\s*<tr class="odd">\s*<td><em>Concern<\/em><\/td>([\s\S]*?)<\/tr>/, (_, open, head, cells) => {
  const tds = [...cells.matchAll(/<td>(?:<em>([^<]*)<\/em>)?<\/td>/g)].map((m) => m[1] || '');
  const groups = [];
  for (const name of tds) if (name) groups.push([name, 1]); else if (groups.length) groups[groups.length - 1][1] += 1;
  const row = `<tr class="groups"><th></th>${groups.map(([n, s]) => `<th class="grp" colspan="${s}">${n}</th>`).join('')}</tr>`;
  return `${open}\n${row}${head}`;
});
// Table 4 (the measured runs) drops pandoc's equal column widths so the setup names get room,
// and groups its four time columns under one "Time (s)" header.
html = html.replace(/<div class="table-wrap"><table>\s*(?:<colgroup>(?:(?!<\/colgroup>)[\s\S])*<\/colgroup>\s*)?<thead>\s*<tr class="header">\s*<th>Setup<\/th>\s*(<th[^>]*>Language-model calls<\/th>)\s*<th[^>]*>Total time<\/th>\s*<th[^>]*>Language model<\/th>\s*<th[^>]*>((?:Simulated )?[Pp]erson)<\/th>\s*<th[^>]*>Network and servers<\/th>\s*(<th[^>]*>Interruptions<\/th>)\s*(<th[^>]*>Cost<\/th>)\s*<\/tr>/, (_, calls, person, stops, cost) => {
  const span = (th) => th.replace('<th', '<th rowspan="2"');
  const sub = ['Total', 'Language model', person, 'Network and servers'].map((t) => `<th class="num">${t}</th>`).join('');
  return `<div class="table-wrap"><table class="results"><thead><tr class="header"><th rowspan="2">Setup</th>${span(calls)}<th class="group" colspan="4">Time (s)</th>${span(stops)}${span(cost)}</tr><tr class="header">${sub}</tr>`;
});
// A colgroup never spans a table boundary, so each pattern above matches only its own table.
// Every other table (the parts of a verifiable message, the security principles) is an
// ordinary table: drop pandoc's equal column widths so the browser sizes columns to the text.
html = html.replace(/<div class="table-wrap"><table>\s*<colgroup>(?:(?!<\/colgroup>)[\s\S])*<\/colgroup>/g, '<div class="table-wrap"><table class="plain">')
  .replace(/<div class="table-wrap"><table>/g, '<div class="table-wrap"><table class="plain">');

// Footnotes (pandoc's [^a] notes) are lettered, as in CACM, so they never read as reference
// numbers, and they sit in a "Notes" section just before the references instead of at the
// end of the page after the supplement.
const letter = (k) => String.fromCharCode(96 + Number(k));
html = html.replace(/(<a href="#fn(\d+)" class="footnote-ref"[^>]*>)<sup>\d+<\/sup>/g, (_, a, k) => `${a}<sup>${letter(k)}</sup>`);
const notes = /<(section|aside) id="footnotes"[^>]*>[\s\S]*?<\/\1>\n?/.exec(html);
if (notes) {
  html = html.replace(notes[0], '');
  const section = notes[0].replace(/<hr \/>\s*/, '<h2 id="notes">Notes</h2>\n').replace('<ol>', '<ol type="a">');
  const refAt = html.indexOf('<h2 id="references">');
  if (refAt < 0) throw new Error('paper.md has no "## References" heading');
  html = html.slice(0, refAt) + section + html.slice(refAt);
}

// Number the references and link each in-text citation such as [21, 26] to its entry. Web
// sources sit in an optional "## Online supplement" after the references, as paragraphs that
// start [S1], [S2], ...; citations such as [S4, S6] or [15, S3] link to them.
const at = html.indexOf('<h2 id="references">');
if (at < 0) throw new Error('paper.md has no "## References" heading');
let body = html.slice(0, at);
let refs = html.slice(at);
const supAt = refs.indexOf('<h2 id="online-supplement">');
let supplement = supAt < 0 ? '' : refs.slice(supAt);
if (supAt >= 0) refs = refs.slice(0, supAt);
let n = 0;
refs = refs.replace(/<li>/g, () => `<li id="ref-${++n}">`);
const sources = new Set();
// The November draft's supplement preface contains a leftover note for the authors.
supplement = supplement.replace(' A mark of the form `` is a detail for the authors to confirm.*', '');
supplement = supplement.replace(/<p>\[S(\d+)\](?= )/g, (_, k) => {
  sources.add(k);
  return `<p class="supplement-entry" id="supp-${k}">[S${k}]`;
});
body = body.replace(/\[(S?\d+(?:, S?\d+)*)\]/g, (_, list) =>
  `[${list.split(', ').map((k) => {
    if (k.startsWith('S')) {
      if (!sources.has(k.slice(1))) throw new Error(`citation [${k}] has no supplement entry`);
      return `<a class="cite" href="#supp-${k.slice(1)}">${k}</a>`;
    }
    if (Number(k) < 1 || Number(k) > n) throw new Error(`citation [${k}] has no reference`);
    return `<a class="cite" href="#ref-${k}">${k}</a>`;
  }).join(', ')}]`);
refs += supplement;

const template = readFileSync(join(dir, 'template.html'), 'utf8');
for (const slot of ['{{BODY}}', '{{DRAFT_DATE}}']) {
  if (template.split(slot).length !== 2) throw new Error(`template.html needs exactly one ${slot}`);
}
// The source's own comments (authorship, provenance) stay in paper.md, not in the article.
const article = (body + refs).replace(/<!--[\s\S]*?-->\n?/g, '');
const dateHtml = date.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const out = template.replace(/\{\{(?:BODY|DRAFT_DATE)\}\}/g, (slot) => slot === '{{BODY}}' ? article : dateHtml);
writeFileSync(join(dir, 'index.html'), out);
console.log(`wrote paper/index.html (${out.length} bytes, ${n} references, ${sources.size} supplement sources)`);
