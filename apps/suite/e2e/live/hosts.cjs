// AUTHORED-BY Claude Opus 5.6
// Preloaded (node --require) into the live harness's Solid server. It resolves the two test
// hostnames to loopback, so the server can fetch the suite's Client Identifier Document and its
// own public address exactly as it would on a real deployment. Reserved .test names only.
const dns = require("node:dns");

const real = dns.lookup;
dns.lookup = function lookup(hostname, options, callback) {
  const done = typeof options === "function" ? options : callback;
  if (!/^[a-z]+\.test$/.test(hostname)) return real.call(dns, hostname, options, callback);
  if (typeof options === "object" && options?.all)
    return process.nextTick(done, null, [{ address: "127.0.0.1", family: 4 }]);
  return process.nextTick(done, null, "127.0.0.1", 4);
};
