// AUTHORED-BY Claude Opus 5.6
// Preloaded (node --require) into this harness's Solid servers. It sends their TLS connections for
// the names in MIGRATOR_LIVE_HOSTS, and any name below one, to the harness's own terminator. A
// server then reads WebIDs, keys and the app's Client Identifier Document at the addresses a real
// one would use, and never reaches the real service of that name.
const tls = require("node:tls");

const names = (process.env.MIGRATOR_LIVE_HOSTS ?? "").split(",").filter(Boolean);
const port = Number(process.env.MIGRATOR_LIVE_PORT);
const real = tls.connect;
tls.connect = function connect(...args) {
  const [options] = args;
  const host =
    options && typeof options === "object" ? options.host || options.hostname : undefined;
  if (
    typeof host !== "string" ||
    !names.some((name) => host === name || host.endsWith(`.${name}`)) ||
    Number(options.port) !== 443
  )
    return real.apply(tls, args);
  return real.call(
    tls,
    { ...options, host: "127.0.0.1", port, servername: options.servername || host },
    ...args.slice(1),
  );
};
