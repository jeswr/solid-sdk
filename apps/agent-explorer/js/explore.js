// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-08)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39b)
// The Explore view: configuration bar, chat, stage, inspector, timeline, player. Classic script.
(function () {
  'use strict';
  var AX = window.AX;
  var esc = AX.esc;
  var E = (AX.explore = {});

  var root = null;
  var loadVersion = 0;
  var fileReadVersion = 0;
  var localTrace = null;
  var S = {
    trace: null,
    idx: 0,
    level: 'checks',
    playing: false,
    speed: 1,
    present: false,
    pair: null, // [leftId, rightId] kept stable while the same two parties are on stage
    lastIdx: -1,
    chatMode: AX.store.get('ax-chat-mode') === 'messages' ? 'messages' : 'phone',
    phoneTab: null, // { tab, at }: a screen the viewer picked, kept while the step stays put
  };
  var timer = null;
  var raf = null;
  var LEVELS = [['steps', 'Steps'], ['checks', 'Checks'], ['raw', 'Raw']];
  var SPEEDS = [0.5, 1, 2];
  function displayText(text) { return S.trace.local ? text : AX.tracePartyText(S.trace, AX.phone.displayText(S.trace, text)); }

  // ---- Icons ---------------------------------------------------------------
  var ICON = {
    restart: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 4v5h5" /><path d="M4.6 12.5A6 6 0 1 0 6 6.2L4 9"/></svg>',
    back: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12.5 4.5 7 10l5.5 5.5"/></svg>',
    next: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7.5 4.5 13 10l-5.5 5.5"/></svg>',
    play: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6.5 4.2v11.6L15.5 10z" class="fill"/></svg>',
    pause: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 4.5h2.6v11H6zM11.4 4.5H14v11h-2.6z" class="fill"/></svg>',
  };

  // ---- Skeleton -------------------------------------------------------------
  function skeleton() {
    var cfg = AX.orderedLayers.map(function (l) {
      return '<div class="cfg-item" data-layer="' + l.id + '" data-anchor="config.' + l.id + '">' +
        '<label for="cfg-' + l.id + '" title="' + esc(l.question) + '"><span class="lbadge' + (l.label === '·' ? ' plumb' : '') + '">' + esc(AX.layerLabel(l)) + '</span>' + esc(l.name) + '</label>' +
        '<select id="cfg-' + l.id + '" data-layer="' + l.id + '"></select></div>';
    }).join('');
    var scen = AX.scenarioIds.map(function (id) {
      return '<option value="' + esc(id) + '">' + esc(AX.scenarioTitle(id) + (AX.scenarioHasReal(id) ? '' : ' (fixture)')) + '</option>';
    }).join('');
    return '' +
      '<section class="explore" aria-label="Explore a trace"><h1 class="sr-only">Explore a trace</h1>' +
      '<div class="cfg" data-anchor="config">' +
      '  <div class="cfg-scn" id="indexed-scenario"><label for="scenario">Scenario</label><select id="scenario">' + scen + '</select>' +
      '  <p class="scn-summary" id="scn-summary"></p>' +
      (AX.model.configurationNote ? '<details class="cfg-note"><summary>How configurations work</summary><p>' + esc(AX.model.configurationNote) + '</p></details>' : '') +
      '</div>' +
      '  <details class="cfg-layers" id="cfg-layers" open><summary><span>Configuration</span> <span class="cfg-name" id="cfg-name"></span></summary>' +
      '  <div class="cfg-grid">' + cfg + '</div></details>' +
      '  <div class="local-config" id="local-config" hidden></div>' +
      '  <div class="trace-file"><label for="open-trace">Open a trace file</label><input type="file" id="open-trace" accept=".json,application/json">' +
      '  <p id="trace-status" role="status"></p></div>' +
      '</div>' +
      '<aside class="chat" data-anchor="chat" aria-label="The principal\'s side"><details id="chat-details" open><summary>Sam\'s phone</summary>' +
      '<div class="chat-mode seg small" role="group" aria-label="Show the principal\'s side as"><button type="button" data-chat-mode="phone">Phone</button><button type="button" data-chat-mode="messages">Messages</button></div>' +
      '<h2 class="sr-only">The conversation</h2><div class="phone-host" id="phone-host" data-anchor="phone"></div><ol class="chat-list" id="chat-list"></ol></details></aside>' +
      '<section class="stage" aria-label="Stage">' +
      '  <div class="parties" id="parties" data-anchor="stage.parties"></div>' +
      '  <div class="pay-choice" id="pay-choice" data-anchor="stage.payment" hidden></div>' +
      '  <div class="stage-body"><div class="stage-figure" id="stage-figure"></div><pre class="raw" id="raw" hidden></pre></div>' +
      '  <p class="caption" id="caption" aria-live="polite" data-anchor="stage.caption"></p>' +
      '</section>' +
      '<aside class="inspector" id="inspector" data-anchor="inspector" aria-label="Inspector"></aside>' +
      '<dialog class="rdf-dialog" id="rdf-dialog" aria-labelledby="rdf-dialog-title"><div class="rdf-head"><h2 id="rdf-dialog-title">RDF view</h2><button type="button" class="linkish" data-rdf-close>Close</button></div><div class="rdf-dialog-content"></div></dialog>' +
      '<footer class="timeline" data-anchor="timeline">' +
      '  <div class="controls">' +
      '    <div class="btns">' +
      '      <button type="button" class="icon-btn" id="btn-restart" aria-label="Restart" title="Restart (Home)">' + ICON.restart + '</button>' +
      '      <button type="button" class="icon-btn" id="btn-back" aria-label="Back" title="Back (left arrow)">' + ICON.back + '</button>' +
      '      <button type="button" class="icon-btn play" id="btn-play" aria-label="Play" title="Play or pause (space)" data-anchor="controls.play">' + ICON.play + '</button>' +
      '      <button type="button" class="icon-btn" id="btn-next" aria-label="Next" title="Next (right arrow)">' + ICON.next + '</button>' +
      '    </div>' +
      '    <div class="seg" role="group" aria-label="Level of detail" data-anchor="controls.levels">' +
      LEVELS.map(function (l) { return '<button type="button" data-level="' + l[0] + '">' + l[1] + '</button>'; }).join('') +
      '    </div>' +
      '    <div class="seg small" role="group" aria-label="Speed">' +
      SPEEDS.map(function (s) { return '<button type="button" data-speed="' + s + '">' + s + 'x</button>'; }).join('') +
      '    </div>' +
      '    <div class="pos" id="pos" aria-live="polite"></div>' +
      '    <div class="legend" id="legend"></div>' +
      '  </div>' +
      '  <div class="scrub" id="scrub" role="region" aria-label="Step scrubber" tabindex="0" data-anchor="timeline.scrubber"></div>' +
      '</footer>' +
      '<button type="button" class="present-exit" id="present-exit">Exit presentation</button>' +
      '</section>';
  }

  E.mount = function (container, params) {
    root = container;
    root.innerHTML = skeleton();
    root.querySelector('.cfg-grid').style.setProperty('--cfg-cols', 'repeat(' + Math.ceil(AX.orderedLayers.length / 2) + ', minmax(0, 1fr))');
    if (window.innerWidth < 760) {
      root.querySelector('#cfg-layers').open = false;
      if (S.chatMode !== 'phone') root.querySelector('#chat-details').open = false;
    }
    root.querySelector('#scenario').addEventListener('change', function (e) {
      stop();
      var base = AX.baselineTrace(e.target.value);
      S.pair = null;
      E.apply({ scenario: e.target.value, config: base.configuration.id, level: S.level });
    });
    root.querySelector('#open-trace').addEventListener('change', openFile);
    root.querySelectorAll('.cfg-item select').forEach(function (sel) {
      sel.addEventListener('change', function () { changeSuite(sel.dataset.layer, sel.value); });
    });
    root.querySelector('#btn-restart').addEventListener('click', function () { stop(); go(0); });
    root.querySelector('#btn-back').addEventListener('click', function () { stop(); move(-1); });
    root.querySelector('#btn-next').addEventListener('click', function () { stop(); move(1); });
    root.querySelector('#btn-play').addEventListener('click', toggle);
    root.querySelector('#present-exit').addEventListener('click', function () { S.present = false; applyPresent(); writeHash(); });
    root.querySelectorAll('[data-level]').forEach(function (b) {
      b.addEventListener('click', function () { setLevel(b.dataset.level); });
    });
    root.querySelectorAll('[data-speed]').forEach(function (b) {
      b.addEventListener('click', function () { S.speed = Number(b.dataset.speed); renderControls(); writeHash(); if (S.playing) schedule(); });
    });
    root.querySelector('#scrub').addEventListener('click', function (e) {
      var t = e.target.closest('[data-i]');
      if (!t) return;
      stop();
      var i = Number(t.dataset.i);
      if (S.level === 'steps') i = stepOf(i).last;
      go(stopIndexFor(i));
    });
    root.querySelector('#pay-choice').addEventListener('click', function (e) {
      var b = e.target.closest('[data-settle]');
      if (b && !b.disabled && b.getAttribute('aria-pressed') !== 'true') changeSuite('settlement', b.dataset.settle);
    });
    root.querySelector('#inspector').addEventListener('click', function (e) {
      var j = e.target.closest('[data-jump]');
      if (j) { stop(); S.level = 'checks'; go(Number(j.dataset.jump)); }
    });
    AX.linked.bind(root.querySelector('#inspector'), root.querySelector('#rdf-dialog'), {
      getInput: function (id) { return S.linkedViews.get(id); },
      getContext: function () { return !!S.rdfContext; },
      toggleContext: function () { S.rdfContext = !S.rdfContext; renderInspector(); },
      pause: stop,
    });
    // A details element does not bubble its toggle, so listen on the way down.
    root.querySelector('#inspector').addEventListener('toggle', function (e) {
      if (!e.target.matches('.rdf-linked, .fact')) return;
      if (e.target.matches('.rdf-linked')) S.linkedOpen = e.target.open;
      if (e.target.open) loadLinked(e.target);
      else S.trace.linkedTableUnavailable = false; // opening it again tries again
    }, true);
    root.querySelectorAll('[data-chat-mode]').forEach(function (b) {
      b.addEventListener('click', function () { S.chatMode = b.dataset.chatMode; AX.store.set('ax-chat-mode', S.chatMode); if (S.trace) renderChat(); });
    });
    root.querySelector('#phone-host').addEventListener('click', function (e) {
      var b = e.target.closest('[data-ph-tab]');
      if (b && S.trace) { S.phoneTab = { tab: b.dataset.phTab, at: S.idx }; renderChat(); }
    });
    root.querySelector('#stage-figure').addEventListener('click', function (e) {
      if (e.target.closest('[data-retry-trace]')) E.apply(S.pending || {});
    });
    return E.apply(params || {});
  };
  E.unmount = function () { stop(); cancelAnimationFrame(raf); loadVersion++; root = null; S.trace = null; S.target = null; };
  E.isMounted = function () { return !!root; };

  // ---- State ---------------------------------------------------------------
  function traceStatus(message) { root.querySelector('#trace-status').textContent = message; }

  async function openFile(e) {
    var file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    var fileVersion = ++fileReadVersion;
    var routeVersion = loadVersion;
    function isCurrent() { return root && routeVersion === loadVersion && fileVersion === fileReadVersion; }
    traceStatus('');
    var t;
    try { t = await AX.readTraceFile(file); }
    catch (error) {
      if (isCurrent()) traceStatus(error.message);
      return;
    }
    if (!isCurrent()) return;
    localTrace = t;
    return E.apply({ local: '1' });
  }

  function stops() {
    if (S.level === 'steps') return AX.stepsOf(S.trace).map(function (s) { return s.last; });
    return S.trace.events.map(function (_, i) { return i; });
  }
  function stopIndexFor(i) {
    var st = stops();
    for (var k = 0; k < st.length; k++) if (st[k] >= i) return k;
    return st.length - 1;
  }
  function curStop() { return stopIndexFor(S.idx); }
  function stepOf(i) { return AX.stepAt(S.trace, i); }

  // Resolve hash params into state and render.
  E.apply = async function (p) {
    var version = ++loadVersion;
    stop();
    var t;
    var note = '';
    if (p.local === 'session') {
      try { t = await AX.takeTraceSession(); }
      catch (error) { note = error.message; }
      if (!root || version !== loadVersion) return;
      if (t) localTrace = t;
    } else if (p.local === '1') {
      t = localTrace;
      if (!t) note = 'This local trace is no longer open. Open the file again to view it.';
    }
    if (note) p = {};
    traceStatus(note);
    var index;
    if (!t) {
      const scenario = p.scenario && AX.tracesFor(p.scenario).length ? p.scenario : AX.defaultScenario;
      index = (p.config && AX.traceByKey[scenario + '--' + p.config]) || AX.baselineTrace(scenario);
    }
    var changed = t ? t !== S.trace : !S.trace || !index || index.key !== S.trace.key;
    S.target = t || index;
    S.pending = p;
    if (changed) {
      S.trace = null;
      cancelAnimationFrame(raf);
      ['#chat-list', '#phone-host', '#inspector', '#scrub', '#pos', '#caption', '#parties', '#legend'].forEach(function (id) { root.querySelector(id).innerHTML = ''; });
      root.querySelector('#raw').hidden = true;
      root.querySelector('#pay-choice').hidden = true;
      root.querySelectorAll('.timeline button').forEach(function (b) { b.disabled = true; });
    }
    if (!t) {
      if (note) AX.go('#/explore', { replace: true, silent: true });
      if (changed) renderConfig();
      if (!index) {
        S.present = false;
        applyPresent();
        root.querySelector('#stage-figure').innerHTML = '<p class="empty">No indexed traces are available.</p>';
        return;
      }
      if (changed) root.querySelector('#stage-figure').innerHTML = '<p class="empty" role="status">Loading trace: ' + esc(index.scenario.title) + '…</p>';
      try { t = await AX.loadTrace(index); }
      catch (error) {
        if (!root || version !== loadVersion) return;
        root.querySelector('#stage-figure').innerHTML = '<div class="empty" role="alert"><p>Could not load this trace. ' + esc(error.message) + '</p><button type="button" class="btn" data-retry-trace>Try again</button></div>';
        return;
      }
      if (!root || version !== loadVersion) return; // navigation won while the request was pending
    }
    S.trace = t;
    root.querySelectorAll('.timeline button').forEach(function (b) { b.disabled = false; });
    S.level = LEVELS.some(function (l) { return l[0] === p.level; }) ? p.level : (p.level ? 'checks' : S.level || 'checks');
    if (p.speed && SPEEDS.indexOf(Number(p.speed)) >= 0) S.speed = Number(p.speed);
    S.present = p.present === '1';
    var ev = t.events;
    var idx = 0;
    var steps = AX.stepsOf(t);
    var stepN = p.step ? Number(p.step) : null;
    var step = stepN != null ? steps.filter(function (s) { return s.n === stepN; })[0] : null;
    if (p.seq) {
      for (var i = 0; i < ev.length; i++) if (ev[i].seq === Number(p.seq)) { idx = i; break; }
    } else if (step) {
      idx = S.level === 'steps' ? step.last : step.first;
    }
    if (step && p.focus) {
      // focus=agent.kind.check (any part may be empty): first matching event in the step.
      var f = p.focus.split('.');
      for (var j = step.first; j <= step.last; j++) {
        var e = ev[j];
        if ((!f[0] || e.agent === f[0]) && (!f[1] || e.kind === f[1]) && (!f[2] || e.check === f[2] || e.part === f[2])) { idx = j; break; }
      }
    }
    if (S.level === 'steps') idx = stepOf(idx).last;
    if (changed) { S.pair = null; S.phoneTab = null; }
    S.idx = idx;
    if (changed || !root.querySelector('.scrub-track')) renderScrub();
    renderConfig();
    applyPresent();
    render();
    if (p.play === '1') { if (!S.playing) play(); } else if (S.playing) stop();
    writeHash();
  };

  function writeHash() {
    if (!root || !S.trace) return;
    var e = S.trace.events[S.idx];
    var params = S.trace.local ? { local: 1 } : { scenario: S.trace.scenario.id, config: S.trace.configuration.id };
    params.step = e.step;
    params.seq = e.seq;
    params.level = S.level;
    if (S.speed !== 1) params.speed = S.speed;
    if (S.playing) params.play = 1;
    if (S.present) params.present = 1;
    var h = AX.buildHash('explore', params);
    AX.lastExploreHash = h;
    AX.go(h, { replace: true, silent: true });
    if (AX.onExploreHash) AX.onExploreHash(h);
  }

  function go(stopIdx) {
    if (!S.trace) return;
    var st = stops();
    stopIdx = Math.max(0, Math.min(st.length - 1, stopIdx));
    S.idx = st[stopIdx];
    render();
    writeHash();
  }
  function move(d) { if (S.trace) go(curStop() + d); }
  E.move = function (d) { stop(); move(d); };
  E.home = function () { stop(); go(0); };
  E.end = function () { stop(); if (S.trace) go(stops().length - 1); };
  E.toggle = function () { toggle(); };

  function setLevel(l) {
    if (!S.trace) return;
    S.level = l;
    if (l === 'steps') S.idx = stepOf(S.idx).last;
    renderControls();
    render();
    writeHash();
    if (S.playing) schedule();
  }

  // ---- Player --------------------------------------------------------------
  function holdFor(e) {
    var base = 900 + Math.min(220, (e.caption || '').length) * 22;
    if (e.kind === 'message-out' || e.kind === 'message-in') base += 400;
    if (S.level === 'steps') base += 1200;
    return base / S.speed;
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(function () {
      if (!S.playing || !root) return;
      if (curStop() >= stops().length - 1) { stop(); writeHash(); return; }
      move(1);
      schedule();
    }, holdFor(S.trace.events[S.idx]));
  }
  function play() {
    if (curStop() >= stops().length - 1) go(0);
    S.playing = true;
    renderControls();
    schedule();
    writeHash();
  }
  function stop() {
    if (!S.playing) return;
    S.playing = false;
    clearTimeout(timer);
    if (root) renderControls();
  }
  function toggle() {
    if (!S.trace) return;
    if (S.playing) { stop(); writeHash(); } else play();
  }
  E.stop = stop;

  function applyPresent() {
    document.body.classList.toggle('present', !!S.present);
  }

  // ---- Configuration bar ---------------------------------------------------
  function selection() { return S.target.layersFull; }
  function changeSuite(layerId, suiteId) {
    stop();
    var sc = S.target.scenario.id;
    var want = Object.assign({}, selection());
    want[layerId] = suiteId;
    var t = AX.findTraceByLayers(sc, want);
    if (!t) {
      var b = Object.assign({}, AX.baselineLayers);
      b[layerId] = suiteId;
      t = AX.findTraceByLayers(sc, b);
    }
    if (!t) t = AX.findTraceWithSuite(sc, layerId, suiteId);
    if (!t) { renderConfig(); return; }
    var cur = S.trace ? S.trace.events[S.idx] : {};
    E.apply({ scenario: sc, config: t.configuration.id, step: cur.step, level: S.level, focus: [cur.agent, cur.kind, cur.check || cur.part].join('.') });
  }
  function suiteEnabled(layerId, suiteId) {
    var sc = S.target.scenario.id;
    var a = Object.assign({}, selection());
    a[layerId] = suiteId;
    if (AX.findTraceByLayers(sc, a)) return true;
    var b = Object.assign({}, AX.baselineLayers);
    b[layerId] = suiteId;
    return !!AX.findTraceByLayers(sc, b) || !!AX.findTraceWithSuite(sc, layerId, suiteId);
  }
  function renderConfig() {
    var t = S.trace || S.target;
    var indexed = !!t && !t.local;
    var local = root.querySelector('#local-config');
    root.querySelector('#indexed-scenario').hidden = !indexed;
    root.querySelector('#cfg-layers').hidden = !indexed;
    local.hidden = !(t && t.local);
    if (!indexed) {
      local.innerHTML = t ? localConfigHtml(t) : '';
      document.dispatchEvent(new CustomEvent('ax:trace', { detail: t }));
      return;
    }
    local.innerHTML = '';
    root.querySelector('#scenario').value = t.scenario.id;
    var standIns = (t.standIns || []).map(function (x) { return x.what + ': ' + x.replacedBy; }).join('. ');
    root.querySelector('#scn-summary').textContent = AX.scenarioMeta(t.scenario.id).summary || (standIns ? 'Local stand-ins in this run. ' + standIns + '.' : '');
    root.querySelector('#cfg-name').textContent = AX.configLabel(t);
    AX.orderedLayers.forEach(function (l) {
      var sel = root.querySelector('#cfg-' + l.id);
      var cur = t.layersFull[l.id];
      sel.innerHTML = l.suites.map(function (s) {
        var on = s.id === cur || suiteEnabled(l.id, s.id);
        var elsewhere = on ? null : AX.scenarioRunning(l.id, s.id);
        var note = on ? '' : elsewhere ? ' (runs in ' + AX.scenarioTitle(elsewhere) + ')' : ' (not run yet)';
        return '<option value="' + s.id + '"' + (s.id === cur ? ' selected' : '') + (on ? '' : ' disabled') + '>' +
          esc(s.name + note) + '</option>';
      }).join('');
      if (!l.suites.some(function (s) { return s.id === cur; })) {
        sel.innerHTML += '<option value="' + esc(cur) + '" selected>' + esc(cur) + '</option>';
      }
      sel.value = cur;
      var item = sel.closest('.cfg-item');
      item.classList.toggle('changed', cur !== AX.baselineLayers[l.id]);
      item.title = AX.suiteName(l.id, cur) + ': ' + (AX.suite(l.id, cur) || {}).summary;
    });
    document.dispatchEvent(new CustomEvent('ax:trace', { detail: t }));
  }
  function localConfigHtml(t) {
    var ordered = Object.entries(t.configuration.layers).sort(function (a, b) {
      return AX.layerRank(a[0]) - AX.layerRank(b[0]);
    });
    var layers = ordered.map(function (entry) {
      return '<div><dt>' + esc(entry[0]) + '</dt><dd><code>' + esc(entry[1]) + '</code></dd></div>';
    }).join('');
    return '<p><strong>' + esc(t.scenario.title) + '</strong></p>' +
      '<p>Configuration <code>' + esc(t.configuration.id) + '</code></p>' +
      (layers ? '<dl>' + layers + '</dl>' : '') +
      (AX.defaultScenario ? '<a href="#/explore">Back to indexed traces</a>' : '');
  }

  // ---- The choice at the point of payment ----------------------------------
  // Shown only while the trace is inside its payment stretch. Changing it switches to the
  // run of the same journey with only the way of settling changed, at the same place.
  function renderPayChoice() {
    var el = root.querySelector('#pay-choice');
    var st = AX.settlement;
    var r = !S.trace.local && st && AX.segmentRange(S.trace, 'payment');
    if (!st || !r || S.idx < r[0] || S.idx > r[1]) { el.hidden = true; el.innerHTML = ''; return; }
    var cur = S.trace.layersFull[st.id];
    var curSuite = AX.suite(st.id, cur) || {};
    el.hidden = false;
    el.innerHTML = '<span class="pay-label">Payment, settled by</span>' +
      '<span class="seg small" role="group" aria-label="How the payment is settled">' + st.suites.map(function (s) {
        var on = s.id === cur || suiteEnabled(st.id, s.id);
        return '<button type="button" data-settle="' + esc(s.id) + '" aria-pressed="' + (s.id === cur) + '"' + (on ? '' : ' disabled') +
          ' title="' + esc(s.name + '. ' + s.summary + (on ? '' : ' Not run yet.')) + '">' + esc(s.short || s.name) + '</button>';
      }).join('') + '</span>' +
      '<span class="pay-note">' + esc((curSuite.summary ? curSuite.summary + ' ' : '') + 'The same checks run whichever is chosen.') + '</span>';
  }

  // ---- Timeline -----------------------------------------------------------
  function renderScrub() {
    var t = S.trace;
    var diff = AX.diffSteps(t);
    var html = '<div class="scrub-track" role="group" aria-label="Timeline">';
    AX.stepsOf(t).forEach(function (s) {
      html += '<div class="scrub-step' + (diff[s.n] ? ' differs' : '') + '" style="flex:' + Math.max(s.events.length, 3) + '" data-run="' + s.first + '">';
      html += '<button type="button" class="scrub-label" data-i="' + s.first + '" title="' + esc('Step ' + s.position + ': ' + AX.stepTitle(t, s) + (diff[s.n] ? ' (differs from baseline)' : '')) + '">' + s.position + '</button>';
      html += '<div class="ticks">';
      for (var i = s.first; i <= s.last; i++) {
        var e = t.events[i];
        var v = e.verdict && e.verdict !== 'pass' && e.verdict !== 'not-applicable' ? ' v-' + AX.verdicts[e.verdict].cls : '';
        var k = e.kind === 'check' ? ' chk' : (e.kind.indexOf('message') === 0 ? ' msg' : '');
        html += '<span class="tick' + k + v + '" data-i="' + i + '" title="' + esc(e.seq + '. ' + displayText(e.caption)) + '"></span>';
      }
      html += '</div></div>';
    });
    html += '</div>';
    root.querySelector('#scrub').innerHTML = html;
    var nd = Object.keys(diff).length;
    root.querySelector('#legend').innerHTML = nd
      ? '<span class="legend-item"><span class="legend-mark differs"></span>' + nd + (nd === 1 ? ' step differs' : ' steps differ') + ' from the baseline</span>'
      : '';
  }
  function renderControls() {
    root.querySelectorAll('[data-level]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.level === S.level)); });
    root.querySelectorAll('[data-speed]').forEach(function (b) { b.setAttribute('aria-pressed', String(Number(b.dataset.speed) === S.speed)); });
    var pb = root.querySelector('#btn-play');
    pb.innerHTML = S.playing ? ICON.pause : ICON.play;
    pb.setAttribute('aria-label', S.playing ? 'Pause' : 'Play');
    pb.classList.toggle('on', S.playing);
    root.querySelector('.explore').classList.toggle('level-raw', S.level === 'raw');
  }
  function renderPos() {
    var t = S.trace;
    var step = stepOf(S.idx);
    root.querySelector('#pos').innerHTML = '<strong>Step ' + step.position + ' of ' + AX.stepsOf(t).length + '</strong><span>Event ' + (S.idx + 1) + ' of ' + t.events.length + '</span>';
    root.querySelector('#btn-back').disabled = curStop() === 0;
    root.querySelector('#btn-next').disabled = curStop() >= stops().length - 1;
    var cur = root.querySelector('.tick.cur');
    if (cur) cur.classList.remove('cur');
    var tick = root.querySelector('.tick[data-i="' + S.idx + '"]');
    if (tick) tick.classList.add('cur');
    root.querySelectorAll('.scrub-step.cur').forEach(function (n) {
      n.classList.remove('cur');
      n.querySelector('button').removeAttribute('aria-current');
    });
    var ss = root.querySelector('.scrub-step[data-run="' + step.first + '"]');
    if (ss) {
      ss.classList.add('cur');
      ss.querySelector('button').setAttribute('aria-current', 'step');
      var scrub = root.querySelector('#scrub');
      var end = ss.offsetLeft + ss.offsetWidth;
      if (ss.offsetLeft < scrub.scrollLeft) scrub.scrollLeft = ss.offsetLeft;
      else if (end > scrub.scrollLeft + scrub.clientWidth) scrub.scrollLeft = end - scrub.clientWidth;
    }
    root.querySelectorAll('.tick.past').forEach(function (n) { n.classList.remove('past'); });
  }

  // ---- Chat ---------------------------------------------------------------
  function renderChat() {
    var t = S.trace;
    var html = '';
    var last = -1;
    var owner = principalName();
    var agent = chatAgentName();
    for (var i = 0; i <= S.idx; i++) if (t.events[i].chat) last = i;
    for (var k = 0; k <= S.idx; k++) {
      var e = t.events[k];
      if (!e.chat) continue;
      var who = e.chat.who === 'principal' ? 'principal' : 'agent';
      const name = who === 'principal' ? owner : agent;
      html += '<li class="bubble ' + who + (k === last ? ' latest' : '') + (k === S.idx ? ' now' : '') + '"><span class="who">' + esc(name) + '</span>' + esc(displayText(e.chat.text)) + '</li>';
    }
    var list = root.querySelector('#chat-list');
    var sum = root.querySelector('#chat-details summary');
    list.innerHTML = html || '<li class="chat-empty">' + esc(owner === 'Principal' ? 'This run has no conversation with a principal.' : 'The conversation with ' + owner.replace(/^The /, 'the ') + ' appears here as the agent works. In this run nothing was put to them.') + '</li>';
    var phone = S.chatMode === 'phone';
    root.querySelectorAll('[data-chat-mode]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.chatMode === S.chatMode)); });
    list.hidden = phone;
    var host = root.querySelector('#phone-host');
    host.hidden = !phone;
    if (sum) sum.textContent = owner === 'Principal' ? (phone ? 'The principal\'s phone' : 'The principal\'s chat') : owner.split(',')[0] + (phone ? '\'s phone' : '\'s chat');
    if (phone) {
      var model = AX.phone.model(t, S.idx, {
        principal: owner,
        agentName: agent,
        stepTitle: function (idx) { return AX.stepTitle(t, stepOf(idx)); },
      });
      var tab = S.phoneTab && S.phoneTab.at === S.idx ? S.phoneTab.tab : null;
      AX.phone.render(host, model, { tab: tab });
      return;
    }
    var box = root.querySelector('.chat');
    box.scrollTop = box.scrollHeight;
  }
  function principalName() {
    if (S.trace.local) {
      const agentId = AX.phone.principalAgent(S.trace);
      const localAgent = S.trace.agents.find(function (a) { return a.id === agentId; });
      return localAgent && localAgent.actsFor ? AX.tracePartyName(S.trace, localAgent.actsFor) : 'Principal';
    }
    var a = S.trace.agents.filter(function (x) { return (AX.partyById[x.id] || {}).kind === 'person'; })[0];
    if (a) return a.name;
    var ag = S.trace.agents.filter(function (x) { return x.id === 'sams-agent'; })[0] || S.trace.agents[0];
    var p = ag && AX.partyById[ag.actsFor];
    if (p) return p.name;
    var tp = ag && (S.trace.parties || []).filter(function (x) { return x.id === ag.actsFor; })[0];
    if (tp) return tp.name;
    if (ag && ag.actsFor && /^[a-z0-9-]+$/.test(ag.actsFor)) return 'The ' + ag.actsFor.replace(/-/g, ' ');
    return (ag && ag.actsFor) || 'Principal';
  }
  function chatAgentName() {
    if (S.trace.local) return AX.tracePartyName(S.trace, AX.phone.principalAgent(S.trace)) || 'The agent';
    var ag = S.trace.agents.filter(function (x) { return x.id === 'sams-agent'; })[0] || S.trace.agents[0];
    return ag ? ag.name : 'The agent';
  }

  // ---- Stage --------------------------------------------------------------
  function partyKind(id) {
    if (S.trace.local) return 'agent';
    var p = AX.partyById[id];
    return p ? p.kind : 'agent';
  }
  function traceAgent(id) {
    var agent = S.trace.agents.find(function (a) { return a.id === id; });
    return Object.assign({ id: id, role: '' }, agent, { name: AX.tracePartyName(S.trace, id) });
  }
  function counterpartAt(i) {
    var ev = S.trace.events;
    var me = ev[i].agent;
    function other(e) {
      if (!e.packet) return null;
      if (e.pFrom === me) return e.pTo;
      if (e.pTo === me) return e.pFrom;
      return null;
    }
    for (var k = i; k >= 0; k--) { var o = other(ev[k]); if (o && o !== me) return o; }
    for (var j = i + 1; j < ev.length; j++) { var o2 = other(ev[j]); if (o2 && o2 !== me) return o2; }
    return null;
  }
  function latestPacket(i, a, b) {
    var ev = S.trace.events;
    for (var k = i; k >= 0; k--) {
      var x = ev[k];
      if (x.packet && ((x.pFrom === a && x.pTo === b) || (x.pFrom === b && x.pTo === a))) return { p: x.packet, from: x.pFrom, to: x.pTo, k: k };
    }
    return null;
  }
  function partyView(id, i, acting) {
    var a = traceAgent(id);
    var e = S.trace.events[i];
    var kind = partyKind(id);
    var v = { id: id, name: a.name, kind: kind === 'service' ? 'service' : 'agent', badge: acting ? 'Acting' : 'Counterpart', acting: acting, compact: true };
    var party = AX.partyById[id] || {};
    var principal = a.actsFor || party.actsFor;
    v.role = a.role || party.role || '';
    if (v.kind === 'agent') {
      v.principal = principal && principal !== id ? AX.tracePartyName(S.trace, principal) : a.name;
      v.gates = {
        'inbound-gate': AX.gateAt(S.trace, id, 'inbound-gate', i),
        'outbound-gate': AX.gateAt(S.trace, id, 'outbound-gate', i),
      };
      if (acting) {
        v.lit = { part: e.part, check: e.check, resolution: !!e.resolution };
        v.anchors = 'stage';
      }
    }
    return v;
  }
  function stageLayout() {
    return root.querySelector('.stage').clientWidth < 590 ? 'tall' : 'wide';
  }
  function renderStage() {
    var t = S.trace;
    var i = S.idx;
    var e = t.events[i];
    var acting = e.agent;
    var other = counterpartAt(i);
    // Left is always the agent acting in this event.
    var pair = [acting, other];
    var left = partyView(pair[0], i, true);
    var right = pair[1] ? partyView(pair[1], i, false) : null;
    var msg = null;
    var isMsg = e.kind === 'message-out' || e.kind === 'message-in';
    if (isMsg && e.packet) {
      msg = { from: e.pFrom, to: e.pTo, active: true, label: e.packet.kind };
    } else if (right) {
      var lp = latestPacket(i, pair[0], pair[1]);
      if (lp) msg = { from: lp.from, to: lp.to, active: false, label: lp.p.kind };
    }
    var laneSuite = e.packet ? e.packet.carriage.suite : t.layersFull.transport;
    var out = AX.diagram.stage({
      left: left,
      right: right,
      layout: stageLayout(),
      lane: { name: t.local ? laneSuite : AX.suiteName('transport', laneSuite), lit: e.part === 'transport' },
      message: msg,
      label: left.name + (right ? ' and ' + right.name : '') + '. ' + displayText(e.caption),
    });
    var fig = root.querySelector('#stage-figure');
    fig.innerHTML = out.svg;
    // Party strip.
    var strip = t.agents.map(function (a) {
      var on = a.id === acting ? ' acting' : (a.id === other ? ' counterpart' : '');
      if (!t.local && a.id === 'sam' && e.part === 'principal') on = ' acting';
      return '<span class="party ' + partyKind(a.id) + on + '" title="' + esc(a.role) + '"><span class="dot"></span>' + esc(AX.tracePartyName(t, a.id)) + '</span>';
    }).join('');
    root.querySelector('#parties').innerHTML = strip;
    // Packet animation.
    cancelAnimationFrame(raf);
    var path = fig.querySelector('#ax-msg-path.active');
    var pk = fig.querySelector('#ax-packet');
    if (path && pk) {
      var len = path.getTotalLength();
      var leg = e.leg || [0, 1];
      var startFrac = leg[0];
      var endFrac = leg[1];
      var place = function (f) {
        var pt = path.getPointAtLength(len * f);
        pk.setAttribute('transform', 'translate(' + pt.x + ' ' + pt.y + ')');
      };
      if (AX.reducedMotion() || S.lastIdx === i) { place(endFrac); } else {
        var dur = 1100 / S.speed;
        var t0 = performance.now();
        place(startFrac);
        var stepFn = function (now) {
          var k = Math.min(1, (now - t0) / dur);
          var ease = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
          place(startFrac + (endFrac - startFrac) * ease);
          if (k < 1) raf = requestAnimationFrame(stepFn);
        };
        raf = requestAnimationFrame(stepFn);
      }
    }
    var cap = root.querySelector('#caption');
    cap.textContent = displayText(e.caption);
    var raw = root.querySelector('#raw');
    raw.hidden = S.level !== 'raw';
    if (S.level === 'raw') raw.innerHTML = AX.highlight(JSON.stringify(e, null, 2), 'json');
  }

  // ---- Inspector ----------------------------------------------------------
  function codeBlock(text, lang, rdf) {
    return '<pre class="json' + (rdf ? ' rdf-doc' : '') + '"><code>' + AX.highlight(text, lang) + '</code></pre>';
  }
  function refsHtml(refs) {
    if (!refs || !refs.length) return '';
    return '<dl class="kv"><dt>Spec layers exercised</dt><dd><ul class="refs">' + refs.map(function (r) {
      if (S.trace.local) {
        return '<li><span class="ref-layer">' + esc(r.layer) + '</span> <span class="ref-suite">' +
          esc(r.suite) + '</span>' + (r.clause ? ' <code>' + esc(r.clause) + '</code>' : '') + '</li>';
      }
      var l = AX.layerById[r.layer];
      return '<li><a href="' + AX.buildHash('layers', { select: r.layer + '/' + r.suite }) + '"><span class="ref-layer">' + esc(l ? AX.layerTitle(l) : r.layer) + '</span><span class="ref-suite">' + esc(AX.suiteName(r.layer, r.suite)) + '</span></a>' + (r.clause ? '<code>' + esc(r.clause) + '</code>' : '') + '</li>';
    }).join('') + '</ul></dd></dl>';
  }
  function linkedHtml(input, title, message) {
    var id = 'rdf-inspector-' + S.linkedViews.size;
    S.linkedViews.set(id, input);
    return AX.linked.html(input, { id: id, context: !!S.rdfContext, title: title, message: message });
  }
  function packetHtml(p, e) {
    var sender = (e.pFrom && traceAgent(e.pFrom).name) || p.from;
    var receiver = (e.pTo && traceAgent(e.pTo).name) || p.to;
    var h = '<section class="msg" data-anchor="inspector.message"><h3>Verifiable message</h3>';
    h += '<p class="msg-meta"><code>' + esc(p.id) + '</code> <span class="kind-chip">' + esc(p.kind) + '</span> ' + esc(sender) + ' to ' + esc(receiver) + '</p>';
    h += linkedHtml(AX.linked.packet(p), 'RDF view', true);
    if (p.attachments && p.attachments.length) {
      h += '<details class="layer present"><summary>Attachments</summary>' + codeBlock(JSON.stringify(p.attachments, null, 2)) + '</details>';
    }
    var carriageSuite = S.trace.local ? p.carriage.suite : AX.suiteName('transport', p.carriage.suite);
    h += '<div data-anchor="inspector.layers"><div class="layer carriage"><div class="layer-head"><span class="ln">Carriage</span><span class="lstate untrusted">Never trusted</span></div><p>' + esc(carriageSuite + '. ' + displayText(p.carriage.summary)) + '</p></div>';
    h += '<div class="signed"><div class="signed-label">Signed by ' + esc(sender) + '</div>';
    AX.model.message.layers.filter(function (l) { return l.signed; }).forEach(function (ml) {
      var lv = (p.layers && p.layers[ml.id]) || { present: false, summary: 'Not in this trace.' };
      var cls = 'layer ' + (lv.present ? 'present' : 'absent');
      var head = '<span class="ln">' + esc(ml.name) + '</span><span class="lstate">' + (lv.present ? 'Present' : 'Absent') + '</span>';
      var body = '<p>' + esc(displayText(lv.summary)) + '</p>';
      if (lv.present && lv.raw !== undefined) {
        h += '<details class="' + cls + '"><summary class="layer-head">' + head + '</summary>' + body +
          '<p class="read-by">Read by: ' + esc(ml.readBy) + '</p>' +
          codeBlock(JSON.stringify(lv.raw, null, 2)) + (lv.digest ? '<p class="digest"><code>' + esc(lv.digest) + '</code></p>' : '') + '</details>';
      } else {
        h += '<div class="' + cls + '"><div class="layer-head">' + head + '</div>' + body + '</div>';
      }
    });
    h += '</div></div></section>';
    return h;
  }
  // A payment event: the chosen protocol's own objects as they were sent, then the terms the
  // gate lifted from them and checked. The second part reads the same under every choice.
  function show(v) { return typeof v === 'string' ? v : JSON.stringify(v, null, 2); }
  function settlementHtml(s) {
    var suite = (!S.trace.local && AX.suite('settlement', s.suite)) || { name: s.suite };
    var h = '<section class="settle" data-anchor="inspector.settlement"><h3>Payment: ' + esc(suite.name) + '</h3>';
    var objects = s.objects || [];
    if (objects.length) h += '<p class="settle-sub">What was sent, in this protocol\'s own form</p>';
    objects.forEach(function (o) {
      h += '<details class="layer present"><summary class="layer-head"><span class="ln">' + esc(o.name) + '</span><span class="lstate">' + esc(o.form || '') + '</span></summary>';
      if (o.shown !== undefined) h += codeBlock(show(o.shown));
      if (o.raw !== undefined) {
        const lang = typeof o.raw === 'string' && /^HTTP\b/.test(o.form) ? 'http' : undefined;
        h += '<details class="as-sent"><summary>As sent</summary>' + codeBlock(show(o.raw), lang) + '</details>';
      }
      h += '</details>';
    });
    if (s.note) h += '<p class="rdf-note">' + esc(s.note) + '</p>';
    var facts = s.facts;
    if (facts !== undefined && facts !== null) {
      h += '<p class="settle-sub">What the gate read from it and checked</p>';
      if (Array.isArray(facts) && facts.length && facts.every(function (f) { return f && typeof f === 'object' && f.value !== undefined; })) {
        h += '<dl class="kv facts">' + facts.map(function (f) {
          var value = f.value && typeof f.value === 'object' ? codeBlock(show(f.value)) : esc(show(f.value));
          return '<dt>' + esc(f.label || f.name || f.term || '') + '</dt><dd>' + value + (f.from ? '<div class="rule-id">from <code>' + esc(f.from) + '</code></div>' : '') + '</dd>';
        }).join('') + '</dl>';
      } else {
        h += codeBlock(show(facts), undefined, true);
      }
      if (!S.trace.local) h += '<p class="rdf-note">These terms are the same whichever way of settling is chosen, and the same checks run on them.</p>';
    }
    return h + '</section>';
  }
  function checkHtml(e) {
    var c = AX.checkById[e.check] || { name: e.check, question: '', n: '' };
    var h = '<section class="chk' + (e.verdict === 'not-applicable' ? ' quiet' : '') + '" data-anchor="inspector.check"><h3>' + esc(c.n + '. ' + c.name) + ' check</h3>';
    h += '<p class="question">' + esc(c.question) + '</p>';
    if (c.traceIds && c.traceIds.length > 1) h += '<p class="small muted">Trace check <code>' + esc(e.check) + '</code></p>';
    h += '<div class="verdict-row">' + AX.verdictPill(e.verdict) + (e.reason ? '<code class="reason">' + esc(e.reason) + '</code>' : '') + '</div>';
    if (e.resolution) h += AX.resolutionHtml(e.resolution);
    if (e.rule) h += '<dl class="kv"><dt>Rule</dt><dd>' + esc(displayText(e.rule.text)) + '<div class="rule-id"><code>' + esc(e.rule.id) + '</code></div></dd></dl>';
    var store = AX.diagram.CONSULTS[e.check];
    if (store) h += '<dl class="kv"><dt>Reads</dt><dd>' + esc(AX.partName(store)) + '</dd></dl>';
    if (c.detail) h += '<p class="detail">' + esc(c.detail) + '</p>';
    h += refsHtml(e.refs) + '</section>';
    return h;
  }
  function stepSummaryHtml(step) {
    // Gate checks and decisions are grouped by gate pass (AX.passesOf), as the stage replays
    // them, so an approval hold and the decision that resolves it stay in one group. Each
    // decision up to the cursor is listed in order; the last one is the decision in force.
    var passOf = new Map();
    var passes = AX.passesOf(S.trace);
    Object.keys(passes).forEach(function (key) {
      passes[key].forEach(function (pass) {
        pass.checks.concat(pass.decisions).forEach(function (x) { passOf.set(x.i, pass); });
      });
    });
    var groups = [];
    var byPass = new Map();
    var gmap = {};
    step.events.forEach(function (e) {
      if (e.kind !== 'check' && e.kind !== 'decision') return;
      var pass = passOf.get(e._i);
      var key = e.agent + '|' + e.part;
      var g = pass ? byPass.get(pass) : gmap[key];
      if (!g || (!pass && g.closed)) {
        g = { agent: e.agent, part: e.part, checks: [], decisions: [], closed: false };
        if (pass) byPass.set(pass, g);
        else gmap[key] = g;
        groups.push(g);
      }
      if (e.kind === 'check') g.checks.push(e);
      else {
        if (e._i <= S.idx) g.decisions.push(e);
        if (e.outcomeKey !== 'ASK_PRINCIPAL') g.closed = true;
      }
    });
    var h = '<section class="step-sum"><h3>Checks in this step</h3>';
    if (!groups.length) h += '<p class="muted">No gate checks in this step.</p>';
    groups.forEach(function (g) {
      var outcomes = g.decisions.map(function (d) { return AX.outcomePill(d.outcomeKey); }).join('<span class="muted small">then</span>');
      h += '<div class="gate-sum"><div class="gate-sum-head"><span>' + esc(traceAgent(g.agent).name) + '</span><span class="muted">' + esc(AX.partName(g.part)) + '</span>' + (outcomes ? '<span class="gate-sum-outcome">' + outcomes + '</span>' : '') + '</div><ul>';
      var na = [];
      g.checks.forEach(function (c) {
        var i = c._i;
        var check = AX.checkById[c.check];
        var name = check ? check.name : c.check;
        if (check && check.traceIds.length > 1) name += ' · ' + c.check;
        var btn = '<button type="button" class="linkish" data-jump="' + i + '" title="' + esc(displayText(c.caption)) + '">' + AX.glyphSvg(c.verdict, 14) + esc(name) + '</button>';
        if (c.verdict === 'not-applicable') na.push('<li class="na-row">' + btn + (c.reason ? '<code>' + esc(c.reason) + '</code>' : '') + '</li>');
        else h += '<li>' + btn + '</li>';
      });
      h += '</ul>';
      if (na.length) h += '<details class="na-list"><summary>' + na.length + ' not applicable</summary><ul>' + na.join('') + '</ul></details>';
      h += '</div>';
    });
    h += '<p class="muted small">' + step.events.length + ' events in this step. Switch to Checks to see each one.</p></section>';
    return h;
  }
  function renderInspector() {
    var t = S.trace;
    var e = t.events[S.idx];
    var step = stepOf(S.idx);
    S.linkedViews = new Map();
    var views = AX.linked.entries(t, e);
    var memory = views.find(function (view) { return view.what === 'memory-item'; });
    var h = '<header class="insp-head"><p class="eyebrow">Step ' + step.position + ' of ' + AX.stepsOf(t).length + '</p>';
    h += '<h2>' + esc(AX.stepTitle(t, step)) + '</h2>';
    h += '<p class="who"><span class="chip">' + esc(traceAgent(e.agent).name) + '</span><span class="chip">' + esc(AX.partName(e.part)) + '</span><span class="chip quiet">' + esc(AX.kindLabels[e.kind] || e.kind) + '</span></p></header>';
    if (!t.local) h += omittedAttachmentsHtml(e);
    if (S.level === 'steps') h += stepSummaryHtml(step);
    if (e.kind === 'check') h += checkHtml(e);
    else if (e.kind === 'decision') {
      h += '<section class="dec"><h3>' + esc(AX.partName(e.part)) + ' outcome</h3><div class="verdict-row">' + AX.outcomePill(e.outcomeKey) + (e.reason && e.reason !== e.outcomeKey ? '<code class="reason">' + esc(e.reason) + '</code>' : '') + '</div><p>' + esc(AX.outcomeSummary(e.outcomeKey)) + '</p></section>';
    }
    if (e.settlement) h += settlementHtml(e.settlement);
    if (e.packet) h += packetHtml(e.packet, e);
    if (e.kind !== 'check' && e.kind !== 'decision' && !e.packet) {
      var part = AX.partById[e.part];
      h += '<section class="part-info"><h3>' + esc(part ? part.name : e.part) + '</h3><p>' + esc(part ? part.summary : '') + '</p>';
      if (e.rule) h += '<dl class="kv"><dt>Rule</dt><dd>' + esc(displayText(e.rule.text)) + '<div class="rule-id"><code>' + esc(e.rule.id) + '</code></div></dd></dl>';
      if (e.chat) h += '<dl class="kv"><dt>In the chat</dt><dd>' + esc(displayText(e.chat.text)) + '</dd></dl>';
      if (e.fact) h += '<details class="layer present fact"><summary class="layer-head"><span class="ln">' +
        (e.kind === 'recall' ? 'Fact recalled' : 'Fact stored') + (memory && e.fact.label ? ' · ' + esc(e.fact.label) : '') +
        '</span><span class="lstate">' + esc(e.fact.claimType || '') + '</span></summary>' +
        (memory ? linkedHtml(memory, 'RDF view') : codeBlock(JSON.stringify(e.fact, null, 2))) + '</details>';
      h += refsHtml(e.refs) + '</section>';
    } else if (e.packet) {
      h += refsHtml(e.refs);
    }
    var linked = '';
    views.forEach(function (view) {
      if (view === memory && e.fact && e.kind !== 'check' && e.kind !== 'decision' && !e.packet) return;
      var title = view.what === 'policy' ? 'The rule as policy' :
        view.what === 'trust-entry' ? 'The trust entry' :
        view.what === 'record-entry' && e.kind === 'decision' ? 'Recorded as' :
        view.what === 'record-entry' ? 'Record entry' : 'RDF view';
      linked += linkedHtml(view, title);
    });
    // The table behind these views loads when a reader first opens them. A stored fact has its own.
    if (!linked && !AX.linked.ready(t) && (e.linked || []).length > (e.fact ? 1 : 0)) {
      linked = '<p class="rdf-note" role="status">' + (t.linkedTableUnavailable ? 'The linked RDF views could not be loaded. Close this and open it to try again.' : 'Loading…') + '</p>';
    }
    if (linked) h += '<details class="rdf-linked"' + (S.linkedOpen ? ' open' : '') + '><summary>Rules, trust entries and records as RDF</summary>' + linked + '</details>';
    var ins = root.querySelector('#inspector');
    var keepOpen = {};
    ins.querySelectorAll('details.layer').forEach(function (d, k) { if (d.open) keepOpen[k] = true; });
    ins.innerHTML = h;
    if (S.lastIdx === S.idx) ins.querySelectorAll('details.layer').forEach(function (d, k) { if (keepOpen[k]) d.open = true; });
  }

  function loadLinked(box) {
    var t = S.trace;
    if (AX.linked.ready(t) || t.linkedTableUnavailable) return;
    AX.linked.load(t, t.traceUrl).then(function () {
      if (!root || S.trace !== t) return;
      var hadFocus = box.contains(document.activeElement);
      renderInspector();
      var summary = hadFocus && root.querySelector('#inspector .' + (box.matches('.fact') ? 'fact' : 'rdf-linked') + ' > summary');
      if (summary) summary.focus({ preventScroll: true });
    });
  }

  function omittedAttachmentsHtml(value) {
    var attachments = new Map();
    function visit(v) {
      if (!v || typeof v !== 'object') return;
      if (v.bytesOmitted === true && v.bytes === null) attachments.set(v.digest, v);
      Object.keys(v).forEach(function (key) { visit(v[key]); });
    }
    visit(value);
    var h = '';
    attachments.forEach(function (a) {
      h += '<p class="rdf-note">The explorer copy omits this attachment (' + esc(a.byteLength) + ' bytes). Digest <code>' + esc(a.digest) + '</code>. The full trace is in the engine repository.</p>';
    });
    return h;
  }

  function render() {
    if (!root || !S.trace) return;
    renderControls();
    renderPayChoice();
    renderStage();
    renderChat();
    renderInspector();
    renderPos();
    S.lastIdx = S.idx;
  }
  E.rerender = function () { if (root && S.trace) { S.lastIdx = S.idx; renderStage(); } };
  E.state = S;
  window.addEventListener('resize', function () { if (root) E.rerender(); });
})();
