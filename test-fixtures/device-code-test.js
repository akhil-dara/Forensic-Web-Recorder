'use strict';
// Device-code phishing observation: a non-identity site polls for a status and leads to the provider's genuine device sign-in step.
const assert = require('node:assert');
const M = require('../lib/case-model');

const t0 = Date.UTC(2026, 10, 9, 12, 0, 0);
let seq = 0;
const ev = (type, extra, ms) => ({ event_id: `E${++seq}`, event_sequence: seq, type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', ...extra });
const lure = 'https://auth-static.example-lure.test/';
const events = [
  ev('did-navigate', { url: lure }, 0),
  ev('network-request', { request_id: 'R1', url: `${lure}api/device/start`, method: 'POST', request_headers: { Referer: lure } }, 100),
  ...[1, 2, 3].map((n) => ev('network-request', { request_id: `R${n + 1}`, url: `${lure}api/device/status/601736`, method: 'GET', request_headers: { Referer: lure } }, 200 + n * 100)),
  ev('network-request', { request_id: 'R9', url: 'https://microsoft.com/devicelogin', method: 'GET', request_headers: { Referer: lure }, page_url: lure }, 900),
  ev('network-request', { request_id: 'R10', url: 'https://login.microsoftonline.com/common/oauth2/deviceauth', method: 'GET', request_headers: { Referer: 'https://www.microsoft.com/' } }, 1000)
];
const built = M.buildCaseModel({ manifest: { case_id: 'CASE-T' }, events, artifacts: [] });
const obs = M.deriveObservations(built, events);
const hit = obs.filter((o) => o.id === 'device-code-phishing');
assert.equal(hit.length, 1, `expected one device-code observation, got ${JSON.stringify(obs.map((o) => o.id))}`);
assert.equal(hit[0].weight, 'high');
assert.match(hit[0].title, /example-lure\.test/);
assert.match(hit[0].detail, /polling .* 3 time/);
// A genuine sign-in reached from Microsoft itself is not flagged.
const cleanEvents = [ev('network-request', { request_id: 'X', url: 'https://microsoft.com/devicelogin', request_headers: { Referer: 'https://www.microsoft.com/' } }, 0)];
const clean = M.deriveObservations(M.buildCaseModel({ manifest: { case_id: 'CASE-C' }, events: cleanEvents, artifacts: [] }), cleanEvents);
assert.equal(clean.filter((o) => o.id === 'device-code-phishing').length, 0);
// AiTM relay: Google's own sign-in endpoints answered by a foreign host; a data: image must never count as a brand asset.
const relayHost = 'https://xl.relay-kit.test';
const relayEvents = [
  ev('did-navigate', { url: `${relayHost}/@token#victim%40corp.test` }, 0),
  ev('network-request', { request_id: 'A1', url: `${relayHost}/v3/signin/identifier?flowEntry=ServiceLogin`, method: 'GET', resource_type: 'Document' }, 100),
  ev('network-request', { request_id: 'A2', url: `${relayHost}/v3/signin/_/AccountsSignInUi/data/batchexecute?rpcids=MI613e`, method: 'POST', resource_type: 'XHR' }, 200),
  ev('network-request', { request_id: 'A3', url: "data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E", method: 'GET', resource_type: 'Image' }, 300),
  ...Array.from({ length: 31 }, (_, n) => ev('network-request', { request_id: `P${n}`, url: `${relayHost}/_/auth-check`, method: 'GET', resource_type: 'XHR' }, 400 + n * 50))
];
const relayObs = M.deriveObservations(M.buildCaseModel({ manifest: { case_id: 'CASE-R' }, events: relayEvents, artifacts: [] }), relayEvents);
const ids = relayObs.map((o) => o.id);
assert.ok(relayObs.some((o) => o.id === 'aitm-relay' && o.weight === 'high' && /Google/.test(o.title)), `aitm-relay missing: ${ids}`);
assert.ok(ids.includes('session-polling'), `session-polling missing: ${ids}`);
assert.ok(ids.includes('email-in-url-fragment'), `email-in-url-fragment missing: ${ids}`);
assert.ok(!relayObs.some((o) => o.id === 'brand-assets-on-foreign-document' && /MetaMask/.test(o.title)), 'data: URL counted as a MetaMask asset');
console.log(JSON.stringify({ ok: true, title: hit[0].title, relay: relayObs.find((o) => o.id === 'aitm-relay').title }));
// DNS over HTTPS from page script is named as a finding; the resolver host is the title.
const dohEvents = [ev('did-navigate', { url: lure }, 0), ev('network-request', { request_id: 'D1', url: 'https://dns.resolver.test/dns-query', method: 'POST', request_headers: { 'content-type': 'application/dns-message' } }, 50)];
const dohObs = M.deriveObservations(M.buildCaseModel({ manifest: { case_id: 'CASE-D' }, events: dohEvents, artifacts: [] }), dohEvents);
assert.ok(dohObs.some((o) => o.id === 'doh-resolver-used' && /dns\.resolver\.test/.test(o.title)), 'doh-resolver-used missing');
// A bot gate recorded under an emulation profile names the profile and points at the native one; the native profile gets no such note.
const gateEvents = [ev('did-navigate', { url: lure }, 0), ev('network-request', { request_id: 'G1', url: `${lure}api/fingerprint`, method: 'POST' }, 50)];
const gated = (profile) => M.deriveObservations(M.buildCaseModel({ manifest: { case_id: 'CASE-G', profile }, events: gateEvents, artifacts: [] }), gateEvents).find((o) => o.id === 'bot-gate');
assert.match(gated({ id: 'win11-edge-desktop', label: 'Windows 11 · Edge UA emulation', fidelity: 'emulation' }).detail, /ran with UA emulation \(Windows 11 · Edge UA emulation\).*native profile/);
assert.doesNotMatch(gated({ id: 'native-chromium', label: 'native', fidelity: 'native' }).detail, /UA emulation/);
