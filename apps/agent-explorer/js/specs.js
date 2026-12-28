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
    ['2', 'Baseline and trust roots'],
    ['3', 'Domain profiles and use cases'],
    ['4', 'Conformance'],
    ['5', 'Requirements'],
    ['6', 'Evaluation'],
    ['7', 'Direction'],
    ['formal', 'Formal model'],
  ];
  var NAMED = GROUPS.map(function (g) { return g[0]; });
  function groupOf(id) {
    if (AX.propertySpecDocs.includes(id)) return 'properties';
    var g = /^\d/.test(id) ? id[0] : id;
    return NAMED.indexOf(g) >= 0 ? g : '?';
  }

  // Where a document lives in the repository, and where a relative link in it points: another
  // bundled document opens here, any other file opens in the repository.
  var DOCS = 'docs/specs/agent/';
  function pathOf(id) { return DOCS + (id === 'formal' ? 'formal/README' : id) + '.md'; }
  function resolvePath(from, href) {
    var parts = from.split('/').slice(0, -1);
    href.split('/').forEach(function (seg) {
      if (seg === '..') parts.pop();
      else if (seg && seg !== '.') parts.push(seg);
    });
    return parts.join('/');
  }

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
    // On a narrow screen the list folds behind a button, so choosing a document shows it.
    var nav = '<nav class="spec-nav" aria-label="Specification documents">' +
      '<button type="button" class="btn spec-nav-toggle" aria-expanded="false" aria-controls="spec-list">All documents</button><div id="spec-list">';
    var grouped = {};
    specs.forEach(function (s) {
      var g = groupOf(s.id);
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
    nav += '</div></nav>';
    var r = AX.markdown(doc.markdown, {
      anchor: function (id) { return docHref(doc.id, id); },
      link: function (href) {
        if (/^(https?:|mailto:)/i.test(href)) return href;
        if (href.charAt(0) === '#') return docHref(doc.id, href.slice(1));
        var cut = href.indexOf('#');
        var hash = cut < 0 ? '' : href.slice(cut + 1);
        var target = resolvePath(pathOf(doc.id), cut < 0 ? href : href.slice(0, cut));
        var id = ids.filter(function (known) { return pathOf(known) === target; })[0];
        if (id) return docHref(id, hash);
        return AX.repositoryUrl + '/blob/main/' + target + (hash ? '#' + hash : '');
      },
    });
    root.innerHTML = '<div class="page"><div class="specs">' + nav + '<article class="md" id="spec-doc">' + r.html + '</article></div></div>';
    var toggle = root.querySelector && root.querySelector('.spec-nav-toggle');
    if (toggle) toggle.addEventListener('click', function () {
      toggle.setAttribute('aria-expanded', String(toggle.getAttribute('aria-expanded') !== 'true'));
    });
  };
})();
