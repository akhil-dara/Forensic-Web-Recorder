'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// The site runner driven one step at a time (FWR_LURE_STEP_DIR), by whoever is looking at the page. Before each step the
// runner writes the page's state (text, visible fields and things to click, each with a ref) and a picture of the tab; a step names its
// target by ref. Here a small driver plays the part: on a made-up sign-in page (loopback) it types a decoy address and password into the
// fields it finds by their labels, presses the button, then on the next page is asked for a card number, which the runner refuses to type.
// Expected: each state lists the fields and the button; the steps land; the form's POST carries the decoy address; the runner refuses a
// number that could be a payment card; done.json names the case; the case verifies. Loopback only; every value is made up.
const assert = require('node:assert'); const http = require('node:http'); const { spawn } = require('node:child_process');
const fs = require('node:fs'); const path = require('node:path'); const zlib = require('node:zlib'); const os = require('node:os');
const { verifyCase } = require('../lib/case-verifier');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const EMAIL = 'fwr.decoy.7q2@example.com'; const PASS = 'Fwr-Decoy-7q2!x';
const SIGN = '<!doctype html><html><head><title>Sign in to continue</title></head><body><h1>Sign in to continue</h1><form method="post" action="/login"><label for="e">Email address</label> <input id="e" name="email" type="email"><br><label for="p">Password</label> <input id="p" name="password" type="password"><br><button type="submit">Sign in</button></form><p><a href="/help">Need help?</a></p></body></html>';
const CARD = '<!doctype html><html><head><title>Verify your card</title></head><body><h1>Verify your card</h1><form method="post" action="/card"><label for="c">Card number</label> <input id="c" name="card" type="text" inputmode="numeric"><button type="submit">Continue</button></form><div style="position:relative;width:300px;height:30px"><input id="cov" name="covered" type="text" aria-label="Covered name"><div style="position:absolute;left:0;top:0;right:0;bottom:0"></div></div><button id="chk" type="button" onclick="alert(\'Incorrect code\')">Check code</button></body></html>';
const posts = [];
const srv = http.createServer((q, s) => { s.setHeader('content-type', 'text/html'); if (q.method === 'POST') { let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => { posts.push(q.url + ' ' + b); s.end(q.url === '/login' ? CARD : '<p>Thank you</p>'); }); return; } if (q.url === '/') return setTimeout(() => s.end(SIGN), 4000); /* slower than the runner's load wait: the first state must still be of the loaded page (a state was once written of a page with no content yet) */ s.end('<p>Help</p>'); });
const waitFile = (f, ms) => new Promise((resolve) => { const t0 = Date.now(); const tick = () => { if (fs.existsSync(f)) return setTimeout(() => resolve(true), 200); if (Date.now() - t0 > ms) return resolve(false); setTimeout(tick, 250); }; tick(); });
srv.listen(0, async () => {
  const base = 'http://127.0.0.1:' + srv.address().port; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-stepdir-')); const out = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-stepout-'));
  const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'step-dir', url: base + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_LOAD_MS: '2500', FWR_LURE_STEP_DIR: dir, FWR_LURE_STEP_WAIT_MS: '60000', FWR_LURE_OUT: out, FWR_LURE_DOWNLOADS: 'block' }; delete env.FWR_LURE_STEPS;
  const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  const timer = setTimeout(() => { child.kill(); }, 240000); const states = [];
  const driver = (async () => { // the part of whoever looks at the page: read the state, answer with one step
    const state = async (n) => { assert.ok(await waitFile(path.join(dir, 'state-' + n + '.json'), 60000), 'state ' + n + ' was written: ' + log.slice(-600)); const st = JSON.parse(fs.readFileSync(path.join(dir, 'state-' + n + '.json'), 'utf8')); states.push(st); return st; };
    const answer = (n, step) => fs.writeFileSync(path.join(dir, 'step-' + n + '.json'), JSON.stringify(step)); const main = (st) => st.frames.find((f) => f.main);
    let st = await state(1); const f1 = main(st); const email = f1.fields.find((f) => /email/i.test(f.label)); const pass = f1.fields.find((f) => f.type === 'password'); const btn = f1.clickables.find((c) => c.tag === 'button' && /sign in/i.test(c.text));
    assert.ok(email && pass && btn && /^f\d+@0$/.test(email.ref) && /^c\d+@0$/.test(btn.ref), 'the first state lists the two fields and the button with refs: ' + JSON.stringify([f1.fields, f1.clickables]).slice(0, 600)); assert.ok(/Sign in to continue/.test(f1.text) && st.shot && fs.statSync(path.join(dir, st.shot)).size > 2000, 'with the page text and a picture');
    answer(1, { do: 'type', ref: email.ref, text: EMAIL }); st = await state(2); assert.ok(st.last_step.ok === true && main(st).fields.find((f) => /email/i.test(f.label)).filled === EMAIL.length, 'the address was typed: ' + JSON.stringify(st.last_step));
    answer(2, { do: 'type', ref: pass.ref, text: PASS }); st = await state(3); assert.equal(st.last_step.ok, true); assert.equal(main(st).fields.find((f) => f.type === 'password').filled, undefined, 'the state never reads a password field');
    answer(3, { do: 'click', ref: btn.ref }); st = await state(4); assert.ok(/Verify your card/.test(st.title) && /\/login$/.test(st.url), 'the button was pressed and the next page is described: ' + JSON.stringify([st.url, st.title, st.last_step]));
    const card = main(st).fields.find((f) => /card/i.test(f.label)); answer(4, { do: 'type', ref: card.ref, text: '4111 1111 1111 1111' }); st = await state(5); assert.ok(st.last_step.ok === false && /payment card/.test(st.last_step.note || ''), 'a card number is refused: ' + JSON.stringify(st.last_step)); assert.equal(main(st).fields.find((f) => /card/i.test(f.label)).filled, 0);
    answer(5, { do: 'click', ref: 'c99@0' }); st = await state(6); assert.ok(st.last_step.ok === false, 'a ref that is not on the page is not clicked');
    // a field that does not take focus (here: under a cover, as a field of a box still sliding in is): nothing is typed, and the step says so.
    // On a real kit the keys of such a step went to the page, outside the field, and the step was reported as done.
    const cov = main(st).fields.find((f) => /covered/i.test(f.label)); assert.ok(cov, 'the covered field is listed'); answer(6, { do: 'type', ref: cov.ref, text: 'zzzz' }); st = await state(7); assert.ok(st.last_step.ok === false && /did not take focus/.test(st.last_step.note || ''), 'a field that did not take focus is not typed into: ' + JSON.stringify(st.last_step));
    // a dialog the page opens holds the page: the state shows it with its words, and a dialog step answers it
    const chk = main(st).clickables.find((c) => /check code/i.test(c.text)); answer(7, { do: 'click', ref: chk.ref }); st = await state(8); assert.ok(st.dialog && st.dialog.type === 'alert' && st.dialog.message === 'Incorrect code' && st.frames.length === 0, 'the state shows the open dialog: ' + JSON.stringify([st.dialog, st.frames.length]));
    answer(8, { do: 'dialog', accept: true }); st = await state(9); assert.ok(st.dialog === null && st.last_step.ok === true && st.last_step.dialog && st.last_step.dialog.message === 'Incorrect code' && main(st), 'the dialog step closed it and the page can be read again: ' + JSON.stringify(st.last_step)); answer(9, { do: 'finish' });
  })().catch((e) => { console.error(e && e.stack || e); child.kill(); process.exit(1); });
  child.on('exit', async (code) => {
    clearTimeout(timer); srv.close();
    try {
      await driver; assert.equal(code, 0, 'the recorder run ended normally:\n' + log.slice(-2000));
      const done = JSON.parse(fs.readFileSync(path.join(dir, 'done.json'), 'utf8')); assert.ok(done.ok === true && /^CASE-/.test(done.case_id) && done.steps === 8, 'done.json names the case: ' + JSON.stringify(done));
      assert.ok(posts.some((p) => p.startsWith('/login ') && p.includes(encodeURIComponent(EMAIL))), 'the form was sent with the decoy address: ' + JSON.stringify(posts)); assert.ok(!posts.some((p) => /4111/.test(p)), 'and no card number went anywhere');
      const cdir = path.join(root, 'test-artifacts', 'live-cases', done.case_id); const ev = zlib.gunzipSync(fs.readFileSync(path.join(cdir, 'events.ndjson.gz'))).toString().split('\n').filter(Boolean).map(JSON.parse);
      assert.ok(ev.some((e) => e.type === 'input' && e.field && e.field.value === EMAIL), 'the typed address is in the journal'); assert.ok(!JSON.stringify(ev.filter((e) => e.type === 'input' || e.type === 'keydown')).includes(PASS), 'the password is not (the field is sensitive)');
      assert.equal(ev.filter((e) => e.type === 'keydown' && e.key === 'z').length, 0, 'no key of the step that found no focus was pressed'); assert.ok(ev.some((e) => e.type === 'click' && e.is_trusted === true && /Sign in/.test(JSON.stringify(e.target || {}))), 'the press on the button is a trusted click in the journal');
      const closed = ev.filter((e) => e.type === 'javascript-dialog-closed-by-recorder'); assert.ok(closed.length === 1 && closed[0].by === 'analyst' && closed[0].accepted === true && closed[0].dialog_type === 'alert', 'the journal says who closed the dialog: ' + JSON.stringify(closed.map((e) => [e.by, e.accepted, e.at])));
      const v = await verifyCase(cdir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
      console.log(JSON.stringify({ ok: true, test: 'the site runner driven one step at a time from page states', states: states.length, case: done.case_id }));
      for (const d of [dir, out]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) { /* a temp folder */ } }
    } catch (e) { console.error(e && e.stack || e); process.exit(1); }
  });
});
