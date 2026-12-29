// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-32b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-32c)
// Lossless explorer-copy decoding, shared by the browser accessor and the bundler.
(function (root) {
  "use strict";
  function restore(trace) {
    var copy = trace.explorerCopy;
    if (!copy) return trace;
    if (
      copy.encoding !== "event-values/1" ||
      !Array.isArray(copy.values) ||
      !Array.isArray(copy.refs)
    ) {
      throw new Error("Unsupported explorer trace encoding.");
    }
    copy.refs.forEach(function (ref) {
      var path = ref[0],
        index = ref[1];
      if (
        !Array.isArray(path) ||
        path.length < 2 ||
        !Number.isInteger(index) ||
        index < 0 ||
        index >= copy.values.length ||
        !(path[0] === "events" || (path[0] === "explorerCopy" && path[1] === "values"))
      ) {
        throw new Error("Invalid explorer trace reference.");
      }
      var owner = trace;
      path.forEach(function (key, i) {
        if (
          (typeof key !== "string" && !Number.isInteger(key)) ||
          !owner ||
          !Object.prototype.hasOwnProperty.call(owner, key)
        )
          throw new Error("Invalid explorer trace path.");
        if (i < path.length - 1) owner = owner[key];
      });
      var field = path[path.length - 1];
      if (owner[field] !== null) throw new Error("Invalid explorer trace reference target.");
      // Each occurrence gets its own object: view decoration must not alter another event.
      Object.defineProperty(owner, field, {
        value: JSON.parse(JSON.stringify(copy.values[index])),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    });
    delete trace.explorerCopy;
    return trace;
  }

  const recordKey = /^sha-256:[a-f0-9]{64}$/;
  const documentFields = ["jsonld", "context", "rdf", "attachments"];
  const settlementFields = ["suite", "objects", "facts", "from", "sameDocument", "note"];
  const settlementObjectFields = ["name", "form", "shown", "raw"];
  const maxTraceRecords = 20_000;
  const maxExpandedNodes = 2_000_000;
  const maxTraceDepth = 100;
  const recordParentDepth = { settlementRef: 3, documentRef: 3, rawRef: 6 };
  function object(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function parseTraceJson(text) {
    try {
      scanTraceJson(text);
      return JSON.parse(text);
    } catch (error) {
      if (error instanceof SyntaxError) throw new Error("This trace is not valid JSON.");
      throw error;
    }
  }

  function scanTraceJson(text) {
    const stack = [];
    let nodes = 0;
    function countValue() {
      if (++nodes > maxExpandedNodes) throw new Error("Expanded trace exceeds the node limit.");
    }
    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if (char === "{" || char === "[") {
        countValue();
        if (stack.length >= maxTraceDepth)
          throw new Error("This trace has too many nested JSON levels.");
        stack.push(char === "{" ? new Set() : null);
      } else if (char === "}" || char === "]") {
        stack.pop();
      } else if (char === '"') {
        const start = i++;
        let escaped = false;
        while (i < text.length && text[i] !== '"') {
          if (text[i] === "\\") {
            escaped = true;
            i += 2;
          } else i++;
        }
        const names = stack.at(-1);
        if (names) {
          let next = i + 1;
          while (/\s/.test(text[next] ?? "")) next++;
          if (text[next] === ":") {
            const name = escaped ? JSON.parse(text.slice(start, i + 1)) : text.slice(start + 1, i);
            if (names.has(name))
              throw new Error("Duplicate JSON member " + JSON.stringify(name) + ".");
            names.add(name);
            i = next;
            continue;
          }
        }
        countValue();
      } else if (char === "t" || char === "f" || char === "n") {
        countValue();
        i += char === "f" ? 4 : 3;
      } else if (char === "-" || (char >= "0" && char <= "9")) {
        countValue();
        const start = i;
        while (/[0-9.eE+-]/.test(text[i + 1] ?? "")) i++;
        if (Math.abs(Number(text.slice(start, i + 1))) === Infinity)
          throw new Error("Non-finite JSON number.");
      }
    }
  }

  function measureStructure(value, limit, path) {
    let nodes = 0;
    let depth = 0;
    function visit(item, parents) {
      if (++nodes > limit) throw new Error(path + ": Expanded trace exceeds the node limit.");
      if (item !== null && typeof item === "object") {
        if (parents >= maxTraceDepth) throw new Error(path + ": Too many nested JSON levels.");
        depth = Math.max(depth, parents + 1);
        for (const child of Array.isArray(item) ? item : Object.values(item))
          visit(child, parents + 1);
      }
    }
    visit(value, 0);
    return { nodes, depth };
  }

  function canonicalJson(value) {
    if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
    if (object(value)) {
      // Match the engine's installed canonicalize serializer for JSON data with this member.
      if (value.toJSON != null)
        return JSON.stringify(value, function (_key, item) {
          if (typeof item === "number" && !Number.isFinite(item)) {
            throw new Error("Record is not canonicalisable JSON");
          }
          return item;
        });
      return (
        "{" +
        Object.keys(value)
          .sort()
          .map(function (key) {
            return canonicalJson(key) + ":" + canonicalJson(value[key]);
          })
          .join(",") +
        "}"
      );
    }
    if (
      value === null ||
      typeof value === "string" ||
      typeof value === "boolean" ||
      Number.isFinite(value)
    ) {
      return JSON.stringify(value);
    }
    throw new Error("Record is not canonicalisable JSON");
  }
  function validSettlement(value) {
    function onlyFields(item, fields) {
      return (
        object(item) &&
        Object.keys(item).every(function (name) {
          return fields.includes(name);
        })
      );
    }
    return (
      onlyFields(value, settlementFields) &&
      typeof value.suite === "string" &&
      (value.note === undefined || typeof value.note === "string") &&
      (value.sameDocument === undefined || typeof value.sameDocument === "string") &&
      (value.from === undefined ||
        (object(value.from) &&
          Object.values(value.from).every(function (origin) {
            return typeof origin === "string";
          }))) &&
      (value.objects === undefined ||
        (Array.isArray(value.objects) &&
          value.objects.every(function (item) {
            return (
              onlyFields(item, settlementObjectFields) &&
              typeof item.name === "string" &&
              (item.form === undefined || typeof item.form === "string")
            );
          })))
    );
  }
  function validDocument(value) {
    function text(value) {
      return typeof value === "string" && value.length > 0;
    }
    return (
      object(value) &&
      Object.keys(value).length === documentFields.length &&
      documentFields.every(function (key) {
        return Object.hasOwn(value, key);
      }) &&
      text(value.jsonld) &&
      text(value.rdf) &&
      (text(value.context) ||
        (Array.isArray(value.context) && value.context.length > 0 && value.context.every(text))) &&
      Array.isArray(value.attachments) &&
      value.attachments.every(function (a) {
        return (
          object(a) &&
          Object.keys(a).length === 3 &&
          typeof a.digest === "string" &&
          recordKey.test(a.digest) &&
          text(a.mediaType) &&
          Number.isSafeInteger(a.byteLength) &&
          a.byteLength >= 0
        );
      })
    );
  }

  // The caller has already checked the JSON file's size, depth and event count.
  async function expandRecords(trace, limit, fileBytes) {
    const encoder = new TextEncoder();
    let expandedBytes = fileBytes ?? encoder.encode(JSON.stringify(trace)).length;
    const records = Object.create(null);
    const used = new Set();
    function fail(path, message) {
      throw new Error(path + ": " + message);
    }
    function checkSize(path) {
      if (expandedBytes > limit) fail(path, "Expanded trace exceeds the byte limit.");
    }
    checkSize("records");
    const table = Object.hasOwn(trace, "records") ? trace.records : {};
    if (!object(table)) fail("records", "Expected an object.");
    const keys = Object.keys(table);
    if (keys.length > maxTraceRecords) fail("records", "A trace can have at most 20,000 records.");
    let expandedNodes = measureStructure(trace, maxExpandedNodes, "records").nodes;
    for (const key of keys) {
      const value = table[key];
      const path = "records[" + JSON.stringify(key) + "]";
      if (!recordKey.test(key)) fail(path, "Invalid record key.");
      records[key] = {
        value: value,
        bytes: encoder.encode(JSON.stringify(value)).length,
        ...measureStructure(value, maxExpandedNodes, path),
      };
    }
    const documents = new Map();
    const settlements = new Map();
    function verify(owner, ref, inlineFields, path) {
      if (
        inlineFields.some(function (name) {
          return Object.hasOwn(owner, name);
        })
      )
        fail(path, "Conflicts with an inline value.");
      const key = owner[ref];
      if (typeof key !== "string" || !recordKey.test(key)) fail(path, "Invalid record key.");
      if (!Object.hasOwn(records, key)) fail(path, "Missing record.");
      const { bytes, nodes, depth, value } = records[key];
      if (depth > 0 && recordParentDepth[ref] + depth > maxTraceDepth)
        fail(path, "Too many nested JSON levels after expansion.");
      used.add(key);
      expandedBytes += bytes;
      checkSize(path);
      expandedNodes += nodes;
      if (expandedNodes > maxExpandedNodes) fail(path, "Expanded trace exceeds the node limit.");
      if (object(value) && Object.hasOwn(value, "__proto__"))
        fail(path, "Record must have no own __proto__ member.");
      return key;
    }
    for (const [i, event] of trace.events.entries()) {
      if (!object(event)) continue; // The inline validator reports malformed events.
      const path = "events[" + i + "]";
      if (Object.hasOwn(event, "settlementRef")) {
        const settlementPath = path + ".settlementRef";
        const key = verify(event, "settlementRef", ["settlement"], settlementPath);
        if (!settlements.has(key)) settlements.set(key, settlementPath);
      }
      const packet = event.packet;
      if (!object(packet)) continue;
      if (Object.hasOwn(packet, "documentRef")) {
        const documentPath = path + ".packet.documentRef";
        const key = verify(packet, "documentRef", documentFields, documentPath);
        if (!documents.has(key)) documents.set(key, documentPath);
      } else {
        const group = documentFields.filter(function (key) {
          return Object.hasOwn(packet, key);
        });
        if (
          group.length &&
          !validDocument(
            Object.fromEntries(
              group.map(function (key) {
                return [key, packet[key]];
              }),
            ),
          )
        )
          fail(path + ".packet", "Expected a complete inline packet document group.");
      }
      for (const [name, layer] of Object.entries(packet.layers ?? {})) {
        if (object(layer) && Object.hasOwn(layer, "rawRef"))
          verify(layer, "rawRef", ["raw"], path + ".packet.layers." + name + ".rawRef");
      }
    }
    for (const key of keys) {
      const path = "records[" + JSON.stringify(key) + "]";
      if (!used.has(key)) fail(path, "Unreferenced record.");
      let canonical;
      try {
        canonical = canonicalJson(records[key].value);
      } catch (error) {
        fail(path, error.message);
      }
      const digest = await crypto.subtle.digest("SHA-256", encoder.encode(canonical));
      const hex = Array.from(new Uint8Array(digest), function (byte) {
        return byte.toString(16).padStart(2, "0");
      }).join("");
      if ("sha-256:" + hex !== key) fail(path, "Record digest mismatch.");
    }
    for (const [key, path] of settlements) {
      if (!validSettlement(records[key].value))
        fail(path, "Record must contain a settlement object.");
    }
    for (const [key, path] of documents) {
      if (!validDocument(records[key].value))
        fail(path, "Record must contain the packet document group.");
    }

    function copy(key) {
      return structuredClone(records[key].value);
    }
    const events = trace.events.map(function (event) {
      if (!object(event)) return event;
      const { settlementRef, ...expanded } = event;
      if (Object.hasOwn(event, "settlementRef")) expanded.settlement = copy(settlementRef);
      if (!object(event.packet)) return expanded;
      const { documentRef, ...packet } = event.packet;
      if (Object.hasOwn(event.packet, "documentRef")) Object.assign(packet, copy(documentRef));
      if (object(packet.layers)) {
        packet.layers = Object.fromEntries(
          Object.entries(packet.layers).map(function ([name, layer]) {
            if (!object(layer) || !Object.hasOwn(layer, "rawRef")) return [name, layer];
            const { rawRef, ...part } = layer;
            return [name, { ...part, raw: copy(rawRef) }];
          }),
        );
      }
      return { ...expanded, packet: packet };
    });
    const { records: _records, ...inline } = trace;
    return { ...inline, schema: "agent-trace/0.1", events: events };
  }

  var api = { restore: restore, expandRecords: expandRecords, parseTraceJson: parseTraceJson };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.AXTraceData = api;
})(typeof window !== "undefined" ? window : globalThis);
