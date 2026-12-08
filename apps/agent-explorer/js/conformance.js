// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39b)
// Scenario trace coverage and the reference implementation's optional requirement matrix.
(function () {
  'use strict';
  var AX = window.AX;
  var esc = AX.esc;
  var SPEC = '40-conformance';
  var STATUSES = ['met', 'partly', 'not-met', 'document-only', 'blocked'];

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
    if (!t) return 'no trace yet';
    var href = AX.buildHash('explore', { scenario: t.scenario.id, config: t.configuration.id });
    var label = scenario + (suite ? ' under ' + suite : '');
    return 'has a trace · <a href="' + esc(href) + '">Explore ' + esc(label) + '</a>';
  }

  function scenarioTables(markdown) {
    var baseline = tableRows(markdown, '| Scenario | What it shows |');
    var otherSuites = tableRows(markdown, '| Profile | Scenario |');
    if (!baseline.length || !otherSuites.length) return '<p>The scenario tables are unavailable.</p>';
    var h = '<h2>Required scenarios for <code>baseline/0.1</code></h2>';
    h += '<div class="table-wrap"><table class="data"><thead><tr><th scope="col">Scenario</th><th scope="col">What it shows</th><th scope="col">Trace</th></tr></thead><tbody>';
    baseline.forEach(function (row) {
      var scenario = codeSpans(row[0])[0];
      h += '<tr><th scope="row">' + code(scenario) + '</th><td>' + AX.markdown(row[1]).html + '</td><td>' + coverage(scenario) + '</td></tr>';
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
          statuses.push('<li>' + code(label) + ' · ' + coverage(scenario, suite) + '</li>');
        });
      });
      h += '<tr><th scope="row">' + suites.map(code).join(', ') + '</th><td>' + AX.markdown(row[1]).html + '</td><td><ul class="plain">' + statuses.join('') + '</ul></td></tr>';
    });
    return h + '</tbody></table></div>';
  }

  function matrix(documents, specs) {
    if (!documents || !documents.length) return '';
    var h = '<h2>Reference implementation requirements</h2>';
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
        outstanding.push('<li><a href="' + esc(href) + '">' + esc(row.id) + '</a> (' + esc(row.status) + '). ' + esc(row.note) + '</li>');
      });
      h += '<h3>' + esc(spec ? spec.title + ' (' + id + ')' : id) + '</h3>';
      h += '<p>' + STATUSES.map(function (status) { return (counts[status] || 0) + ' ' + status; }).join(' · ') + '</p>';
      if (outstanding.length) h += '<ul class="plain">' + outstanding.join('') + '</ul>';
    });
    return h;
  }

  (AX.render = AX.render || {}).conformance = function (root) {
    var specs = AX.data.specs || [];
    var spec = specs.find(function (s) { return s.id === SPEC; });
    var h = '<div class="page"><header><h1>Conformance</h1>';
    h += '<p class="lede">Trace evidence is level 1. Both sides of every exchange are run by the same code base.</p></header>';
    h += scenarioTables(spec ? spec.markdown : '');
    h += matrix(AX.data.conformance, specs);
    root.innerHTML = h + '</div>';
  };
})();
