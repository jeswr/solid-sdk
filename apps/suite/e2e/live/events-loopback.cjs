// AUTHORED-BY GPT-6.3 Astra
// Use NODE_OPTIONS=--require=./e2e/live/events-loopback.cjs for a local
// Events stack. CSS 7 passes only a port to listen(). Bind just its test
// listener to the same interface as the private HTTPS proxy.
const net = require("node:net");
const port = Number(process.env.SUITE_CSS_PORT);
if (port && process.env.SUITE_CSS_ORIGIN === "https://pod.test/") {
  const listen = net.Server.prototype.listen;
  net.Server.prototype.listen = function listenLocally(...args) {
    const first = args[0];
    if (first?.port === port) {
      args[0] = { ...first, host: "127.0.0.1" };
    } else if (first === port) {
      args.splice(1, typeof args[1] === "string" ? 1 : 0, "127.0.0.1");
    }
    return listen.apply(this, args);
  };
}
