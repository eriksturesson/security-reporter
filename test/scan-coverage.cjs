const assert = require("node:assert/strict");
const {test} = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {walkProjectFiles} = require("../dist/core/utils/fs-scanner");
const {checkSecrets} = require("../dist/core/checks/security");

test("coverage records deliberate exclusions and unexpected gaps", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),"sr-coverage-"));
  const previous = process.env.SECURITY_REPORT_ROOT;
  process.env.SECURITY_REPORT_ROOT=root;
  try {
    fs.writeFileSync(path.join(root,"safe.ts"),"export const x = 1;");
    fs.writeFileSync(path.join(root,"unsupported.bin"),"fixture");
    fs.mkdirSync(path.join(root,"node_modules"));
    fs.mkdirSync(path.join(root,".git"));
    const big = path.join(root,"oversized.ts");
    fs.closeSync(fs.openSync(big,"w"));
    fs.truncateSync(big,10*1024*1024+1);
    let deep=root;
    for(let i=0;i<21;i++){
      deep=path.join(deep,"level");
      fs.mkdirSync(deep);
    }
    fs.writeFileSync(path.join(deep,"deep.ts"),"fixture");
    fs.symlinkSync(path.join(root,"safe.ts"),path.join(root,"alias.ts"),"file");
    const visited=[];
    const coverage=walkProjectFiles(root,{extensions:/\.ts$/,onFile:p=>visited.push(path.basename(p))});
    assert.deepEqual(visited,["safe.ts"]);
    assert.deepEqual(coverage,{excludedDirectories:2,symlinksSkipped:1,oversizedFiles:1,depthLimitedDirectories:1,inaccessibleEntries:0,unsupportedFiles:1});
    const check=await checkSecrets({});
    assert.equal(check.status,"warn");
    assert.match(check.message,/incomplete/);
    assert.equal(check.details.filesScanned,1);
    assert.equal(check.details.oversizedFiles,1);
    assert.equal(check.details.depthLimitedDirectories,1);
    assert.ok(!JSON.stringify(check).includes("oversized.ts"));
    fs.writeFileSync(path.join(root,"safe.ts"),"TOKEN="+"ghp_"+"A".repeat(36));
    const found=await checkSecrets({});
    assert.equal(found.status,"fail");
    assert.match(found.message,/scan incomplete/);
    assert.equal(found.details.totalMatches,1);
    fs.rmSync(path.join(root,"level"),{recursive:true,force:true});
    fs.unlinkSync(big);
    fs.writeFileSync(path.join(root,"safe.ts"),"export const x = 1;");
    const clean=await checkSecrets({});
    assert.equal(clean.status,"pass");
    assert.equal(clean.details.excludedDirectories,2);
    assert.equal(clean.details.symlinksSkipped,1);
  }finally{
    if(previous===undefined)delete process.env.SECURITY_REPORT_ROOT;else process.env.SECURITY_REPORT_ROOT=previous;
    fs.rmSync(root,{recursive:true,force:true});
  }
});
test("missing directory is counted as inaccessible, not scanned",()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"sr-missing-"));
  try{
    const stats=walkProjectFiles(path.join(root,"not-present"),{extensions:/\.ts$/,onFile:()=>assert.fail("unexpected read")});
    assert.equal(stats.inaccessibleEntries,1);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
