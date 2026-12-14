'use strict';
const assert = require('node:assert');
const { decodeDdp } = require('../lib/protocol-decoders/ddp');
// Server → client: "a" + JSON array of JSON strings.
const srv = decodeDdp('a["{\\"msg\\":\\"added\\",\\"collection\\":\\"tasks\\",\\"id\\":\\"t1\\",\\"fields\\":{\\"x\\":1}}","{\\"msg\\":\\"ready\\",\\"subs\\":[\\"s1\\"]}"]');
assert.equal(srv.error, null); assert.equal(srv.messages.length, 2); assert.equal(srv.messages[0].framing, 'sockjs-array'); assert.equal(srv.messages[0].collection, 'tasks'); assert.equal(srv.messages[0].document_id, 't1'); assert.equal(srv.messages[1].message_type, 'ready');
// Client → server: bare JSON array of JSON strings.
const cli = decodeDdp('["{\\"msg\\":\\"method\\",\\"id\\":\\"m1\\",\\"method\\":\\"login\\",\\"params\\":[{\\"user\\":{\\"email\\":\\"v@x.test\\"}}]}"]');
assert.equal(cli.messages.length, 1); assert.equal(cli.messages[0].framing, 'sockjs-client-array'); assert.equal(cli.messages[0].method, 'login'); assert.equal(cli.messages[0].message_id, 'm1');
// Plain DDP without SockJS.
const plain = decodeDdp('{"msg":"connect","version":"1","support":["1"]}'); assert.equal(plain.messages[0].message_type, 'connect'); assert.equal(plain.messages[0].framing, 'plain');
// SockJS control frames and non-DDP JSON are silent.
assert.equal(decodeDdp('o').messages.length, 0); assert.equal(decodeDdp('h').messages.length, 0); assert.equal(decodeDdp('["not json"]').messages.length, 0); assert.equal(decodeDdp('[1,2,3]').messages.length, 0); assert.equal(decodeDdp('{"type":"fixture"}').messages.length, 0);
console.log(JSON.stringify({ ok: true, test: 'ddp-decoder' }));
