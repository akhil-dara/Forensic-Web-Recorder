'use strict';
// Loopback test servers listen on a port the system picks (listen(0)). Chromium refuses a short list of ports reserved for other
// services (net::ERR_UNSAFE_PORT), and on Windows the system can hand one out: a chain run got 4045, the page never loaded, nothing
// was typed, and code-per-box failed though the recorder had done its part. Loaded first by every test that listens on port 0: when
// the port given is one Chromium refuses, the server closes and asks again, and only then says it is listening.
const net = require('node:net');

// Chromium's restricted ports (net/base/port_util.cc, kRestrictedPorts).
const RESTRICTED = new Set([1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);

/** listen(0, ...) through `orig`, again until the port is one Chromium accepts; the callback runs once, on a port it accepts. */
function safeListen(server, args, orig, tries = 20) {
  const rest = args.slice(); const cb = typeof rest[rest.length - 1] === 'function' ? rest.pop() : null;
  const attempt = (left) => {
    server.once('listening', () => {
      const a = server.address(); const port = a && typeof a === 'object' ? a.port : 0;
      if (RESTRICTED.has(port) && left > 0) { server.close(() => attempt(left - 1)); return; }
      if (cb) cb.call(server);
    });
    orig.apply(server, rest);
  };
  attempt(tries);
  return server;
}

if (!net.Server.prototype.listen.__safePort) {
  const orig = net.Server.prototype.listen;
  const patched = function (...args) { return args[0] === 0 || (args[0] && typeof args[0] === 'object' && args[0].port === 0) ? safeListen(this, args, orig) : orig.apply(this, args); };
  patched.__safePort = true; net.Server.prototype.listen = patched;
}

module.exports = { RESTRICTED, safeListen };
