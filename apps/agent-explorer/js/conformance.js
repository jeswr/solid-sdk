// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39b)
// AUTHORED-BY Claude Opus 5.6 (the reasons no claim is at level 1)
// Scenario trace coverage and the reference implementation's optional requirement matrix.
(function () {
  'use strict';
  var AX = window.AX;
  var esc = AX.esc;
  var SPEC = '40-conformance';
  // The five statuses of packages/agent-reference/conformance/README.md, in plain words.
  var STATUSES = [
    ['met', 'Met', 'The engine does it, and the cited tests and traces show it.', 'ok'],
    ['partly', 'Partly met', 'The engine does part of it, or the evidence is incomplete.', ''],
    ['not-met', 'Not met', 'The engine cannot do it yet.', 'bad'],
    ['document-only', 'For documents', 'The clause says what a specification must state, so there is nothing for an engine to do.', ''],
    ['blocked', 'Blocked', 'Something else has to come first.', 'bad'],
  ];
  var STATUS = Object.fromEntries(STATUSES.map(function (s) { return [s[0], s]; }));
  function tag(id, text) { return '<span class="tag ' + STATUS[id][3] + '">' + esc(text || STATUS[id][1]) + '</span>'; }
  function countTags(counts) {
    return STATUSES.filter(function (s) { return counts[s[0]]; }).map(function (s) {
      return tag(s[0], counts[s[0]] + ' ' + s[1].toLowerCase());
    }).join(' ');
  }
  // A table cell holds one line of Markdown: drop the paragraph around it.
  function cell(markdown) { return AX.markdown(markdown).html.replace(/^<p>([\s\S]*)<\/p>$/, '$1'); }

  function code(text) { return '<code>' + esc(text) + '</code>'; }

  function tableRows(markdown, header) {
    var lines = markdown.split(/\r?\n/);
    var start = lines.indexOf(header);
    var rows = [];
    if (start < 0) return rows;
    for (var i = start + 2; i < lines.length; i++) {
      var cells = /^\|\s*(.*?)\s*\|\s*(.*?)\s*\|$/.exec(lines[i]);
      if (!cells) break;
      rows.push([cells[1], cells[2]]);
    }
    return rows;
  }

  function codeSpans(text) {
    return Array.from(text.matchAll(/`([\w-]+)`/g), function (match) { return match[1]; });
  }

  function scenarioTrace(scenario, suite) {
    var layer = AX.orderedLayers.find(function (l) {
      return l.suites.some(function (s) { return s.id === suite; });
    });
    var transport = layer && layer.id === 'transport'
      ? Object.assign({}, AX.baselineLayers, { transport: suite }) : null;
    return AX.tracesFor(scenario).find(function (t) {
      if (t.isFixture) return false;
      if (!suite) return t.isBaseline && t.configuration.id === 'baseline';
      if (transport) return AX.sameLayers(t.layersFull, transport);
      return layer && t.layersFull[layer.id] === suite;
    });
  }

  function coverage(scenario, suite) {
    var t = scenarioTrace(scenario, suite);
    if (!t) return 'No trace yet';
    var href = AX.buildHash('explore', { scenario: t.scenario.id, config: t.configuration.id });
    var label = scenario + (suite ? ' under ' + suite : '');
    return '<a href="' + esc(href) + '">See ' + esc(label) + '</a>';
  }

  function scenarioTables(markdown) {
    var baseline = tableRows(markdown, '| Scenario | What it shows |');
    var otherSuites = tableRows(markdown, '| Profile | Scenario |');
    if (!baseline.length || !otherSuites.length) return '<p>The scenario tables are unavailable.</p>';
    var h = '<h2>Required scenarios for <code>baseline/0.1</code></h2>';
    h += '<div class="table-wrap"><table class="data"><thead><tr><th scope="col">Scenario</th><th scope="col">What it shows</th><th scope="col">Trace</th></tr></thead><tbody>';
    baseline.forEach(function (row) {
      var scenario = codeSpans(row[0])[0];
      h += '<tr><th scope="row">' + code(scenario) + '</th><td>' + cell(row[1]) + '</td><td>' + coverage(scenario) + '</td></tr>';
    });
    h += '</tbody></table></div><h2>Scenarios for other profiles</h2>';
    h += '<div class="table-wrap"><table class="data"><thead><tr><th scope="col">Profile</th><th scope="col">Scenario</th><th scope="col">Trace</th></tr></thead><tbody>';
    otherSuites.forEach(function (row) {
      var suites = codeSpans(row[0]);
      // The first code span names the scenario. Additional cases follow "; and".
      // Other code spans in the description name rules and results.
      var scenarios = Array.from(row[1].matchAll(/(?:^|; and )`([\w-]+)`/g), function (match) { return match[1]; });
      var statuses = [];
      suites.forEach(function (suite) {
        scenarios.forEach(function (scenario) {
          var label = suites.length > 1 ? suite : scenario;
          statuses.push('<li>' + code(label) + ': ' + coverage(scenario, suite) + '</li>');
        });
      });
      h += '<tr><th scope="row">' + suites.map(code).join(', ') + '</th><td>' + cell(row[1]) + '</td><td><ul class="plain">' + statuses.join('') + '</ul></td></tr>';
    });
    return h + '</tbody></table></div>';
  }

  function matrix(documents, specs) {
    if (!documents || !documents.length) return '';
    var total = {};
    documents.forEach(function (document) {
      document.requirements.forEach(function (row) { total[row.status] = (total[row.status] || 0) + 1; });
    });
    var h = '<h2>Reference implementation, clause by clause</h2>';
    h += '<p style="max-width:72ch">Every numbered clause of these documents, and how far the reference implementation meets it: ' + countTags(total) + '. Open a document to see what is outstanding.</p>';
    h += '<dl class="conf-key">' + STATUSES.filter(function (s) { return total[s[0]]; }).map(function (s) {
      return '<div><dt>' + tag(s[0]) + '</dt><dd>' + esc(s[2]) + '</dd></div>';
    }).join('') + '</dl>';
    var groups = documents.map(function (document) {
      return { id: document.document.replace(/\.md$/, ''), requirements: document.requirements };
    }).sort(function (a, b) {
      return AX.specDocumentRank(a.id) - AX.specDocumentRank(b.id);
    });
    groups.forEach(function (group) {
      var id = group.id;
      var spec = specs.find(function (s) { return s.id === id; });
      var counts = {};
      var outstanding = [];
      group.requirements.forEach(function (row) {
        counts[row.status] = (counts[row.status] || 0) + 1;
        if (row.status === 'met') return;
        var href = AX.buildHash('specs', { doc: id, at: row.id.toLowerCase() });
        outstanding.push('<tr><th scope="row"><a href="' + esc(href) + '">' + esc(row.id) + '</a></th><td>' + tag(row.status) + '</td><td>' + esc(row.note) + '</td></tr>');
      });
      h += '<details class="uc conf"><summary><h3>' + esc(spec ? spec.title + ' (' + id + ')' : id) + '</h3><span class="counts">' + countTags(counts) + '</span></summary>';
      h += outstanding.length
        ? '<div class="table-wrap"><table class="data"><thead><tr><th>Clause</th><th>Status</th><th>What is there, and what is missing</th></tr></thead><tbody>' + outstanding.join('') + '</tbody></table></div>'
        : '<p>Every clause is met.</p>';
      h += '</details>';
    });
    return h;
  }

  // The reasons in the introduction of the conformance document. The test checks each one there.
  var GAPS = [
    'What other parties can observe, <a href="' + AX.buildHash('specs', { doc: '01-core', at: '11-conformance' }) + '">Answerable Core</a>, cannot be tested yet. The expected record that a comparison needs has not been published for any scenario, and the published runs lack some of what it needs.',
    'Nobody has reviewed the expected results apart from the runs that produced them.',
    'The scenario runner checks the order of checks (CORE-C-1c) on every run, but 15 published runs are older recordings that break it. No test applies the whole <a href="' + AX.buildHash('specs', { doc: '06-decision-semantics', at: '51-verdicts-and-outcomes' }) + '">table of outcomes</a>.',
    'The runs record the commit that produced them, but no claim ties that commit to them and their expected results.',
  ];

  (AX.render = AX.render || {}).conformance = function (root) {
    var specs = AX.data.specs || [];
    var spec = specs.find(function (s) { return s.id === SPEC; });
    var h = '<div class="page"><header><p class="eyebrow">Conformance</p><h1>What has been shown, and what has not</h1>';
    h += '<p class="lede">The specification sets levels of evidence. The reference implementation’s claim is at level 0. Its runs match their expected outlines, which is partial evidence for the engine and shows nothing else. Both sides of every exchange are run by the same code base, so nothing here shows that independent implementations interoperate. <a href="' + AX.buildHash('specs', { doc: SPEC, at: '3-levels-of-evidence' }) + '">Read about the levels</a>.</p></header>';
    h += '<h2>What stands between these runs and level 1</h2><ul class="plain gaps">' + GAPS.map(function (gap) { return '<li>' + gap + '</li>'; }).join('') + '</ul>';
    h += scenarioTables(spec ? spec.markdown : '');
    h += matrix(AX.data.conformance, specs);
    root.innerHTML = h + '</div>';
  };
})();
