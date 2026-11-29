const {test}=require("node:test");
const assert=require("node:assert/strict");
const {verifyInventory}=require("../tools/verify-package-inventory.cjs");
const manifest={name:"fixture",version:"2.0.0",main:"dist/index.js",types:"dist/index.d.ts",bin:{sr:"./dist/cli.js"}};
const files=["package.json","README.md","CHANGELOG.md","SECURITY.md","LICENSE","dist/index.js","dist/index.d.ts","dist/cli.js","dist/core/checks/tests.js","dist/core/checks/tests.d.ts"];
const pack=(names=files)=>[{name:"fixture",version:"2.0.0",files:names.map(path=>({path}))}];
test("allow only the compiled npm package and required metadata",()=>{
  assert.equal(verifyInventory(pack(),manifest),files.length);
  for(const bad of [".env","dist/source.js.map","dist/test/example.js","dist/../key.js","reports/result.pdf","src/index.ts","dist/.env.js","dist/fixtures/secret.js"]){
    assert.throws(()=>verifyInventory(pack([...files,bad]),manifest));
  }
  assert.throws(()=>verifyInventory(pack(files.filter(n=>n!=="LICENSE")),manifest));
  assert.throws(()=>verifyInventory(pack([...files,files[0]]),manifest));
});
