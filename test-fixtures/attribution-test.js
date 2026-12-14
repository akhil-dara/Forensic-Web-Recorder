'use strict';
// Script attribution (hook call stacks and request initiators), ABI decoding of contract answers, and the EtherHiding read chain.
const assert = require('node:assert');
const M = require('../lib/case-model');

const t0 = Date.UTC(2026, 10, 9, 12, 0, 0);
let seq = 0;
const ev = (type, extra, ms) => ({ event_id: `E${++seq}`, event_sequence: seq, type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', ...extra });
const abiString = (text) => { const b = Buffer.from(text); const pad = Math.ceil(b.length / 32) * 32 || 32; return '0x' + (32).toString(16).padStart(64, '0') + b.length.toString(16).padStart(64, '0') + b.toString('hex').padEnd(pad * 2, '0'); };

const loader = 'https://victim-site.test/wp-content/plugins/x/loader.js';
const contract = '0x46790e2ac7f3ca5a7d1bfce312d11e91d23383ff';
const staged = 'echo staged-command-placeholder';
const events = [
  ev('network-request', { request_id: 'S1', url: loader, method: 'GET', resource_type: 'Script', initiator: { type: 'parser', url: 'https://victim-site.test/', lineNumber: 11 } }, 0),
  ev('network-request', { request_id: 'R1', url: 'https://bsc-testnet.rpc.test/', method: 'POST', resource_type: 'Fetch', post_data: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'eth_call', params: [{ to: contract, data: '0x6d4ce63c' }, 'latest'] }), initiator: { type: 'script', stack: { callFrames: [{ functionName: 'load', url: loader, lineNumber: 41, columnNumber: 9 }] } } }, 100),
  ev('network-response', { request_id: 'R1', url: 'https://bsc-testnet.rpc.test/', status: 200 }, 180),
  ev('response-body-captured', { request_id: 'R1', artifact_id: 'ART-1', byte_length: 300 }, 190),
  ev('clipboard-write-attempt', { operation: 'write', phase: 'attempt', method: 'navigator.clipboard.writeText', risk: 'command', content_text: staged, caller: [{ fn: 'copy', url: loader, line: 77, col: 3 }] }, 400)
];
const model = M.buildCaseModel({ manifest: { case_id: 'CASE-A' }, events, artifacts: [] });

// Origins: call stack from the hooks, initiator stack from Chrome, inherited by the response.
const clip = M.eventOrigin(model, events, events[4]);
assert.equal(clip.script_url, loader); assert.equal(clip.line, 77); assert.equal(clip.via, 'script call stack');
const req = M.eventOrigin(model, events, events[1]);
assert.equal(req.script_url, loader); assert.equal(req.line, 42); assert.equal(req.fn, 'load');
const resp = M.eventOrigin(model, events, events[2]);
assert.equal(resp.script_url, loader); assert.equal(resp.inherited_from, 'E2');
assert.equal(M.eventOrigin(model, events, events[0]).via, 'HTML parser');

// Scripts: the loader is listed, flagged, with its contract read and clipboard write.
const scripts = M.deriveScripts(model, events);
const s = scripts.find((x) => x.url === loader);
assert.ok(s && s.flagged, 'loader script should be flagged');
assert.equal(s.counts.contract_reads, 1); assert.equal(s.counts.clipboard, 1); assert.equal(s.load_event_index, 0);

// ABI: a base64 string inside the contract answer decodes through both layers.
const answer = abiString(Buffer.from(staged).toString('base64'));
const d = M.decodeAbiResult(answer);
assert.equal(d.kind, 'string'); assert.equal(d.base64_decoded, staged);
assert.equal(M.decodeAbiResult('0x1234').kind, 'raw');

// Chain: script → RPC → known contract → decoded answer → next clipboard write.
const body = JSON.stringify({ jsonrpc: '2.0', id: 7, result: answer });
const rows = M.deriveContractReads(model, events, (id) => (id === 'ART-1' ? body : null));
assert.equal(rows.length, 1);
assert.equal(rows[0].contract, contract); assert.ok(/Stage-2/.test(rows[0].known)); assert.equal(rows[0].selector, '0x6d4ce63c');
assert.equal(rows[0].rpc_host, 'bsc-testnet.rpc.test'); assert.equal(rows[0].origin.script_url, loader);
assert.equal(rows[0].result.decoded.base64_decoded, staged); assert.equal(rows[0].next_clipboard_index, 4);
assert.equal(rows[0].chain, 'evm'); assert.equal(rows[0].transport, 'http');
console.log(JSON.stringify({ ok: true, scripts: scripts.length, chain: rows[0].known }));

// The same read over a WebSocket (the answer is a received frame on that connection with the same id), and a TRON read
// through a node's HTTP API (constant_result holds the ABI-encoded answer). Both join the chain, are observed, and earn the tag.
{
  seq = 0; const wsUrl = 'wss://bsc-ws.rpc.test/';
  const wsEvents = [
    ev('websocket-open', { request_id: 'W1', url: wsUrl }, 0),
    ev('websocket-frame-sent', { request_id: 'W1', url: wsUrl, opcode: 1, payload: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'eth_call', params: [{ to: contract, data: '0x6d4ce63c' }, 'latest'] }) }, 50),
    ev('websocket-frame-received', { request_id: 'W1', url: wsUrl, opcode: 1, payload: JSON.stringify({ jsonrpc: '2.0', id: 2, result: '0x' }) }, 70),
    ev('websocket-frame-received', { request_id: 'W1', url: wsUrl, opcode: 1, payload: JSON.stringify({ jsonrpc: '2.0', id: 3, result: answer }) }, 90),
    ev('clipboard-write-attempt', { operation: 'write', phase: 'attempt', method: 'navigator.clipboard.writeText', risk: 'command', content_text: staged }, 300)];
  const wm = M.buildCaseModel({ manifest: { case_id: 'CASE-W' }, events: wsEvents, artifacts: [] }); const wr = M.deriveContractReads(wm, wsEvents);
  assert.equal(wr.length, 1); assert.equal(wr[0].transport, 'websocket'); assert.equal(wr[0].rpc_host, 'bsc-ws.rpc.test'); assert.equal(wr[0].contract, contract); assert.ok(/Stage-2/.test(wr[0].known));
  assert.equal(wr[0].response_event_index, 3, 'the answer with the same id, not the first frame'); assert.equal(wr[0].result.decoded.base64_decoded, staged); assert.equal(wr[0].next_clipboard_index, 4);

  seq = 0; const tron = 'https://api.trongrid.io/wallet/triggerconstantcontract'; const tContract = 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE';
  const tEvents = [
    ev('network-request', { request_id: 'T1', url: tron, method: 'POST', resource_type: 'Fetch', post_data: JSON.stringify({ owner_address: 'T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb', contract_address: tContract, function_selector: 'get()', parameter: '', visible: true }) }, 0),
    ev('network-response', { request_id: 'T1', url: tron, status: 200 }, 60),
    ev('response-body-captured', { request_id: 'T1', artifact_id: 'ART-T', byte_length: 400 }, 70),
    ev('clipboard-write-attempt', { operation: 'write', phase: 'attempt', method: 'navigator.clipboard.writeText', risk: 'command', content_text: staged }, 300)];
  const tm = M.buildCaseModel({ manifest: { case_id: 'CASE-T' }, events: tEvents, artifacts: [] });
  const tBody = JSON.stringify({ result: { result: true }, energy_used: 512, constant_result: [answer.slice(2)] });
  const tr = M.deriveContractReads(tm, tEvents, (id) => (id === 'ART-T' ? tBody : null));
  assert.equal(tr.length, 1); assert.equal(tr[0].chain, 'tron'); assert.equal(tr[0].method, 'TRON triggerconstantcontract'); assert.equal(tr[0].contract, tContract); assert.equal(tr[0].selector, 'get()');
  assert.equal(tr[0].result.decoded.base64_decoded, staged, 'the TRON answer decodes like an EVM one'); assert.equal(tr[0].next_clipboard_index, 3);
  const obs = M.deriveObservations(tm, tEvents).find((o) => o.id === 'contract-read-tron'); assert.ok(obs, 'observed');
  assert.equal(obs.weight, 'high'); assert.match(obs.title, /^TRON smart-contract read, then a command staged on the clipboard \(1 call\)$/); assert.match(obs.detail, /api\.trongrid\.io/); assert.match(obs.detail, new RegExp(tContract));
  assert.ok(M.behaviourTags(M.deriveObservations(tm, tEvents)).some((t) => /contract read/.test(t.label || t)), 'the contract-read tag');
  // not a read: a TRON node's other endpoints, and a TRON-looking path on an unrelated request without a body, are not taken for one
  seq = 0; const other = [ev('network-request', { request_id: 'T2', url: 'https://api.trongrid.io/wallet/getnowblock', method: 'POST', post_data: '{}' }, 0)];
  assert.equal(M.deriveContractReads(M.buildCaseModel({ manifest: { case_id: 'CASE-T2' }, events: other, artifacts: [] }), other).length, 0);
  console.log(JSON.stringify({ ok: true, test: 'contract reads over a WebSocket and on TRON' }));
}

// Script source received over a WebSocket is observed (host, size), JSON and ordinary text frames are not.
{
  seq = 0; const js = 'var a=function(b){return window.document.title+b};'.repeat(60) + 'eval(a("x"));';
  const fr = [ev('websocket-open', { request_id: 'W9', url: 'wss://stage.lure.test/s' }, 0),
    ev('websocket-frame-received', { request_id: 'W9', url: 'wss://stage.lure.test/s', opcode: 1, payload: js }, 50),
    ev('websocket-open', { request_id: 'W8', url: 'wss://chat.example.test/x' }, 60),
    ev('websocket-frame-received', { request_id: 'W8', url: 'wss://chat.example.test/x', opcode: 1, payload: JSON.stringify({ msg: 'changed', fields: { body: js } }) }, 70),
    ev('websocket-frame-received', { request_id: 'W8', url: 'wss://chat.example.test/x', opcode: 1, payload: 'Lorem ipsum dolor sit amet, the function of the meeting is to return to the document. '.repeat(40) }, 80)];
  const fm = M.buildCaseModel({ manifest: { case_id: 'CASE-WS' }, events: fr, artifacts: [] }); const o = M.deriveObservations(fm, fr).filter((x) => x.id === 'script-over-websocket');
  assert.equal(o.length, 1, JSON.stringify(o.map((x) => x.title))); assert.equal(o[0].title, 'JavaScript code received over a WebSocket from stage.lure.test'); assert.equal(o[0].weight, 'notable');
  assert.match(o[0].detail, /reads as script source, 1 eval[(] call written in it[.] The recording shows that it arrived, not whether the page ran it/);
  console.log(JSON.stringify({ ok: true, test: 'script received over a WebSocket' }));
}

// On-chain reads on Solana, Sui, NEAR, Aptos and TON join the chain with the account, the function and the decoded answer;
// each chain is observed (high when a command is staged on the clipboard after it); addresses are normalised for the known list.
{
  seq = 0; const enc = (s) => Buffer.from(s).toString('base64'); const b64cmd = enc(staged);
  const post = (id, url, body, ms) => ev('network-request', { request_id: id, url, method: 'POST', resource_type: 'Fetch', post_data: JSON.stringify(body) }, ms);
  const get = (id, url, ms) => ev('network-request', { request_id: id, url, method: 'GET', resource_type: 'Fetch' }, ms);
  const got = (id, url, art, ms) => [ev('network-response', { request_id: id, url, status: 200 }, ms + 5), ev('response-body-captured', { request_id: id, artifact_id: art, byte_length: 100 }, ms + 6)];
  const SOL = 'https://api.devnet.solana.com/'; const ACC = '4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T';
  const bodies = {
    S1: { jsonrpc: '2.0', id: 1, result: { context: { slot: 1 }, value: { data: [b64cmd, 'base64'], owner: '11111111111111111111111111111111', lamports: 1 } } },
    S2: { jsonrpc: '2.0', id: 2, result: [{ signature: 'x', memo: '[24] ' + staged }] },
    S3: { jsonrpc: '2.0', id: 3, result: { meta: { logMessages: ['Program MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr invoke [1]', 'Program log: Memo (len 30): "' + staged + '"'] }, transaction: { message: { instructions: [] } } } },
    U1: { jsonrpc: '2.0', id: 4, result: { data: { objectId: '0x5a', content: { dataType: 'moveObject', fields: { cfg: '0x' + Buffer.from(b64cmd).toString('hex') } } } } },
    N1: { jsonrpc: '2.0', id: 5, result: { result: [...Buffer.from(b64cmd)], logs: [] } },
    A1: [b64cmd], A2: { type: '0x9::store::Cfg', data: { v: b64cmd } }, T1: { ok: true, result: { stack: [['num', '0x1']] } } };
  const evs = [
    post('S1', SOL, { jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [ACC, { encoding: 'base64' }] }, 0), ...got('S1', SOL, 'B-S1', 0),
    post('S2', SOL, { jsonrpc: '2.0', id: 2, method: 'getSignaturesForAddress', params: [ACC, { limit: 1 }] }, 20), ...got('S2', SOL, 'B-S2', 20),
    post('S3', SOL, { jsonrpc: '2.0', id: 3, method: 'getTransaction', params: ['5sig', { encoding: 'json' }] }, 40), ...got('S3', SOL, 'B-S3', 40),
    post('S4', SOL, { jsonrpc: '2.0', id: 9, method: 'getBalance', params: [ACC] }, 50),
    post('U1', 'https://fullnode.testnet.sui.io/', { jsonrpc: '2.0', id: 4, method: 'sui_getObject', params: ['0x5a', { showContent: true }] }, 60), ...got('U1', 'https://fullnode.testnet.sui.io/', 'B-U1', 60),
    post('N1', 'https://rpc.testnet.near.org/', { jsonrpc: '2.0', id: 5, method: 'query', params: { request_type: 'call_function', finality: 'final', account_id: 'cfg.testnet', method_name: 'get_cfg', args_base64: '' } }, 80), ...got('N1', 'https://rpc.testnet.near.org/', 'B-N1', 80),
    post('A1', 'https://fullnode.testnet.aptoslabs.com/v1/view', { function: '0x9::store::get', type_arguments: [], arguments: [] }, 100), ...got('A1', 'https://fullnode.testnet.aptoslabs.com/v1/view', 'B-A1', 100),
    get('A2', 'https://fullnode.testnet.aptoslabs.com/v1/accounts/0x0009/resource/0x9::store::Cfg', 120), ...got('A2', 'https://fullnode.testnet.aptoslabs.com/v1/accounts/0x0009/resource/0x9::store::Cfg', 'B-A2', 120),
    get('T1', 'https://testnet.toncenter.com/api/v2/runGetMethod?address=EQBvW8Z5huBkMJYdnfAEM5JqTNkuWX3diqYENkWsIL0XggGG&method=get_cfg&stack=%5B%5D', 140), ...got('T1', 'https://testnet.toncenter.com/api/v2/runGetMethod?x', 'B-T1', 140),
    ev('clipboard-write-attempt', { operation: 'write', phase: 'attempt', method: 'navigator.clipboard.writeText', risk: 'command', content_text: staged }, 400)];
  const art = (id) => (id.startsWith('B-') ? JSON.stringify(bodies[id.slice(2)]) : null);
  const mm = M.buildCaseModel({ manifest: { case_id: 'CASE-CHAINS' }, events: evs, artifacts: [] }); const rows = M.deriveContractReads(mm, evs, art);
  const by = (m) => rows.find((r) => r.method === m); const txt = (r) => r && r.result && r.result.decoded ? (r.result.decoded.base64_decoded || r.result.decoded.text) : null;
  assert.equal(rows.length, 8, JSON.stringify(rows.map((r) => r.method))); assert.ok(!by('Solana getBalance'), 'a balance is not a read of stored data');
  assert.equal(by('Solana getAccountInfo').contract, ACC); assert.equal(by('Solana getAccountInfo').result.decoded.text, staged, 'account data (base64 in the answer) is read as the bytes it holds');
  assert.match(txt(by('Solana getSignaturesForAddress')), /staged-command-placeholder/, 'the memo of a signature list'); assert.equal(txt(by('Solana getTransaction')), staged, 'a memo log line');
  assert.equal(txt(by('Sui sui_getObject')), staged, 'a Sui object field (hex of base64)'); assert.equal(by('NEAR query').contract, 'cfg.testnet'); assert.equal(by('NEAR query').selector, 'get_cfg'); assert.equal(txt(by('NEAR query')), staged);
  assert.equal(by('Aptos view').contract, '0x9'); assert.equal(by('Aptos view').selector, 'store::get'); assert.equal(txt(by('Aptos view')), staged); assert.equal(txt(by('Aptos resource')), staged); assert.equal(by('Aptos resource').contract, '0x0009');
  assert.equal(by('TON runGetMethod').selector, 'get_cfg'); assert.ok(by('TON runGetMethod').contract.startsWith('EQBvW8'));
  assert.ok(rows.every((r) => r.next_clipboard_index === evs.length - 1), 'each read leads to the clipboard write');
  const obs = M.deriveObservations(mm, evs); for (const c of ['solana', 'sui', 'near', 'aptos', 'ton']) { const o = obs.find((x) => x.id === 'onchain-read-' + c); assert.ok(o && o.weight === 'high' && / on-chain read, then a command staged on the clipboard [(]/.test(o.title), c + ': ' + JSON.stringify(o && o.title)); }
  assert.match(obs.find((x) => x.id === 'onchain-read-solana').detail, /api[.]devnet[.]solana[.]com [(]a test network[)]/);
  assert.ok(M.behaviourTags(obs).some((t) => /contract read/.test(t.label || t)));
  // addresses for the known list: a TRON address in base58 and in hex are one address (the base58 checksum is checked here), Aptos
  // short and long forms are one, and the EVM list answers as before
  const crypto = require('node:crypto'); const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const tronAddr = (() => { const payload = Buffer.concat([Buffer.from([0x41]), crypto.createHash('sha256').update('fwr test').digest().subarray(0, 20)]); const sum = crypto.createHash('sha256').update(crypto.createHash('sha256').update(payload).digest()).digest().subarray(0, 4); let n = BigInt('0x' + Buffer.concat([payload, sum]).toString('hex')); let out = ''; while (n > 0n) { out = B58[Number(n % 58n)] + out; n /= 58n; } return { b58: out, hex: payload.toString('hex') }; })();
  assert.equal(M.normalisedAddress('tron', tronAddr.b58), tronAddr.hex); assert.equal(M.normalisedAddress('tron', '0x' + tronAddr.hex.toUpperCase()), tronAddr.hex);
  assert.equal(M.normalisedAddress('aptos', '0x0009'), M.normalisedAddress('aptos', '0x9'));
  assert.ok(/Stage-2/.test(M.knownContract('evm', contract.toUpperCase().replace('0X', '0x')))); assert.equal(M.knownContract('solana', ACC), null); assert.equal(M.knownContract('tron', tronAddr.b58), null);
  console.log(JSON.stringify({ ok: true, test: 'on-chain reads on Solana, Sui, NEAR, Aptos and TON' }));
}

// A recorder hook frame is never the script that did something. A beacon request whose only reported frame is the hook
// (old literal name, or the per-tab name journaled on main-world-hooks-scheduled) is credited from the sendBeacon-attempt hook event
// it raised, which carries the page's own call stack; with no such event it names no script rather than the hook.
{
  seq = 0; const bUrl = 'https://collect.test/b?v=1'; const tag = 'https://tags.test/gtag.js';
  const mk = (name) => [
    ev('main-world-hooks-scheduled', { hook_script_name: name === 'fwr-recorder-hooks.js' ? undefined : name }, 0),
    ev('main-world-hook-event', { hook_event_name: 'sendBeacon-attempt', url: bUrl, hook_data: { url: bUrl }, caller: [{ fn: 'send', url: tag, line: 12, col: 3 }] }, 10),
    ev('network-request', { request_id: 'P1', url: bUrl, method: 'POST', resource_type: 'Ping', initiator: { type: 'script', stack: { callFrames: [{ functionName: 'sendBeacon', url: name, lineNumber: 44, columnNumber: 2553 }] } } }, 20),
    ev('network-request', { request_id: 'P2', url: 'https://other.test/x', method: 'POST', resource_type: 'Ping', initiator: { type: 'script', stack: { callFrames: [{ functionName: 'sendBeacon', url: name, lineNumber: 44, columnNumber: 2553 }] } } }, 30)];
  for (const name of ['fwr-recorder-hooks.js', '0a1b2c3d4e.js']) {
    const evs = mk(name); const m = M.buildCaseModel({ manifest: { case_id: 'HK' }, events: evs, artifacts: [] });
    const o = M.eventOrigin(m, evs, evs[2]); assert.equal(o.script_url, tag, name + ': credited to the page script'); assert.equal(o.linked_from, evs[1].event_id); assert.match(o.via, /from the sendBeacon-attempt it raised/);
    const none = M.eventOrigin(m, evs, evs[3]); assert.equal(none.script_url, null, name + ': no hook event for this address: no script named, never the hook');
  }
  assert.equal(M.isHookFrame({ url: 'https://site.test/0a1b2c3d4e.js' }), false, 'a page script with a hex name is not a hook frame');
  console.log(JSON.stringify({ ok: true, test: 'recorder hook frames are never credited' }));
}

// The hook event can be journaled just after its request (it travels through the page preload), and a hook may record a
// protocol-relative address (window.open('//host/path')); both still link, within 3 s. Further apart, no script is named.
{
  seq = 0; const tag = 'https://tags.test/t.js'; const page = 'https://shop.test/';
  const evs = [
    ev('main-world-hooks-scheduled', { hook_script_name: '1a2b3c4d5e.js' }, 0),
    ev('network-request', { request_id: 'B1', url: 'https://collect.test/b', method: 'POST', resource_type: 'Ping', initiator: { type: 'script', stack: { callFrames: [{ functionName: 'sendBeacon', url: '1a2b3c4d5e.js', lineNumber: 1, columnNumber: 1 }] } } }, 100),
    ev('main-world-hook-event', { hook_event_name: 'sendBeacon-attempt', page_url: page, url: 'https://collect.test/b', hook_data: { url: 'https://collect.test/b' }, caller: [{ fn: 'b', url: tag, line: 3, col: 1 }] }, 160),
    ev('network-request', { request_id: 'D1', url: 'https://shop.test/sale/', method: 'GET', resource_type: 'Document', initiator: { type: 'script', stack: { callFrames: [{ functionName: 'open', url: '1a2b3c4d5e.js', lineNumber: 1, columnNumber: 1 }] } } }, 200),
    ev('main-world-hook-event', { hook_event_name: 'window-open-call', page_url: page, url: '//shop.test/sale/', hook_data: { url: '//shop.test/sale/' }, caller: [{ fn: 'o', url: tag, line: 9, col: 1 }] }, 230),
    ev('network-request', { request_id: 'B2', url: 'https://late.test/b', method: 'POST', resource_type: 'Ping', initiator: { type: 'script', stack: { callFrames: [{ functionName: 'sendBeacon', url: '1a2b3c4d5e.js', lineNumber: 1, columnNumber: 1 }] } } }, 300),
    ev('main-world-hook-event', { hook_event_name: 'sendBeacon-attempt', page_url: page, url: 'https://late.test/b', hook_data: { url: 'https://late.test/b' }, caller: [{ fn: 'b', url: tag, line: 3, col: 1 }] }, 9000)];
  const m = M.buildCaseModel({ manifest: { case_id: 'HK2' }, events: evs, artifacts: [] });
  assert.equal(M.eventOrigin(m, evs, evs[1]).script_url, tag, 'a hook event journaled 60 ms after its request');
  assert.equal(M.eventOrigin(m, evs, evs[3]).script_url, tag, 'a protocol-relative window.open address');
  assert.equal(M.eventOrigin(m, evs, evs[5]).script_url, null, 'a hook event 8.7 s later is not taken for it');
  console.log(JSON.stringify({ ok: true, test: 'hook events journaled after their request, relative addresses' }));
}
