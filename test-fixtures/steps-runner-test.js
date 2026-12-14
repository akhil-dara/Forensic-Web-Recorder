'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// The site runner can carry out a list of actions in the recorded tab (FWR_LURE_STEPS) with real input events and log what
// it did, so a case can be compared with what was actually done. A small site on loopback: a long page with a link, a text field, a
// button that changes the page, a paragraph, and a second page.
// Expected: every step is logged as done with its target; the wheel moved the page; the link, Back and a Ctrl+click changed the
// address or opened a tab; and the journal holds the click on the link, the typed text, the keys, the navigation and the popup.
// Loopback only; the typed text is made up.
const assert = require('node:assert'); const http = require('node:http'); const { spawn } = require('node:child_process');
const fs = require('node:fs'); const path = require('node:path'); const zlib = require('node:zlib'); const os = require('node:os');
const { verifyCase } = require('../lib/case-verifier');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const TEXT = 'fwr steps 7q2';
const filler = Array.from({ length: 60 }, (_, i) => '<p>Line ' + (i + 1) + ' of the long page, with enough words in it to be a line of text.</p>').join('');
const PAGE = '<!doctype html><html><head><title>Steps one</title></head><body><h1><span id="ttl">Steps one</span></h1><input id="q" name="q" aria-label="Find" style="width:300px"> <button id="b" type="button">Show more</button> <button id="later" type="button">Scroll later</button><div id="out"></div>'
  + '<p id="para">A paragraph of plain words that can be selected with the pointer.</p>' + filler + '<p><a id="next" href="/two">Go to page two</a> · <a id="other" href="/three">Open page three</a> · <a id="wrap" href="/two"><span id="inner">words inside a link</span></a></p>'
  + '<script>document.getElementById("b").addEventListener("click", function () { document.getElementById("out").textContent = "More was shown"; }); document.getElementById("later").addEventListener("click", function () { setTimeout(function () { window.scrollTo(0, 640); }, 1500); });</script></body></html>';
const page2 = (t) => '<!doctype html><html><head><title>' + t + '</title></head><body><h1>' + t + '</h1><p>Second page.</p></body></html>';
const srv = http.createServer((q, s) => { s.setHeader('content-type', 'text/html'); if (q.url === '/') return s.end(PAGE); if (q.url === '/two') return s.end(page2('Steps two')); if (q.url === '/three') return s.end(page2('Steps three')); s.statusCode = 404; s.end(''); });
srv.listen(0, () => {
  const base = 'http://127.0.0.1:' + srv.address().port; const out = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-steps-'));
  const steps = [{ do: 'click', selector: '#q' }, { do: 'type', text: TEXT }, { do: 'key', key: 'Tab' }, { do: 'click', text: 'Show more' }, { do: 'select', selector: '#para' }, { do: 'scroll', dy: 500 }, { do: 'hover', text: 'Go to page two' },
    { do: 'click', text: 'Open page three', modifiers: ['control'] }, { do: 'tab', index: 0 }, { do: 'click', text: 'Go to page two' }, { do: 'back' }, { do: 'click', selector: '#inner' }, { do: 'back' }, { do: 'click', selector: '#ttl', count: 2 }, { do: 'click', selector: '#para', button: 'right' }, { do: 'key', key: 'Escape' }, { do: 'key', key: 'End', after: 2000 }, { do: 'key', key: 'Home', after: 2000 }, { do: 'click', text: 'Scroll later', after: 4000 }, { do: 'click', text: 'Open page three', button: 'middle', after: 3000 }, { do: 'nothing' }, { do: 'click', text: 'No such thing on the page' }];
  const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'steps-runner', url: base + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_LOAD_MS: '2500', FWR_LURE_STEPS: JSON.stringify(steps), FWR_LURE_OUT: out };
  const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  const timer = setTimeout(() => { child.kill(); }, 240000);
  child.on('exit', async (code) => {
    clearTimeout(timer); srv.close();
    try {
      assert.equal(code, 0, 'the recorder run ended normally:\n' + log.slice(-2000));
      const sum = JSON.parse(fs.readFileSync(path.join(out, 'steps-runner.json'), 'utf8')); const a = sum.actions; assert.equal(a.length, steps.length, 'every step is logged');
      const by = (n) => a[n - 1]; const show = JSON.stringify(a.map((x) => [x.n, x.do, x.ok, x.target && x.target.text, x.url_after, x.tabs_after]));
      assert.ok(a.slice(0, 20).every((x) => x.ok === true), 'the twenty real steps were done: ' + show);
      assert.ok(by(1).target.tag === 'input' && by(1).target.id === 'q'); assert.equal(by(2).length, TEXT.length); assert.ok(by(2).focused && by(2).focused.id === 'q', 'the text went to the field that was clicked');
      assert.equal(by(4).target.text, 'Show more'); assert.ok(by(5).selected_chars > 20, 'the drag selected text: ' + by(5).selected_chars);
      assert.ok(by(6).scroll_y[1] > by(6).scroll_y[0] + 300, 'the wheel moved the page down: ' + JSON.stringify(by(6).scroll_y));
      assert.ok(by(7).target.href.endsWith('/two') && by(7).url_after === base + '/', 'a hover goes nowhere');
      assert.equal(by(8).tabs_after, by(8).tabs_before + 1, 'Ctrl+click opened a tab: ' + show); assert.ok(by(10).url_after.endsWith('/two'), 'the link was followed: ' + show); assert.equal(by(11).url_after, base + '/', 'Back went back: ' + show);
      assert.ok(by(21).ok === false && by(21).note === 'unknown step'); assert.ok(by(22).ok === false && by(22).target === null, 'a thing that is not on the page is logged as not found, and nothing is clicked');
      assert.ok(a.every((x) => /^\d{4}-\d\d-\d\dT/.test(x.utc) && x.utc_done >= x.utc), 'each step has the time it was done');
      const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written'); const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]);
      const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split('\n').filter(Boolean).map(JSON.parse);
      const clicks = ev.filter((e) => e.type === 'click'); assert.ok(clicks.some((e) => /Go to page two/.test(JSON.stringify(e.target || {}))), 'the click on the link is in the journal: ' + JSON.stringify(clicks.map((e) => (e.target || {}).text)).slice(0, 400));
      const inputs = ev.filter((e) => e.type === 'input'); assert.ok(inputs.length && inputs[inputs.length - 1].field && inputs[inputs.length - 1].field.value === TEXT, 'the typed text is in the journal');
      assert.ok(ev.some((e) => e.type === 'keydown' && e.key === 'Tab'), 'the Tab key is in the journal'); assert.ok(ev.some((e) => e.type === 'popup-request' && /\/three$/.test(e.popup_url || '')), 'the tab opened with Ctrl+click is in the journal');
      assert.ok(ev.some((e) => e.type === 'did-navigate' && /\/two$/.test(e.url || '')), 'the navigation is in the journal');
      // A click on words inside a link is journaled with the link, and the report tells each action as what it was
      const inner = clicks.find((e) => /words inside a link/.test(JSON.stringify(e.target || {}))); assert.ok(inner && inner.target.tag === 'SPAN' && inner.target.link && /\/two$/.test(inner.target.link.href), 'the click on the span names the link it is in: ' + JSON.stringify(inner && inner.target));
      const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')); const rep = require('../lib/case-report').renderCaseReport(manifest, ev.map((e) => ({ ...e })), [], { seal: null }).split(/<span class="in-tab">tab [0-9]+<.span>/).join('').replace(/<style[^]*?<.style>/g, '').replace(/<[^>]+>/g, ' ').replace(/[ \t\r\n]+/g, ' ');
      for (const want of ['Analyst clicked a link “words inside a link”, a link to', 'Analyst opened a link in a new tab “Open page three”, with Ctrl held', 'Analyst selected text', 'Analyst double-clicked “Steps one”', 'Analyst opened the context menu on “A paragraph of plain words', 'closed it with Escape', 'Analyst pressed a key Tab in “Find”', 'Analyst went back']) assert.ok(rep.includes(want), 'the report says: ' + want + ' | ' + (rep.match(/Analyst (clicked|opened|dragged|double|pressed)[^.]{0,120}/g) || []).join(' | ').slice(0, 1500));
      assert.ok(!/A page opened a new tab/.test(rep), 'the Ctrl+click tab is not called the page\u2019s'); assert.ok(!/Analyst switched tab/.test(rep), 'a click on the tab already in front is not a switch');
      // What a drag or a double-click selected, what input came before a scroll, and a middle click as an event of its own
      const sels = ev.filter((e) => e.type === 'selection'); const drag = sels.find((e) => e.by === 'pointer' && e.selection_length > 20);
      assert.ok(drag && 'A paragraph of plain words that can be selected with the pointer.'.includes(drag.selection_text) && drag.selection_text.length === drag.selection_length, 'the text a drag selected is journaled: ' + JSON.stringify(sels.map((e) => [e.by, e.selection_length, e.selection_text])).slice(0, 400));
      assert.ok(sels.some((e) => /^(Steps|one)\s?$/.test(e.selection_text)), 'and the word a double-click selected: ' + JSON.stringify(sels.map((e) => e.selection_text)).slice(0, 300));
      const scrolls = ev.filter((e) => e.type === 'scroll'); const before = (k) => scrolls.filter((e) => e.input_before === k);
      assert.ok(before('wheel').length >= 1 && before('wheel').some((e) => e.wheel_delta_y > 0), 'a scroll that followed the wheel says so: ' + JSON.stringify(scrolls.map((e) => [e.y, e.input_before, e.wheel_delta_y])).slice(0, 500));
      assert.ok(before('key').some((e) => e.input_key === 'End') && before('key').some((e) => e.input_key === 'Home'), 'a scroll that followed End or Home names the key: ' + JSON.stringify(before('key').map((e) => [e.y, e.input_key])));
      const own = scrolls.filter((e) => e.y === 640); assert.ok(own.length >= 1 && own.every((e) => !e.input_before), 'a scroll the page made 1.5 s after the click has no input before it: ' + JSON.stringify(own.map((e) => [e.y, e.input_before])));
      const aux = ev.filter((e) => e.type === 'auxclick'); assert.ok(aux.length === 1 && aux[0].button === 1 && aux[0].is_trusted === true && /\/three$/.test(aux[0].target.link.href), 'a middle click is an event of its own, once (a right click is not): ' + JSON.stringify(aux.map((e) => [e.button, e.target && e.target.link])));
      for (const want of ['Analyst selected text', 'Analyst scrolled with the wheel', 'Analyst scrolled with the key End', 'The page scrolled with no input from the analyst', 'Analyst opened a link in a new tab “Open page three”, with the middle button']) assert.ok(rep.includes(want), 'the report says: ' + want + ' | ' + (rep.match(/(Analyst (selected|scrolled)|The page scrolled)[^.]{0,140}/g) || []).join(' | ').slice(0, 1200));
      assert.ok(!/Analyst dragged the pointer “A paragraph/.test(rep), 'a drag that selected text is told as the selection, once');
      const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
      console.log(JSON.stringify({ ok: true, test: 'the site runner carries out a list of actions and logs what it did', steps: a.length, case: m[1] }));
      try { fs.rmSync(out, { recursive: true, force: true }); } catch (_) { /* a temp folder */ }
    } catch (e) { console.error(e && e.stack || e); process.exit(1); }
  });
});
