// The typing hooks look native and stay silent to the page: addEventListener, the input value getter and FormData keep their
// shape (name, length, prototype, toString, descriptors, instanceof, subclassing), a page that patches RegExp, String, Map,
// Math, Reflect or Function.prototype.call sees none of them called by a read, and FormData reports only the fields it
// collects. Values are never in the events.
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
const assert = require('assert'); const { app, BrowserWindow } = require('electron'); const { hookSourceFor } = require('../app/page-hooks');
const PAGE = 'data:text/html,' + encodeURIComponent('<form id=f><input id=p type=password><input name=pw2 type=password disabled><fieldset disabled><input name=pw3 type=password></fieldset><input name=ccnum><input name=cvv><input name=discard_notice><input name=otp_code><input autocomplete=one-time-code name=o2><input name=accnumber><input name=email></form><div id=root></div>');
const SHAPE = `(() => { const d = (o, k) => { const x = Object.getOwnPropertyDescriptor(o, k); return x ? Object.keys(x).map((n) => n + ':' + (typeof x[n] === 'function' ? 'fn' : x[n])).join(',') : 'none'; };
  const f = EventTarget.prototype.addEventListener; const g = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').get; const F = window.FormData; class Sub extends F {} let noNew = ''; try { F(); } catch (e) { noNew = e.constructor.name; }
  const s = (fn) => [fn.name, fn.length, 'prototype' in fn, Function.prototype.toString.call(fn)].join('|');
  return JSON.stringify({ ael: s(f), get: s(g), fd: s(F), fdWin: d(window, 'FormData'), fdCtor: d(F.prototype, 'constructor').replace(/value:fn/, 'value'), ctorSame: F.prototype.constructor === F, inst: new F() instanceof F, sub: new Sub() instanceof F, noNew, valDesc: d(HTMLInputElement.prototype, 'value') }); })()`;
app.whenReady().then(async () => { try {
  const w = new BrowserWindow({ show: false }); await w.loadURL(PAGE); const js = (s) => w.webContents.executeJavaScript(s); const N = 'c'.repeat(32);
  const SWS = '(() => { const S = window.SharedWorker; const d = Object.getOwnPropertyDescriptor(window, "SharedWorker"); return JSON.stringify([typeof S, S && S.name, S && S.length, S && Function.prototype.toString.call(S), S && S.prototype.constructor === S, d && [d.writable, d.enumerable, d.configurable], (() => { try { new S("/w.js"); return "constructed"; } catch (e) { return e && e.name; } })()]); })()'; const swBefore = await js(SWS);
  const before = await js(SHAPE); const st = await js(hookSourceFor(N, {})); const swAfter = await js(SWS); assert.equal(swAfter, swBefore, "SharedWorker keeps its native shape"); assert.equal(st.hooks["shared-worker"], "wrapped"); const after = await js(SHAPE);
  assert.equal(after, before, 'the hooked functions have the native shape'); for (const k of ['key-listener', 'secret-field-read', 'form-data-read']) assert.equal(st.hooks[k], 'wrapped', k);
  const r = await js(`(() => { const ev = []; window.addEventListener('fwr-runtime-event:${N}', (e) => { const d = e.detail; if (d.type === 'secret-field-read' || d.type === 'key-listener-added') ev[ev.length] = d; });
    const f = document.getElementById('f'); for (const el of f.querySelectorAll('input')) el.value = 'Zq81Kt27Lp53';
    const cv = document.createElement('canvas'); cv.width = 8; cv.height = 8; let spy = 0; const P = [[Array.prototype, 'push'], [Array.prototype, 'indexOf'], [String.prototype, 'slice'], [Math, 'round'], [RegExp.prototype, 'test'], [RegExp.prototype, 'exec'], [String.prototype, 'toLowerCase'], [Map.prototype, 'get'], [Map.prototype, 'set'], [Map.prototype, 'has'], [Set.prototype, 'has'], [Set.prototype, 'add'], [Math, 'min'], [Reflect, 'apply'], [Reflect, 'construct'], [Function.prototype, 'call'], [Function.prototype, 'apply'], [Element.prototype, 'matches']];
    const RA = Reflect.apply; const saved = P.map(([o, k]) => o[k]); P.forEach(([o, k], i) => { const orig = saved[i]; o[k] = function () { spy++; return RA(orig, this, arguments); }; });
    let len = 0; try { len = document.getElementById('p').value.length; new FormData(f); document.getElementById('root').addEventListener('keydown', function () {}); matchMedia('(prefers-color-scheme: dark)'); Intl.DateTimeFormat().resolvedOptions(); cv.toDataURL(); cv.getContext('2d').getImageData(0, 0, 1, 1); document.body.getClientRects(); document.fonts.check('12px Arial'); } finally { for (let i = 0; i < P.length; i++) P[i][0][P[i][1]] = saved[i]; }
    return { spy, len, ev: ev.map((d) => ({ t: d.type, k: d.field_kind || d.target_kind, via: d.via, n: d.field_name, l: d.value_length })), raw: JSON.stringify(ev) }; })()`);
  assert.equal(r.len, 12); assert.equal(r.spy, 0, 'no patched native was called by the hooks');
  const fd = r.ev.filter((e) => e.via === 'FormData').map((e) => e.n + ':' + e.k).sort();
  assert.deepEqual(fd, ['ccnum:field named like a card number', 'cvv:field named like a card security code', 'o2:one-time code field', 'otp_code:field named like a one-time code'], 'FormData reports named, enabled fields only: ' + JSON.stringify(fd));
  assert.ok(r.ev.some((e) => e.t === 'secret-field-read' && e.k === 'password field' && e.via === 'value' && e.l === 12), 'a password read through the value property');
  assert.ok(r.ev.some((e) => e.t === 'key-listener-added' && e.k === 'page element'), 'a key listener on a page element');
  assert.ok(!r.raw.includes('Zq81Kt27Lp53'), 'no value in the events');
  // a page that plants setters and getters on Object.prototype must not learn the per-tab nonce (with it, it could forge authenticated hook events)
  const leak = await js(`(() => { const got = []; const keys = ['nonce', 'type', 'caller', 'detail', 'data_type'];
    for (const k of keys) Object.defineProperty(Object.prototype, k, { configurable: true, set(v) { got[got.length] = k + '=' + String(v); }, get() { return undefined; } });
    /* the CustomEvent constructor reads bubbles, cancelable and composed from its init object: a getter there sees that object */
    for (const k of ['bubbles', 'cancelable', 'composed']) { keys.push(k); Object.defineProperty(Object.prototype, k, { configurable: true, get() { try { const d = Object.getOwnPropertyDescriptor(this, 'detail'); if (d && d.value) got[got.length] = k + ' saw ' + JSON.stringify(d.value); } catch (_) { } return undefined; } }); }
    let own = null; window.addEventListener('fwr-runtime-event:${N}', (e) => { const d = e.detail; if (d && Object.prototype.hasOwnProperty.call(d, 'nonce')) own = Object.getOwnPropertyDescriptor(d, 'nonce').value; });
    try { document.getElementById('p').addEventListener('keyup', function leakProbe() {}); } finally { for (const k of keys) delete Object.prototype[k]; }
    return { got, own }; })()`);
  assert.ok(!leak.got.some((x) => x.includes(N)), 'a setter on Object.prototype received the nonce: ' + JSON.stringify(leak.got));
  assert.equal(leak.own, N, 'the event still carries its own nonce: ' + JSON.stringify(leak));
  // the injected script carries a random per-tab name: a stack a page captures inside a hooked call (here sendBeacon reading its
  // address) shows that name, never one that says it is the recorder
  { const w2 = new BrowserWindow({ show: false }); await w2.loadURL('data:text/html,<p>name</p>'); const js2 = (q) => w2.webContents.executeJavaScript(q); await js2(hookSourceFor('d'.repeat(32), { script_name: 'ab12cd34ef.js' }));
    const stack = await js2("(() => { let s = ''; try { navigator.sendBeacon({ toString() { s = new Error().stack; return 'https://x.invalid/'; } }); } catch (_) {} return s; })()");
    assert.ok(/ab12cd34ef[.]js/.test(stack), 'the hook frame carries the per-tab name: ' + stack.slice(0, 300)); assert.ok(!/fwr|recorder|forensic/i.test(stack), 'nothing in the stack names the recorder: ' + stack.slice(0, 300));
    const def = hookSourceFor('d'.repeat(32), { script_name: '../evil.js' }); assert.ok(/sourceURL=fwr-recorder-hooks[.]js/.test(def), 'a name that is not 10 hex characters is not used'); w2.destroy(); }
  // crypto.subtle.encrypt keeps its native shape, returns the page's own result, and reads its input and output through saved
  // getters only: a page that patches then, slice or the typed-array, DataView and CryptoKey getters sees none called by the hook
  { /* Web Crypto needs a secure context: a data: page is not one, a loopback page is */ const srv3 = require('http').createServer((q, res) => { res.setHeader('content-type', 'text/html'); res.end('<p>crypto</p>'); }); await new Promise((r) => srv3.listen(0, '127.0.0.1', r)); const w3 = new BrowserWindow({ show: false }); await w3.loadURL('http://127.0.0.1:' + srv3.address().port + '/'); const js3 = (q) => w3.webContents.executeJavaScript(q);
    const ESHAPE = "(() => { const f = SubtleCrypto.prototype.encrypt; const x = Object.getOwnPropertyDescriptor(SubtleCrypto.prototype, 'encrypt'); return JSON.stringify([f.name, f.length, 'prototype' in f, Function.prototype.toString.call(f), x.writable, x.enumerable, x.configurable]); })()";
    const eBefore = await js3(ESHAPE); const st3 = await js3(hookSourceFor('e'.repeat(32), {})); assert.equal(st3.hooks['web-crypto-encrypt'], 'wrapped'); assert.equal(await js3(ESHAPE), eBefore, 'encrypt keeps its native shape');
    const er = await js3(`(async () => { const got = []; window.addEventListener('fwr-runtime-event:${'e'.repeat(32)}', (e) => { if (e.detail.type === 'crypto-probe') got[got.length] = e.detail; });
      const k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 128 }, true, ['encrypt', 'decrypt']); const iv = new Uint8Array(12); const data = new DataView(new TextEncoder().encode('stealth check text').buffer);
      let spy = 0; const TA = Object.getPrototypeOf(Uint8Array.prototype); const saved = [];
      const patch = (o, key, getter) => { const d = Object.getOwnPropertyDescriptor(o, key); saved[saved.length] = [o, key, d]; if (getter) Object.defineProperty(o, key, { configurable: true, get() { spy++; return d.get.call(this); } }); else Object.defineProperty(o, key, { configurable: true, writable: true, value: function () { spy++; return d.value.apply(this, arguments); } }); };
      patch(Promise.prototype, 'then'); patch(ArrayBuffer.prototype, 'slice'); patch(TA, 'slice'); for (const g of ['buffer', 'byteOffset', 'byteLength']) { patch(TA, g, true); patch(DataView.prototype, g, true); } patch(ArrayBuffer.prototype, 'byteLength', true); patch(CryptoKey.prototype, 'algorithm', true);
      let out; try { out = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, data); await null; await null; } finally { for (const [o, key, d] of saved) Object.defineProperty(o, key, d); }
      const back = new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, k, out));
      return { spy, back, n: got.length, alg: got[0] && got[0].algorithm, inBytes: got[0] && got[0].input_bytes, outBytes: got[0] && got[0].output_bytes, outLen: out.byteLength }; })()`);
    assert.equal(er.back, 'stealth check text', 'the page gets its own result'); assert.equal(er.spy, 0, 'no patched function was called by the encrypt hook: ' + JSON.stringify(er));
    assert.deepEqual([er.n, er.alg, er.inBytes, er.outBytes], [1, 'AES-GCM', 18, er.outLen], 'one probe with the algorithm and sizes: ' + JSON.stringify(er)); w3.destroy(); srv3.close(); }
  // the hooks leave nothing a page can list on window (no marker property or symbol), their ready event carries the status of
  // every hook (so a case says which hooks were wrapped on a page they were installed in at document start), and a second run in
  // the same document (a profile switch runs them again at once) finds the first, wraps nothing twice and hands the page's own
  // functions no nonce, even after the page wrapped toString, dispatchEvent, addEventListener and the Object reflection functions
  { const w4 = new BrowserWindow({ show: false }); await w4.loadURL(PAGE); const js4 = (q) => w4.webContents.executeJavaScript(q); const N4 = 'f'.repeat(32);
    await js4(`window.__ready = []; window.__keys = 0; addEventListener('fwr-runtime-event:${N4}', (e) => { if (e.detail.type === 'main-world-hooks-ready') __ready.push(e.detail); if (e.detail.type === 'key-listener-added') __keys += 1; }); 1`);
    const KEYS = '(() => JSON.stringify([...Object.getOwnPropertyNames(window), ...Object.getOwnPropertySymbols(window).map(String)].sort()))()';
    const k0 = JSON.parse(await js4(KEYS)); const st4 = await js4(hookSourceFor(N4, {})); const k1 = JSON.parse(await js4(KEYS)); const added = k1.filter((k) => !k0.includes(k));
    assert.deepEqual(added, [], 'the hooks add nothing a page can list on window: ' + JSON.stringify(added));
    const rd = JSON.parse(await js4('JSON.stringify(__ready)')); assert.equal(rd.length, 1, 'one ready event');
    assert.deepEqual(rd[0].hooks, st4.hooks, 'the ready event carries the status of every hook'); assert.equal(rd[0].hooked, st4.hooked); assert.ok(Object.keys(rd[0].hooks).length > 20, 'many hooks named');
    await js4(`(() => { const seen = []; const RA = Reflect.apply; const show = (v) => { try { return typeof v === 'symbol' ? v.description : typeof v === 'object' && v ? JSON.stringify(v) + ' ' + String(v.type || '') : String(v); } catch (_) { return '?'; } };
      let busy = false; const wrap = (o, k) => { const orig = o[k]; o[k] = function () { if (!busy) { busy = true; try { let s = show(this); for (let i = 0; i < arguments.length; i++) s += ' ' + show(arguments[i]); seen[seen.length] = s; } finally { busy = false; } } return RA(orig, this, arguments); }; };
      wrap(Function.prototype, 'toString'); wrap(Function.prototype, 'call'); wrap(EventTarget.prototype, 'dispatchEvent'); wrap(EventTarget.prototype, 'addEventListener'); wrap(Object, 'getOwnPropertyDescriptor'); wrap(Object, 'defineProperty'); wrap(Object, 'getOwnPropertySymbols'); window.__seen = seen; return 1; })()`);
    const st5 = await js4(hookSourceFor(N4, {})); assert.equal(st5.already_installed, true, 'a second run in the same document finds the first: ' + JSON.stringify(st5).slice(0, 200));
    const seen = JSON.parse(await js4('JSON.stringify(__seen)')); assert.ok(!seen.some((x) => x.includes(N4)), 'no page function saw the nonce: ' + JSON.stringify(seen.filter((x) => x.includes(N4))).slice(0, 300));
    await js4("document.getElementById('p').addEventListener('keydown', function () {}); 1"); await new Promise((res) => setTimeout(res, 1500));
    assert.equal(await js4('__keys'), 1, 'one key-listener event for one listener: nothing was wrapped twice'); assert.equal(JSON.parse(await js4('JSON.stringify(__ready)')).length, 1, 'the second run reports no second install');
    assert.deepEqual(JSON.parse(await js4(KEYS)).filter((k) => !k0.includes(k)).filter((k) => k !== '__seen'), [], 'still nothing added after the second run'); w4.destroy(); }
  console.log(JSON.stringify({ ok: true, test: 'hook stealth', events: r.ev.length }));
} catch (e) { console.error(e); process.exitCode = 1; } app.exit(process.exitCode || 0); });
