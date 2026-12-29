// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-08)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-32c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39b)
// Shared lookups, data indexes and helpers for the agent explorer. Classic script.
(function () {
  "use strict";
  window.AX = window.AX || {};
  const Ax = window.AX;
  var D = window.AGENT_EXPLORER_DATA || { model: {}, traces: [], tours: [], scenarios: {} };
  var M = D.model;
  Ax.data = D;
  Ax.model = M;

  Ax.esc = function (s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };
  Ax.el = function (html) {
    var t = document.createElement("template");
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
  };
  Ax.reducedMotion = function () {
    return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  };
  Ax.store = {
    get: function (k) {
      try {
        return window.localStorage.getItem(k);
      } catch (e) {
        return null;
      }
    },
    set: function (k, v) {
      try {
        window.localStorage.setItem(k, v);
      } catch (e) {
        /* storage blocked */
      }
    },
  };

  // ---- Model lookups --------------------------------------------------------
  Ax.partById = {};
  (M.parts || []).forEach(function (p) {
    Ax.partById[p.id] = p;
  });
  Ax.checkById = Object.create(null);
  Object.entries({ "inbound-gate": M.inboundChecks, "outbound-gate": M.outboundChecks }).forEach(
    function ([gate, checks]) {
      (checks || []).forEach(function (c) {
        c.gate = gate;
        c.traceIds = c.traceIds || [c.id];
        c.traceIds.forEach(function (id) {
          Ax.checkById[id] = c;
        });
      });
    },
  );
  Ax.displayChecks = function (ids) {
    return [...new Set(ids.map((id) => Ax.checkById[id] || id))];
  };
  Ax.layerById = {};
  Ax.suiteIndex = {}; // suite id -> [{layer, suite}]
  (M.layers || []).forEach(function (l) {
    Ax.layerById[l.id] = l;
    l.suites.forEach(function (s) {
      Ax.suiteIndex[s.id] = Ax.suiteIndex[s.id] || [];
      Ax.suiteIndex[s.id].push({ layer: l, suite: s });
    });
  });
  // The settlement choice: how money is moved and what shows that it was. It is part of the
  // commitments layer and is chosen at the point of payment, not in the configuration bar.
  Ax.settlement = M.settlement || null;
  if (Ax.settlement) {
    Ax.layerById[Ax.settlement.id] = Ax.settlement;
    Ax.settlement.suites.forEach(function (s) {
      Ax.suiteIndex[s.id] = Ax.suiteIndex[s.id] || [];
      Ax.suiteIndex[s.id].push({ layer: Ax.settlement, suite: s });
    });
  }
  // The page that explains a layer: a choice that is part of another layer is explained there.
  Ax.layerPage = function (l) {
    return (l && l.partOf) || (l && l.id);
  };
  Ax.suite = function (layerId, suiteId) {
    if (!Object.hasOwn(Ax.layerById, layerId)) return null;
    var l = Ax.layerById[layerId];
    for (let i = 0; i < l.suites.length; i++) if (l.suites[i].id === suiteId) return l.suites[i];
    return null;
  };
  Ax.suiteName = function (layerId, suiteId) {
    var s = Ax.suite(layerId, suiteId);
    return s ? s.name : suiteId;
  };
  Ax.messageLayerById = {};
  ((M.message && M.message.layers) || []).forEach(function (l) {
    Ax.messageLayerById[l.id] = l;
  });
  Ax.partyById = {};
  (M.parties || []).forEach(function (p) {
    Ax.partyById[p.id] = p;
  });
  Ax.baselineLayers = {};
  (M.layers || []).forEach(function (l) {
    var b =
      l.suites.filter(function (s) {
        return s.baseline;
      })[0] || l.suites[0];
    Ax.baselineLayers[l.id] = b.id;
  });
  if (Ax.settlement) {
    Ax.baselineLayers[Ax.settlement.id] = (
      Ax.settlement.suites.filter(function (s) {
        return s.baseline;
      })[0] || Ax.settlement.suites[0]
    ).id;
  }
  // A named stretch of a trace, marked on its first and last events. Where a run stops
  // before the stretch closes, it runs to the end.
  Ax.segmentRange = function (t, name) {
    var segment = t.summary.segments[name];
    return segment ? segment.range : null;
  };
  Ax.orderedLayers = M.layers || [];
  var layerPositions = new Map(Ax.orderedLayers.map((layer, index) => [layer.id, index]));
  var paymentPosition = layerPositions.get(Ax.settlement?.partOf);
  if (paymentPosition !== undefined) layerPositions.set(Ax.settlement.id, paymentPosition + 0.5);
  Ax.layerRank = function (id) {
    return layerPositions.get(id) ?? layerPositions.size;
  };
  // The badge gives the property's position in the paper, or a dot for a binding layer.
  Ax.layerLabel = function (l) {
    if (!l) return "";
    if (l.label != null) return String(l.label);
    return l.n != null ? String(l.n) : "";
  };
  Ax.layerTitle = function (l) {
    var b = Ax.layerLabel(l);
    return (b && b !== "·" ? b + " " : "") + l.name;
  };

  // The provenance document covers a message property shared across configuration layers.
  var propertySpecs = {
    identity: "12-identity",
    meaning: "13-shared-meaning",
    authority: "14-delegated-authority",
    provenance: "03-derived-data",
    authenticity: "15-authenticity",
    trust: "16-trust-framework",
    reliance: "16b-reliance",
    "usage-control": "17-usage-control",
    commitments: "18-commitments",
    accountability: "19-accountability",
  };
  var specDocs = { ...propertySpecs, transport: "10-transport", "data-access": "11-data-access" };
  var specOrder = Object.values(specDocs);
  Ax.repositoryUrl = "https://github.com/jeswr/solid-sdk";
  Ax.propertySpecDocs = Object.values(propertySpecs);
  Ax.specDocumentRank = function (id) {
    var index = specOrder.indexOf(id);
    if (index >= 0) return index;
    return id.startsWith("0") ? -1 : specOrder.length;
  };
  Ax.specDocFor = function (layerId) {
    var id = specDocs[layerId];
    return id && (D.specs || []).some(function (s) { return s.id === id; }) ? id : null;
  };

  Ax.verdicts = {
    pass: { label: "Pass", cls: "pass" },
    fail: { label: "Fail", cls: "fail" },
    "ask-more": { label: "Ask for more", cls: "ask" },
    "ask-principal": { label: "Step-up authorization needed", cls: "askp" },
    "not-applicable": { label: "Not applicable", cls: "na" },
    indeterminate: { label: "Indeterminate", cls: "na" },
  };
  // A blocking verdict takes precedence over a request for more and over a pass.
  const verdictSeverity = [
    "not-applicable",
    "pass",
    "ask-more",
    "ask-principal",
    "indeterminate",
    "fail",
  ];
  Ax.checkRowResult = function (check, verdicts) {
    let verdict;
    for (const id of check.traceIds) {
      const result = verdicts[id];
      if (verdictSeverity.indexOf(result) > verdictSeverity.indexOf(verdict)) verdict = result;
    }
    const details =
      verdict && check.traceIds.length > 1
        ? check.traceIds.map(
            (id) => id + ": " + (Ax.verdicts[verdicts[id]]?.label || "No verdict recorded"),
          )
        : [];
    return { verdict, details };
  };
  var outcomeNames = {};
  (M.inboundOutcomes || []).concat(M.outboundOutcomes || []).forEach(function (o) {
    outcomeNames[o.id] = o;
  });
  Ax.outcomes = {
    ADMIT: { id: "admit", cls: "pass" },
    ASK_MORE: { id: "ask-more", cls: "ask" },
    REFUSE: { id: "refuse", cls: "fail" },
    GO: { id: "go", cls: "pass" },
    ASK_PRINCIPAL: { id: "ask-principal", cls: "askp" },
    STOP: { id: "stop", cls: "fail" },
  };
  Ax.outcomeName = function (reason) {
    var o = Ax.outcomes[reason];
    return o && outcomeNames[o.id] ? outcomeNames[o.id].name : reason;
  };
  Ax.outcomeSummary = function (reason) {
    var o = Ax.outcomes[reason];
    return o && outcomeNames[o.id] ? outcomeNames[o.id].summary : "";
  };
  Ax.kindLabels = {
    "message-in": "Message in",
    "message-out": "Message out",
    check: "Check",
    decision: "Decision",
    store: "Store",
    recall: "Recall",
    propose: "Proposal",
    "ask-principal": "Step-up authorization request",
    "principal-reply": "Principal",
    "principal-instruction": "Principal",
    record: "Record",
  };
  Ax.partName = function (id) {
    return Ax.partById[id] ? Ax.partById[id].name : id;
  };

  // Verdict glyph, drawn (no font glyphs). Returns SVG markup centred on cx, cy.
  Ax.glyph = function (verdict, cx, cy, r) {
    var v = Ax.verdicts[verdict] || Ax.verdicts.indeterminate;
    var s = r / 8;
    var p;
    if (verdict === "pass")
      p =
        '<path d="M' +
        (cx - 3.6 * s) +
        " " +
        cy +
        " l" +
        2.6 * s +
        " " +
        2.6 * s +
        " l" +
        4.8 * s +
        " " +
        -5.2 * s +
        '" class="g-mark"/>';
    else if (verdict === "fail")
      p =
        '<path d="M' +
        (cx - 3 * s) +
        " " +
        (cy - 3 * s) +
        " l" +
        6 * s +
        " " +
        6 * s +
        " M" +
        (cx + 3 * s) +
        " " +
        (cy - 3 * s) +
        " l" +
        -6 * s +
        " " +
        6 * s +
        '" class="g-mark"/>';
    else if (verdict === "ask-more")
      p =
        '<path d="M' +
        cx +
        " " +
        (cy - 3.6 * s) +
        " v" +
        7.2 * s +
        " M" +
        (cx - 3.6 * s) +
        " " +
        cy +
        " h" +
        7.2 * s +
        '" class="g-mark"/>';
    else if (verdict === "ask-principal")
      p =
        '<circle cx="' +
        cx +
        '" cy="' +
        (cy - 2 * s) +
        '" r="' +
        1.9 * s +
        '" class="g-fill"/><path d="M' +
        (cx - 3.6 * s) +
        " " +
        (cy + 4 * s) +
        " q" +
        3.6 * s +
        " " +
        -5.5 * s +
        " " +
        7.2 * s +
        ' 0" class="g-mark"/>';
    else p = '<path d="M' + (cx - 3 * s) + " " + cy + " h" + 6 * s + '" class="g-mark"/>';
    return (
      '<g class="glyph v-' +
      v.cls +
      '"><circle cx="' +
      cx +
      '" cy="' +
      cy +
      '" r="' +
      r +
      '" class="g-bg"/>' +
      p +
      "</g>"
    );
  };
  Ax.glyphSvg = function (verdict, size) {
    size = size || 16;
    var h = size / 2;
    return (
      '<svg class="glyph-inline" width="' +
      size +
      '" height="' +
      size +
      '" viewBox="0 0 ' +
      size +
      " " +
      size +
      '" aria-hidden="true">' +
      Ax.glyph(verdict, h, h, h - 0.5) +
      "</svg>"
    );
  };
  Ax.verdictPill = function (verdict) {
    var v = Ax.verdicts[verdict] || Ax.verdicts.indeterminate;
    return '<span class="pill v-' + v.cls + '">' + Ax.glyphSvg(verdict, 14) + v.label + "</span>";
  };
  Ax.outcomePill = function (reason) {
    var o = Ax.outcomes[reason] || { cls: "na" };
    return '<span class="pill v-' + o.cls + '">' + Ax.esc(Ax.outcomeName(reason)) + "</span>";
  };

  // Decision outcome: fixtures use reason ("ADMIT"); the runtime uses outcome ("admit").
  const OutById = {
    admit: "ADMIT",
    "ask-more": "ASK_MORE",
    refuse: "REFUSE",
    go: "GO",
    "ask-principal": "ASK_PRINCIPAL",
    stop: "STOP",
  };
  Ax.outcomeKey = function (e) {
    if (Object.hasOwn(OutById, e.outcome)) return OutById[e.outcome];
    if (Object.hasOwn(Ax.outcomes, e.reason)) return e.reason;
    var byVerdict =
      e.part === "inbound-gate"
        ? { pass: "ADMIT", "ask-more": "ASK_MORE", fail: "REFUSE" }
        : { pass: "GO", "ask-principal": "ASK_PRINCIPAL", fail: "STOP" };
    return Object.hasOwn(byVerdict, e.verdict) ? byVerdict[e.verdict] : null;
  };
  // Packet ends: an agent id, or a display name such as "North Bank's agent".
  Ax.packetEnds = function (t, e) {
    var ids = (t.agents || []).map(function (a) {
      return a.id;
    });
    function norm(s) {
      return String(s || "")
        .toLowerCase()
        .replace(/[’']/g, "'")
        .trim();
    }
    function resolve(v) {
      if (!v) return null;
      if (ids.indexOf(v) >= 0 || (!t.local && Object.hasOwn(Ax.partyById, v))) return v;
      var n = norm(v);
      var hit = null;
      (t.agents || []).concat(t.local ? t.parties || [] : M.parties || []).some(function (a) {
        var an = norm(a.name);
        if (
          n === an ||
          n === an + "'s agent" ||
          n.replace(/'s agent$/, "") === an.replace(/'s agent$/, "")
        ) {
          hit = a.id;
          return true;
        }
        return false;
      });
      return hit;
    }
    var from = resolve(e.packet.from);
    var to = resolve(e.packet.to);
    var others = ids.filter(function (id) {
      return id !== e.agent && (t.local || (Ax.partyById[id] || {}).kind !== "person");
    });
    if (!from && !to) {
      if (e.kind === "message-out") {
        from = e.agent;
        to = others.length === 1 ? others[0] : null;
      } else {
        to = e.agent;
        from = others.length === 1 ? others[0] : null;
      }
    } else if (!from) {
      from = e.kind === "message-out" ? e.agent : others.length === 1 ? others[0] : null;
    } else if (!to) {
      to = e.kind === "message-in" ? e.agent : others.length === 1 ? others[0] : null;
    }
    return { from: from, to: to };
  };
  function mortgageBank(t, partyId) {
    if (t.useCase !== "mortgage-in-principle") return null;
    var modelId = partyId === "north" ? "lender" : partyId === "harbour" ? "bank" : null;
    return modelId ? Ax.partyById[modelId] : null;
  }
  Ax.tracePartyName = function (t, id) {
    var agent = (t.agents || []).find(function (a) {
      return a.id === id;
    });
    var party = (t.parties || []).find(function (p) {
      return p.id === id;
    });
    if (t.local) return (agent || party || {}).name || id;
    var name = (agent || party || Ax.partyById[id] || {}).name || id;
    // The mortgage traces identify these two parties by role in their display metadata.
    var modelParty = mortgageBank(t, agent ? agent.actsFor : id);
    if (!modelParty) return name;
    return modelParty.name + (agent ? "’s agent" : " (fictional)");
  };
  Ax.tracePartyText = function (t, text) {
    var north = mortgageBank(t, "north");
    var harbour = mortgageBank(t, "harbour");
    if (north) text = text.replace(/\bthe fictional lender\b/gi, north.name);
    if (harbour) text = text.replace(/\bSam['’]s fictional bank\b/g, harbour.name);
    return text;
  };

  // ---- Traces --------------------------------------------------------------
  Ax.traces = (D.traces || []).map(function (t) {
    var layers = Object.assign(
      {},
      Ax.baselineLayers,
      (t.configuration && t.configuration.layers) || {},
    );
    t.layersFull = layers;
    t.key = t.scenario.id + "--" + t.configuration.id;
    t.isFixture = !!(t.generated && t.generated.core === "fixture");
    t.isBaseline = Object.keys(Ax.baselineLayers).every(function (k) {
      return layers[k] === Ax.baselineLayers[k];
    });
    t.agents = t.agents || [];
    return t;
  });
  Ax.traceByKey = {};
  Ax.traces.forEach(function (t) {
    Ax.traceByKey[t.key] = t;
  });
  function prepareTrace(t) {
    var byPacket = new Map();
    t.events.forEach(function (e, i) {
      if (e.kind === "decision") e.outcomeKey = Ax.outcomeKey(e);
      if (e.packet) {
        const ends = Ax.packetEnds(t, e);
        e.pFrom = ends.from;
        e.pTo = ends.to;
        if (/^message-/.test(e.kind)) {
          if (!byPacket.has(e.packet.id)) byPacket.set(e.packet.id, []);
          byPacket.get(e.packet.id).push(e);
        }
      }
      e._i = i;
    });
    byPacket.forEach(function (list) {
      list.forEach(function (e, k) {
        e.leg = [k / list.length, (k + 1) / list.length];
      });
    });
    return t;
  }

  // Navigating, tours and concurrent callers share one request per indexed trace.
  var traceLoads = new Map();
  Ax.loadTrace = function (trace) {
    var index = typeof trace === "string" ? Ax.traceByKey[trace] : trace;
    if (!index) return Promise.reject(new Error("This trace is not in the explorer index."));
    if (!traceLoads.has(index.key)) {
      const request = fetch(index.traceUrl)
        .then(function (response) {
          if (!response.ok) throw new Error("Trace request failed (HTTP " + response.status + ").");
          return response.json();
        })
        .then(function (t) {
          t = window.AXTraceData.restore(t);
          if (
            !t ||
            t.schema !== "agent-trace/0.1" ||
            !t.scenario ||
            t.scenario.id !== index.scenario.id ||
            !t.configuration ||
            t.configuration.id !== index.configuration.id ||
            !Array.isArray(t.events) ||
            !t.events.length
          ) {
            throw new Error("The trace file does not match the explorer index.");
          }
          // Its linked RDF table is several times its size, and waits for a reader to open it.
          return prepareTrace(Object.assign({}, index, t));
        })
        .catch(function (error) {
          traceLoads.delete(index.key); // an explicit retry may try again
          throw error;
        });
      traceLoads.set(index.key, request);
    }
    return traceLoads.get(index.key);
  };

  // Local traces use the public format directly. Explorer index metadata and references
  // to external tables do not participate in a local replay.
  Ax.LOCAL_TRACE_SESSION_KEY = "agent-explorer:local-trace";
  const maxTraceBytes = 12_000_000;
  const maxExpandedBytes = 4 * maxTraceBytes;
  const maxTraceEvents = 20_000;
  const traceSizeError = "Trace files and sessions must be at most 12 MB.";
  function record(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }
  function text(value) {
    return typeof value === "string";
  }
  function strings(value, keys) {
    return (
      record(value) &&
      keys.every(function (key) {
        return text(value[key]);
      })
    );
  }
  function textMap(value) {
    return record(value) && Object.values(value).every(text);
  }
  function list(value, predicate) {
    return Array.isArray(value) && value.every(predicate);
  }
  function optional(value, predicate) {
    return value === undefined || predicate(value);
  }
  function signedPart(value) {
    return (
      strings(value, ["summary"]) &&
      typeof value.present === "boolean" &&
      optional(value.digest, text)
    );
  }
  function validPacket(p) {
    return (
      strings(p, ["id", "from", "to", "kind"]) &&
      strings(p.carriage, ["suite", "summary"]) &&
      optional(p.layers, function (layers) {
        return record(layers) && Object.values(layers).every(signedPart);
      }) &&
      optional(p.attachments, Array.isArray) &&
      optional(p.rdf, text) &&
      optional(p.turtle, text) &&
      optional(p.trig, text)
    );
  }
  function validResolution(r) {
    return (
      strings(r, ["question", "answer"]) &&
      list(r.path, function (hop) {
        return strings(hop, ["at", "kind", "says"]);
      })
    );
  }
  function validRef(r) {
    return strings(r, ["layer", "suite"]) && optional(r.clause, text);
  }
  function validFact(f) {
    return record(f) && optional(f.label, text) && optional(f.claimType, text);
  }
  function validSettlement(s) {
    return (
      strings(s, ["suite"]) &&
      optional(s.note, text) &&
      optional(s.objects, function (objects) {
        return list(objects, function (o) {
          return strings(o, ["name"]) && optional(o.form, text);
        });
      }) &&
      (!Array.isArray(s.facts) ||
        s.facts.every(function (f) {
          return (
            !record(f) ||
            ["label", "name", "term", "from"].every(function (key) {
              return optional(f[key], text);
            })
          );
        }))
    );
  }
  function validChat(chat) {
    return strings(chat, ["text"]) && (chat.who === "principal" || chat.who === "agent");
  }
  function validEvent(e) {
    if (
      !strings(e, ["agent", "part", "kind", "caption"]) ||
      !Number.isSafeInteger(e.seq) ||
      e.seq < 0 ||
      !Number.isSafeInteger(e.step) ||
      e.step < 0
    )
      return false;
    if (e.kind === "check" && (!text(e.check) || !e.verdict || !text(e.reason))) return false;
    if (e.verdict !== undefined && (!text(e.verdict) || !Object.hasOwn(Ax.verdicts, e.verdict)))
      return false;
    if (!optional(e.check, text) || !optional(e.reason, text) || !optional(e.outcome, text))
      return false;
    if (e.kind === "decision" && !Ax.outcomeKey(e)) return false;
    if ((e.kind === "message-in" || e.kind === "message-out") && !e.packet) return false;
    return (
      optional(e.packet, validPacket) &&
      optional(e.chat, validChat) &&
      optional(e.fact, validFact) &&
      optional(e.settlement, validSettlement) &&
      optional(e.rule, function (r) {
        return strings(r, ["id", "text"]);
      }) &&
      optional(e.refs, function (refs) {
        return list(refs, validRef);
      }) &&
      optional(e.linked, function (keys) {
        return list(keys, text);
      }) &&
      optional(e.resolution, validResolution)
    );
  }
  async function parseLocalTrace(input, originalBytes) {
    if (input.length > maxTraceBytes) throw new Error(traceSizeError);
    const fileBytes = Math.max(originalBytes ?? 0, new TextEncoder().encode(input).length);
    if (fileBytes > maxTraceBytes) {
      throw new Error(traceSizeError);
    }
    let t = window.AXTraceData.parseTraceJson(input);
    if (!record(t) || (t.schema !== "agent-trace/0.1" && t.schema !== "agent-trace/0.2"))
      throw new Error("Choose an agent-trace/0.1 or agent-trace/0.2 file.");
    if (!Array.isArray(t.events) || !t.events.length) throw new Error("This trace has no events.");
    if (t.events.length > maxTraceEvents)
      throw new Error("A trace can have at most 20,000 events.");
    if (t.schema === "agent-trace/0.2") {
      t = await window.AXTraceData.expandRecords(t, maxExpandedBytes, fileBytes);
    } else {
      if (Object.hasOwn(t, "records")) throw new Error("records: Requires agent-trace/0.2.");
      t.events.forEach(function (event, i) {
        if (!record(event)) return;
        const packet = event.packet;
        if (
          Object.hasOwn(event, "settlementRef") ||
          (record(packet) &&
            (Object.hasOwn(packet, "documentRef") ||
              Object.values(packet.layers ?? {}).some(function (layer) {
                return record(layer) && Object.hasOwn(layer, "rawRef");
              })))
        ) {
          throw new Error("Event " + (i + 1) + ": Compact records require agent-trace/0.2.");
        }
      });
    }
    if (
      !strings(t.scenario, ["id", "title"]) ||
      !textMap(t.scenario.steps) ||
      !strings(t.configuration, ["id"]) ||
      !textMap(t.configuration.layers) ||
      !strings(t.generated, ["commit", "core"]) ||
      !list(t.agents, function (a) {
        return strings(a, ["id", "name", "actsFor", "role"]);
      }) ||
      !optional(t.parties, function (ps) {
        return list(ps, function (p) {
          return strings(p, ["id", "name"]);
        });
      })
    ) {
      throw new Error("This trace has missing or invalid run details.");
    }
    t.events.forEach(function (e, i) {
      if (!validEvent(e)) throw new Error("Event " + (i + 1) + " has missing or invalid fields.");
    });
    Ax.linked.validateInline(t);
    return prepareTrace({
      schema: t.schema,
      scenario: t.scenario,
      configuration: t.configuration,
      generated: t.generated,
      agents: t.agents,
      parties: t.parties,
      events: t.events,
      linked: t.linked,
      local: true,
      isFixture: t.generated.core === "fixture",
      layersFull: t.configuration.layers,
      summary: { diffSteps: {}, segments: {} },
    });
  }
  Ax.readTraceFile = async function (file) {
    if (file.size > maxTraceBytes) throw new Error(traceSizeError);
    var input;
    try {
      input = await file.text();
    } catch (e) {
      throw new Error("This trace file could not be read.");
    }
    return parseLocalTrace(input, file.size);
  };
  Ax.takeTraceSession = async function () {
    var input;
    try {
      const store = window.sessionStorage;
      input = store.getItem(Ax.LOCAL_TRACE_SESSION_KEY);
      if (input !== null) store.removeItem(Ax.LOCAL_TRACE_SESSION_KEY);
    } catch (e) {
      throw new Error("The handed-over trace could not be read.");
    }
    if (input === null) throw new Error("No handed-over trace is available.");
    return parseLocalTrace(input);
  };
  Ax.scenarioIds = [];
  Ax.traces.forEach(function (t) {
    if (Ax.scenarioIds.indexOf(t.scenario.id) < 0) Ax.scenarioIds.push(t.scenario.id);
  });
  // Scenarios with a real run first, then the order of data/scenarios.json.
  var scenOrder = Object.keys(D.scenarios || {});
  function hasReal(id) {
    return Ax.traces.some(function (t) {
      return t.scenario.id === id && !t.isFixture;
    });
  }
  Ax.scenarioIds.sort(function (a, b) {
    var ra = hasReal(a) ? 0 : 1;
    var rb = hasReal(b) ? 0 : 1;
    if (ra !== rb) return ra - rb;
    var ia = scenOrder.indexOf(a);
    var ib = scenOrder.indexOf(b);
    return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || a.localeCompare(b);
  });
  Ax.scenarioHasReal = hasReal;
  // Open on the real scenario with the most configurations, so the selectors show
  // every alternative that has a real run.
  Ax.defaultScenario =
    Ax.scenarioIds.filter(hasReal).reduce(function (best, id) {
      function n(s) {
        var c = {};
        Ax.traces.forEach(function (t) {
          if (t.scenario.id === s) c[t.configuration.id] = 1;
        });
        return Object.keys(c).length;
      }
      return best === null || n(id) > n(best) ? id : best;
    }, null) || Ax.scenarioIds[0];
  // Another scenario that has a real run with this layer set to this suite, if any.
  Ax.scenarioRunning = function (layerId, suiteId) {
    var t = Ax.traces.filter(function (x) {
      return !x.isFixture && x.layersFull[layerId] === suiteId;
    })[0];
    return t ? t.scenario.id : null;
  };
  Ax.tracesFor = function (scenarioId) {
    return Ax.traces.filter(function (t) {
      return t.scenario.id === scenarioId;
    });
  };
  Ax.baselineTrace = function (scenarioId) {
    var list = Ax.tracesFor(scenarioId);
    return (
      list.filter(function (t) {
        return t.isBaseline && !t.isFixture;
      })[0] ||
      list.filter(function (t) {
        return t.isBaseline;
      })[0] ||
      list[0] ||
      null
    );
  };
  Ax.sameLayers = function (a, b) {
    return Object.keys(Ax.baselineLayers).every(function (k) {
      return a[k] === b[k];
    });
  };
  Ax.findTraceByLayers = function (scenarioId, layers) {
    return (
      Ax.tracesFor(scenarioId).filter(function (t) {
        return Ax.sameLayers(t.layersFull, layers);
      })[0] || null
    );
  };
  // A run in this scenario with this layer set to this suite, when the suite needs another
  // layer changed as well (a suite that requires another, such as a regulator claim that
  // looks the forum up through an anonymous register query). Prefers the main path and the
  // fewest other layers changed.
  Ax.findTraceWithSuite = function (scenarioId, layerId, suiteId) {
    function changed(t) {
      return Object.keys(Ax.baselineLayers).filter(function (k) {
        return t.layersFull[k] !== Ax.baselineLayers[k];
      }).length;
    }
    function branch(t) {
      return t.path && t.path.index ? 1 : 0;
    }
    return (
      Ax.tracesFor(scenarioId)
        .filter(function (t) {
          return !t.isFixture && t.layersFull[layerId] === suiteId;
        })
        .sort(function (a, b) {
          return branch(a) - branch(b) || changed(a) - changed(b);
        })[0] || null
    );
  };
  Ax.scenarioMeta = function (id) {
    return (D.scenarios && D.scenarios[id]) || {};
  };
  Ax.scenarioTitle = function (id) {
    var t = Ax.tracesFor(id)[0];
    return t ? t.scenario.title : id;
  };
  Ax.stepTitle = function (trace, step) {
    if (trace.local) return trace.scenario.steps[step.n] || step.events[0].caption;
    var titles = trace.summary.stepTitleEvents || {};
    var e = trace.events[titles[step.first]];
    if (e && e.caption) {
      let title = e.caption;
      if (
        e.kind === "decision" &&
        e.outcomeKey &&
        e.outcomeKey !== "GO" &&
        e.outcomeKey !== "ADMIT"
      ) {
        const prior = step.events.slice(0, titles[step.first] - step.first);
        const check = prior.findLast(function (c) {
          return (
            c.kind === "check" &&
            c.agent === e.agent &&
            c.part === e.part &&
            c.reason === e.reason &&
            c.caption
          );
        });
        const action = check && /mandate does not allow this: (share|pay)\b/.exec(check.caption);
        if (e.outcomeKey === "STOP" && action && trace.useCase === "mortgage-in-principle") {
          const injected =
            action[1] === "pay" &&
            prior.some(function (c) {
              return c.kind === "propose" && /untrusted free text/.test(c.caption);
            });
          const subject = injected
            ? "the injected fee"
            : action[1] === "pay"
              ? "the payment"
              : "the evidence from being shared";
          return "The gate stops " + subject + " because Sam’s mandate does not allow it.";
        }
        if (
          e.reason === "approval-denied" &&
          prior.some(function (c) {
            return (
              c.kind === "decision" &&
              c.outcomeKey === "ASK_PRINCIPAL" &&
              c.reason === "limit-exceeded"
            );
          })
        ) {
          title += " The request exceeded the agreed limit.";
        }
        const reason = check && check.caption !== title && check.caption;
        if (
          e.outcomeKey === "STOP" &&
          title === "The action is stopped; nothing leaves." &&
          reason
        ) {
          title = Ax.outcomeName(e.outcomeKey) + ". " + reason;
        } else if (e.outcomeKey === "ASK_MORE" && /\brefused\b/i.test(title) && reason) {
          title = Ax.outcomeName(e.outcomeKey) + ". " + reason;
        } else if (
          !/\b(stops?|stopped|refuses?|refused|asks?|asked|held|declined)\b/i.test(title)
        ) {
          title = Ax.outcomeName(e.outcomeKey) + ". " + title;
        }
      }
      return Ax.tracePartyText(trace, Ax.phone.displayText(trace, title));
    }
    var own = trace.scenario.steps || {};
    var meta = Ax.scenarioMeta(trace.scenario.id).steps || {};
    return own[step.n] || meta[step.n] || "Step " + step.position;
  };
  Ax.configLabel = function (t) {
    if (t.isBaseline) return "Baseline";
    var diffs = Object.keys(Ax.baselineLayers).filter(function (k) {
      return t.layersFull[k] !== Ax.baselineLayers[k];
    });
    return diffs
      .map(function (k) {
        return Ax.layerById[k].name + ": " + Ax.suiteName(k, t.layersFull[k]);
      })
      .join(", ");
  };
  // Expected outline (brief 02): check, decision, message-* and ask-principal events, and waits
  // for the record.
  Ax.outlineOf = function (events) {
    return events
      .filter(function (e) {
        return (
          /^(check|decision|message-in|message-out|ask-principal)$/.test(e.kind) ||
          (e.part === "record" && e.kind === "record" && e.reason === "record-unavailable")
        );
      })
      .map(function (e) {
        return [e.agent, e.part, e.kind, e.check || "", e.verdict || "", e.reason || ""].join("|");
      })
      .join("\n");
  };
  // Steps as runs of consecutive events with the same step number, in trace order. Gaps in the
  // numbering leave no empty slots; a step number that comes back later starts a new run.
  Ax.stepsOf = function (t) {
    if (t._steps) return t._steps;
    var steps = [];
    var cur = null;
    t.events.forEach(function (e, i) {
      if (!cur || cur.n !== e.step) {
        cur = { n: e.step, position: steps.length + 1, first: i, last: i, events: [] };
        steps.push(cur);
      }
      cur.last = i;
      cur.events.push(e);
    });
    t._steps = steps;
    return steps;
  };
  Ax.stepAt = function (t, i) {
    var st = Ax.stepsOf(t);
    for (let k = 0; k < st.length; k++) if (i >= st[k].first && i <= st[k].last) return st[k];
    return st[st.length - 1];
  };
  // Steps whose outline differs from the scenario's baseline trace.
  Ax.diffSteps = function (t) {
    return t.summary.diffSteps;
  };
  // Gate passes: which checks a gate has run, per agent, for any event index.
  Ax.passesOf = function (t) {
    if (t._passes) return t._passes;
    var passes = {};
    t.events.forEach(function (e, i) {
      if (e.part !== "inbound-gate" && e.part !== "outbound-gate") return;
      if (e.kind !== "message-in" && e.kind !== "check" && e.kind !== "decision") return;
      var key = e.agent + "|" + e.part;
      passes[key] = passes[key] || [];
      var list = passes[key];
      var cur = list[list.length - 1];
      // A pass is one gate run. Older traces don't record a gate run, so a pass there ends at
      // its closing decision. An approval hold (a pass whose last decision asks the principal)
      // stays open until the gate's next decision in either kind of trace, even when the
      // recording gives the resolution a new run: the hold then shows its outcome while the
      // principal is asked, and its checks stay beside the decision that resolves it. A new run
      // whose action is recorded as a different one is not about the hold, and starts a pass.
      var hasRun = cur?.gateRun != null && e.gateRun != null;
      var otherAction =
        hasRun &&
        cur.gateRun !== e.gateRun &&
        cur.held != null &&
        e.actionDigest != null &&
        cur.held !== e.actionDigest;
      var hold = !!cur && !cur.closed && cur.decisions.length > 0 && !otherAction;
      if (
        e.kind === "message-in" ||
        !cur ||
        (!hold && (hasRun ? cur.gateRun !== e.gateRun : cur.closed))
      ) {
        cur = { start: i, end: i, gateRun: e.gateRun, checks: [], decisions: [], closed: false };
        list.push(cur);
      }
      if (e.gateRun != null) cur.gateRun = e.gateRun;
      cur.end = i;
      if (e.kind === "check") {
        cur.checks.push({ i: i, check: e.check, verdict: e.verdict });
      } else if (e.kind === "decision") {
        cur.decisions.push({ i: i, outcome: e.outcomeKey });
        cur.closed = e.outcomeKey !== "ASK_PRINCIPAL";
        cur.held = cur.closed ? null : e.actionDigest;
      }
    });
    t._passes = passes;
    return passes;
  };
  Ax.gateAt = function (t, agent, gate, i) {
    var list = Ax.passesOf(t)[agent + "|" + gate] || [];
    var pass = null;
    for (let k = 0; k < list.length; k++) if (list[k].start <= i) pass = list[k];
    var res = { checks: Object.create(null), outcome: null, idle: true };
    if (!pass) return res;
    pass.checks.forEach(function (c) {
      if (c.i > i) return;
      // One pass can run a check on several items. The light keeps a failure, and an item the
      // check does not apply to says nothing about the others; a hold may be settled by either.
      var had = res.checks[c.check];
      if (had === "fail" && c.verdict === "pass") return;
      if (had && had !== "ask-principal" && c.verdict === "not-applicable") return;
      res.checks[c.check] = c.verdict;
    });
    res.outcome = pass.decisions.findLast((decision) => decision.i <= i)?.outcome ?? null;
    res.idle = !(i >= pass.start && i <= pass.end);
    return res;
  };

  // ---- Hash state ----------------------------------------------------------
  // The page keeps its own copy of the hash and routes from that. The address bar is only a
  // mirror: some hosts (a framed viewer) pass nothing but a plain "#name" in either direction,
  // so navigation must not depend on the browser accepting or reporting a hash change.
  Ax.hash = {
    cur: location.hash || "",
    framed: (function () {
      try {
        return window.self !== window.top;
      } catch (e) {
        return true;
      }
    })(),
  };
  function mirror(h, push) {
    // Framed: mirror the view name only. Top level: mirror the whole state so links can be shared.
    var shown = Ax.hash.framed ? "#" + (Ax.parseHash(h).view || "explore") : h;
    try {
      if (location.hash === shown) return;
      if (push) history.pushState(null, "", shown);
      else history.replaceState(null, "", shown);
    } catch (e) {
      /* the page still works from AX.hash.cur */
    }
  }
  // Navigate: used by every link and control. opts.replace keeps the back stack unchanged.
  Ax.go = function (h, opts) {
    if (h.charAt(0) !== "#") h = "#" + h;
    var same = Ax.hash.cur === h;
    Ax.hash.cur = h;
    mirror(h, !(opts && opts.replace) && !same);
    if (!(opts && opts.silent) && Ax.route) return Ax.route();
  };
  // A link cut short in an email can end in half an escape: read it as it stands.
  function decode(text) {
    try {
      return decodeURIComponent(text);
    } catch (e) {
      return text;
    }
  }
  Ax.parseHash = function (hash) {
    var h = (hash == null ? Ax.hash.cur : hash).replace(/^#\/?/, "");
    var q = h.indexOf("?");
    var view = (q < 0 ? h : h.slice(0, q)) || "home";
    var params = {};
    if (q >= 0) {
      h.slice(q + 1)
        .split("&")
        .forEach(function (kv) {
          if (!kv) return;
          var p = kv.split("=");
          params[decode(p[0])] = decode(p.slice(1).join("="));
        });
    }
    return { view: view, params: params };
  };
  Ax.buildHash = function (view, params) {
    var parts = [];
    Object.keys(params || {}).forEach(function (k) {
      var v = params[k];
      if (v === undefined || v === null || v === "" || v === false) return;
      parts.push(encodeURIComponent(k) + "=" + encodeURIComponent(v === true ? "1" : v));
    });
    return "#/" + view + (parts.length ? "?" + parts.join("&") : "");
  };

  // ---- OWASP lookups (model.requirements) -----------------------------------
  var R = M.requirements || {};
  Ax.requirements = R;
  Ax.risksFor = function (id) {
    const ids = Ax.checkById[id]?.traceIds || [id];
    return (R.owaspAgentic || []).filter(function (r) {
      return (r.where || []).some((where) => ids.includes(where));
    });
  };
  // Resolve an id that may be a part, a check, a message layer, a spec layer or a suite.
  Ax.resolveId = function (id) {
    if (Ax.partById[id])
      return {
        kind: "part",
        name: Ax.partById[id].name,
        href: Ax.buildHash("architecture", { select: id }),
      };
    const c = Ax.checkById[id];
    if (c) {
      const direction = c.gate === "inbound-gate" ? "inbound" : "outbound";
      const repeated = c.name === "Mandate" || c.name === "Conditions of use";
      return {
        kind: "check",
        name: c.name + " check" + (repeated ? " (" + direction + ")" : ""),
        href: Ax.buildHash("architecture", { select: c.id }),
      };
    }
    if (Ax.messageLayerById[id])
      return {
        kind: "message layer",
        name: Ax.messageLayerById[id].name,
        href: Ax.buildHash("message", { select: id }),
      };
    if (Ax.layerById[id])
      return {
        kind: "layer",
        name: Ax.layerById[id].name,
        href: Ax.buildHash("layers", { select: Ax.layerPage(Ax.layerById[id]) }),
      };
    if (Ax.suiteIndex[id]) {
      const s = Ax.suiteIndex[id][0];
      return {
        kind: "suite",
        name: s.suite.name,
        href: Ax.buildHash("layers", {
          select: s.layer.partOf ? s.layer.partOf : s.layer.id + "/" + id,
        }),
      };
    }
    return null;
  };
})();

// Trust lookups: "How this was looked up" (optional `resolution` on a check event).
(function () {
  "use strict";
  const Ax = window.AX;
  const Kind = {
    "own-list": "Own list",
    root: "Root",
    register: "Register",
    federation: "Federation",
    international: "International",
  };
  Ax.resolutionKinds = Kind;
  Ax.resolutionHtml = function (r, title) {
    var esc = Ax.esc;
    var h =
      '<section class="resolution" data-anchor="inspector.resolution"><h4>' +
      esc(title || "How this was looked up") +
      "</h4>";
    if (r.question) h += '<p class="res-q">' + esc(r.question) + "</p>";
    h += '<ol class="res-path">';
    (r.path || []).forEach(function (p) {
      h +=
        '<li class="res-step k-' +
        esc(p.kind) +
        '"><span class="res-kind">' +
        esc(Kind[p.kind] || p.kind) +
        '</span><span class="res-at">' +
        esc(p.at) +
        '</span><span class="res-says">' +
        esc(p.says) +
        "</span></li>";
    });
    h += "</ol>";
    if (r.answer) h += '<p class="res-a"><span>Answer</span>' + esc(r.answer) + "</p>";
    return h + "</section>";
  };
})();
