const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { existsSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { savePdfFromHtml } = require('../dist/core/pdf-reporter.js');

test('real browser renders a synthetic PDF without external resource requests', { timeout: 60000 }, async () => {
  assert.notEqual(process.env.DOCKER_CONTAINER, 'true', 'sandbox must remain enabled');
  assert.equal(existsSync('/.dockerenv'), false, 'run on a sandbox-capable host');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'sr-pdf-smoke-'));
  let hits = 0;
  const server = http.createServer((_request, response) => {
    hits++;
    response.writeHead(200, { 'Content-Type': 'text/plain' });
    response.end('synthetic resource');
  });
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const htmlPath = path.join(directory, 'synthetic report #1.html');
    const pdfPath = path.join(directory, 'synthetic.pdf');
    await fs.writeFile(htmlPath, `<!doctype html><html><head><meta charset="utf-8"><style>h1 { color: #123456; }</style></head><body><h1>Synthetic security report</h1><p>No real findings or credentials.</p><img src="${origin}/image"><script>fetch('${origin}/script')</script></body></html>`);
    assert.equal(await savePdfFromHtml(htmlPath, pdfPath), pdfPath);
    const pdf = await fs.readFile(pdfPath);
    assert.equal(pdf.subarray(0, 5).toString('ascii'), '%PDF-');
    assert.ok(pdf.length > 1000, 'expected a non-empty rendered document');
    assert.match(pdf.subarray(-1024).toString('ascii'), /%%EOF/);
    assert.equal(hits, 0, 'browser must not request external resources');
  } finally {
    if (server.listening) await new Promise(resolve => server.close(resolve));
    await fs.rm(directory, { recursive: true, force: true });
  }
});
