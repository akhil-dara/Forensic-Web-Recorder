'use strict';
// A synthetic case for the typing traces (lib/sample-case.js): a key logger that sends each key in its own socket frame, one that sends the text in three
// pieces, and an e-mail field sent while it is typed. Used by the viewer smoke test.
const { baseTrace } = require('../lib/sample-case');
const t = baseTrace();
module.exports = { traceEvents: t.events, traceManifest: t.manifest };
