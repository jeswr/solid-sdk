// AUTHORED-BY Codex GPT-6
// Lossless explorer-copy decoding, shared by the browser accessor and the bundler.
(function (root) {
  'use strict';
  function restore(trace) {
    var copy = trace.explorerCopy;
    if (!copy) return trace;
    if (copy.encoding !== 'event-values/1' || !Array.isArray(copy.values) || !Array.isArray(copy.refs)) {
      throw new Error('Unsupported explorer trace encoding.');
    }
    copy.refs.forEach(function (ref) {
      var path = ref[0], index = ref[1];
      if (!Array.isArray(path) || path.length < 2 || !Number.isInteger(index) || index < 0 || index >= copy.values.length ||
          !(path[0] === 'events' || (path[0] === 'explorerCopy' && path[1] === 'values'))) {
        throw new Error('Invalid explorer trace reference.');
      }
      var owner = trace;
      path.forEach(function (key, i) {
        if ((typeof key !== 'string' && !Number.isInteger(key)) ||
            !owner || !Object.prototype.hasOwnProperty.call(owner, key)) throw new Error('Invalid explorer trace path.');
        if (i < path.length - 1) owner = owner[key];
      });
      var field = path[path.length - 1];
      if (owner[field] !== null) throw new Error('Invalid explorer trace reference target.');
      // Each occurrence gets its own object: view decoration must not alter another event.
      Object.defineProperty(owner, field, { value: JSON.parse(JSON.stringify(copy.values[index])), enumerable: true, writable: true, configurable: true });
    });
    delete trace.explorerCopy;
    return trace;
  }

  const recordKey = /^sha-256:[a-f0-9]{64}$/;
  const documentFields = ['jsonld', 'context', 'rdf', 'attachments'];
  function object(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }
  function canonicalJson(value) {
    if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
    if (object(value)) {
      return '{' + Object.keys(value).sort().map(function (key) {
        return canonicalJson(key) + ':' + canonicalJson(value[key]);
      }).join(',') + '}';
    }
    if (typeof value === 'string' && /[\uD800-\uDFFF]/u.test(value)) throw new Error('Unpaired Unicode surrogate');
    if (value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) {
      return JSON.stringify(value);
    }
    throw new Error('Record is not canonicalisable JSON');
  }
  function validDocument(value) {
    function text(value) { return typeof value === 'string' && value.length > 0; }
    return object(value) && Object.keys(value).length === documentFields.length &&
      documentFields.every(function (key) { return Object.hasOwn(value, key); }) &&
      text(value.jsonld) && text(value.rdf) &&
      (text(value.context) || (Array.isArray(value.context) && value.context.length > 0 && value.context.every(text))) &&
      Array.isArray(value.attachments) && value.attachments.every(function (a) {
        return object(a) && Object.keys(a).length === 3 && typeof a.digest === 'string' && recordKey.test(a.digest) &&
          text(a.mediaType) && Number.isSafeInteger(a.byteLength) && a.byteLength >= 0;
      });
  }

  // The caller has already checked the JSON file's size, depth and event count.
  async function expandRecords(trace, limit, fileBytes) {
    const encoder = new TextEncoder();
    let expandedBytes = fileBytes ?? encoder.encode(JSON.stringify(trace)).length;
    const records = Object.create(null);
    const used = new Set();
    function fail(path, message) { throw new Error(path + ': ' + message); }
    function checkSize(path) {
      if (expandedBytes > limit) fail(path, 'Expanded trace exceeds the byte limit.');
    }
    checkSize('records');
    const table = Object.hasOwn(trace, 'records') ? trace.records : {};
    if (!object(table)) fail('records', 'Expected an object.');
    for (const [key, value] of Object.entries(table)) {
      const path = 'records[' + JSON.stringify(key) + ']';
      if (!recordKey.test(key)) fail(path, 'Invalid record key.');
      let canonical;
      try { canonical = canonicalJson(value); }
      catch (error) { fail(path, error.message); }
      const digest = await crypto.subtle.digest('SHA-256', encoder.encode(canonical));
      const hex = Array.from(new Uint8Array(digest), function (byte) {
        return byte.toString(16).padStart(2, '0');
      }).join('');
      if ('sha-256:' + hex !== key) fail(path, 'Record digest mismatch.');
      records[key] = { value: value, bytes: encoder.encode(JSON.stringify(value)).length };
    }
    const documents = new Set();
    function verify(owner, ref, inlineFields, path) {
      if (inlineFields.some(function (name) { return Object.hasOwn(owner, name); }))
        fail(path, 'Conflicts with an inline value.');
      const key = owner[ref];
      if (typeof key !== 'string' || !recordKey.test(key)) fail(path, 'Invalid record key.');
      if (!Object.hasOwn(records, key)) fail(path, 'Missing record.');
      used.add(key);
      expandedBytes += records[key].bytes;
      checkSize(path);
      return records[key].value;
    }
    for (const [i, event] of trace.events.entries()) {
      if (!object(event)) continue; // The inline validator reports malformed events.
      const path = 'events[' + i + ']';
      if (Object.hasOwn(event, 'settlementRef') && !object(verify(event, 'settlementRef', ['settlement'], path + '.settlementRef')))
        fail(path + '.settlementRef', 'Record must contain a settlement object.');
      const packet = event.packet;
      if (!object(packet)) continue;
      if (Object.hasOwn(packet, 'documentRef')) {
        const documentPath = path + '.packet.documentRef';
        const value = verify(packet, 'documentRef', documentFields, documentPath);
        if (!documents.has(packet.documentRef) && !validDocument(value))
          fail(documentPath, 'Record must contain the packet document group.');
        documents.add(packet.documentRef);
      } else {
        const group = documentFields.filter(function (key) { return Object.hasOwn(packet, key); });
        if (group.length && !validDocument(Object.fromEntries(group.map(function (key) { return [key, packet[key]]; }))))
          fail(path + '.packet', 'Expected a complete inline packet document group.');
      }
      for (const [name, layer] of Object.entries(packet.layers ?? {})) {
        if (object(layer) && Object.hasOwn(layer, 'rawRef'))
          verify(layer, 'rawRef', ['raw'], path + '.packet.layers.' + name + '.rawRef');
      }
    }
    for (const key of Object.keys(records)) {
      if (!used.has(key)) fail('records[' + JSON.stringify(key) + ']', 'Unreferenced record.');
    }

    function copy(key) { return structuredClone(records[key].value); }
    const events = trace.events.map(function (event) {
      if (!object(event)) return event;
      const { settlementRef, ...expanded } = event;
      if (Object.hasOwn(event, 'settlementRef')) expanded.settlement = copy(settlementRef);
      if (!object(event.packet)) return expanded;
      const { documentRef, ...packet } = event.packet;
      if (Object.hasOwn(event.packet, 'documentRef')) Object.assign(packet, copy(documentRef));
      if (object(packet.layers)) {
        packet.layers = Object.fromEntries(Object.entries(packet.layers).map(function ([name, layer]) {
          if (!object(layer) || !Object.hasOwn(layer, 'rawRef')) return [name, layer];
          const { rawRef, ...part } = layer;
          return [name, { ...part, raw: copy(rawRef) }];
        }));
      }
      return { ...expanded, packet: packet };
    });
    const { records: _records, ...inline } = trace;
    return { ...inline, schema: 'agent-trace/0.1', events: events };
  }

  var api = { restore: restore, expandRecords: expandRecords };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AXTraceData = api;
})(typeof window !== 'undefined' ? window : globalThis);
