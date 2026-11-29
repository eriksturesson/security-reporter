const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

function verifyInventory(pack, manifest) {
  assert.ok(Array.isArray(pack) && pack.length === 1, "Expected one package");
  const entry = pack[0];
  assert.equal(entry.name, manifest.name);
  assert.equal(entry.version, manifest.version);
  assert.ok(Array.isArray(entry.files) && entry.files.length > 0 && entry.files.length <= 500, "Unexpected package inventory");
  const allowedRoot = new Set(["package.json","README.md","CHANGELOG.md","SECURITY.md","LICENSE","LICENSE.md","LICENSE.txt"]);
  const paths = new Set();
  for (const file of entry.files) {
    const name = file.path;
    assert.ok(typeof name === "string" && name.length <= 240 && !paths.has(name), "Invalid or duplicate package path");
    assert.ok(!name.split("/").some(part=>part===".."||part==="."||part===""), "Unsafe package path");
    assert.ok(allowedRoot.has(name) || /^dist\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+(?:\.d\.ts|\.js)$/.test(name), "File outside package allowlist");
    assert.ok(name === "dist/core/checks/tests.js" || name === "dist/core/checks/tests.d.ts" || !/(?:^|\/)(?:test|tests|fixtures|reports|__tests__|__fixtures__)(?:\/|\.|$)/i.test(name), "Unexpected fixture or report");
    paths.add(name);
  }
  for (const name of ["package.json","README.md","CHANGELOG.md","SECURITY.md",manifest.main,manifest.types,...Object.values(manifest.bin)]) {
    assert.ok(paths.has(name.replace(/^\.\//,"")), "Required package entry missing");
  }
  assert.ok(["LICENSE","LICENSE.md","LICENSE.txt"].some(name=>paths.has(name)), "License missing");
  return paths.size;
}
module.exports = { verifyInventory };
if (require.main === module) {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname,"../package.json"),"utf8"));
  const pack = JSON.parse(fs.readFileSync(process.argv[2],"utf8"));
  console.log("Verified package inventory: "+verifyInventory(pack,manifest)+" files");
}
