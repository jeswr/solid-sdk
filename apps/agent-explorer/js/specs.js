// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39b)
// AUTHORED-BY Claude Fable 5.2 (Brief 60-45)
// The Specifications view: spec documents bundled from docs/specs/agent/*.md. Classic script.
(function () {
  'use strict';
  var AX = window.AX;
  var esc = AX.esc;
  var R = (AX.render = AX.render || {});
  var GROUPS = [
    ['0', 'Overview, Answerable Core and decision semantics'],
    ['properties', 'Properties'],
    ['1', 'Bindings'],
    ['2', 'Baseline'],
    ['3', 'Domain profiles and use cases'],
    ['4', 'Conformance'],
    ['5', 'Requirements'],
  ];

  // Reading order of the leading documents: Core, its optional engine, the guide, the threat model.
  var LEAD = ['00-overview', '01-core', '06-decision-semantics', '02-reference-architecture', '07-threat-model'];
  function leadRank(id) { var i = LEAD.indexOf(id); return i < 0 ? LEAD.length : i; }

  // Clauses that left Answerable Core keep their identifiers. A saved link to one under
  // 01-core opens the document that defines it now.
  function movedDoc(id, at) {
    if (id !== '01-core' || !at) return id;
    if (/^core-(?:in|out)-\d+[a-z]?$/.test(at) || /^core-c-[1-5]$/.test(at)) return '06-decision-semantics';
    if (at === 'core-c-6' || at === 'core-k-5') return '02-reference-architecture';
    return id;
  }

  function docHref(id, at) { return AX.buildHash('specs', { doc: id, at: at }); }

  R.specs = function (root, p) {
    var specs = AX.data.specs || [];
    if (!specs.length) {
      root.innerHTML = '<div class="page"><header><p class="eyebrow">Specifications</p><h1>Specifications are being written.</h1><p class="lede">The documents appear here when they are bundled.</p></header></div>';
      return;
    }
    var ids = specs.map(function (s) { return s.id; });
    var wanted = movedDoc(p.doc, p.at);
    if (ids.indexOf(wanted) < 0) wanted = p.doc;
    var doc = specs.filter(function (s) { return s.id === wanted; })[0] || specs[0];
    var nav = '<nav class="spec-nav" aria-label="Specification documents">';
    var grouped = {};
    specs.forEach(function (s) {
      var g = AX.propertySpecDocs.includes(s.id) ? 'properties' : /^\d/.test(s.id) ? s.id[0] : '?';
      (grouped[g] = grouped[g] || []).push(s);
    });
    GROUPS.concat([['?', 'Other']]).forEach(function (g) {
      var list = grouped[g[0]];
      if (!list) return;
      list.sort(function (a, b) { return AX.specDocumentRank(a.id) - AX.specDocumentRank(b.id) || leadRank(a.id) - leadRank(b.id); });
      nav += '<h3>' + esc(g[1]) + '</h3><ul>' + list.map(function (s) {
        return '<li><a href="' + docHref(s.id) + '"' + (s.id === doc.id ? ' aria-current="page"' : '') + '>' + esc(s.title) + '</a></li>';
      }).join('') + '</ul>';
    });
    nav += '</nav>';
    var r = AX.markdown(doc.markdown, {
      anchor: function (id) { return docHref(doc.id, id); },
      link: function (href) {
        if (/^(https?:|mailto:)/i.test(href)) return href;
        if (href.charAt(0) === '#') return docHref(doc.id, href.slice(1));
        // Links to sibling spec documents: "11-data-access.md#scope" or "./11-data-access.md".
        var m = href.match(/^(?:\.\/)?([\w.-]+?)\.md(?:#(.*))?$/);
        if (m && ids.indexOf(m[1]) >= 0) return docHref(m[1], m[2]);
        return href;
      },
    });
    root.innerHTML = '<div class="page"><div class="specs">' + nav + '<article class="md" id="spec-doc">' + r.html + '</article></div></div>';
  };
})();
