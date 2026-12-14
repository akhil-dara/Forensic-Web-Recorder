'use strict';
// app/snapshot-scrub.js: the value attribute of a sensitive text-entry input is emptied in a DOM snapshot's copy; ordinary
// inputs, hidden inputs, other tags and attribute text that merely looks like a tag keep theirs.
const assert = require('node:assert'); const { scrubSensitiveValues } = require('../app/snapshot-scrub');
const Q = String.fromCharCode(39);
const html = '<html><body><form>' +
  '<input type="password" name="pw" value="Hunter2-secret">' +
  '<input name="q" value="shoes">' +
  '<input type=hidden name=csrf_token value=abc123>' +
  '<INPUT id="otp-1" value="4">' +
  '<input name="c" autocomplete="one-time-code" value="7">' +
  '<input aria-label="Card number" value=' + Q + '4539 0000' + Q + '>' +
  '<inputx value="keep">' +
  '<input type="email" name="user" value="a@b.c" data-x="a>b">' +
  '<input type="checkbox" name="remember-password" value="on">' +
  '<input data-note="<input type=password value=x>" name="note" value="plain">' +
  '<input name=pin value=1234>' +
  '</form></body></html>';
const r = scrubSensitiveValues(html);
assert.equal(r.withheld, 5, r.html);
for (const gone of ['Hunter2-secret', 'value="4"', 'value="7"', '4539 0000', 'value=1234']) assert.ok(!r.html.includes(gone), gone + ' is emptied');
for (const kept of ['value="shoes"', 'value=abc123', '<inputx value="keep">', 'value="a@b.c" data-x="a>b"', 'name="remember-password" value="on"', 'name="note" value="plain"']) assert.ok(r.html.includes(kept), kept + ' is kept');
assert.equal(r.html.length, html.length - 'Hunter2-secret'.length - 1 - 1 - '4539 0000'.length - 4, 'only the values were taken out');
assert.deepEqual(scrubSensitiveValues('<p>no inputs</p>'), { html: '<p>no inputs</p>', withheld: 0, typed_withheld: 0 });
assert.equal(scrubSensitiveValues('<input type="password" value="">').withheld, 0, 'an empty value is left as it is');
assert.equal(scrubSensitiveValues('<input type="password" value="unterminated').withheld, 0, 'a cut-off tag is left as it is');
// edge cases of the scrubber
{ const I = String.fromCharCode(0x130); // a capital I with a dot: its lower case is two characters, so positions in a lower-cased copy drift
  const h = '<p>' + I + I + I + '</p><input type="hidden" name="csrf_token" value="tok-keep"><input type="password" name="pw" value="Secret-9"><input name="q" value="shoes">';
  const r1 = scrubSensitiveValues(h); assert.equal(r1.withheld, 1); assert.ok(!r1.html.includes('Secret-9') && r1.html.includes('value="tok-keep"') && r1.html.includes('value="shoes"'), r1.html); }
{ const code = '<script>var t = \'<input type="password" value="in-code">\';</script><!-- <input type="password" value="in-comment"> --><style>a::after{content:\'<input type=password value=in-style>\'}</style><textarea><input type="password" value="in-textarea"></textarea><input type="password" value="real-one">';
  const r2 = scrubSensitiveValues(code); assert.equal(r2.withheld, 1, r2.html); for (const k of ['in-code', 'in-comment', 'in-style', 'in-textarea']) assert.ok(r2.html.includes(k), k + ' (page code or text) is kept'); assert.ok(!r2.html.includes('real-one')); }
{ const r3 = scrubSensitiveValues('<input type="numeric" name="otp" value="482913"><input aria-label="Account&nbsp;number" value="12345678"><input name="mfaCode" value="111222"><input name="ccnum" value="4539000000000000"><input name="cc_csc" value="123"><input name="oneTimePasscode" value="9876"><input name="success" value="keep-me">');
  assert.equal(r3.withheld, 6, r3.html); assert.ok(r3.html.includes('value="keep-me"')); }
{ const typed = 'Hunter2&"x'; const r4 = scrubSensitiveValues('<input type="text" name="pw" value="Hunter2&amp;&quot;x"><div data-mirror="Hunter2&amp;&quot;x" title="Hunter2 and more">Hunter2 in text</div><input name="note" value="tiny">', [typed, 'tin']);
  assert.equal(r4.withheld, 0); assert.equal(r4.typed_withheld, 2, r4.html); assert.ok(!r4.html.includes('Hunter2&amp;&quot;x') && r4.html.includes('title="Hunter2 and more"') && r4.html.includes('Hunter2 in text') && r4.html.includes('value="tiny"'), 'only attributes that are the typed value, whole: ' + r4.html); }
{ const big = '<div class="x">text</div>'.repeat(400000) + '<input type="password" value="tail-secret">'; const t = Date.now(); const r5 = scrubSensitiveValues(big, ['Some-typed-value']); assert.equal(r5.withheld, 1); assert.ok(Date.now() - t < 5000, 'a 10 MB page is read in seconds: ' + (Date.now() - t) + ' ms'); }
{ const r6 = scrubSensitiveValues('<input type="tel" maxlength="1" name="d1" value="4"><input maxlength="1" value="8"><input maxlength="10" name="n" value="keep"><input type="checkbox" maxlength="1" value="y">'); assert.equal(r6.withheld, 2, 'one-character boxes are emptied: ' + r6.html); assert.ok(r6.html.includes('value="keep"') && r6.html.includes('value="y"')); }
{ const r7 = scrubSensitiveValues('<div id="show">482913</div><p>code 482913 sent</p><span>4829</span>', ['482913']); assert.equal(r7.typed_withheld, 1, 'an element whose whole text is a typed value is emptied: ' + r7.html); assert.ok(r7.html.includes('<div id="show"></div>') && r7.html.includes('code 482913 sent') && r7.html.includes('<span>4829</span>')); }
{ const r8 = scrubSensitiveValues('<div id="sciInPut">&nbsp;482913</div><td> 482913 </td><p>482913 and more</p>', ['482913']); assert.equal(r8.typed_withheld, 2, 'with spaces or &nbsp; around it (calculator.net): ' + r8.html); assert.ok(r8.html.includes('482913 and more')); }
// one rule in three places: the preload, this scrub, and the names the page hook calls card and one-time-code fields
{ const fs = require('fs'); const path = require('path'); const pre = fs.readFileSync(path.join(__dirname, '..', 'app', 'page-preload.js'), 'utf8'); const { SENSITIVE } = require('../app/snapshot-scrub');
  assert.ok(pre.includes('const SENSITIVE_RULE = ' + String(SENSITIVE) + ';'), 'the preload uses the same rule as the scrub');
  for (const name of ['password', 'otp1', 'pin', 'cvv', 'card-number', 'ccnum', 'cc_number', 'ccNumber'.toLowerCase(), 'csc', 'cc_csc', 'mfacode', 'mfa_code', '2fa-code', 'one_time_code', 'onetimecode', 'onetimepasscode', 'one-time-code']) assert.ok(SENSITIVE.test(name), name + ' is sensitive');
  for (const name of ['q', 'search', 'email', 'username', 'city', 'success', 'access', 'description']) assert.ok(!SENSITIVE.test(name), name + ' is not'); }
console.log(JSON.stringify({ ok: true, test: 'DOM snapshot scrub of sensitive input values' }));
// Words of the rule that matched inside other words, and a search box that says autocomplete="new-password". Search boxes
// named or labelled "keyword" (homedepot.com, wayfair.com, macys.com, sephora.com, nordstrom.com, walgreens.com, aliexpress.com,
// magicbricks.com) matched "key"; "Search privately" (startpage.com) matched "private"; and zillow.com's search box sets
// autocomplete="new-password", as many pages do to keep the browser from offering saved values. Each was treated as a password
// field: its text withheld from the journal and reported as a secret when its own site's suggestions got it.
{ const { SENSITIVE, sensitiveDescriptor } = require('../app/snapshot-scrub');
  for (const name of ['key', 'api_key', 'apikey', 'api key', 'secret-key', 'secretkey', 'private key', 'private_key', 'privatekey', 'passkey', 'license key', 'recovery_key', 'key1', 'accesskey', 'encryption-key']) assert.ok(SENSITIVE.test(name), name + ' is sensitive');
  for (const name of ['keyword', 'keywords', 'search keyword typeahead-search-field-input', 'text  ntt-placeholder  search by keyword or item number', 'you can type an item name or keyword to search.', 'search privately', 'keyboard', 'monkey', 'turkey', 'private']) assert.ok(!SENSITIVE.test(name), name + ' is not');
  const d = (a) => sensitiveDescriptor((k) => a[k] || ''); const sens = (a) => a.type === 'password' || SENSITIVE.test(d(a));
  assert.ok(!sens({ type: 'text', role: 'combobox', autocomplete: 'new-password', 'aria-label': 'Search', placeholder: 'Enter an address, neighborhood, city, or ZIP code', enterkeyhint: 'search' }), 'a search box that says new-password to stop autofill is not a password field');
  assert.ok(!sens({ type: 'search', name: 'q', autocomplete: 'new-password' })); assert.ok(!sens({ type: 'text', role: 'searchbox', autocomplete: 'New-Password ' }));
  assert.ok(sens({ type: 'text', name: 'pw2', autocomplete: 'new-password' }), 'new-password on a field that is not a search box still counts');
  assert.ok(sens({ type: 'password', role: 'combobox', autocomplete: 'new-password' }), 'a password field is one whatever else it says');
  assert.ok(sens({ type: 'text', role: 'searchbox', name: 'password' }), 'a search box named password is still sensitive: only its autocomplete value is set aside');
  assert.ok(sens({ type: 'search', autocomplete: 'current-password' }), 'only new-password is set aside');
  const r9 = scrubSensitiveValues('<input type="search" name="keyword" value="shoes-typed"><input type="text" role="combobox" autocomplete="new-password" aria-label="Search" value="an address typed"><input type="text" autocomplete="new-password" name="f2" value="x-secret"><input type="password" role="combobox" autocomplete="new-password" value="real-pw"><input name="api_key" value="k-123456">');
  assert.equal(r9.withheld, 3, r9.html); assert.ok(r9.html.includes('value="shoes-typed"') && r9.html.includes('value="an address typed"') && !r9.html.includes('x-secret') && !r9.html.includes('real-pw') && !r9.html.includes('k-123456'), r9.html);
  const pre = require('fs').readFileSync(require('path').join(__dirname, '..', 'app', 'page-preload.js'), 'utf8'); const hook = require('fs').readFileSync(require('path').join(__dirname, '..', 'app', 'page-hooks.js'), 'utf8'); const rule = "/^(searchbox|combobox)$/";
  assert.ok(pre.includes(rule) && hook.includes(rule), 'the preload and the page hook set a search box\'s new-password aside the same way'); }
console.log('snapshot-scrub: words inside other words, and search boxes, ok');
// Every text-entry input of every saved snapshot (1,613 different fields) went through the rule. One more search box was a
// "sensitive field": the consent dialog's "Cookie list search" box, on 35 sites, by the word cookie in its label. In a label or a
// placeholder (words for a reader) cookie no longer counts; in a name, an id or an autocomplete value it does. And a field's journal
// entry now says why it is sensitive (sensitiveBy: the attribute and the words that matched; never anything typed).
{ const { SENSITIVE, sensitiveDescriptor, sensitiveBy } = require('../app/snapshot-scrub'); const d = (a) => sensitiveDescriptor((k) => a[k] || ''); const sens = (a) => a.type === 'password' || SENSITIVE.test(d(a)); const by = (a) => sensitiveBy((k) => a[k] || '');
  assert.ok(!sens({ type: 'text', name: 'vendor-search-handler', id: 'vendor-search-handler', placeholder: 'Search…', 'aria-label': 'Cookie list search' }), 'the consent dialog\'s search box is an ordinary field');
  assert.ok(!sens({ type: 'text', placeholder: 'Search cookies' })); assert.ok(sens({ type: 'text', name: 'cookie' })); assert.ok(sens({ type: 'text', id: 'session_cookie' })); assert.ok(sens({ type: 'text', 'aria-label': 'Cookie list search', name: 'otp' }), 'another word still counts');
  assert.equal(by({ type: 'password', name: 'pw' }), 'type: password'); assert.equal(by({ type: 'text', name: 'api_key' }), 'name: key'); assert.equal(by({ type: 'text', id: 'otp-verification' }), 'id: otp'); assert.equal(by({ type: 'tel', placeholder: 'Enter the CVV on the back' }), 'placeholder: cvv');
  assert.equal(by({ type: 'text', autocomplete: 'one-time-code' }), 'autocomplete: one-time-code'); assert.equal(by({ type: 'text', 'aria-label': 'Please enter your pin code' }), 'aria-label: pin'); assert.equal(by({ type: 'text', name: 'account', id: 'number' }), 'several attributes together: account number');
  assert.equal(by({ type: 'search', name: 'keyword' }), null, 'a field that is not sensitive has no reason'); assert.equal(by({ type: 'text', role: 'combobox', autocomplete: 'new-password' }), null);
  assert.equal(by({ type: 'text', name: 'x'.repeat(30) + 'secret' + 'y'.repeat(60) }), 'name: secret', 'only the words that matched, not the attribute');
  const pre = require('fs').readFileSync(require('path').join(__dirname, '..', 'app', 'page-preload.js'), 'utf8'); assert.ok(pre.includes('const SENSITIVE_RULE = ' + String(SENSITIVE) + ';'), 'the preload holds the same rule'); assert.ok(pre.includes("replace(/cookies?/g, ' ')") && require('fs').readFileSync(require('path').join(__dirname, '..', 'app', 'page-hooks.js'), 'utf8').includes("replace(/cookies?/g,' ')"), 'and the preload and the page hook leave cookie out of labels the same way'); }
console.log('snapshot-scrub: cookie in a label, and why a field is sensitive, ok');
