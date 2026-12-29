// AUTHORED-BY Claude Opus 5.6
// Preloaded (node --require) into the live harness's Solid server. It sends TLS connections for
// the test hostnames to the harness's own terminator, so the server can fetch the suite's
// Client Identifier Document and its own public address exactly as on a real deployment, on the
// default port, without the harness needing a privileged one. Reserved .test names only.
const tls = require("node:tls");

const real = tls.connect;
tls.connect = function connect(...args) {
  const [options] = args;
  const host =
    options && typeof options === "object" ? options.host || options.hostname : undefined;
  if (
    typeof host !== "string" ||
    !/^([a-z0-9-]+\.)+test$/.test(host) ||
    Number(options.port) !== 443
  )
    return real.apply(tls, args);
  const port = Number(process.env.SUITE_LIVE_PORT || 8443);
  return real.call(
    tls,
    { ...options, host: "127.0.0.1", port, servername: options.servername || host },
    ...args.slice(1),
  );
};
