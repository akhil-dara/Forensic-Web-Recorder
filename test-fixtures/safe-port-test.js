'use strict';
// The loopback test servers' port helper (test-fixtures/safe-port.js): a port Chromium refuses is never handed to a test.
const assert = require('node:assert'); const { EventEmitter } = require('node:events');
const { RESTRICTED, safeListen } = require('./safe-port');
assert.ok(RESTRICTED.has(4045) && RESTRICTED.has(6000) && !RESTRICTED.has(51234));
const ports = [4045, 6000, 51234]; let asked = 0; let closed = 0;
const fake = new EventEmitter(); let current = 0;
fake.address = () => ({ port: current }); fake.close = (cb) => { closed += 1; setImmediate(cb); };
const orig = function () { asked += 1; current = ports.shift(); setImmediate(() => this.emit('listening')); return this; };
let called = 0; let seen = 0;
safeListen(fake, [0, '127.0.0.1', function () { called += 1; seen = this.address().port; }], orig);
setTimeout(() => {
  assert.equal(called, 1, 'the callback runs once'); assert.equal(seen, 51234, 'on a port Chromium accepts'); assert.equal(asked, 3); assert.equal(closed, 2, 'each refused port was closed');
  const http = require('node:http'); const srv = http.createServer(); srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(); assert.ok(!RESTRICTED.has(p)); console.log(JSON.stringify({ ok: true, test: 'safe-port: a port Chromium refuses is asked again' })); });
}, 100);
