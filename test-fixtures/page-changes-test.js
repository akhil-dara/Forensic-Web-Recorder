'use strict';
// What changed between two versions of a page, read when the viewer is built. A ClickFix kit's loader removes its own script,
// changes the heading and draws a check box in a closed shadow root; a snapshot of that keeps the box as <template shadowrootmode>.
const assert = require('node:assert'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const { compare, parts, viewerPageChanges } = require('../lib/page-changes');

const before = '<!doctype html><html><head><title>Shop</title></head><body><h1>Welcome to the shop</h1><p>Chairs &amp; tables</p><script id="loader">var x=1;</script><script src="https://kit.example/l.js"></script></body></html>';
const after = '<html><head><title>Shop</title></head><body><h1>One more step</h1><p>Chairs &amp; tables</p><div id="host"><template shadowrootmode="closed"><div class="box"><b>Verify you are human</b><p>Press <kbd>Win</kbd> + <kbd>R</kbd>, then Ctrl + V</p></div></template></div><script src="https://kit.example/l.js"></script><iframe src="https://kit.example/f.html"></iframe></body></html>';
const c = compare(before, after); const has = (ch, k, w) => c.rows.some((r) => r.change === ch && r.kind === k && w.test(r.what));
assert.ok(has('appeared', 'text', /^One more step$/) && has('went away', 'text', /^Welcome to the shop$/), 'the heading changed: ' + JSON.stringify(c.rows));
assert.ok(has('appeared', 'text', /^Verify you are human$/) && has('appeared', 'text', /^Press Win \+ R , then Ctrl \+ V$|^Press Win \+ R, then Ctrl \+ V$/), 'the box text, read from the closed shadow root, words split by inline tags together: ' + JSON.stringify(c.rows));
assert.ok(!c.rows.some((r) => /Chairs/.test(r.what)), 'unchanged text is not listed');
assert.ok(has('went away', 'script', /^script#loader inline 8 chars$/) && !c.rows.some((r) => /kit\.example\/l\.js/.test(r.what)), 'the removed inline script, not the one kept: ' + JSON.stringify(c.rows));
assert.ok(has('appeared', 'shadow root', /^shadow root \(closed\) in div#host$/) && has('appeared', 'frame', /^iframe https:\/\/kit\.example\/f\.html$/) && has('appeared', 'element', /^div\.box$/), 'the shadow root, the frame and the box: ' + JSON.stringify(c.rows));
assert.equal(c.rows[0].kind, 'text', 'text comes first');
assert.deepEqual(c.totals, { text_appeared: 3, text_went: 1, elements_added: c.totals.elements_added, elements_removed: 1 });
// nothing runs: a script's text and an event handler are not read as page text
const p = parts('<body><div onclick="alert(1)">ok here</div><script>document.write("<p>injected</p>")</script></body>'); assert.ok(p.texts.has('ok here') && ![...p.texts.keys()].some((k) => /injected|alert/.test(k)));
// an unclosed <p> is closed by the next one: both paragraphs are read on their own
{ const q = parts('<body><p>first para<p>second para<ul><li>one<li>two</ul></body>'); assert.ok(['first para', 'second para', 'one', 'two'].every((t) => q.texts.has(t)), JSON.stringify([...q.texts.keys()])); }
// identical pages: no rows
assert.equal(compare(before, before).rows.length, 0);
// built from a case's files: a snapshot is compared with the snapshot before it of the same address and with the served HTML
{ const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-page-changes-')); fs.mkdirSync(path.join(dir, 'artifacts')); const put = (n, t) => { fs.writeFileSync(path.join(dir, 'artifacts', n), t); return 'artifacts/' + n; };
  const arts = [{ artifact_id: 'A1', kind: 'response-body', mime: 'text/html', path: put('a1.body', before), sha256: 'a1', created_utc: '2026-12-13T05:00:00.000Z', source_url: 'https://shop.example/#x', tab_id: 'T1' },
    { artifact_id: 'A2', kind: 'dom', mime: 'text/html', path: put('a2.html.txt', before), sha256: 'a2', created_utc: '2026-12-13T05:00:01.000Z', page_url: 'https://shop.example/', reason: 'load', tab_id: 'T1' },
    { artifact_id: 'A3', kind: 'dom', mime: 'text/html', path: put('a3.html.txt', after), sha256: 'a3', created_utc: '2026-12-13T05:00:03.000Z', page_url: 'https://shop.example/', reason: 'lure-text-shown', tab_id: 'T1' },
    { artifact_id: 'A4', kind: 'dom', mime: 'text/html', path: put('a4.html.txt', after), sha256: 'a4', created_utc: '2026-12-13T05:00:04.000Z', page_url: 'https://other.example/', reason: 'load', tab_id: 'T2' }];
  const v = viewerPageChanges(arts, dir); assert.deepEqual(Object.keys(v).sort(), ['A2', 'A3'], 'snapshots with an earlier version on their tab: ' + JSON.stringify(Object.keys(v)));
  assert.deepEqual(v.A3.map((x) => [x.base, x.base_kind]), [['A2', 'snapshot'], ['A1', 'served']]); assert.ok(v.A3[0].rows.some((r) => r.what === 'Verify you are human'));
  assert.deepEqual(v.A2.map((x) => [x.base, x.base_kind, x.rows.length]), [['A1', 'served', 0]], 'the load snapshot against the served HTML: the same here');
  const tight = viewerPageChanges(arts, dir, null, 10); assert.ok(Object.values(tight).flat().some((x) => /budget/.test(x.omitted || '')), 'a budget leaves comparisons out and says so'); }
console.log('page-changes ok');
