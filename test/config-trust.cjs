const assert = require("node:assert/strict");
const { test } = require("node:test");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const cli = path.resolve(__dirname, "../dist/cli.js");

test("auto-discovered executable config is refused unless explicitly trusted", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sr-config-"));
  const marker = path.join(root, "executed");
  const env = { ...process.env, SECURITY_REPORT_ROOT: root };
  delete env.INIT_CWD;
  const run = (...args) => spawnSync(process.execPath, [cli, "--no-history", ...args], { cwd: root, env, encoding: "utf8", timeout: 15000 });
  try {
    fs.writeFileSync(path.join(root, "security-reporter.config.js"), "require('node:fs').writeFileSync(" + JSON.stringify(marker) + ",'synthetic'); throw new Error('internal-synthetic-marker');");
    const denied = run();
    assert.equal(denied.status, 1);
    assert.match(denied.stderr, /JavaScript config is disabled by default/);
    assert.equal(fs.existsSync(marker), false);
    const trusted = run("--allow-js-config");
    assert.equal(trusted.status, 1);
    assert.equal(fs.existsSync(marker), true);
    assert.match(trusted.stderr, /Could not load trusted JavaScript config/);
    assert.doesNotMatch(trusted.stdout + trusted.stderr, /internal-synthetic-marker/);
    fs.unlinkSync(marker);

    // JSON configs fail closed for malformed data and never run the JS fallback.
    const json = path.join(root, ".securityrc.json");
    fs.writeFileSync(json, '["synthetic"]');
    const invalid = run();
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, /JSON object/);
    assert.equal(fs.existsSync(marker), false);
    fs.writeFileSync(json, '{"secret":"synthetic-private-marker"');
    const malformed = run();
    assert.equal(malformed.status, 1);
    assert.match(malformed.stderr, /Failed to load config/);
    assert.doesNotMatch(malformed.stdout + malformed.stderr, /synthetic-private-marker/);
    assert.equal(fs.existsSync(marker), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
