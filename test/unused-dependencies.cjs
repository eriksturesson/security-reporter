const assert=require("node:assert/strict");
const {test}=require("node:test");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {checkUnusedDependencies}=require("../dist/core/checks/unused-dependencies");

test("literal imports, requires, reexports, CLI aliases and config mentions conservatively count as use",async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"sr-unused-"));
  const previous=process.env.SECURITY_REPORT_ROOT;
  process.env.SECURITY_REPORT_ROOT=root;
  try{
    const manifest={name:"synthetic-fixture",version:"1.0.0",dependencies:{
      "express":"1","@scope/pkg":"1","chalk":"1","dotenv":"1","some-unused":"1","comment-only":"1","plugin-config":"1","dynamic-allowed":"1"
    },devDependencies:{typescript:"1","@types/node":"1"},scripts:{build:"tsc"}};
    const file=path.join(root,"package.json");
    fs.writeFileSync(file,JSON.stringify(manifest));
    fs.mkdirSync(path.join(root,"app"));
    fs.writeFileSync(path.join(root,"app","index.ts"),"import express from 'express';\nexport {x} from '@scope/pkg/subpath';\nconst c=require('chalk');\nimport('dotenv/config');\n// import 'comment-only';\n");
    fs.writeFileSync(path.join(root,"config.json"),JSON.stringify({plugins:["plugin-config"]}));
    fs.writeFileSync(path.join(root,"package-lock.json"),JSON.stringify({dependencies:manifest.dependencies}));
    const r=await checkUnusedDependencies({allowUnused:["dynamic-allowed"]});
    assert.equal(r.status,"warn");
    assert.deepEqual(r.details.unused,["comment-only","some-unused"]);
    assert.equal(r.details.codeFilesScanned,1);
    assert.match(r.message,/possible unused/);
    assert.doesNotMatch(JSON.stringify(r),/synthetic-fixture|import express/);
    assert.equal((await checkUnusedDependencies({checkUnused:false})).status,"skip");
    fs.appendFileSync(path.join(root,"app","index.ts"),"\nrequire(variable);");
    assert.equal((await checkUnusedDependencies({})).status,"skip");
    fs.writeFileSync(path.join(root,"app","index.ts"),"export const =");
    assert.equal((await checkUnusedDependencies({})).status,"skip");
    fs.writeFileSync(file,JSON.stringify({...manifest,workspaces:["packages/*"]}));
    assert.match((await checkUnusedDependencies({})).message,/Workspace/);
    fs.writeFileSync(file,JSON.stringify({name:"fixture",dependencies:{express:"1"}}));
    fs.writeFileSync(path.join(root,"app","index.ts"),"import 'express';");
    const clean=await checkUnusedDependencies({});
    assert.equal(clean.status,"pass");
    assert.match(clean.message,/not fully verified/);
    fs.rmSync(path.join(root,"app"),{recursive:true});
    assert.equal((await checkUnusedDependencies({})).status,"skip");
  }finally{
    if(previous===undefined)delete process.env.SECURITY_REPORT_ROOT;else process.env.SECURITY_REPORT_ROOT=previous;
    fs.rmSync(root,{recursive:true,force:true});
  }
});
