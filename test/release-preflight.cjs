const assert=require("node:assert/strict");
const {test}=require("node:test");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {runTestChecks}=require("../dist/core/checks/tests");
const {checkPublishDryRun}=require("../dist/core/checks/security");
const processUtil=require("../dist/core/utils/process");
test("test and build checks use selected root and never execute project scripts",async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"sr-preflight-"));
  const previous=process.env.SECURITY_REPORT_ROOT;
  process.env.SECURITY_REPORT_ROOT=root;
  try{
    const marker="synthetic-execution-marker";
    const script="node -e \"require('fs').writeFileSync('"+marker+"','fixture')\"";
    fs.writeFileSync(path.join(root,"package.json"),JSON.stringify({name:"synthetic-preflight",version:"1.0.0",scripts:{test:script,build:script,prepack:script,prepare:script}}));
    fs.mkdirSync(path.join(root,"packages","app","test"),{recursive:true});
    fs.writeFileSync(path.join(root,"packages","app","test","example.test.ts"),"// fixture");
    const checks=await runTestChecks({});
    assert.equal(checks[0].status,"pass");
    assert.match(checks[0].message,/tests not executed/);
    assert.equal(checks[0].details.matchedFiles,1);
    assert.equal(checks[1].status,"pass");
    assert.match(checks[1].message,/not executed/);
    assert.equal(fs.existsSync(path.join(root,marker)),false);
    assert.equal((await runTestChecks({run:false}))[0].status,"skip");
    const packed=await checkPublishDryRun({publishDryRun:true});
    assert.equal(packed.status,"pass",JSON.stringify(packed));
    assert.equal(fs.existsSync(path.join(root,marker)),false);
    assert.equal(packed.details,undefined);
    assert.equal(fs.readdirSync(root).some(name=>name.endsWith(".tgz")),false);
    fs.rmSync(path.join(root,"packages"),{recursive:true});
    assert.equal((await runTestChecks({}))[0].status,"warn");
    fs.unlinkSync(path.join(root,"package.json"));
    assert.equal((await runTestChecks({}))[0].status,"warn");
  }finally{
    if(previous===undefined)delete process.env.SECURITY_REPORT_ROOT;else process.env.SECURITY_REPORT_ROOT=previous;
    fs.rmSync(root,{recursive:true,force:true});
  }
});
test("failed pack subprocess cannot pass or disclose its output",async()=>{
  const original=processUtil.spawnCommand;
  try{
    processUtil.spawnCommand=async (cmd,args)=>{
      assert.equal(cmd,"npm");
      assert.deepEqual(args,["pack","--dry-run","--ignore-scripts"]);
      return {stdout:"synthetic-private-output",stderr:"synthetic-private-output",code:1};
    };
    const r=await checkPublishDryRun({publishDryRun:true});
    assert.equal(r.status,"warn");
    assert.doesNotMatch(JSON.stringify(r),/synthetic-private-output/);
    assert.equal((await checkPublishDryRun({})).status,"skip");
  }finally{processUtil.spawnCommand=original;}
});
