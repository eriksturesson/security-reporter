const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

test('PDF renderer permits only the encoded report URL and no scripts or sensitive URL logs', async () => {
  const input = path.resolve('synthetic report #1.html');
  const reportUrl = pathToFileURL(input).href;
  const output = path.resolve('synthetic.pdf');
  const requests = [reportUrl, 'file:///synthetic-private-marker.txt', 'https://example.invalid/?token=synthetic-query-marker', 'data:text/html,synthetic', 'file:///another.html'];
  const decisions = [];
  const logs = [];
  let handler, jsEnabled, cspBypass, interception, navigated, pdf, closed;
  const page = {
    setJavaScriptEnabled: async (value) => { jsEnabled = value; },
    setBypassCSP: async (value) => { cspBypass = value; },
    setRequestInterception: async (value) => { interception = value; },
    on: (event, fn) => { assert.equal(event, 'request'); handler = fn; },
    goto: async (url) => {
      navigated = url;
      for (const requestUrl of requests) {
        handler({ url: () => requestUrl, continue: () => decisions.push('allow'), abort: () => decisions.push('block') });
      }
    },
    pdf: async (options) => { pdf = options; },
  };
  const originalLoad = Module._load;
  const originalLog = console.log;
  Module._load = function (id, ...args) {
    if (id === 'puppeteer') return { launch: async () => ({ newPage: async () => page, close: async () => { closed = true; } }) };
    return originalLoad.call(this, id, ...args);
  };
  console.log = (...args) => logs.push(args.join(' '));
  try {
    const { savePdfFromHtml } = require('../dist/core/pdf-reporter.js');
    assert.equal(await savePdfFromHtml(input, output), output);
  } finally {
    Module._load = originalLoad;
    console.log = originalLog;
  }
  assert.deepEqual(decisions, ['allow', 'block', 'block', 'block', 'block']);
  assert.equal(navigated, reportUrl);
  assert.equal(jsEnabled, false);
  assert.equal(cspBypass, false);
  assert.equal(interception, true);
  assert.equal(pdf.path, output);
  assert.equal(closed, true);
  assert.doesNotMatch(logs.join('\n'), /synthetic-private-marker|synthetic-query-marker/);
});
